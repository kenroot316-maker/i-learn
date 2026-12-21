#!/usr/bin/env node
/**
 * Encrypts legacy SacramentRecord rows and rotates old ciphertext to the active
 * key. Dry-run is the default. This script never prints sensitive record data.
 *
 * Run after the API build has generated apps/api/dist/src/modules/faith/
 * sacrament-crypto.js and after the reviewed schema change has been applied.
 */
import { createRequire } from 'node:module';
import { matchesExpectedBackfillTarget, parsePostgresBackfillTarget } from './sacrament-backfill-target.mjs';

const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { PrismaClient } = apiRequire('@prisma/client');
const {
  CURRENT_SACRAMENT_ENVELOPE_VERSION,
  decryptSacramentData,
  encryptSacramentData,
  getActiveSacramentKeyId,
  getActiveSacramentStudentLookupHash,
  getSacramentEnvelopeKeyId,
  getSacramentEnvelopeVersion,
} = apiRequire('./dist/src/modules/faith/sacrament-crypto.js');

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const verify = args.has('--verify');
const allowProduction = args.has('--allow-production');
const allowDisposable = args.has('--allow-disposable');
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('Missing DATABASE_URL. Use a direct connection to the intended database.');
  process.exit(1);
}

const databaseTarget = parsePostgresBackfillTarget(databaseUrl);
if (!databaseTarget) {
  console.error('DATABASE_URL must be a valid PostgreSQL URL with an explicit database name.');
  process.exit(1);
}
const databaseHost = databaseTarget.host;
if (databaseHost.includes('-pooler')) {
  console.error('Use a direct, non-pooled Postgres URL for sacramental backfill.');
  process.exit(1);
}
if (apply) {
  const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(databaseHost);
  const disposableAuthorized =
    (allowDisposable || process.env.GITHUB_ACTIONS === 'true') &&
    process.env.NODE_ENV === 'test' &&
    isLoopback;
  const productionAuthorized =
    allowProduction &&
    process.env.NODE_ENV === 'production' &&
    matchesExpectedBackfillTarget(databaseUrl, {
      host: process.env.SACRAMENT_BACKFILL_EXPECTED_HOST,
      database: process.env.SACRAMENT_BACKFILL_EXPECTED_DATABASE,
      port: process.env.SACRAMENT_BACKFILL_EXPECTED_PORT,
    });

  if (!disposableAuthorized && !productionAuthorized) {
    console.error(
      'Backfill apply blocked. Disposable runs require --allow-disposable, ' +
      'NODE_ENV=test and a loopback database URL. Production runs require ' +
      '--allow-production, NODE_ENV=production and SACRAMENT_BACKFILL_EXPECTED_HOST, ' +
      'SACRAMENT_BACKFILL_EXPECTED_DATABASE and SACRAMENT_BACKFILL_EXPECTED_PORT ' +
      'to match the direct database URL exactly.',
    );
    process.exit(1);
  }
}

const prisma = new PrismaClient();

function needsMigration(row, activeKeyId, payload) {
  const keyId = getSacramentEnvelopeKeyId(row.encryptedData);
  const envelopeVersion = getSacramentEnvelopeVersion(row.encryptedData);
  const expectedLookupHash = getActiveSacramentStudentLookupHash(
    row.campusId,
    payload.studentId,
  );
  return !row.encryptedData ||
    envelopeVersion !== CURRENT_SACRAMENT_ENVELOPE_VERSION ||
    keyId !== activeKeyId ||
    row.studentLookupHash !== expectedLookupHash ||
    row.legacyStudentId !== null ||
    row.type !== null ||
    row.churchName !== null ||
    row.date !== null ||
    row.officiant !== null ||
    row.notes !== null;
}

async function main() {
  const activeKeyId = getActiveSacramentKeyId();
  const total = await prisma.sacramentRecord.count();
  let legacy = 0;
  let encrypted = 0;
  let needsRotation = 0;
  let applied = 0;
  let verified = 0;
  let cursor;

  while (true) {
    const rows = await prisma.sacramentRecord.findMany({
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { id: 'asc' },
      select: {
        id: true,
        campusId: true,
        legacyStudentId: true,
        studentLookupHash: true,
        encryptedData: true,
        type: true,
        churchName: true,
        date: true,
        officiant: true,
        notes: true,
      },
    });
    if (!rows.length) break;

    for (const row of rows) {
      if (row.encryptedData) encrypted += 1;
      else legacy += 1;

      // Decrypt in memory so the dry-run can verify the complete HMAC value,
      // not only its key-id prefix. A damaged but correctly-prefixed blind
      // index would otherwise leave a valid ciphertext permanently unsearchable.
      const payload = decryptSacramentData(row, { allowLegacyPlaintext: true });
      if (!needsMigration(row, activeKeyId, payload)) {
        if (verify) {
          const student = await prisma.student.findFirst({
            where: { id: payload.studentId, campusId: row.campusId },
            select: { id: true },
          });
          if (!student) throw new Error('An encrypted sacrament row has no student in its campus.');
          verified += 1;
        }
        continue;
      }
      needsRotation += 1;
      if (!apply) continue;

      const student = await prisma.student.findFirst({
        where: { id: payload.studentId, campusId: row.campusId },
        select: { id: true },
      });
      if (!student) throw new Error('A legacy sacrament row references no student in its campus.');

      const result = await prisma.sacramentRecord.updateMany({
        where: {
          id: row.id,
          campusId: row.campusId,
          legacyStudentId: row.legacyStudentId,
          encryptedData: row.encryptedData,
          type: row.type,
          churchName: row.churchName,
          date: row.date,
          officiant: row.officiant,
          notes: row.notes,
        },
        data: {
          encryptedData: encryptSacramentData(payload, { id: row.id, campusId: row.campusId }),
          studentLookupHash: getActiveSacramentStudentLookupHash(row.campusId, payload.studentId),
          legacyStudentId: null,
          type: null,
          churchName: null,
          date: null,
          officiant: null,
          notes: null,
        },
      });
      if (result.count !== 1) {
        throw new Error('A sacrament row changed during backfill; rerun the dry-run before retrying.');
      }
      applied += 1;
    }

    cursor = rows[rows.length - 1].id;
    if (rows.length < 100) break;
  }

  console.log(`Sacrament records: ${total}; legacy plaintext: ${legacy}; encrypted: ${encrypted}; need encryption/rotation: ${needsRotation}; updated: ${applied}; verified: ${verified}; active key id: ${activeKeyId}`);

  if (verify || apply) {
    const remainingPlaintext = await prisma.sacramentRecord.count({
      where: {
        OR: [
          { encryptedData: null },
          { studentLookupHash: null },
          { legacyStudentId: { not: null } },
          { type: { not: null } },
          { churchName: { not: null } },
          { date: { not: null } },
          { officiant: { not: null } },
          { notes: { not: null } },
        ],
      },
    });

    let recordsNotOnActiveKey = 0;
    let verifiedRecords = 0;
    let verifyCursor;
    while (true) {
      const rows = await prisma.sacramentRecord.findMany({
        take: 100,
        ...(verifyCursor ? { cursor: { id: verifyCursor }, skip: 1 } : {}),
        orderBy: { id: 'asc' },
        select: {
          id: true,
          campusId: true,
          legacyStudentId: true,
          studentLookupHash: true,
          encryptedData: true,
          type: true,
          churchName: true,
          date: true,
          officiant: true,
          notes: true,
        },
      });
      if (!rows.length) break;
      for (const row of rows) {
        const payload = decryptSacramentData(row);
        if (needsMigration(row, activeKeyId, payload)) {
          recordsNotOnActiveKey += 1;
          continue;
        }
        const student = await prisma.student.findFirst({
          where: { id: payload.studentId, campusId: row.campusId },
          select: { id: true },
        });
        if (!student) {
          throw new Error('An encrypted sacrament row has no student in its campus.');
        }
        verifiedRecords += 1;
      }
      verifyCursor = rows[rows.length - 1].id;
      if (rows.length < 100) break;
    }

    console.log(`Post-run verification: ${verifiedRecords} authenticated rows decrypted; ${remainingPlaintext} plaintext rows; ${recordsNotOnActiveKey} records requiring encryption or key rotation.`);
    if (remainingPlaintext !== 0 || recordsNotOnActiveKey !== 0) {
      console.error('Verification failed: some records still contain legacy plaintext, invalid encrypted storage, or a non-active key.');
      process.exitCode = 1;
    } else {
      console.log('PASS — every sacramental record is encrypted with the active key and its authenticated student link resolves within the same campus.');
    }
  } else {
    console.log('DRY RUN — no rows changed. Add --apply to encrypt/rotate records.');
  }
}

main()
  .catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

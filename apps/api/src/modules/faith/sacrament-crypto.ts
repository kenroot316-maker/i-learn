import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';

const ALGORITHM = 'aes-256-gcm';
export const CURRENT_SACRAMENT_ENVELOPE_VERSION = 2;
const ENVELOPE_VERSION = CURRENT_SACRAMENT_ENVELOPE_VERSION;
const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
// Public disposable fixture used only by isolated CI. Never allow it to be
// configured in a production process, even if its key ID is renamed.
const CI_TEST_KEY_ID = 'ci-test-v1';
const CI_TEST_KEY_BASE64 = Buffer.from('a'.repeat(32)).toString('base64');

export interface SacramentRecordContext {
  id: string;
  campusId: string;
}

export interface SacramentPayload {
  studentId: string;
  type: string;
  churchName: string | null;
  date: string | null;
  officiant: string | null;
  notes: string | null;
}

export interface StoredSacramentRecord extends SacramentRecordContext {
  legacyStudentId?: string | null;
  studentLookupHash?: string | null;
  encryptedData?: string | null;
  type?: string | null;
  churchName?: string | null;
  date?: Date | string | null;
  officiant?: string | null;
  notes?: string | null;
}

interface SacramentEnvelope {
  v: number;
  alg: string;
  kid: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

interface KeyRing {
  activeKeyId: string;
  keys: Map<string, Buffer>;
}

function loadKeyRing(): KeyRing {
  const encoded = process.env.SACRAMENT_DATA_ENCRYPTION_KEYS;
  const activeKeyId = process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID?.trim();
  if (!encoded || !activeKeyId) {
    throw new ServiceUnavailableException(
      'Sacramental data encryption is not configured. Contact the system administrator.',
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(encoded);
  } catch {
    throw new ServiceUnavailableException('Sacramental encryption keyring configuration is invalid.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServiceUnavailableException('Sacramental encryption keyring configuration is invalid.');
  }

  const keys = new Map<string, Buffer>();
  for (const [keyId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY_ID_PATTERN.test(keyId) || typeof value !== 'string') {
      throw new ServiceUnavailableException('Sacramental encryption keyring configuration is invalid.');
    }
    const key = Buffer.from(value, 'base64');
    if (key.length !== 32 || key.toString('base64') !== value) {
      throw new ServiceUnavailableException(
        'Each sacramental encryption key must be canonical base64 for exactly 32 bytes.',
      );
    }
    if (
      process.env.NODE_ENV === 'production' &&
      (keyId === CI_TEST_KEY_ID || value === CI_TEST_KEY_BASE64)
    ) {
      throw new ServiceUnavailableException(
        'The synthetic CI sacramental encryption key is not allowed in production.',
      );
    }
    keys.set(keyId, key);
  }
  if (!keys.has(activeKeyId)) {
    throw new ServiceUnavailableException(
      'The active sacramental encryption key id is not present in the configured keyring.',
    );
  }
  return { activeKeyId, keys };
}

function aad(
  context: SacramentRecordContext,
  envelopeVersion: number,
  keyId: string,
  algorithm: string,
): Buffer {
  if (!context.id || !context.campusId) {
    throw new InternalServerErrorException('Sacramental encryption context is incomplete.');
  }
  if (envelopeVersion === 1) {
    // Backward compatibility for ciphertext created before envelope metadata
    // was included in the authentication context.
    return Buffer.from(`i-learn:sacrament-record:v1\0${context.id}\0${context.campusId}`, 'utf8');
  }
  return Buffer.from(
    `i-learn:sacrament-record:v2\0${context.id}\0${context.campusId}\0${keyId}\0${algorithm}`,
    'utf8',
  );
}

function normalizePayload(payload: SacramentPayload): SacramentPayload {
  if (!payload || typeof payload.studentId !== 'string' || !payload.studentId ||
      typeof payload.type !== 'string' || !payload.type) {
    throw new InternalServerErrorException('Sacramental record payload is incomplete.');
  }
  let date: string | null = null;
  if (payload.date !== null) {
    const parsed = new Date(payload.date);
    if (Number.isNaN(parsed.getTime())) {
      throw new InternalServerErrorException('Sacramental record date is invalid.');
    }
    date = parsed.toISOString();
  }
  for (const field of ['churchName', 'officiant', 'notes'] as const) {
    if (payload[field] !== null && typeof payload[field] !== 'string') {
      throw new InternalServerErrorException('Sacramental record payload is invalid.');
    }
  }
  return {
    studentId: payload.studentId,
    type: payload.type,
    churchName: payload.churchName,
    date,
    officiant: payload.officiant,
    notes: payload.notes,
  };
}

export function getActiveSacramentKeyId(): string {
  return loadKeyRing().activeKeyId;
}

/**
 * Versioned, deterministic blind indexes let the API find a student's records
 * without storing their student id in plaintext. Candidate hashes are returned
 * for every retained key so lookups keep working during key rotation.
 */
export function getSacramentStudentLookupHashes(
  campusId: string,
  studentId: string,
): string[] {
  if (!campusId || !studentId) {
    throw new InternalServerErrorException('Sacramental lookup context is incomplete.');
  }
  const ring = loadKeyRing();
  return [...ring.keys.entries()].map(([keyId, key]) => {
    const derived = Buffer.from(
      hkdfSync(
        'sha256',
        key,
        Buffer.from('i-learn:sacrament-key-derivation:v1'),
        Buffer.from('student-lookup-hmac'),
        32,
      ),
    );
    const digest = createHmac('sha256', derived)
      .update(`i-learn:sacrament-student:v1\0${campusId}\0${studentId}`, 'utf8')
      .digest('hex');
    return `${keyId}:${digest}`;
  });
}

export function getActiveSacramentStudentLookupHash(
  campusId: string,
  studentId: string,
): string {
  const hashes = getSacramentStudentLookupHashes(campusId, studentId);
  const activeKeyId = getActiveSacramentKeyId();
  const result = hashes.find((value) => value.startsWith(`${activeKeyId}:`));
  if (!result) {
    throw new ServiceUnavailableException('The active sacramental lookup key is unavailable.');
  }
  return result;
}

export function getSacramentEnvelopeVersion(encryptedData: string | null | undefined): number | null {
  if (!encryptedData) return null;
  try {
    const envelope = JSON.parse(encryptedData) as Partial<SacramentEnvelope>;
    return (envelope.v === 1 || envelope.v === ENVELOPE_VERSION) &&
      envelope.alg === ALGORITHM ? envelope.v : null;
  } catch {
    return null;
  }
}

export function getSacramentEnvelopeKeyId(encryptedData: string | null | undefined): string | null {
  if (!encryptedData) return null;
  try {
    const envelope = JSON.parse(encryptedData) as Partial<SacramentEnvelope>;
    return getSacramentEnvelopeVersion(encryptedData) !== null &&
      typeof envelope.kid === 'string' && KEY_ID_PATTERN.test(envelope.kid)
      ? envelope.kid
      : null;
  } catch {
    return null;
  }
}

export function encryptSacramentData(
  payload: SacramentPayload,
  context: SacramentRecordContext,
): string {
  const ring = loadKeyRing();
  const normalized = normalizePayload(payload);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, ring.keys.get(ring.activeKeyId)!, iv);
  cipher.setAAD(aad(context, ENVELOPE_VERSION, ring.activeKeyId, ALGORITHM));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(normalized), 'utf8'),
    cipher.final(),
  ]);
  const envelope: SacramentEnvelope = {
    v: ENVELOPE_VERSION,
    alg: ALGORITHM,
    kid: ring.activeKeyId,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
  return JSON.stringify(envelope);
}

function legacyPayload(record: StoredSacramentRecord): SacramentPayload {
  const legacyDate = record.date == null ? null : new Date(record.date);
  if (!record.legacyStudentId || !record.type ||
      (legacyDate && Number.isNaN(legacyDate.getTime()))) {
    throw new ServiceUnavailableException(
      'A legacy sacramental row is incomplete and must be reviewed before encryption.',
    );
  }
  return {
    studentId: record.legacyStudentId,
    type: record.type,
    churchName: record.churchName ?? null,
    date: legacyDate?.toISOString() ?? null,
    officiant: record.officiant ?? null,
    notes: record.notes ?? null,
  };
}

export function decryptSacramentData(
  record: StoredSacramentRecord,
  options: { allowLegacyPlaintext?: boolean } = {},
): SacramentPayload {
  if (!record.encryptedData) {
    const allowLegacy = options.allowLegacyPlaintext === true ||
      process.env.NODE_ENV !== 'production';
    if (allowLegacy) return legacyPayload(record);
    throw new ServiceUnavailableException(
      'Sacramental records are awaiting the controlled encryption backfill and are temporarily unavailable.',
    );
  }

  const ring = loadKeyRing();
  let envelope: SacramentEnvelope;
  try {
    envelope = JSON.parse(record.encryptedData) as SacramentEnvelope;
  } catch {
    throw new InternalServerErrorException('A sacramental record has an invalid encrypted envelope.');
  }
  if ((envelope.v !== 1 && envelope.v !== ENVELOPE_VERSION) ||
      envelope.alg !== ALGORITHM ||
      typeof envelope.kid !== 'string' || !KEY_ID_PATTERN.test(envelope.kid) ||
      !ring.keys.has(envelope.kid) ||
      typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string' ||
      typeof envelope.ciphertext !== 'string') {
    throw new ServiceUnavailableException(
      'A sacramental record requires an unavailable encryption key or supported envelope version.',
    );
  }

  try {
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid AES-GCM envelope.');
    const decipher = createDecipheriv(ALGORITHM, ring.keys.get(envelope.kid)!, iv);
    decipher.setAAD(aad(record, envelope.v, envelope.kid, envelope.alg));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return normalizePayload(JSON.parse(plaintext) as SacramentPayload);
  } catch {
    throw new InternalServerErrorException(
      'A sacramental record failed its authenticated decryption check. Check key integrity and record custody.',
    );
  }
}

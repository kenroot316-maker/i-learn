import { createCipheriv, randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  decryptSacramentData,
  encryptSacramentData,
  getSacramentEnvelopeKeyId,
  getSacramentEnvelopeVersion,
  getSacramentStudentLookupHashes,
  type SacramentPayload,
} from './sacrament-crypto';

const originalEnv = {
  keys: process.env.SACRAMENT_DATA_ENCRYPTION_KEYS,
  active: process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID,
  nodeEnv: process.env.NODE_ENV,
};
const keyV1 = Buffer.from('a'.repeat(32)).toString('base64');
const keyV2 = Buffer.from('b'.repeat(32)).toString('base64');
const context = { id: 'sacrament-1', campusId: 'campus-main' };
const payload: SacramentPayload = {
  studentId: 'student-1',
  type: 'CONFIRMATION',
  churchName: 'Private Parish',
  date: '2024-05-10T00:00:00.000Z',
  officiant: 'Private Officiant',
  notes: 'Private formation note',
};

function encryptLegacyV1(payload: SacramentPayload, recordContext: typeof context): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from('a'.repeat(32)), iv);
  cipher.setAAD(Buffer.from(
    `i-learn:sacrament-record:v1\0${recordContext.id}\0${recordContext.campusId}`,
    'utf8',
  ));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    kid: 'v1',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}


describe('sacramental field encryption', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({ v1: keyV1 });
    process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = 'v1';
  });

  afterAll(() => {
    if (originalEnv.keys === undefined) delete process.env.SACRAMENT_DATA_ENCRYPTION_KEYS;
    else process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = originalEnv.keys;
    if (originalEnv.active === undefined) delete process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID;
    else process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = originalEnv.active;
    if (originalEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalEnv.nodeEnv;
  });

  it('round-trips every sensitive field without persisting plaintext', () => {
    const encryptedData = encryptSacramentData(payload, context);
    expect(encryptedData).not.toContain(payload.studentId);
    expect(encryptedData).not.toContain(payload.churchName);
    expect(encryptedData).not.toContain(payload.officiant);
    expect(encryptedData).not.toContain(payload.notes);
    expect(getSacramentEnvelopeKeyId(encryptedData)).toBe('v1');
    expect(getSacramentEnvelopeVersion(encryptedData)).toBe(2);
    expect(decryptSacramentData({ ...context, encryptedData })).toEqual(payload);
  });


  it('continues to decrypt v1 records so the guarded backfill can upgrade them', () => {
    const encryptedData = encryptLegacyV1(payload, context);
    expect(getSacramentEnvelopeKeyId(encryptedData)).toBe('v1');
    expect(getSacramentEnvelopeVersion(encryptedData)).toBe(1);
    expect(decryptSacramentData({ ...context, encryptedData })).toEqual(payload);
  });

  it('authenticates the key id metadata even when two key ids contain the same key bytes', () => {
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({
      v1: keyV1,
      v1alias: keyV1,
    });
    const encryptedData = encryptSacramentData(payload, context);
    const envelope = JSON.parse(encryptedData);
    envelope.kid = 'v1alias';
    expect(() => decryptSacramentData({
      ...context,
      encryptedData: JSON.stringify(envelope),
    })).toThrow('authenticated decryption');
  });

  it('uses a fresh nonce for identical payloads and record context', () => {
    const first = encryptSacramentData(payload, context);
    const second = encryptSacramentData(payload, context);
    expect(first).not.toBe(second);
    expect(decryptSacramentData({ ...context, encryptedData: first })).toEqual(payload);
    expect(decryptSacramentData({ ...context, encryptedData: second })).toEqual(payload);
  });

  it('separates blind-index values across campuses for the same student', () => {
    const mainCampus = getSacramentStudentLookupHashes('campus-main', payload.studentId);
    const northCampus = getSacramentStudentLookupHashes('campus-north', payload.studentId);
    expect(mainCampus).toHaveLength(1);
    expect(northCampus).toHaveLength(1);
    expect(mainCampus[0]).not.toBe(northCampus[0]);
  });

  it('rejects encryption keys that are not canonical base64 for exactly 32 bytes', () => {
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({
      v1: Buffer.from('not-a-32-byte-key').toString('base64'),
    });
    expect(() => encryptSacramentData(payload, context)).toThrow(ServiceUnavailableException);
  });

  it('fails closed when an encrypted row uses a key removed from the keyring', () => {
    const encryptedData = encryptSacramentData(payload, context);
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({ v2: keyV2 });
    process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = 'v2';
    expect(() => decryptSacramentData({ ...context, encryptedData }))
      .toThrow(ServiceUnavailableException);
  });

  it('authenticates the record id and campus as additional authenticated data', () => {
    const encryptedData = encryptSacramentData(payload, context);
    expect(() => decryptSacramentData({
      ...context,
      campusId: 'campus-other',
      encryptedData,
    })).toThrow('authenticated decryption');
    expect(() => decryptSacramentData({
      ...context,
      id: 'sacrament-moved',
      encryptedData,
    })).toThrow('authenticated decryption');
  });

  it('rejects tampered ciphertext', () => {
    const encryptedData = encryptSacramentData(payload, context);
    const envelope = JSON.parse(encryptedData);
    envelope.ciphertext = Buffer.from('tampered').toString('base64');
    expect(() => decryptSacramentData({ ...context, encryptedData: JSON.stringify(envelope) }))
      .toThrow('authenticated decryption');
  });

  it('keeps blind-index lookups working while old and new keys coexist', () => {
    const before = getSacramentStudentLookupHashes(context.campusId, payload.studentId);
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({ v1: keyV1, v2: keyV2 });
    process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = 'v2';
    const after = getSacramentStudentLookupHashes(context.campusId, payload.studentId);
    expect(after).toContain(before[0]);
    expect(after.some((hash) => hash.startsWith('v2:'))).toBe(true);
  });

  it('encrypts new writes using the active key after rotation', () => {
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({ v1: keyV1, v2: keyV2 });
    process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = 'v2';
    const encryptedData = encryptSacramentData(payload, context);
    expect(getSacramentEnvelopeKeyId(encryptedData)).toBe('v2');
    expect(decryptSacramentData({ ...context, encryptedData })).toEqual(payload);
  });

  it('fails closed for plaintext legacy rows in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() => decryptSacramentData({
      ...context,
      legacyStudentId: payload.studentId,
      type: payload.type,
      churchName: payload.churchName,
      date: new Date(payload.date!),
      officiant: payload.officiant,
      notes: payload.notes,
      encryptedData: null,
    })).toThrow(ServiceUnavailableException);
  });

  it('requires an explicit keyring for new encrypted writes', () => {
    delete process.env.SACRAMENT_DATA_ENCRYPTION_KEYS;
    expect(() => encryptSacramentData(payload, context)).toThrow(ServiceUnavailableException);
  });

  it('rejects the reserved CI key id in production even with different key material', () => {
    process.env.NODE_ENV = 'production';
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({ 'ci-test-v1': keyV2 });
    process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = 'ci-test-v1';
    expect(() => encryptSacramentData(payload, context)).toThrow(ServiceUnavailableException);
  });

  it('rejects the published CI key material in production even under a renamed key id', () => {
    process.env.NODE_ENV = 'production';
    process.env.SACRAMENT_DATA_ENCRYPTION_KEYS = JSON.stringify({ 'production-looking-id': keyV1 });
    process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID = 'production-looking-id';
    expect(() => encryptSacramentData(payload, context)).toThrow(ServiceUnavailableException);
  });
});

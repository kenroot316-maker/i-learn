import { ServiceUnavailableException } from '@nestjs/common';
import {
  decryptSacramentData,
  encryptSacramentData,
  getSacramentEnvelopeKeyId,
  getSacramentStudentLookupHashes,
  type SacramentPayload,
} from './sacrament-crypto';

const originalEnv = {
  keys: process.env.SACRAMENT_DATA_ENCRYPTION_KEYS,
  active: process.env.SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID,
  nodeEnv: process.env.NODE_ENV,
};
const keyV1 = Buffer.from('i-learn-sacrament-ci-key-v1-32-bytes').toString('base64');
const keyV2 = Buffer.from('i-learn-sacrament-ci-key-v2-32-bytes').toString('base64');
const context = { id: 'sacrament-1', campusId: 'campus-main' };
const payload: SacramentPayload = {
  studentId: 'student-1',
  type: 'CONFIRMATION',
  churchName: 'Private Parish',
  date: '2024-05-10T00:00:00.000Z',
  officiant: 'Private Officiant',
  notes: 'Private formation note',
};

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
    expect(decryptSacramentData({ ...context, encryptedData })).toEqual(payload);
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
});

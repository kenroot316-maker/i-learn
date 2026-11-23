import { createHmac } from 'node:crypto';
import { MEDIA_TOKEN_TTL_SECONDS, signMediaToken, verifyMediaToken } from './media-signing';

/**
 * The signed URL is the only credential guarding a photo once minted, so these
 * tests are about what it must REFUSE: forged signatures, edited payloads,
 * expired tokens, and tokens signed with the wrong key.
 */
describe('media signing', () => {
  const payload = { assetId: 'asset_123', campusId: 'campus_abc' };

  afterEach(() => {
    delete process.env.MEDIA_SIGNING_SECRET;
  });

  it('round-trips a token it just signed', () => {
    const token = signMediaToken(payload);
    const verified = verifyMediaToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.assetId).toBe('asset_123');
    expect(verified?.campusId).toBe('campus_abc');
  });

  it('defaults to a 15-minute lifetime', () => {
    const verified = verifyMediaToken(signMediaToken(payload));
    const secondsOut = (verified!.exp * 1000 - Date.now()) / 1000;
    expect(secondsOut).toBeGreaterThan(MEDIA_TOKEN_TTL_SECONDS - 5);
    expect(secondsOut).toBeLessThanOrEqual(MEDIA_TOKEN_TTL_SECONDS);
  });

  it('fails closed when production has no media signing secret', () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousJwtSecret = process.env.JWT_SECRET;
    delete process.env.MEDIA_SIGNING_SECRET;
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = 'production';

    expect(() => signMediaToken(payload)).toThrow(/must be configured in production/);
    expect(verifyMediaToken('any.body')).toBeNull();

    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  });

  it('rejects a missing or non-string token', () => {
    expect(verifyMediaToken(undefined)).toBeNull();
    expect(verifyMediaToken('')).toBeNull();
    expect(verifyMediaToken('no-separator')).toBeNull();
    expect(verifyMediaToken('.leading-dot')).toBeNull();
  });

  it('rejects a token whose payload was edited', () => {
    const token = signMediaToken(payload);
    const [body, signature] = token.split('.');
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    // Point the same signature at another campus's asset.
    decoded.campusId = 'campus_OTHER';
    const forged = `${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${signature}`;
    expect(verifyMediaToken(forged)).toBeNull();
  });

  it('rejects a token whose signature was edited', () => {
    const [body] = signMediaToken(payload).split('.');
    expect(verifyMediaToken(`${body}.${'A'.repeat(43)}`)).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    process.env.MEDIA_SIGNING_SECRET = 'secret-one';
    const token = signMediaToken(payload);
    expect(verifyMediaToken(token)).not.toBeNull();

    process.env.MEDIA_SIGNING_SECRET = 'secret-two';
    expect(verifyMediaToken(token)).toBeNull();
  });

  it('rejects an expired token', () => {
    expect(verifyMediaToken(signMediaToken(payload, -10))).toBeNull();
    expect(verifyMediaToken(signMediaToken(payload, 0))).toBeNull();
  });

  it('accepts a token that is still within its lifetime', () => {
    expect(verifyMediaToken(signMediaToken(payload, 60))).not.toBeNull();
  });

  it('rejects a correctly-signed body that is not a valid payload', () => {
    // Signature valid, contents wrong: the shape check is what refuses it.
    const secret = process.env.MEDIA_SIGNING_SECRET ?? process.env.JWT_SECRET ?? 'dev-secret-change-me';
    const sign = (body: string) => createHmac('sha256', secret).update(body).digest('base64url');

    for (const bad of ['{}', '"a string"', 'null', '{"assetId":1,"campusId":"c","exp":9e12}']) {
      const body = Buffer.from(bad).toString('base64url');
      expect(verifyMediaToken(`${body}.${sign(body)}`)).toBeNull();
    }
  });

  it('rejects a future-dated payload whose signature is valid but shape is wrong', () => {
    const secret = process.env.MEDIA_SIGNING_SECRET ?? process.env.JWT_SECRET ?? 'dev-secret-change-me';
    const body = Buffer.from(
      JSON.stringify({ assetId: 'a', campusId: 'c' }), // no exp
    ).toString('base64url');
    const signature = createHmac('sha256', secret).update(body).digest('base64url');
    expect(verifyMediaToken(`${body}.${signature}`)).toBeNull();
  });

  it('binds a token to exactly one asset', () => {
    const token = signMediaToken(payload);
    const verified = verifyMediaToken(token);
    // The controller compares payload.assetId against the path param, so a
    // token is only ever good for the one asset it names.
    expect(verified?.assetId).toBe('asset_123');
    expect(verified?.assetId).not.toBe('asset_456');
  });
});

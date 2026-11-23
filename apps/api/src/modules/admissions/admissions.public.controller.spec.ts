import { RateLimiter } from '../../common/rate-limiter';
import { AdmissionsPublicController } from './admissions.public.controller';

describe('AdmissionsPublicController client IP throttling', () => {
  beforeEach(() => RateLimiter.reset());

  it('does not let a caller evade the per-IP limit by spoofing x-forwarded-for', async () => {
    const admissions = {
      resolve: jest.fn().mockResolvedValue({ campus: 'test' }),
    };
    const controller = new AdmissionsPublicController(admissions as never);
    const req = {
      ip: '198.51.100.40',
      socket: { remoteAddress: '10.0.0.5' },
      headers: {},
    };

    // A client-controlled forwarded header must not create a new limiter key
    // on each request. Express only resolves forwarded addresses from a
    // proxy topology explicitly trusted by the entrypoint.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      req.headers = { 'x-forwarded-for': `203.0.113.${attempt + 1}` };
      await controller.resolve('CAMPUS', req as never);
    }

    req.headers = { 'x-forwarded-for': '192.0.2.250' };
    await expect(controller.resolve('CAMPUS', req as never)).rejects.toMatchObject({
      status: 429,
    });

    expect(admissions.resolve).toHaveBeenCalledTimes(30);
  });

  it('caps signed applicant-document downloads before invoking the file service', async () => {
    const admissions = {
      serveDocument: jest.fn().mockResolvedValue({
        bytes: Buffer.from('image-bytes'),
        mimeType: 'image/png',
        fileName: 'proof.png',
        disposition: 'inline',
      }),
    };
    const controller = new AdmissionsPublicController(admissions as never);
    const req = { ip: '198.51.100.41', socket: { remoteAddress: '10.0.0.5' }, headers: {} };
    const res = { set: jest.fn() };

    for (let attempt = 0; attempt < 120; attempt += 1) {
      await controller.serveDocument('asset-1', 'signed-token', req as never, res as never);
    }

    await expect(
      controller.serveDocument('asset-1', 'signed-token', req as never, res as never),
    ).rejects.toMatchObject({ status: 429 });
    expect(admissions.serveDocument).toHaveBeenCalledTimes(120);
  });
});

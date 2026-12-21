import { HttpException, HttpStatus } from '@nestjs/common';
import { RateLimiter } from './rate-limiter';

const originalEnv = {
  githubActions: process.env.GITHUB_ACTIONS,
  ci: process.env.CI,
  ciWindow: process.env.I_LEARN_CI_RATE_LIMIT_WINDOW_MS,
};

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('RateLimiter', () => {
  beforeEach(() => RateLimiter.reset());

  afterEach(() => {
    RateLimiter.reset();
    jest.useRealTimers();
    restoreEnv('GITHUB_ACTIONS', originalEnv.githubActions);
    restoreEnv('CI', originalEnv.ci);
    restoreEnv('I_LEARN_CI_RATE_LIMIT_WINDOW_MS', originalEnv.ciWindow);
  });

  it('allows the configured number of requests', () => {
    expect(() => {
      for (let i = 0; i < 5; i += 1) RateLimiter.check('user:one', 5, 60_000);
    }).not.toThrow();
  });

  it('rejects the next request with 429 and a retry hint', () => {
    for (let i = 0; i < 2; i += 1) RateLimiter.check('user:one', 2, 60_000);

    try {
      RateLimiter.check('user:one', 2, 60_000);
      throw new Error('Expected the limiter to reject the request');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((error as HttpException).getResponse()).toMatchObject({
        statusCode: 429,
        retryAfterSeconds: expect.any(Number),
      });
    }
  });

  it('shortens only the duration, not the limit, in explicitly configured GitHub Actions CI', () => {
    process.env.GITHUB_ACTIONS = 'true';
    process.env.CI = 'true';
    process.env.I_LEARN_CI_RATE_LIMIT_WINDOW_MS = '1000';
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T00:00:00.000Z'));

    RateLimiter.check('ci:login', 2, 60_000);
    RateLimiter.check('ci:login', 2, 60_000);
    expect(() => RateLimiter.check('ci:login', 2, 60_000)).toThrow(HttpException);

    jest.advanceTimersByTime(1001);
    expect(() => RateLimiter.check('ci:login', 2, 60_000)).not.toThrow();
  });

  it('keeps the full configured window outside GitHub Actions', () => {
    process.env.GITHUB_ACTIONS = 'false';
    process.env.CI = 'true';
    process.env.I_LEARN_CI_RATE_LIMIT_WINDOW_MS = '1000';
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T00:00:00.000Z'));

    RateLimiter.check('production-like:login', 1, 60_000);
    jest.advanceTimersByTime(1001);
    expect(() => RateLimiter.check('production-like:login', 1, 60_000)).toThrow(HttpException);

    jest.advanceTimersByTime(59_000);
    expect(() => RateLimiter.check('production-like:login', 1, 60_000)).not.toThrow();
  });

  it('ignores malformed or unsafe CI window overrides', () => {
    process.env.GITHUB_ACTIONS = 'true';
    process.env.CI = 'true';
    process.env.I_LEARN_CI_RATE_LIMIT_WINDOW_MS = '100';
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T00:00:00.000Z'));

    RateLimiter.check('invalid-ci-window', 1, 60_000);
    jest.advanceTimersByTime(1001);
    expect(() => RateLimiter.check('invalid-ci-window', 1, 60_000)).toThrow(HttpException);
  });

  it('isolates different keys and resets expired windows', () => {
    RateLimiter.check('user:one', 1, 60_000);
    expect(() => RateLimiter.check('user:two', 1, 60_000)).not.toThrow();
    expect(() => RateLimiter.check('user:one', 1, 60_000)).toThrow(HttpException);
    RateLimiter.reset();
    expect(() => RateLimiter.check('user:one', 1, 60_000)).not.toThrow();
  });
});

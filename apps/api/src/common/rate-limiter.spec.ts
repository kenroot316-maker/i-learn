import { HttpException, HttpStatus } from '@nestjs/common';
import { RateLimiter } from './rate-limiter';

describe('RateLimiter', () => {
  beforeEach(() => RateLimiter.reset());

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

  it('isolates different keys and resets expired windows', () => {
    RateLimiter.check('user:one', 1, 60_000);
    expect(() => RateLimiter.check('user:two', 1, 60_000)).not.toThrow();
    expect(() => RateLimiter.check('user:one', 1, 60_000)).toThrow(HttpException);
    RateLimiter.reset();
    expect(() => RateLimiter.check('user:one', 1, 60_000)).not.toThrow();
  });
});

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

  it('sweeps expired keys on a bounded cadence under high cardinality', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    try {
      for (let i = 0; i < 5_002; i += 1) {
        RateLimiter.check(`short-lived:${i}`, 1, 1);
      }
      jest.advanceTimersByTime(2);
      RateLimiter.check('short-lived:new-before-next-sweep', 1, 60_000);
      // The first key's window expired, but the scan is throttled until its
      // cadence elapses; after that, a new request triggers cleanup.
      expect(() => RateLimiter.check('short-lived:0', 1, 60_000)).toThrow(
        HttpException,
      );
      jest.advanceTimersByTime(30_001);
      RateLimiter.check('short-lived:trigger-sweep', 1, 60_000);
      expect(() => RateLimiter.check('short-lived:0', 1, 60_000)).not.toThrow();
    } finally {
      jest.useRealTimers();
    }
  });

  it('bounds memory when callers submit many unique keys', () => {
    for (let i = 0; i < 10_000; i += 1) {
      RateLimiter.check(`attacker-controlled:${i}`, 1, 60_000);
    }

    expect(() => RateLimiter.check('attacker-controlled:overflow', 1, 60_000)).toThrow(
      HttpException,
    );
    // Existing keys remain protected; capacity handling must not evict limits.
    expect(() => RateLimiter.check('attacker-controlled:0', 1, 60_000)).toThrow(
      HttpException,
    );
  });

  it('isolates different keys and resets expired windows', () => {
    RateLimiter.check('user:one', 1, 60_000);
    expect(() => RateLimiter.check('user:two', 1, 60_000)).not.toThrow();
    expect(() => RateLimiter.check('user:one', 1, 60_000)).toThrow(HttpException);
    RateLimiter.reset();
    expect(() => RateLimiter.check('user:one', 1, 60_000)).not.toThrow();
  });
});

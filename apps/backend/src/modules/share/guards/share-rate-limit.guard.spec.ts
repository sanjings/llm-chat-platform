import { ExecutionContext, HttpException } from '@nestjs/common';
import type { RedisService } from 'src/infrastructure/redis/redis.service';
import {
  SHARE_RATE_LIMIT_FALLBACK_MAX_ENTRIES,
  SHARE_RATE_LIMIT_KEY_PREFIX,
  SHARE_RATE_LIMIT_MAX,
  SHARE_RATE_LIMIT_MESSAGE,
  SHARE_RATE_LIMIT_WINDOW_MS,
  ShareRateLimitGuard
} from './share-rate-limit.guard';

const contextFor = (ip: string | undefined, remoteAddress = 'socket-ip') =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ ip, socket: { remoteAddress } })
    })
  }) as unknown as ExecutionContext;

const redisWithCounter = () => {
  const counts = new Map<string, number>();
  const client = {
    incr: jest.fn(async (key: string) => {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    }),
    expire: jest.fn(async () => 1)
  };
  const redisService = { getClient: jest.fn(() => client) } as unknown as RedisService;
  return { redisService, client, resetCounter: () => counts.clear() };
};

describe('ShareRateLimitGuard', () => {
  const fixedNow = Date.UTC(2026, 0, 2, 12, 0, 10);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(fixedNow);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('allows 30 requests per IP per minute and rejects the 31st with 429', async () => {
    const { redisService, client } = redisWithCounter();
    const guard = new ShareRateLimitGuard(redisService);
    const context = contextFor('203.0.113.7');

    for (let i = 0; i < SHARE_RATE_LIMIT_MAX; i += 1) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 429,
      message: SHARE_RATE_LIMIT_MESSAGE
    });
    expect(client.expire).toHaveBeenCalledTimes(1);
    const windowStart = Math.floor(fixedNow / SHARE_RATE_LIMIT_WINDOW_MS);
    expect(client.incr).toHaveBeenCalledWith(`${SHARE_RATE_LIMIT_KEY_PREFIX}203.0.113.7:${windowStart}`);
    expect(client.expire).toHaveBeenCalledWith(`${SHARE_RATE_LIMIT_KEY_PREFIX}203.0.113.7:${windowStart}`, 60);
  });

  it('resets the limit in the next fixed window and tracks IPs independently', async () => {
    const { redisService, client, resetCounter } = redisWithCounter();
    const guard = new ShareRateLimitGuard(redisService);
    const context = contextFor('203.0.113.7');

    for (let i = 0; i < SHARE_RATE_LIMIT_MAX; i += 1) {
      await guard.canActivate(context);
    }
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(HttpException);

    await expect(guard.canActivate(contextFor('203.0.113.8'))).resolves.toBe(true);

    resetCounter();
    jest.setSystemTime(fixedNow + SHARE_RATE_LIMIT_WINDOW_MS);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(client.incr).toHaveBeenLastCalledWith(
      `${SHARE_RATE_LIMIT_KEY_PREFIX}203.0.113.7:${Math.floor((fixedNow + SHARE_RATE_LIMIT_WINDOW_MS) / SHARE_RATE_LIMIT_WINDOW_MS)}`
    );
  });

  it('falls back to socket remote address or unknown when request.ip is missing', async () => {
    const { redisService, client } = redisWithCounter();
    const guard = new ShareRateLimitGuard(redisService);
    const windowStart = Math.floor(fixedNow / SHARE_RATE_LIMIT_WINDOW_MS);

    await guard.canActivate(contextFor(undefined, '198.51.100.9'));
    await guard.canActivate(contextFor('', ''));

    expect(client.incr).toHaveBeenNthCalledWith(1, `${SHARE_RATE_LIMIT_KEY_PREFIX}198.51.100.9:${windowStart}`);
    expect(client.incr).toHaveBeenNthCalledWith(2, `${SHARE_RATE_LIMIT_KEY_PREFIX}unknown:${windowStart}`);
  });

  it('uses a bounded in-memory fallback when Redis fails', async () => {
    const failingClient = {
      incr: jest.fn(async () => {
        throw new Error('redis down');
      }),
      expire: jest.fn()
    };
    const redisService = { getClient: jest.fn(() => failingClient) } as unknown as RedisService;
    const guard = new ShareRateLimitGuard(redisService);
    const context = contextFor('203.0.113.20');

    for (let i = 0; i < SHARE_RATE_LIMIT_MAX; i += 1) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 429,
      message: SHARE_RATE_LIMIT_MESSAGE
    });

    jest.setSystemTime(fixedNow + SHARE_RATE_LIMIT_WINDOW_MS);
    await expect(guard.canActivate(context)).resolves.toBe(true);

    const buckets = (guard as unknown as { fallbackBuckets: Map<string, unknown> }).fallbackBuckets;
    for (let i = 0; i < SHARE_RATE_LIMIT_FALLBACK_MAX_ENTRIES + 5; i += 1) {
      await guard.canActivate(contextFor(`10.0.0.${i}`));
    }
    expect(buckets.size).toBeLessThanOrEqual(SHARE_RATE_LIMIT_FALLBACK_MAX_ENTRIES);
  });
});

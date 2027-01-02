import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { RedisService } from 'src/infrastructure/redis/redis.service';

export const SHARE_RATE_LIMIT_MAX = 30;
export const SHARE_RATE_LIMIT_WINDOW_MS = 60_000;
export const SHARE_RATE_LIMIT_WINDOW_SECONDS = 60;
export const SHARE_RATE_LIMIT_FALLBACK_MAX_ENTRIES = 10_000;
export const SHARE_RATE_LIMIT_KEY_PREFIX = 'share:rate-limit:';
export const SHARE_RATE_LIMIT_MESSAGE = '请求过于频繁，请稍后再试';

type MemoryBucket = { count: number; expiresAt: number };

/** 公开分享接口按 IP 限流：每 IP 每分钟 30 次；Redis 异常降级为有界内存计数。 */
@Injectable()
export class ShareRateLimitGuard implements CanActivate {
  private readonly fallbackBuckets = new Map<string, MemoryBucket>();

  constructor(private readonly redisService: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const ip = this.clientIpOf(request);
    const now = Date.now();
    const windowStart = Math.floor(now / SHARE_RATE_LIMIT_WINDOW_MS);
    const exceeded = await this.countAndCheck(ip, windowStart, now);
    if (exceeded) {
      throw new HttpException(SHARE_RATE_LIMIT_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  private clientIpOf(request: Request | undefined): string {
    const raw = request?.ip || request?.socket?.remoteAddress || '';
    return typeof raw === 'string' && raw.trim() ? raw.trim() : 'unknown';
  }

  private async countAndCheck(ip: string, windowStart: number, now: number): Promise<boolean> {
    const key = `${SHARE_RATE_LIMIT_KEY_PREFIX}${ip}:${windowStart}`;
    try {
      const client = this.redisService.getClient();
      const count = await client.incr(key);
      if (count === 1) await client.expire(key, SHARE_RATE_LIMIT_WINDOW_SECONDS);
      return count > SHARE_RATE_LIMIT_MAX;
    } catch {
      return this.countInMemory(key, now);
    }
  }

  private countInMemory(key: string, now: number): boolean {
    const existing = this.fallbackBuckets.get(key);
    if (!existing) {
      if (this.fallbackBuckets.size >= SHARE_RATE_LIMIT_FALLBACK_MAX_ENTRIES) {
        this.pruneExpired(now);
        if (this.fallbackBuckets.size >= SHARE_RATE_LIMIT_FALLBACK_MAX_ENTRIES) {
          const oldest = this.fallbackBuckets.keys().next().value;
          if (oldest !== undefined) this.fallbackBuckets.delete(oldest);
        }
      }
      this.fallbackBuckets.set(key, { count: 1, expiresAt: now + SHARE_RATE_LIMIT_WINDOW_MS });
      return false;
    }
    const bucket = { ...existing, count: existing.count + 1 };
    this.fallbackBuckets.set(key, bucket);
    return bucket.count > SHARE_RATE_LIMIT_MAX;
  }

  private pruneExpired(now: number): void {
    for (const [key, bucket] of this.fallbackBuckets) {
      if (bucket.expiresAt <= now) this.fallbackBuckets.delete(key);
    }
  }
}

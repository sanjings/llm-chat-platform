import { HttpException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { IS_PUBLIC } from 'src/common/decorators/public.decorator';
import { HttpExceptionFilter } from 'src/common/filters/http-exception.filter';
import { TransformInterceptor } from 'src/common/interceptors/transform.interceptor';
import { ShareController } from './share.controller';
import { SharePublicController } from './share-public.controller';
import { ShareRateLimitGuard } from '../guards/share-rate-limit.guard';
import { SHARE_RATE_LIMIT_MESSAGE } from '../guards/share-rate-limit.guard';
import { ShareService, SHARE_NOT_FOUND_MESSAGE } from '../services/share.service';

const mockLogger = { setContext: jest.fn(), error: jest.fn() };

describe('ShareController authenticated routes', () => {
  const service = {
    getActiveShare: jest.fn(),
    createOrRefreshShare: jest.fn(),
    revokeShare: jest.fn()
  };
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ShareController],
      providers: [{ provide: ShareService, useValue: service }]
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    app.setGlobalPrefix('api');
    app.useGlobalInterceptors(new TransformInterceptor(new Reflector()));
    app.useGlobalFilters(new HttpExceptionFilter(mockLogger as never));
    app.use((req: { user?: { sub: string } }, _res: unknown, next: () => void) => {
      req.user = { sub: 'user-1' };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('delegates GET /api/session/:id/share to getActiveShare with the current user', async () => {
    service.getActiveShare.mockResolvedValue({ token: 'existing-token' });
    const res = await request(app.getHttpServer()).get('/api/session/session-1/share').expect(200);
    expect(res.body).toEqual({ code: 200, message: 'success', data: { token: 'existing-token' } });
    expect(service.getActiveShare).toHaveBeenCalledWith('session-1', 'user-1');
  });

  it('delegates POST /api/session/:id/share to createOrRefreshShare', async () => {
    service.createOrRefreshShare.mockResolvedValue({ token: 'new-token' });
    const res = await request(app.getHttpServer()).post('/api/session/session-1/share').expect(201);
    expect(res.body.data.token).toBe('new-token');
    expect(service.createOrRefreshShare).toHaveBeenCalledWith('session-1', 'user-1');
  });

  it('delegates DELETE /api/session/:id/share to revokeShare', async () => {
    service.revokeShare.mockResolvedValue({ revoked: true });
    const res = await request(app.getHttpServer()).delete('/api/session/session-1/share').expect(200);
    expect(res.body.data.revoked).toBe(true);
    expect(service.revokeShare).toHaveBeenCalledWith('session-1', 'user-1');
  });
});

describe('SharePublicController', () => {
  const getPublicShare = jest.fn();
  const canActivate = jest.fn(async () => true);
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SharePublicController],
      providers: [{ provide: ShareService, useValue: { getPublicShare } }]
    })
      .overrideGuard(ShareRateLimitGuard)
      .useValue({ canActivate })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    app.setGlobalPrefix('api');
    app.useGlobalInterceptors(new TransformInterceptor(new Reflector()));
    app.useGlobalFilters(new HttpExceptionFilter(mockLogger as never));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    getPublicShare.mockReset();
    canActivate.mockReset();
    canActivate.mockResolvedValue(true);
  });

  it('is marked @Public() and returns strict headers plus the title/createdAt/messages body', async () => {
    const payload = {
      title: '分享标题',
      createdAt: '2026-01-02T00:00:00.000Z',
      messages: [
        {
          role: 'user' as const,
          content: '内容',
          reasoning: null,
          modelId: null,
          createTime: '2026-01-02T00:00:00.000Z'
        }
      ]
    };
    getPublicShare.mockResolvedValue(payload);
    const token = 'a'.repeat(32);

    const res = await request(app.getHttpServer()).get(`/api/share/${token}`).expect(200);

    expect(Reflect.getMetadata(IS_PUBLIC, SharePublicController)).toBe(true);
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body).toEqual({ code: 200, message: 'success', data: payload });
    expect(Object.keys(res.body.data).sort()).toEqual(['createdAt', 'messages', 'title']);
    expect(getPublicShare).toHaveBeenCalledWith(token);
    expect(canActivate).toHaveBeenCalledTimes(1);
  });

  it('returns the unified 404 message in the response envelope for missing/revoked tokens', async () => {
    getPublicShare.mockRejectedValue(new NotFoundException(SHARE_NOT_FOUND_MESSAGE));

    const res = await request(app.getHttpServer())
      .get(`/api/share/${'b'.repeat(32)}`)
      .expect(200);

    expect(res.body).toEqual({ code: 404, message: SHARE_NOT_FOUND_MESSAGE, data: null });
  });

  it('returns a 429 envelope when the rate limit guard rejects', async () => {
    canActivate.mockRejectedValue(new HttpException(SHARE_RATE_LIMIT_MESSAGE, 429));

    const res = await request(app.getHttpServer())
      .get(`/api/share/${'c'.repeat(32)}`)
      .expect(200);

    expect(res.body).toEqual({ code: 429, message: SHARE_RATE_LIMIT_MESSAGE, data: null });
    expect(getPublicShare).not.toHaveBeenCalled();
  });
});

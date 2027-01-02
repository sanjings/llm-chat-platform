import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ActiveStreamRegistry } from 'src/modules/chat/utils/active-stream-registry';
import { ShareService, SHARE_NOT_FOUND_MESSAGE, SHARE_TOKEN_PATTERN } from './share.service';
import { SHARE_SNAPSHOT_MAX_BYTES, SHARE_SNAPSHOT_MAX_MESSAGES } from '../utils/share-snapshot';

const ownedSession = { id: 'session-1', title: '待分享的会话', userId: 'user-1' };

const createService = () => {
  const prisma = {
    session: { findUnique: jest.fn().mockResolvedValue(ownedSession) },
    message: { findMany: jest.fn().mockResolvedValue([]) },
    sessionShare: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'share-new', ...data })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'share-active', ...data })),
      updateMany: jest.fn()
    }
  };
  const activeStreams = new ActiveStreamRegistry();
  const service = new ShareService(prisma as never, activeStreams);
  return { service, prisma, activeStreams };
};

const messageRows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    role: index % 2 === 0 ? 'USER' : 'ASSISTANT',
    content:
      index === 0
        ? '<<<FILE name="secret.log" size="9" lines="1">>>\nraw secret\n<<<END FILE>>> 请分析'
        : `消息 ${index + 1}`,
    reasoning: index % 2 === 1 ? '思考内容' : null,
    modelId: index % 2 === 1 ? 'qwen3.8-flash' : null,
    createTime: new Date('2026-01-02T00:00:00.000Z')
  }));

describe('ShareService authenticated share management', () => {
  it('returns the active share only for the owning user', async () => {
    const { service, prisma } = createService();
    prisma.sessionShare.findFirst.mockResolvedValue({ id: 'share-1', token: 'tok' });

    await expect(service.getActiveShare('session-1', 'user-1')).resolves.toEqual({ id: 'share-1', token: 'tok' });
    expect(prisma.sessionShare.findFirst).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', userId: 'user-1', revokedAt: null },
      orderBy: { createTime: 'desc' },
      select: expect.objectContaining({ token: true, title: true })
    });

    prisma.session.findUnique.mockResolvedValueOnce(null);
    await expect(service.getActiveShare('missing', 'user-1')).rejects.toBeInstanceOf(BadRequestException);

    prisma.session.findUnique.mockResolvedValueOnce({ ...ownedSession, userId: 'user-2' });
    await expect(service.getActiveShare('session-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates a share with a 32-char token and sanitized whitelisted snapshot', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue(messageRows(2));
    prisma.sessionShare.findFirst.mockResolvedValue(null);

    const created = await service.createOrRefreshShare('session-1', 'user-1');

    expect(prisma.message.findMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: { id: 'asc' },
      select: { role: true, content: true, reasoning: true, modelId: true, createTime: true }
    });
    const data = prisma.sessionShare.create.mock.calls[0][0].data as {
      token: string;
      sessionId: string;
      userId: string;
      title: string;
      snapshotJson: string;
    };
    expect(data.token).toMatch(SHARE_TOKEN_PATTERN);
    expect(data.token).toHaveLength(32);
    expect(data.sessionId).toBe('session-1');
    expect(data.userId).toBe('user-1');
    expect(data.title).toBe('待分享的会话');
    expect(data.snapshotJson).not.toContain('raw secret');
    expect(data.snapshotJson).not.toContain('<<<FILE');
    expect(data.snapshotJson).toContain('[文件：secret.log]');
    expect(created.token).toBe(data.token);
  });

  it('refreshes an existing active share in place without changing its token', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue(messageRows(2));
    prisma.sessionShare.findFirst.mockResolvedValue({ id: 'share-active' });

    await service.createOrRefreshShare('session-1', 'user-1');

    expect(prisma.sessionShare.create).not.toHaveBeenCalled();
    expect(prisma.sessionShare.update).toHaveBeenCalledWith({
      where: { id: 'share-active' },
      data: expect.objectContaining({ title: '待分享的会话', snapshotJson: expect.any(String) }),
      select: expect.objectContaining({ token: true })
    });
    const updateData = prisma.sessionShare.update.mock.calls[0][0].data as Record<string, unknown>;
    expect(updateData).not.toHaveProperty('token');
  });

  it('issues a brand-new token after revoking and recreating a share', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue(messageRows(2));
    prisma.sessionShare.findFirst.mockResolvedValue(null);

    const first = await service.createOrRefreshShare('session-1', 'user-1');
    const second = await service.createOrRefreshShare('session-1', 'user-1');

    const token1 = prisma.sessionShare.create.mock.calls[0][0].data.token as string;
    const token2 = prisma.sessionShare.create.mock.calls[1][0].data.token as string;
    expect(token1).toHaveLength(32);
    expect(token2).toHaveLength(32);
    expect(token1).not.toBe(token2);
    expect(first.token).toBe(token1);
    expect(second.token).toBe(token2);
  });

  it('rejects empty sessions, active streams, oversized sessions, and cross-user access', async () => {
    const { service, prisma, activeStreams } = createService();

    prisma.message.findMany.mockResolvedValueOnce([]);
    await expect(service.createOrRefreshShare('session-1', 'user-1')).rejects.toThrow('空会话');

    prisma.message.findMany.mockResolvedValueOnce(
      Array.from({ length: 1 }, () => ({
        role: 'SYSTEM',
        content: '仅系统消息',
        reasoning: null,
        modelId: null,
        createTime: new Date()
      }))
    );
    await expect(service.createOrRefreshShare('session-1', 'user-1')).rejects.toThrow('空会话');

    activeStreams.set('session-1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });
    await expect(service.createOrRefreshShare('session-1', 'user-1')).rejects.toBeInstanceOf(ConflictException);
    activeStreams.clear();

    prisma.message.findMany.mockResolvedValueOnce(messageRows(SHARE_SNAPSHOT_MAX_MESSAGES + 1));
    await expect(service.createOrRefreshShare('session-1', 'user-1')).rejects.toThrow('500');

    prisma.message.findMany.mockResolvedValueOnce([
      {
        role: 'USER',
        content: 'a'.repeat(SHARE_SNAPSHOT_MAX_BYTES + 100),
        reasoning: null,
        modelId: null,
        createTime: new Date()
      }
    ]);
    await expect(service.createOrRefreshShare('session-1', 'user-1')).rejects.toThrow('过大');

    prisma.session.findUnique.mockResolvedValueOnce({ ...ownedSession, userId: 'user-2' });
    await expect(service.createOrRefreshShare('session-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.sessionShare.create).not.toHaveBeenCalled();
  });

  it('revokes active shares for the owner and reports whether anything was revoked', async () => {
    const { service, prisma } = createService();
    prisma.sessionShare.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.revokeShare('session-1', 'user-1')).resolves.toEqual({ revoked: true });
    expect(prisma.sessionShare.updateMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) }
    });

    prisma.sessionShare.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.revokeShare('session-1', 'user-1')).resolves.toEqual({ revoked: false });

    prisma.session.findUnique.mockResolvedValueOnce({ ...ownedSession, userId: 'user-2' });
    await expect(service.revokeShare('session-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ShareService public read', () => {
  const validToken = 'A'.repeat(32);
  const validShare = {
    id: 'share-1',
    title: '公开标题',
    createTime: new Date('2026-01-02T01:02:03.000Z'),
    revokedAt: null,
    session: { id: 'session-1' },
    snapshotJson: JSON.stringify({
      version: 1,
      messages: [
        {
          role: 'user',
          content: '你好',
          reasoning: null,
          modelId: null,
          createTime: '2026-01-02T01:00:00.000Z'
        }
      ]
    })
  };

  it('returns strictly title, createdAt and whitelisted messages for an active token', async () => {
    const { service, prisma } = createService();
    prisma.sessionShare.findUnique.mockResolvedValue(validShare);

    const result = await service.getPublicShare(validToken);

    expect(prisma.sessionShare.findUnique).toHaveBeenCalledWith({
      where: { token: validToken },
      include: { session: { select: { id: true } } }
    });
    expect(Object.keys(result).sort()).toEqual(['createdAt', 'messages', 'title']);
    expect(result).toEqual({
      title: '公开标题',
      createdAt: '2026-01-02T01:02:03.000Z',
      messages: [
        {
          role: 'user',
          content: '你好',
          reasoning: null,
          modelId: null,
          createTime: '2026-01-02T01:00:00.000Z'
        }
      ]
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('userId');
    expect(serialized).not.toContain('phone');
    expect(serialized).not.toContain('systemPrompt');
    expect(serialized).not.toContain('promptTokens');
  });

  it('returns the identical 404 message for malformed tokens without querying the database', async () => {
    const { service, prisma } = createService();

    for (const badToken of ['', 'short', 'a'.repeat(65), 'bad$token', 'has space here 1234567890']) {
      const error = await service.getPublicShare(badToken).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe(SHARE_NOT_FOUND_MESSAGE);
    }
    expect(prisma.sessionShare.findUnique).not.toHaveBeenCalled();
  });

  it('returns the identical 404 message when missing, revoked, or the original session is gone', async () => {
    const { service, prisma } = createService();
    const cases = [
      null,
      { ...validShare, revokedAt: new Date('2026-01-02T02:00:00.000Z') },
      { ...validShare, session: null }
    ];

    for (const row of cases) {
      prisma.sessionShare.findUnique.mockResolvedValueOnce(row);
      const error = await service.getPublicShare(validToken).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe(SHARE_NOT_FOUND_MESSAGE);
    }
  });

  it('returns the identical 404 message for a corrupted or oversized stored snapshot', async () => {
    const { service, prisma } = createService();
    for (const snapshotJson of ['not-json', 'a'.repeat(SHARE_SNAPSHOT_MAX_BYTES + 1)]) {
      prisma.sessionShare.findUnique.mockResolvedValueOnce({ ...validShare, snapshotJson });
      const error = await service.getPublicShare(validToken).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe(SHARE_NOT_FOUND_MESSAGE);
    }
  });
});

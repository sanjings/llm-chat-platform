import crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { PrismaService } from 'src/infrastructure/database/prisma.service';
import { Role } from 'src/constants/role.const';
import { ActiveStreamRegistry } from 'src/modules/chat/utils/active-stream-registry';
import {
  SHARE_SNAPSHOT_MAX_BYTES,
  SHARE_SNAPSHOT_MAX_MESSAGES,
  SHARE_TITLE_MAX_LENGTH,
  parseShareSnapshot,
  serializeShareSnapshot,
  toShareSnapshotMessages,
  type ShareSnapshotMessage
} from '../utils/share-snapshot';

export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;
export const SHARE_TOKEN_BYTES = 24;
export const SHARE_NOT_FOUND_MESSAGE = '分享链接不存在或已被作者撤销';

const SHARE_ITEM_SELECT = {
  id: true,
  token: true,
  sessionId: true,
  title: true,
  createTime: true,
  updateTime: true
} as const;

@Injectable()
export class ShareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activeStreams: ActiveStreamRegistry
  ) {}

  /** 24 字节随机数转 base64url，固定 32 字符不可枚举令牌。 */
  private generateToken(): string {
    return crypto.randomBytes(SHARE_TOKEN_BYTES).toString('base64url');
  }

  private async assertSessionOwner(sessionId: string, userId: string): Promise<{ id: string; title: string }> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true, title: true, userId: true }
    });
    if (!session) throw new BadRequestException('会话不存在');
    if (session.userId !== userId) throw new ForbiddenException('无权操作该会话');
    return session;
  }

  async getActiveShare(sessionId: string, userId: string) {
    await this.assertSessionOwner(sessionId, userId);
    return this.prisma.sessionShare.findFirst({
      where: { sessionId, userId, revokedAt: null },
      orderBy: { createTime: 'desc' },
      select: SHARE_ITEM_SELECT
    });
  }

  async createOrRefreshShare(sessionId: string, userId: string) {
    const session = await this.assertSessionOwner(sessionId, userId);
    if (this.activeStreams.has(sessionId)) {
      throw new ConflictException('当前会话正在生成回复，请先停止或等待完成');
    }
    const rows = await this.prisma.message.findMany({
      where: { sessionId, role: { in: [Role.USER, Role.ASSISTANT] } },
      orderBy: { id: 'asc' },
      select: { role: true, content: true, reasoning: true, modelId: true, createTime: true }
    });
    if (!rows.length) throw new BadRequestException('空会话无法生成分享链接');
    const messages = toShareSnapshotMessages(rows);
    if (!messages.length) throw new BadRequestException('空会话无法生成分享链接');
    if (messages.length > SHARE_SNAPSHOT_MAX_MESSAGES) {
      throw new BadRequestException(`会话消息超过 ${SHARE_SNAPSHOT_MAX_MESSAGES} 条，暂不支持生成分享快照`);
    }
    const snapshotJson = serializeShareSnapshot(messages);
    if (Buffer.byteLength(snapshotJson, 'utf8') > SHARE_SNAPSHOT_MAX_BYTES) {
      throw new BadRequestException('会话内容过大，暂不支持生成分享快照');
    }
    const title = session.title.trim().slice(0, SHARE_TITLE_MAX_LENGTH) || '新对话';

    const active = await this.prisma.sessionShare.findFirst({
      where: { sessionId, userId, revokedAt: null },
      orderBy: { createTime: 'desc' },
      select: { id: true }
    });
    if (active) {
      // 原地刷新快照，保留原有 token
      return this.prisma.sessionShare.update({
        where: { id: active.id },
        data: { title, snapshotJson },
        select: SHARE_ITEM_SELECT
      });
    }
    // 首次创建或撤销后重建：生成全新高熵 token，旧 token 永不复活
    return this.prisma.sessionShare.create({
      data: {
        token: this.generateToken(),
        sessionId,
        userId,
        title,
        snapshotJson
      },
      select: SHARE_ITEM_SELECT
    });
  }

  async revokeShare(sessionId: string, userId: string) {
    await this.assertSessionOwner(sessionId, userId);
    const result = await this.prisma.sessionShare.updateMany({
      where: { sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    return { revoked: result.count > 0 };
  }

  async getPublicShare(token: string): Promise<{ title: string; createdAt: string; messages: ShareSnapshotMessage[] }> {
    if (typeof token !== 'string' || !SHARE_TOKEN_PATTERN.test(token)) {
      throw new NotFoundException(SHARE_NOT_FOUND_MESSAGE);
    }
    const share = await this.prisma.sessionShare.findUnique({
      where: { token },
      include: { session: { select: { id: true } } }
    });
    if (!share || share.revokedAt || !share.session) {
      throw new NotFoundException(SHARE_NOT_FOUND_MESSAGE);
    }
    const messages = parseShareSnapshot(share.snapshotJson);
    if (!messages) throw new NotFoundException(SHARE_NOT_FOUND_MESSAGE);
    return {
      title: share.title,
      createdAt: share.createTime.toISOString(),
      messages
    };
  }
}

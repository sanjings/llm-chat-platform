import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/infrastructure/database/prisma.service';
import { roleToLowerCase } from 'src/utils/role.utils';
import { resolveOffsetPagination } from 'src/common/pagination/offset-pagination.util';
import {
  decodeMessageCursor,
  encodeMessageCursor,
  resolveMessagePageSize
} from 'src/common/pagination/message-cursor.util';
import { sessionSearchWhere } from '../utils/session-search';
import { deriveSessionTitle } from '../utils/session-title';
import { ActiveStreamRegistry } from 'src/modules/chat/utils/active-stream-registry';
import { missingKeyReason, platformApiKeyFor, resolveSelectableCatalog } from 'src/modules/chat/utils/model-catalog';

export const SESSION_SYSTEM_PROMPT_MAX_LENGTH = 2000;
export const SESSION_SUMMARY_MAX_LENGTH = 4000;

const SESSION_ITEM_SELECT = {
  id: true,
  title: true,
  llmModelId: true,
  pinnedAt: true,
  systemPrompt: true,
  contextSummary: true,
  summaryUpToMessageId: true,
  groupId: true,
  createTime: true,
  updateTime: true
} as const;

@Injectable()
export class SessionService {
  constructor(
    private prisma: PrismaService,
    private readonly activeStreams: ActiveStreamRegistry
  ) {}

  async getList(userId: string, pageNo?: number, pageSize?: number, keyword?: string) {
    const { skip, take, pageNo: p, pageSize: s } = resolveOffsetPagination(pageNo, pageSize);
    const where = sessionSearchWhere(userId, keyword);
    const [list, total] = await Promise.all([
      this.prisma.session.findMany({
        where,
        // MySQL 中 DESC 排序会将非 NULL 的 pinnedAt 排在 NULL 之前；同组内按置顶时间倒序，非置顶项按创建时间倒序，id 兜底保证分页确定性。
        orderBy: [{ pinnedAt: 'desc' }, { createTime: 'desc' }, { id: 'desc' }],
        skip,
        take,
        select: SESSION_ITEM_SELECT
      }),
      this.prisma.session.count({ where })
    ]);
    return { list, total, pageNo: p, pageSize: s };
  }

  async findOne(id: string, userId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      select: {
        ...SESSION_ITEM_SELECT,
        userId: true
      }
    });
    if (!session) throw new BadRequestException('会话不存在');
    if (session.userId !== userId) throw new ForbiddenException('无权访问该会话');
    return session;
  }

  /**
   * 按时间倒序取「最新一页」，返回列表为时间正序（适合气泡展示）。
   * cursor 表示上一页中**最旧一条**消息，用于继续向更早翻页。
   */
  async listMessages(sessionId: string, userId: string, cursorRaw?: string, pageSize?: number) {
    await this.assertSessionOwner(sessionId, userId);
    const take = resolveMessagePageSize(pageSize);
    const decoded = decodeMessageCursor(cursorRaw);

    const where = {
      sessionId,
      ...(decoded && {
        OR: [
          { createTime: { lt: new Date(decoded.t) } },
          { AND: [{ createTime: new Date(decoded.t) }, { id: { lt: decoded.id } }] }
        ]
      })
    };

    const rows = await this.prisma.message.findMany({
      where,
      orderBy: [{ createTime: 'desc' }, { id: 'desc' }],
      take: take + 1
    });

    const hasMore = rows.length > take;
    const slice = hasMore ? rows.slice(0, take) : rows;
    const chronological = slice.reverse().map((msg) => ({
      ...msg,
      role: roleToLowerCase(msg.role)
    }));

    const oldest = chronological[0];
    const nextCursor =
      hasMore && oldest
        ? encodeMessageCursor({
            id: oldest.id,
            t: oldest.createTime.toISOString()
          })
        : null;

    return {
      list: chronological,
      nextCursor,
      hasMore: Boolean(nextCursor),
      pageSize: take
    };
  }

  async createSession(userId: string, firstMsg?: string, llmModelId?: string, systemPrompt?: string) {
    const title = deriveSessionTitle(firstMsg);
    const mid = llmModelId?.trim();
    const sp = systemPrompt?.trim();
    if (sp && sp.length > SESSION_SYSTEM_PROMPT_MAX_LENGTH) {
      throw new BadRequestException(`系统提示词不能超过 ${SESSION_SYSTEM_PROMPT_MAX_LENGTH} 字`);
    }
    return this.prisma.session.create({
      data: {
        title,
        userId,
        ...(mid ? { llmModelId: mid } : {}),
        ...(sp ? { systemPrompt: sp } : {})
      }
    });
  }

  /** 流式对话前解析会话是否属于当前用户及其模型绑定、系统提示词与上下文摘要 */
  async findSessionForChat(
    userId: string,
    sessionId: string
  ): Promise<{
    llmModelId: string | null;
    systemPrompt: string | null;
    contextSummary: string | null;
    summaryUpToMessageId: number | null;
  } | null> {
    const row = await this.prisma.session.findFirst({
      where: { id: sessionId, userId },
      select: {
        llmModelId: true,
        systemPrompt: true,
        contextSummary: true,
        summaryUpToMessageId: true
      }
    });
    return row
      ? {
          llmModelId: row.llmModelId,
          systemPrompt: row.systemPrompt,
          contextSummary: row.contextSummary,
          summaryUpToMessageId: row.summaryUpToMessageId
        }
      : null;
  }

  /**
   * 编辑或清除会话上下文摘要：
   * - 传空串或 null 时同时清空摘要与锚点；
   * - 无摘要锚点（summaryUpToMessageId 为空）时禁止写入非空摘要；
   * - 流式生成中拒绝编辑。
   */
  async updateSummary(id: string, userId: string, contextSummary: string | null | undefined) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      select: { id: true, userId: true, summaryUpToMessageId: true }
    });
    if (!session) throw new BadRequestException('会话不存在');
    if (session.userId !== userId) throw new ForbiddenException('无权操作该会话');
    if (this.activeStreams.has(id)) {
      throw new ConflictException('当前会话正在生成回复，暂不可编辑摘要');
    }
    const trimmed = contextSummary?.trim() || null;
    if (trimmed && Array.from(trimmed).length > SESSION_SUMMARY_MAX_LENGTH) {
      throw new BadRequestException(`摘要不能超过 ${SESSION_SUMMARY_MAX_LENGTH} 字`);
    }
    if (trimmed && session.summaryUpToMessageId == null) {
      throw new BadRequestException('会话尚无压缩摘要锚点，请先压缩早期对话');
    }
    return this.prisma.session.update({
      where: { id },
      data: trimmed ? { contextSummary: trimmed } : { contextSummary: null, summaryUpToMessageId: null },
      select: SESSION_ITEM_SELECT
    });
  }

  /** 更新会话系统提示词；传 null 或空字符串表示清除。 */
  async updateSystemPrompt(id: string, userId: string, systemPrompt: string | null) {
    await this.assertSessionOwner(id, userId);
    const sp = systemPrompt?.trim() || null;
    if (sp && sp.length > SESSION_SYSTEM_PROMPT_MAX_LENGTH) {
      throw new BadRequestException(`系统提示词不能超过 ${SESSION_SYSTEM_PROMPT_MAX_LENGTH} 字`);
    }
    return this.prisma.session.update({
      where: { id },
      data: { systemPrompt: sp },
      select: SESSION_ITEM_SELECT
    });
  }

  /** 旧数据或首条流式前：仅在尚未绑定时写入模型 */
  async setSessionLlmModelIdIfNull(sessionId: string, userId: string, llmModelId: string) {
    await this.assertSessionOwner(sessionId, userId);
    const v = llmModelId.trim();
    if (!v) return;
    await this.prisma.session.updateMany({
      where: { id: sessionId, userId, llmModelId: null },
      data: { llmModelId: v }
    });
  }

  /** 上游流打开成功后回写当前会话使用的模型。 */
  async setSessionLlmModelId(sessionId: string, userId: string, llmModelId: string) {
    await this.assertSessionOwner(sessionId, userId);
    const v = llmModelId.trim();
    if (!v) return;
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { llmModelId: v },
      select: SESSION_ITEM_SELECT
    });
  }

  /**
   * 显式切换会话当前绑定模型，仅对后续新消息、编辑重发或重新生成生效，不改历史消息。
   * 流式进行中拒绝切换；目标模型须在当前部署目录中且当前用户可用（平台密钥或用户密钥）。
   */
  async updateModel(id: string, userId: string, modelId: string) {
    await this.assertSessionOwner(id, userId);
    if (this.activeStreams.has(id)) {
      throw new ConflictException('当前会话正在生成回复，暂不可切换模型');
    }
    const trimmed = modelId?.trim();
    if (!trimmed) throw new BadRequestException('模型不能为空');

    const matched = resolveSelectableCatalog().find((item) => item.id.toLowerCase() === trimmed.toLowerCase());
    if (!matched) throw new BadRequestException('模型不可用');

    const keys = await this.prisma.userProviderKey.findMany({
      where: { userId },
      select: { provider: true }
    });
    const available =
      Boolean(platformApiKeyFor(matched.provider)) || keys.some((row) => row.provider === matched.provider);
    if (!available) throw new BadRequestException(missingKeyReason(matched.provider));

    return this.prisma.session.update({
      where: { id },
      data: { llmModelId: matched.id },
      select: SESSION_ITEM_SELECT
    });
  }

  async updateTitle(id: string, userId: string, title: string) {
    await this.assertSessionOwner(id, userId);
    return this.prisma.session.update({
      where: { id },
      data: { title: title.trim().slice(0, 40) || '新对话' },
      select: SESSION_ITEM_SELECT
    });
  }

  /** 置顶或取消置顶当前用户的会话；已置顶时重复置顶保持原置顶时间。 */
  async updatePin(id: string, userId: string, pinned: boolean) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      select: { id: true, userId: true, pinnedAt: true }
    });
    if (!session) throw new BadRequestException('会话不存在');
    if (session.userId !== userId) throw new ForbiddenException('无权操作该会话');

    return this.prisma.session.update({
      where: { id },
      data: { pinnedAt: pinned ? (session.pinnedAt ?? new Date()) : null },
      select: SESSION_ITEM_SELECT
    });
  }

  async delete(id: string, userId: string) {
    await this.assertSessionOwner(id, userId);
    return this.prisma.session.delete({ where: { id } });
  }

  /**
   * 批量删除当前用户的会话。
   * 严格校验归属权：若传入列表包含任意他人会话，直接抛出 403 且不删除任何记录；
   * 仅删除并统计实际存在且归属当前用户的会话（已不存在的 ID 幂等跳过，不计入 deletedCount）。
   */
  async batchDelete(ids: string[], userId: string) {
    const uniqueIds = [...new Set(ids.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))];
    if (!uniqueIds.length) {
      throw new BadRequestException('请至少选择一个会话');
    }

    const found = await this.prisma.session.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, userId: true }
    });
    if (found.some((row) => row.userId !== userId)) {
      throw new ForbiddenException('包含无权操作的会话');
    }

    const ownedIds = found.map((row) => row.id);
    if (!ownedIds.length) {
      return { deletedIds: [], deletedCount: 0 };
    }

    const result = await this.prisma.session.deleteMany({
      where: { id: { in: ownedIds }, userId }
    });
    return {
      deletedIds: ownedIds,
      deletedCount: result.count
    };
  }

  async existSession(sessionId: string, userId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true }
    });
    return Boolean(session && session.userId === userId);
  }

  // ---------- 会话分组 ----------

  async listGroups(userId: string) {
    return this.prisma.sessionGroup.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { createTime: 'asc' }],
      select: {
        id: true,
        userId: true,
        name: true,
        color: true,
        sortOrder: true,
        createTime: true,
        updateTime: true
      }
    });
  }

  async createGroup(userId: string, name: string, color: string) {
    const trimmed = (name || '').trim();
    if (!trimmed) throw new BadRequestException('分组名称不能为空');
    if (trimmed.length > 20) throw new BadRequestException('分组名称不能超过 20 字');

    const existing = await this.prisma.sessionGroup.findFirst({
      where: { userId, name: trimmed },
      select: { id: true }
    });
    if (existing) throw new BadRequestException('已有同名分组');

    const max = await this.prisma.sessionGroup.aggregate({
      where: { userId },
      _max: { sortOrder: true }
    });
    const sortOrder = (max._max.sortOrder ?? -1) + 1;

    try {
      return await this.prisma.sessionGroup.create({
        data: {
          userId,
          name: trimmed,
          color,
          sortOrder
        }
      });
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
        throw new BadRequestException('已有同名分组');
      }
      throw err;
    }
  }

  async updateGroup(id: string, userId: string, name?: string, color?: string) {
    const group = await this.prisma.sessionGroup.findUnique({
      where: { id },
      select: { id: true, userId: true }
    });
    if (!group) throw new BadRequestException('分组不存在');
    if (group.userId !== userId) throw new ForbiddenException('无权操作该分组');

    const data: { name?: string; color?: string } = {};
    if (name !== undefined) {
      const trimmed = (name || '').trim();
      if (!trimmed) throw new BadRequestException('分组名称不能为空');
      if (trimmed.length > 20) throw new BadRequestException('分组名称不能超过 20 字');
      const dup = await this.prisma.sessionGroup.findFirst({
        where: { userId, name: trimmed, NOT: { id } },
        select: { id: true }
      });
      if (dup) throw new BadRequestException('已有同名分组');
      data.name = trimmed;
    }
    if (color !== undefined) data.color = color;

    try {
      return await this.prisma.sessionGroup.update({
        where: { id },
        data
      });
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
        throw new BadRequestException('已有同名分组');
      }
      throw err;
    }
  }

  async deleteGroup(id: string, userId: string) {
    const group = await this.prisma.sessionGroup.findUnique({
      where: { id },
      select: { id: true, userId: true }
    });
    if (!group) throw new BadRequestException('分组不存在');
    if (group.userId !== userId) throw new ForbiddenException('无权操作该分组');

    return this.prisma.$transaction(async (tx) => {
      // 解散会话：将组内会话 groupId 置空（SetNull 兜底）
      await tx.session.updateMany({
        where: { groupId: id, userId },
        data: { groupId: null }
      });
      return tx.sessionGroup.delete({ where: { id } });
    });
  }

  async moveSessionToGroup(sessionId: string, userId: string, groupId: string | null) {
    await this.assertSessionOwner(sessionId, userId);
    if (groupId) {
      const group = await this.prisma.sessionGroup.findUnique({
        where: { id: groupId },
        select: { id: true, userId: true }
      });
      if (!group) throw new BadRequestException('分组不存在');
      if (group.userId !== userId) throw new ForbiddenException('无权操作该分组');
    }
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { groupId: groupId || null },
      select: SESSION_ITEM_SELECT
    });
  }

  private async assertSessionOwner(sessionId: string, userId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true }
    });
    if (!session) throw new BadRequestException('会话不存在');
    if (session.userId !== userId) throw new ForbiddenException('无权操作该会话');
  }
}

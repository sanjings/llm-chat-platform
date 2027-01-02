import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/infrastructure/database/prisma.service';
import {
  PROMPT_PRESET_CONTENT_MAX_LENGTH,
  PROMPT_PRESET_LIMIT,
  PROMPT_PRESET_NAME_MAX_LENGTH
} from '../dtos/prompt-preset.dto';

const PROMPT_PRESET_SELECT = {
  id: true,
  name: true,
  content: true,
  sortOrder: true,
  createTime: true,
  updateTime: true
} as const;

const DUPLICATE_NAME_MESSAGE = '已有同名预设，请更换名称';
const LIMIT_MESSAGE = '个人预设已达 20 条上限，请先删除旧预设后再新建';

const charLength = (value: string) => [...value].length;

const isUniqueConstraintError = (error: unknown) =>
  Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002');

@Injectable()
export class PromptPresetService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    return this.prisma.userPromptPreset.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { createTime: 'asc' }],
      select: PROMPT_PRESET_SELECT
    });
  }

  async create(userId: string, name: string, content: string) {
    const trimmedName = this.validateName(name);
    const trimmedContent = this.validateContent(content);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 锁住当前用户行，串行化同一用户的并发新建，避免同时绕过 20 条上限。
        await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
        const count = await tx.userPromptPreset.count({ where: { userId } });
        if (count >= PROMPT_PRESET_LIMIT) {
          throw new BadRequestException(LIMIT_MESSAGE);
        }
        const max = await tx.userPromptPreset.aggregate({
          where: { userId },
          _max: { sortOrder: true }
        });
        const sortOrder = (max._max.sortOrder ?? -1) + 1;
        return tx.userPromptPreset.create({
          data: { userId, name: trimmedName, content: trimmedContent, sortOrder },
          select: PROMPT_PRESET_SELECT
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new BadRequestException(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }
  }

  async update(id: string, userId: string, name?: string, content?: string) {
    await this.assertOwner(id, userId);
    const data: { name?: string; content?: string } = {};
    if (name !== undefined) data.name = this.validateName(name);
    if (content !== undefined) data.content = this.validateContent(content);

    try {
      return await this.prisma.userPromptPreset.update({
        where: { id },
        data,
        select: PROMPT_PRESET_SELECT
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new BadRequestException(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }
  }

  async delete(id: string, userId: string) {
    await this.assertOwner(id, userId);
    return this.prisma.userPromptPreset.delete({
      where: { id },
      select: PROMPT_PRESET_SELECT
    });
  }

  private validateName(raw: string) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) throw new BadRequestException('请输入预设名称');
    if (charLength(trimmed) > PROMPT_PRESET_NAME_MAX_LENGTH) {
      throw new BadRequestException('预设名称不能超过 20 字');
    }
    return trimmed;
  }

  private validateContent(raw: string) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) throw new BadRequestException('提示词正文不能为空');
    if (charLength(trimmed) > PROMPT_PRESET_CONTENT_MAX_LENGTH) {
      throw new BadRequestException('超出 2,000 字上限，请精简后保存');
    }
    return trimmed;
  }

  private async assertOwner(id: string, userId: string) {
    const preset = await this.prisma.userPromptPreset.findUnique({
      where: { id },
      select: { id: true, userId: true }
    });
    if (!preset) throw new BadRequestException('预设不存在');
    if (preset.userId !== userId) throw new ForbiddenException('无权操作该预设');
  }
}

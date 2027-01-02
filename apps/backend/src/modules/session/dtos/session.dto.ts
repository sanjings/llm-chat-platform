import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { PageQueryDto } from 'src/common/pagination/page-query.dto';
import { SESSION_SEARCH_MAX_LENGTH } from '../utils/session-search';

export const BATCH_DELETE_MAX_SIZE = 100;

export class SessionDto {
  @ApiPropertyOptional()
  @IsNotEmpty()
  @IsString()
  id: string;

  @ApiPropertyOptional({ maxLength: 40 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(40)
  title: string;
}

export class SessionListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description: '按会话标题或消息正文匹配的关键词，仅搜索当前登录用户的会话',
    maxLength: SESSION_SEARCH_MAX_LENGTH
  })
  @IsOptional()
  @IsString()
  @MaxLength(SESSION_SEARCH_MAX_LENGTH)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  q?: string;
}

export class PinSessionDto {
  @ApiProperty({ description: 'true 为置顶，false 为取消置顶' })
  @IsBoolean({ message: 'pinned 必须为布尔值' })
  pinned: boolean;
}

export class UpdateSessionSystemPromptDto {
  @ApiProperty({ description: '会话 ID' })
  @IsNotEmpty()
  @IsString()
  id: string;

  @ApiPropertyOptional({ nullable: true, description: '系统提示词，传空或 null 清除，上限 2000 字' })
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: '系统提示词不能超过 2000 字' })
  systemPrompt?: string | null;
}

export class UpdateSessionSummaryDto {
  @ApiPropertyOptional({
    nullable: true,
    description: '会话上下文摘要，传空或 null 同时清除摘要锚点，上限 4000 字'
  })
  @IsOptional()
  @IsString({ message: '摘要须为字符串' })
  @MaxLength(4000, { message: '摘要不能超过 4000 字' })
  contextSummary?: string | null;
}

export class UpdateSessionModelDto {
  @ApiProperty({ example: 'qwen3.8-flash', description: '目标模型 ID，须在当前用户可用的可选模型列表中' })
  @IsNotEmpty({ message: '模型不能为空' })
  @IsString({ message: '模型 ID 须为字符串' })
  @MaxLength(64, { message: '模型 ID 不能超过 64 个字符' })
  modelId: string;
}

export class BatchDeleteSessionsDto {
  @ApiProperty({
    type: [String],
    description: '待批量删除的会话 ID 列表，仅允许删除当前登录用户的会话'
  })
  @IsArray({ message: '会话 ID 列表格式不正确' })
  @ArrayMinSize(1, { message: '请至少选择一个会话' })
  @ArrayMaxSize(BATCH_DELETE_MAX_SIZE, { message: `单次最多删除 ${BATCH_DELETE_MAX_SIZE} 个会话` })
  @IsString({ each: true, message: '会话 ID 必须为字符串' })
  @IsNotEmpty({ each: true, message: '会话 ID 不能为空' })
  ids: string[];
}

export class CreateSessionDto {
  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  title?: string;

  @ApiPropertyOptional({ nullable: true, description: '系统提示词，上限 2000 字' })
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: '系统提示词不能超过 2000 字' })
  systemPrompt?: string | null;
}

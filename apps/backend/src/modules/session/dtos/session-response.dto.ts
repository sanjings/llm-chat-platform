import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PageMetaDto } from 'src/common/pagination/page-response.dto';

export class SessionItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: '会话当前绑定的模型标识；非流式期间可显式切换，后续新消息生效'
  })
  llmModelId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: '会话系统提示词，上限 2000 字，调用 LLM 时注入为 system 消息'
  })
  systemPrompt?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: '长对话压缩后的上下文摘要，上限 4000 字'
  })
  contextSummary?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: '摘要已覆盖的最后一条历史消息 ID；非空表示摘要生效'
  })
  summaryUpToMessageId?: number | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: '会话置顶时间；非空表示已置顶，列表内置顶项按此时间倒序排列'
  })
  pinnedAt?: Date | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: '所属分组 ID；空表示未分组' })
  groupId?: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createTime: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updateTime: Date;
}

export class SessionDetailDto extends SessionItemDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;
}

export class BatchDeleteSessionsResponseDto {
  @ApiProperty({ type: [String], description: '实际属于当前用户并被删除的会话 ID 列表' })
  deletedIds: string[];

  @ApiProperty({ example: 2, description: '实际删除的当前用户会话数量（不含不存在或他人会话）' })
  deletedCount: number;
}

export class SessionMessageDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ format: 'uuid' })
  sessionId: string;

  @ApiProperty({ enum: ['user', 'assistant', 'system'] })
  role: string;

  @ApiProperty()
  content: string;

  @ApiPropertyOptional({
    nullable: true,
    description: '推理模型的思考过程。普通回复为空，不替代 content 正文'
  })
  reasoning?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: '实际生成该条助手消息的模型标识；用户消息与存量历史为 NULL'
  })
  modelId?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: '上游返回的输入 token 数；未返回 usage 的助手消息与用户消息为 NULL'
  })
  promptTokens?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: '上游返回的输出 token 数；未返回 usage 的助手消息与用户消息为 NULL'
  })
  completionTokens?: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createTime: Date;
}

export class SessionListResponseDto extends PageMetaDto {
  @ApiProperty({ type: [SessionItemDto] })
  list: SessionItemDto[];
}

export class SessionMessagesResponseDto {
  @ApiProperty({ type: [SessionMessageDto] })
  list: SessionMessageDto[];

  @ApiPropertyOptional({ nullable: true, example: 'eyJpZCI6MSwidCI6IjIwMjYtMDQtMjBUMDk6MDA6MDAuMDAwWiJ9' })
  nextCursor: string | null;

  @ApiProperty({ example: true })
  hasMore: boolean;

  @ApiProperty({ example: 20 })
  pageSize: number;
}

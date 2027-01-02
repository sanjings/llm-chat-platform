import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  ValidateNested
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MESSAGE_ROLE_WIRE, type MessageRoleWire } from 'src/constants/role.const';

export const RESPONSE_FORMAT_WIRE = ['text', 'markdown'] as const;
export type ResponseFormatWire = (typeof RESPONSE_FORMAT_WIRE)[number];

export class MessageDto {
  @ApiProperty({ enum: MESSAGE_ROLE_WIRE, example: 'user' })
  @IsNotEmpty({ message: '角色不能为空' })
  @IsIn(MESSAGE_ROLE_WIRE, { message: '角色须为 user / assistant / system' })
  role: MessageRoleWire;

  @ApiProperty({ example: '你好' })
  @IsNotEmpty({ message: '内容不能为空' })
  @IsString()
  content: string;
}

export class ChatDto {
  @ApiProperty({ type: [MessageDto] })
  @IsNotEmpty({ message: '消息不能为空' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MessageDto)
  messages: MessageDto[];

  @ApiPropertyOptional({ example: 'session-id' })
  @IsOptional()
  @IsString()
  sessionId?: string;

  /**
   * 多模型：传模型名或线路标识；命中当前部署的可选列表、正式目录、旧别名，或 qwen* / deepseek* 前缀则决定线路。
   * 显式传入时优先于会话当前绑定模型（reqModel || boundModelId || undefined）；流式进行中拒绝并发新流。
   * 未传时沿用会话绑定模型；绑定模型即使已不在可选列表中，后续消息仍使用该模型。
   */
  @ApiPropertyOptional({ example: 'qwen3.7-plus' })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '模型 ID 不能超过 64 个字符' })
  modelId?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      '是否开启深度思考。仅对 thinkingMode 为 optional 的模型生效；always 忽略 false 固定开启，unsupported 忽略且不发送思考字段'
  })
  @IsOptional()
  @IsBoolean({ message: 'enableThinking 须为布尔值' })
  enableThinking?: boolean;

  @ApiPropertyOptional({ enum: RESPONSE_FORMAT_WIRE, example: 'markdown' })
  @IsOptional()
  @IsIn(RESPONSE_FORMAT_WIRE, { message: 'responseFormat 须为 text / markdown' })
  responseFormat?: ResponseFormatWire;

  @ApiPropertyOptional({
    example: '你是一名专业翻译……',
    description: '会话系统提示词，上限 2000 字；传入时写入/更新当前会话'
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: '系统提示词不能超过 2000 字' })
  systemPrompt?: string;

  /**
   * 就地编辑该条已发送的用户消息，并在生成成功后用新结果替换其后的消息。
   * 须同时提供 sessionId；不可与 regenerateAssistantMessageId 同时传。
   */
  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'editUserMessageId 须为整数' })
  @IsPositive({ message: 'editUserMessageId 须为正整数' })
  editUserMessageId?: number;

  /**
   * 重新生成该条助手消息，并在生成成功后用新结果替换该条及其后的消息。
   * 须同时提供 sessionId；不可与 editUserMessageId 同时传。
   */
  @ApiPropertyOptional({ example: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'regenerateAssistantMessageId 须为整数' })
  @IsPositive({ message: 'regenerateAssistantMessageId 须为正整数' })
  regenerateAssistantMessageId?: number;
}

export class ChatStreamCancelDto {
  @ApiProperty({ example: 'session-id' })
  @IsNotEmpty({ message: 'sessionId 不能为空' })
  @IsString()
  sessionId: string;
}

export class ChatCompressDto {
  @ApiProperty({ example: 'session-id' })
  @IsNotEmpty({ message: 'sessionId 不能为空' })
  @IsString()
  sessionId: string;
}

export class ChatModelOptionDto {
  @ApiProperty({ example: 'qwen3.7-plus', description: '上游官方模型 ID' })
  id: string;

  @ApiProperty({ enum: ['dashscope', 'openai_compatible'] })
  provider: 'dashscope' | 'openai_compatible';

  @ApiProperty({ description: '平台或当前用户已配置对应服务商密钥时为 true' })
  available: boolean;

  @ApiPropertyOptional({ nullable: true, example: '未配置 DeepSeek API Key，DeepSeek 模型不可选' })
  unavailableReason: string | null;

  @ApiProperty({
    enum: ['optional', 'always', 'unsupported'],
    description: '深度思考能力档位，与后端上游参数规范化同源'
  })
  thinkingMode: 'optional' | 'always' | 'unsupported';

  @ApiProperty({ description: '未显式传 enableThinking 时该模型的默认思考状态' })
  defaultThinking: boolean;
}

export class ChatModelListDto {
  @ApiProperty({ type: [ChatModelOptionDto] })
  models: ChatModelOptionDto[];

  @ApiProperty({
    example: 'qwen3.7-plus',
    description: '未传 modelId 时使用的模型，与 LLM_MODEL 相同。未配置 LLM_MODEL 时为当前 LLM_PROVIDER 的内置默认模型'
  })
  defaultModelId: string;
}

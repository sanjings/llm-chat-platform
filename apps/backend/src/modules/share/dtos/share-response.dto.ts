import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ShareItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: '32 字符高熵不可枚举分享令牌' })
  token: string;

  @ApiProperty({ format: 'uuid' })
  sessionId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createTime: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updateTime: Date;
}

export class RevokeShareResponseDto {
  @ApiProperty({ description: '是否实际撤销了一条有效分享' })
  revoked: boolean;
}

export class PublicShareMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  role: 'user' | 'assistant';

  @ApiProperty()
  content: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  reasoning: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  modelId: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' })
  createTime: string | null;
}

export class PublicShareDto {
  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: [PublicShareMessageDto] })
  messages: PublicShareMessageDto[];
}

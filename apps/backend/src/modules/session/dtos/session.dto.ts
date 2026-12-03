import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { PageQueryDto } from 'src/common/pagination/page-query.dto';
import { SESSION_SEARCH_MAX_LENGTH } from '../utils/session-search';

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

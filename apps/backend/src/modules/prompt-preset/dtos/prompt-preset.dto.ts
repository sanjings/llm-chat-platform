import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const PROMPT_PRESET_NAME_MAX_LENGTH = 20;
export const PROMPT_PRESET_CONTENT_MAX_LENGTH = 2000;
export const PROMPT_PRESET_LIMIT = 20;

const trimString = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

// 长度按 Unicode 字符（码点）在 service 中校验，与前端 [...str].length 计数保持一致。
export class CreatePromptPresetDto {
  @ApiProperty({ description: '预设名称，trim 后 1..20 字' })
  @Transform(trimString)
  @IsNotEmpty({ message: '请输入预设名称' })
  @IsString()
  name: string;

  @ApiProperty({ description: '提示词正文，trim 后 1..2000 字' })
  @Transform(trimString)
  @IsNotEmpty({ message: '提示词正文不能为空' })
  @IsString()
  content: string;
}

export class UpdatePromptPresetDto {
  @ApiProperty({ description: '预设 ID' })
  @IsNotEmpty()
  @IsString()
  id: string;

  @ApiPropertyOptional({ description: '预设名称，trim 后 1..20 字' })
  @Transform(trimString)
  @IsOptional()
  @IsNotEmpty({ message: '请输入预设名称' })
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: '提示词正文，trim 后 1..2000 字' })
  @Transform(trimString)
  @IsOptional()
  @IsNotEmpty({ message: '提示词正文不能为空' })
  @IsString()
  content?: string;
}

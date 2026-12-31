import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const SESSION_GROUP_NAME_MAX_LENGTH = 20;
export const SESSION_GROUP_COLORS = ['blue', 'amber', 'green', 'rose', 'violet'] as const;

export class CreateSessionGroupDto {
  @ApiProperty({ description: '分组名称，上限 20 字' })
  @IsNotEmpty({ message: '分组名称不能为空' })
  @IsString()
  @MaxLength(SESSION_GROUP_NAME_MAX_LENGTH, { message: '分组名称不能超过 20 字' })
  name: string;

  @ApiProperty({ description: '预设色键', enum: SESSION_GROUP_COLORS })
  @IsNotEmpty({ message: '分组颜色不能为空' })
  @IsString()
  @IsIn(SESSION_GROUP_COLORS, { message: '分组颜色不在预设范围内' })
  color: string;
}

export class UpdateSessionGroupDto {
  @ApiProperty({ description: '分组 ID' })
  @IsNotEmpty()
  @IsString()
  id: string;

  @ApiPropertyOptional({ description: '分组名称，上限 20 字' })
  @IsOptional()
  @IsString()
  @MaxLength(SESSION_GROUP_NAME_MAX_LENGTH, { message: '分组名称不能超过 20 字' })
  name?: string;

  @ApiPropertyOptional({ description: '预设色键', enum: SESSION_GROUP_COLORS })
  @IsOptional()
  @IsString()
  @IsIn(SESSION_GROUP_COLORS, { message: '分组颜色不在预设范围内' })
  color?: string;
}

export class DeleteSessionGroupDto {
  @ApiProperty({ description: '分组 ID' })
  @IsNotEmpty()
  @IsString()
  id: string;
}

export class MoveSessionToGroupDto {
  @ApiProperty({ description: '会话 ID' })
  @IsNotEmpty()
  @IsString()
  sessionId: string;

  @ApiPropertyOptional({ description: '目标分组 ID；空或 null 表示移出分组', nullable: true })
  @IsOptional()
  @IsString()
  groupId?: string | null;
}

export class SetSessionGroupDto {
  @ApiPropertyOptional({ description: '目标分组 ID；空或 null 表示移出分组', nullable: true })
  @IsOptional()
  groupId?: string | null;
}

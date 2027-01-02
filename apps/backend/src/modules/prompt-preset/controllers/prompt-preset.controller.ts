import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import type { JwtPayload } from 'src/modules/auth/interfaces/jwt-payload.interface';
import { CreatePromptPresetDto, UpdatePromptPresetDto } from '../dtos/prompt-preset.dto';
import { PromptPresetService } from '../services/prompt-preset.service';

@Controller('prompt-preset')
@ApiTags('prompt-preset')
export class PromptPresetController {
  constructor(private readonly promptPresetService: PromptPresetService) {}

  @Get('list')
  @ApiOperation({ summary: '当前登录用户的个人系统提示词预设列表' })
  @ApiOkResponse({ description: '按 sortOrder 升序返回当前用户的预设' })
  async list(@CurrentUser() user: JwtPayload) {
    return this.promptPresetService.list(user.sub);
  }

  @Post('create')
  @ApiOperation({ summary: '新建个人系统提示词预设（单用户上限 20 条）' })
  @ApiBody({ type: CreatePromptPresetDto })
  @ApiOkResponse({ description: '创建成功，返回预设项' })
  async create(@Body() body: CreatePromptPresetDto, @CurrentUser() user: JwtPayload) {
    return this.promptPresetService.create(user.sub, body.name, body.content);
  }

  @Post('update')
  @ApiOperation({ summary: '更新个人系统提示词预设（严格校验归属权）' })
  @ApiBody({ type: UpdatePromptPresetDto })
  @ApiOkResponse({ description: '更新成功，返回预设项' })
  async update(@Body() body: UpdatePromptPresetDto, @CurrentUser() user: JwtPayload) {
    return this.promptPresetService.update(body.id, user.sub, body.name, body.content);
  }

  @Delete('delete/:id')
  @ApiOperation({ summary: '删除个人系统提示词预设（已创建会话中的快照不受影响）' })
  @ApiOkResponse({ description: '删除成功，返回被删除的预设项' })
  async delete(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.promptPresetService.delete(id, user.sub);
  }
}

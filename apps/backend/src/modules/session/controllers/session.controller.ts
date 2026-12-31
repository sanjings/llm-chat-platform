import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { MessageCursorQueryDto } from 'src/common/pagination/message-cursor.dto';
import type { JwtPayload } from 'src/modules/auth/interfaces/jwt-payload.interface';
import {
  BatchDeleteSessionsResponseDto,
  SessionDetailDto,
  SessionItemDto,
  SessionListResponseDto,
  SessionMessagesResponseDto
} from '../dtos/session-response.dto';
import { BatchDeleteSessionsDto, PinSessionDto, SessionDto, SessionListQueryDto } from '../dtos/session.dto';
import { SessionService } from '../services/session.service';

@Controller('session')
@ApiTags('session')
export class SessionController {
  constructor(private readonly sessionService: SessionService) {}

  @Get('list')
  @ApiOperation({ summary: '获取当前用户会话列表（分页，置顶优先，可按标题或消息正文关键词搜索）' })
  @ApiOkResponse({ description: 'list + total + pageNo + pageSize', type: SessionListResponseDto })
  async getSessionList(@CurrentUser() user: JwtPayload, @Query() query: SessionListQueryDto) {
    return this.sessionService.getList(user.sub, query.pageNo, query.pageSize, query.q);
  }

  @Get('messages/:sessionId')
  @ApiOperation({ summary: '会话消息（cursor 分页，从新到旧向更早翻页）' })
  @ApiOkResponse({ description: 'list + nextCursor + hasMore + pageSize', type: SessionMessagesResponseDto })
  async getSessionMessages(
    @Param('sessionId') sessionId: string,
    @CurrentUser() user: JwtPayload,
    @Query() query: MessageCursorQueryDto
  ) {
    return this.sessionService.listMessages(sessionId, user.sub, query.cursor, query.pageSize);
  }

  @Get('detail/:id')
  @ApiOperation({ summary: '获取会话详情（不含消息，消息请用 session/messages/:sessionId）' })
  @ApiOkResponse({ description: '会话详情', type: SessionDetailDto })
  async getSessionDetail(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.sessionService.findOne(id, user.sub);
  }

  @Post('create')
  @ApiOperation({ summary: '创建会话' })
  @ApiOkResponse({ description: '创建成功', type: SessionItemDto })
  async createSession(@Body() body: { title?: string; systemPrompt?: string | null }, @CurrentUser() user: JwtPayload) {
    return this.sessionService.createSession(user.sub, body?.title, undefined, body?.systemPrompt ?? undefined);
  }

  @Post('system-prompt/update')
  @ApiOperation({ summary: '更新会话系统提示词（传空或 null 清除）' })
  @ApiBody({ type: Object })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async updateSystemPrompt(
    @Body() body: { id: string; systemPrompt?: string | null },
    @CurrentUser() user: JwtPayload
  ) {
    return this.sessionService.updateSystemPrompt(body.id, user.sub, body.systemPrompt ?? null);
  }

  @Put(':id/system-prompt')
  @ApiOperation({ summary: '更新会话系统提示词（按路径 ID）' })
  @ApiBody({ type: Object })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async updateSystemPromptById(
    @Param('id') id: string,
    @Body() body: { systemPrompt?: string | null },
    @CurrentUser() user: JwtPayload
  ) {
    return this.sessionService.updateSystemPrompt(id, user.sub, body.systemPrompt ?? null);
  }

  @Post('title/update')
  @ApiOperation({ summary: '更新会话标题' })
  @ApiBody({ type: SessionDto })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async updateTitle(@Body() body: SessionDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.updateTitle(body.id, user.sub, body.title || '');
  }

  @Put(':id/pin')
  @ApiOperation({ summary: '置顶或取消置顶当前用户的会话' })
  @ApiBody({ type: PinSessionDto })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async updatePin(@Param('id') id: string, @Body() body: PinSessionDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.updatePin(id, user.sub, body.pinned);
  }

  @Post('batch-delete')
  @ApiOperation({ summary: '批量删除当前用户的多个会话（严格校验归属权）' })
  @ApiBody({ type: BatchDeleteSessionsDto })
  @ApiOkResponse({ description: '批量删除结果', type: BatchDeleteSessionsResponseDto })
  async batchDelete(@Body() body: BatchDeleteSessionsDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.batchDelete(body.ids, user.sub);
  }

  @Delete('delete/:id')
  @ApiOperation({ summary: '删除会话' })
  @ApiOkResponse({ description: '删除成功', type: SessionItemDto })
  async deleteSession(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.sessionService.delete(id, user.sub);
  }
}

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
import {
  BatchDeleteSessionsDto,
  CreateSessionDto,
  PinSessionDto,
  SessionDto,
  SessionListQueryDto,
  UpdateSessionSystemPromptDto
} from '../dtos/session.dto';
import {
  CreateSessionGroupDto,
  MoveSessionToGroupDto,
  SetSessionGroupDto,
  UpdateSessionGroupDto
} from '../dtos/session-group.dto';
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

  // ---------- 会话分组 ----------

  @Get('group/list')
  @ApiOperation({ summary: '获取当前用户的会话分组列表' })
  @ApiOkResponse({ description: '分组列表' })
  async getGroupList(@CurrentUser() user: JwtPayload) {
    return this.sessionService.listGroups(user.sub);
  }

  @Get('groups')
  @ApiOperation({ summary: '获取当前用户的会话分组列表（别名）' })
  async getGroupsAlias(@CurrentUser() user: JwtPayload) {
    return this.sessionService.listGroups(user.sub);
  }

  @Post('group/create')
  @ApiOperation({ summary: '新建会话分组' })
  @ApiBody({ type: CreateSessionGroupDto })
  @ApiOkResponse({ description: '创建成功' })
  async createGroup(@Body() body: CreateSessionGroupDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.createGroup(user.sub, body.name, body.color);
  }

  @Post('groups/create')
  @ApiOperation({ summary: '新建会话分组（别名）' })
  @ApiBody({ type: CreateSessionGroupDto })
  async createGroupAlias(@Body() body: CreateSessionGroupDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.createGroup(user.sub, body.name, body.color);
  }

  @Post('group/update')
  @ApiOperation({ summary: '重命名或更换分组颜色' })
  @ApiBody({ type: UpdateSessionGroupDto })
  @ApiOkResponse({ description: '更新成功' })
  async updateGroup(@Body() body: UpdateSessionGroupDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.updateGroup(body.id, user.sub, body.name, body.color);
  }

  @Put('group/:id')
  @ApiOperation({ summary: '重命名或更换分组颜色（REST 风格）' })
  @ApiBody({ type: UpdateSessionGroupDto })
  async updateGroupRest(@Param('id') id: string, @Body() body: UpdateSessionGroupDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.updateGroup(id, user.sub, body.name, body.color);
  }

  @Delete('group/delete/:id')
  @ApiOperation({ summary: '删除分组（仅解散，不删除会话）' })
  @ApiOkResponse({ description: '删除成功' })
  async deleteGroup(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.sessionService.deleteGroup(id, user.sub);
  }

  @Delete('groups/:id')
  @ApiOperation({ summary: '删除分组（别名）' })
  async deleteGroupAlias(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.sessionService.deleteGroup(id, user.sub);
  }

  @Post('group/move-session')
  @ApiOperation({ summary: '将已有会话移入/移出分组' })
  @ApiBody({ type: MoveSessionToGroupDto })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async moveSessionToGroup(@Body() body: MoveSessionToGroupDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.moveSessionToGroup(body.sessionId, user.sub, body.groupId ?? null);
  }

  @Put(':id/group')
  @ApiOperation({ summary: '设置会话所属分组（空表示移出）' })
  @ApiBody({ type: SetSessionGroupDto })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async setSessionGroup(@Param('id') id: string, @Body() body: SetSessionGroupDto, @CurrentUser() user: JwtPayload) {
    const groupId = body?.groupId ?? null;
    return this.sessionService.moveSessionToGroup(id, user.sub, groupId);
  }

  @Post('create')
  @ApiOperation({ summary: '创建会话' })
  @ApiOkResponse({ description: '创建成功', type: SessionItemDto })
  async createSession(@Body() body: CreateSessionDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.createSession(user.sub, body?.title, undefined, body?.systemPrompt ?? undefined);
  }

  @Post('system-prompt/update')
  @ApiOperation({ summary: '更新会话系统提示词（传空或 null 清除）' })
  @ApiBody({ type: UpdateSessionSystemPromptDto })
  @ApiOkResponse({ description: '更新成功', type: SessionItemDto })
  async updateSystemPrompt(@Body() body: UpdateSessionSystemPromptDto, @CurrentUser() user: JwtPayload) {
    return this.sessionService.updateSystemPrompt(body.id, user.sub, body.systemPrompt ?? null);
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

import { Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import type { JwtPayload } from 'src/modules/auth/interfaces/jwt-payload.interface';
import { RevokeShareResponseDto, ShareItemDto } from '../dtos/share-response.dto';
import { ShareService } from '../services/share.service';

@Controller('session')
@ApiTags('session-share')
export class ShareController {
  constructor(private readonly shareService: ShareService) {}

  @Get(':id/share')
  @ApiOperation({ summary: '获取会话当前有效的只读分享链接（无则返回 null）' })
  @ApiOkResponse({ description: '分享信息或 null', type: ShareItemDto })
  async getShare(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.shareService.getActiveShare(id, user.sub);
  }

  @Post(':id/share')
  @ApiOperation({ summary: '生成或原地刷新会话只读分享快照（空会话 400，流中 409）' })
  @ApiOkResponse({ description: '分享信息', type: ShareItemDto })
  async createShare(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.shareService.createOrRefreshShare(id, user.sub);
  }

  @Delete(':id/share')
  @ApiOperation({ summary: '撤销会话当前有效的分享链接' })
  @ApiOkResponse({ description: '撤销结果', type: RevokeShareResponseDto })
  async revokeShare(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.shareService.revokeShare(id, user.sub);
  }
}

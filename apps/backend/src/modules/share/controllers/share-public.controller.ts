import { Controller, Get, Header, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from 'src/common/decorators/public.decorator';
import { PublicShareDto } from '../dtos/share-response.dto';
import { ShareRateLimitGuard } from '../guards/share-rate-limit.guard';
import { ShareService } from '../services/share.service';

@Controller('share')
@ApiTags('share')
@Public()
@UseGuards(ShareRateLimitGuard)
export class SharePublicController {
  constructor(private readonly shareService: ShareService) {}

  @Get(':token')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: '公开读取会话只读快照（无效/已撤销/原会话已删统一 404，IP 限流 30 次/分钟）' })
  @ApiOkResponse({ description: '仅含 title / createdAt / messages', type: PublicShareDto })
  async getPublicShare(@Param('token') token: string) {
    return this.shareService.getPublicShare(token);
  }
}

import { Module } from '@nestjs/common';
import { ActiveStreamModule } from '../chat/active-stream.module';
import { ShareController } from './controllers/share.controller';
import { SharePublicController } from './controllers/share-public.controller';
import { ShareService } from './services/share.service';
import { ShareRateLimitGuard } from './guards/share-rate-limit.guard';

@Module({
  imports: [ActiveStreamModule],
  controllers: [ShareController, SharePublicController],
  providers: [ShareService, ShareRateLimitGuard]
})
export class ShareModule {}

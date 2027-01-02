import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ChatService } from './services/chat.services';
import { ChatController } from './controllers/chat.controller';
import { SessionModule } from '../session/session.module';
import { ActiveStreamModule } from './active-stream.module';

@Module({
  imports: [HttpModule, SessionModule, ActiveStreamModule],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService, ActiveStreamModule]
})
export class ChatModule {}

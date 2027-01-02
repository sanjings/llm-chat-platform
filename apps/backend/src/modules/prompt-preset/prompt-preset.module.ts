import { Module } from '@nestjs/common';
import { PromptPresetController } from './controllers/prompt-preset.controller';
import { PromptPresetService } from './services/prompt-preset.service';

@Module({
  controllers: [PromptPresetController],
  providers: [PromptPresetService],
  exports: [PromptPresetService]
})
export class PromptPresetModule {}

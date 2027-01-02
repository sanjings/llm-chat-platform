import { Module } from '@nestjs/common';
import { ActiveStreamRegistry } from './utils/active-stream-registry';

@Module({
  providers: [ActiveStreamRegistry],
  exports: [ActiveStreamRegistry]
})
export class ActiveStreamModule {}

import { Injectable } from '@nestjs/common';

/** 进行中流的登记项：协作停止时按 sessionId 找到，并校验属于当前用户。 */
export type ActiveStreamEntry = {
  userId: string;
  cancel: () => Promise<void>;
};

/**
 * 跨模块共享的进行中流登记表。
 * 单独由 ActiveStreamModule 提供/导出，避免 SessionModule 与 ChatModule 循环依赖。
 */
@Injectable()
export class ActiveStreamRegistry {
  private readonly streams = new Map<string, ActiveStreamEntry>();

  has(sessionId: string): boolean {
    return this.streams.has(sessionId);
  }

  get(sessionId: string): ActiveStreamEntry | undefined {
    return this.streams.get(sessionId);
  }

  set(sessionId: string, entry: ActiveStreamEntry): void {
    this.streams.set(sessionId, entry);
  }

  delete(sessionId: string): void {
    this.streams.delete(sessionId);
  }

  clear(): void {
    this.streams.clear();
  }
}

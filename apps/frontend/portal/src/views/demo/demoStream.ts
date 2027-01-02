import type { DemoMessage, DemoSession } from './demoFixtures.ts';

export const DEMO_STREAM_CHUNK_SIZE = 2;
export const DEMO_STREAM_INTERVAL_MS = 36;
export const DEMO_MAX_PROMPT_LENGTH = 2000;
export const DEMO_DEFAULT_PROMPT = '请演示一次本地模拟流式回复。';
export const DEMO_STREAMING_REASONING = '本地演示模式：不请求后端，仅在前端按片段输出示例回复。';

export const cloneDemoMessages = (messages: readonly DemoMessage[]): DemoMessage[] =>
  messages.map((message) => ({ ...message }));

export const demoStreamCharCount = (text: string): number => Array.from(text).length;

export const sliceDemoStream = (text: string, visibleCount: number): string => {
  if (visibleCount <= 0) return '';
  const characters = Array.from(text);
  if (visibleCount >= characters.length) return text;
  return characters.slice(0, visibleCount).join('');
};

const safePromptText = (prompt: string): string => {
  const cleaned = prompt.trim().slice(0, DEMO_MAX_PROMPT_LENGTH).replace(/\s+/g, ' ');
  const value = cleaned || DEMO_DEFAULT_PROMPT;
  return value.replace(/[<>&]/g, (character) => {
    if (character === '<') return '＜';
    if (character === '>') return '＞';
    return '＆';
  });
};

export const buildDemoReplyText = (prompt: string, sessionTitle: string): string =>
  [
    '这是**本地演示模式**的模拟流式回复，内容由前端逐字生成，不会请求任何后端接口，也不消耗模型额度。',
    '',
    `> 当前示例会话：${sessionTitle}`,
    `> 你的输入：${safePromptText(prompt)}`,
    '',
    '你可以随时点击「停止生成」或按 `Esc` 中断当前输出；切换示例会话或离开页面时，模拟定时器会自动清理，不会留下后台任务。',
    '',
    '如果想体验真实的上下文压缩、跨模型接力与分享快照，请返回登录页使用自己的 API Key 登录。'
  ].join('\n');

export const getDemoInitialMessages = (session: DemoSession | null | undefined): DemoMessage[] =>
  session ? cloneDemoMessages(session.messages) : [];

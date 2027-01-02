import { stripFileBlocksToSummary } from 'src/common/utils/file-block-sanitize';

export const COMPRESS_MIN_MESSAGES = 6;
export const COMPRESS_KEEP_RECENT_MESSAGES = 4;
export const COMPRESS_INPUT_MAX_CHARS = 40_000;
export const COMPRESS_SUMMARY_MAX_CHARS = 4000;
export const COMPRESS_MAX_TOKENS = 4096;
export const COMPRESS_TIMEOUT_MS = 60_000;

export const COMPRESS_SYSTEM_PROMPT =
  '你是对话上下文压缩助手。请把给出的早期对话压缩成简洁、信息完整的中文要点摘要：' +
  '保留关键事实、约束、决定、代码标识与未解决的问题，不编造未出现的信息；' +
  '若已有旧摘要，请将其与新增对话合并为一份更新后的完整摘要。只输出摘要正文，不要添加标题或额外解释。';

export type CompressibleMessage = { id: number; role: string; content: string };

/**
 * 保留最近 4 条消息，返回可压缩范围最后一条消息的 ID（messages[len - 5].id）。
 * 消息不足 6 条时返回 null。
 */
export const resolveCompressAnchorId = (messages: readonly { id: number }[]): number | null => {
  if (messages.length < COMPRESS_MIN_MESSAGES) return null;
  const anchor = messages[messages.length - COMPRESS_KEEP_RECENT_MESSAGES - 1];
  return typeof anchor?.id === 'number' ? anchor.id : null;
};

/** 增量压缩：只取旧锚点之后、且不超过新锚点的消息；首次压缩取全部 <= 新锚点的消息。 */
export const takeMessagesToCompress = <T extends CompressibleMessage>(
  messages: readonly T[],
  oldAnchorId: number | null,
  newAnchorId: number
): T[] => messages.filter((msg) => (oldAnchorId == null || msg.id > oldAnchorId) && msg.id <= newAnchorId);

const roleLabelOf = (role: string): string => {
  if (role === 'assistant' || role === 'ASSISTANT') return '助手';
  if (role === 'user' || role === 'USER') return '用户';
  return role;
};

/**
 * 组装压缩输入文本：剥离文件原文为纯文件名摘要，总长度不超过 40,000 字。
 * 超限时保留旧摘要与更新的消息，丢弃最早的消息内容。
 */
export const buildCompressTranscript = (params: {
  oldSummary: string | null;
  messages: readonly CompressibleMessage[];
}): string => {
  const oldSummary = params.oldSummary ? stripFileBlocksToSummary(params.oldSummary).trim() : '';
  const headerParts: string[] = [];
  if (oldSummary) headerParts.push(`已有早期对话摘要：\n${oldSummary}`);
  headerParts.push('需要整理的新增对话：');
  const header = `${headerParts.join('\n\n')}\n`;

  let budget = Math.max(0, COMPRESS_INPUT_MAX_CHARS - header.length);
  const lines: string[] = [];
  for (let index = params.messages.length - 1; index >= 0 && budget > 0; index -= 1) {
    const msg = params.messages[index];
    const body = stripFileBlocksToSummary(msg.content).trim();
    if (!body) continue;
    const line = `${roleLabelOf(msg.role)}：${body}\n`;
    if (line.length <= budget) {
      lines.unshift(line);
      budget -= line.length;
    } else {
      lines.unshift(line.slice(0, budget));
      budget = 0;
    }
  }
  return `${header}${lines.join('')}`.slice(0, COMPRESS_INPUT_MAX_CHARS);
};

export const buildCompressPromptMessages = (transcript: string) => [
  { role: 'system', content: COMPRESS_SYSTEM_PROMPT },
  { role: 'user', content: transcript }
];

/** 仅取非流式响应的 choices[0].message.content，trim 后截断到 4,000 字；不读取 reasoning。 */
export const extractCompressSummary = (responseData: unknown): string | null => {
  if (!responseData || typeof responseData !== 'object') return null;
  const choices = (responseData as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices.length) return null;
  const message = (choices[0] as { message?: unknown } | null)?.message;
  if (!message || typeof message !== 'object') return null;
  const content = (message as { content?: unknown }).content;
  if (typeof content !== 'string') return null;
  const trimmed = content.trim();
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, COMPRESS_SUMMARY_MAX_CHARS).join('').trim() || null;
};

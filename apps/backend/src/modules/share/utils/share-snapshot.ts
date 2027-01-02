import { stripFileBlocksToSummary } from 'src/common/utils/file-block-sanitize';

export const SHARE_SNAPSHOT_MAX_MESSAGES = 500;
export const SHARE_SNAPSHOT_MAX_BYTES = 1024 * 1024;
export const SHARE_SNAPSHOT_VERSION = 1;
export const SHARE_TITLE_MAX_LENGTH = 100;

export type ShareSnapshotMessage = {
  role: 'user' | 'assistant';
  content: string;
  reasoning: string | null;
  modelId: string | null;
  createTime: string | null;
};

export type ShareSourceMessage = {
  role: string;
  content: string;
  reasoning?: string | null;
  modelId?: string | null;
  createTime: Date | string;
};

const roleOf = (role: string): 'user' | 'assistant' | null => {
  if (role === 'USER' || role === 'user') return 'user';
  if (role === 'ASSISTANT' || role === 'assistant') return 'assistant';
  return null;
};

const timeOf = (value: Date | string): string | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return typeof value === 'string' && value ? value : null;
};

/** 快照白名单：仅保留 role/content/reasoning/modelId/createTime，content 剥离文件协议原文。 */
export const toShareSnapshotMessages = (rows: readonly ShareSourceMessage[]): ShareSnapshotMessage[] => {
  const messages: ShareSnapshotMessage[] = [];
  for (const row of rows) {
    const role = roleOf(row.role);
    if (!role || typeof row.content !== 'string') continue;
    messages.push({
      role,
      content: stripFileBlocksToSummary(row.content),
      reasoning: typeof row.reasoning === 'string' ? row.reasoning : null,
      modelId: typeof row.modelId === 'string' ? row.modelId : null,
      createTime: timeOf(row.createTime)
    });
  }
  return messages;
};

export const serializeShareSnapshot = (messages: readonly ShareSnapshotMessage[]): string =>
  JSON.stringify({ version: SHARE_SNAPSHOT_VERSION, messages });

/** 读取并再次按白名单清洗快照；结构非法、超出上限或超过 1 MiB 时返回 null。 */
export const parseShareSnapshot = (raw: string): ShareSnapshotMessage[] | null => {
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > SHARE_SNAPSHOT_MAX_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? (parsed as { messages?: unknown }).messages
      : null;
  if (!Array.isArray(list) || list.length > SHARE_SNAPSHOT_MAX_MESSAGES) return null;

  const messages: ShareSnapshotMessage[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') return null;
    const record = item as Record<string, unknown>;
    const role = typeof record.role === 'string' ? roleOf(record.role) : null;
    if (!role || typeof record.content !== 'string') return null;
    messages.push({
      role,
      content: stripFileBlocksToSummary(record.content),
      reasoning: typeof record.reasoning === 'string' ? record.reasoning : null,
      modelId: typeof record.modelId === 'string' ? record.modelId : null,
      createTime: typeof record.createTime === 'string' ? record.createTime : null
    });
  }
  return messages;
};

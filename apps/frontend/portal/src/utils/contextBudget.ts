import { isPersistedMessageId } from './messageRewrite.ts';

export const CONTEXT_BUDGET_MAX_MESSAGES = 40;
export const CONTEXT_BUDGET_MAX_CHARS = 64000;
export const CONTEXT_WARN_THRESHOLD = 70;
export const CONTEXT_HIGH_THRESHOLD = 90;
export const SUMMARY_MAX_CHARS = 4000;
export const COMPRESS_MIN_MESSAGES = 6;
export const COMPRESS_KEEP_RECENT_MESSAGES = 4;

export type ContextBudgetMessage = {
  id?: number | null;
  role: string;
  content?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
};

export type ContextBudgetInput = {
  messages: readonly ContextBudgetMessage[];
  systemPrompt?: string | null;
  contextSummary?: string | null;
  summaryUpToMessageId?: number | null;
  maxMessages?: number;
  maxChars?: number;
};

export type ContextBudgetState = 'normal' | 'warn' | 'summary';

export type ContextBudget = {
  state: ContextBudgetState;
  percent: number;
  effectiveCount: number;
  remainingCount: number;
  summaryCoveredCount: number;
  estimatedChars: number;
  maxMessages: number;
  maxChars: number;
  totalTokens: number | null;
  summaryActive: boolean;
  nearLimit: boolean;
  highRisk: boolean;
  willTruncate: boolean;
};

export type MessageUsage = {
  promptTokens: number;
  completionTokens: number;
  total: number;
};

export const isValidTokenCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** 助手消息用量：必须两项非负安全整数且总量 > 0，缺失或全零时返回 null，绝不伪造 0 tok。 */
export const resolveMessageUsage = (msg: {
  promptTokens?: number | null;
  completionTokens?: number | null;
}): MessageUsage | null => {
  const promptTokens = msg.promptTokens;
  const completionTokens = msg.completionTokens;
  if (!isValidTokenCount(promptTokens) || !isValidTokenCount(completionTokens)) return null;
  const total = promptTokens + completionTokens;
  if (total <= 0) return null;
  return { promptTokens, completionTokens, total };
};

export const isSummaryActive = (contextSummary?: string | null, summaryUpToMessageId?: number | null): boolean =>
  Boolean(contextSummary?.trim()) && isPersistedMessageId(summaryUpToMessageId);

const trimmedLength = (value?: string | null): number => (typeof value === 'string' ? value.trim().length : 0);

export const formatCompactNumber = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 1000) return String(Math.round(value));
  const k = value / 1000;
  const text = k >= 100 ? k.toFixed(0) : k.toFixed(1);
  return `${text.replace(/\.0$/, '')}k`;
};

export const formatTokenTotal = (total: number): string => `${formatCompactNumber(total)} tok`;

export const formatTokenSplit = (promptTokens: number, completionTokens: number): string =>
  `输入 ${formatCompactNumber(promptTokens)} tok · 输出 ${formatCompactNumber(completionTokens)} tok`;

/**
 * 计算当前会话的有效上下文占用：
 * - 摘要生效时只计入系统提示词、摘要正文、锚点之后的消息与尚未落库的本地消息；
 * - 否则按全部对话消息与系统提示词估算；
 * - 三态：已压缩（summary）/ 预警（warn）/ 正常（normal）。
 */
export const calcContextBudget = (input: ContextBudgetInput): ContextBudget => {
  const maxMessages =
    typeof input.maxMessages === 'number' && input.maxMessages > 0 ? input.maxMessages : CONTEXT_BUDGET_MAX_MESSAGES;
  const maxChars = typeof input.maxChars === 'number' && input.maxChars > 0 ? input.maxChars : CONTEXT_BUDGET_MAX_CHARS;

  const dialogMessages = input.messages.filter(
    (msg) =>
      (msg.role === 'user' || msg.role === 'assistant') &&
      typeof msg.content === 'string' &&
      msg.content.trim().length > 0
  );
  const storedSystemChars = input.messages
    .filter((msg) => msg.role === 'system')
    .reduce((sum, msg) => sum + trimmedLength(msg.content), 0);

  const summaryText = input.contextSummary?.trim() || '';
  const summaryActive = Boolean(summaryText) && isPersistedMessageId(input.summaryUpToMessageId);
  const anchorId = summaryActive ? (input.summaryUpToMessageId as number) : null;

  const coveredMessages =
    anchorId !== null ? dialogMessages.filter((msg) => isPersistedMessageId(msg.id) && msg.id <= anchorId) : [];
  const effectiveMessages =
    anchorId !== null
      ? dialogMessages.filter((msg) => !isPersistedMessageId(msg.id) || msg.id > anchorId)
      : dialogMessages;

  const estimatedChars =
    trimmedLength(input.systemPrompt) +
    storedSystemChars +
    (summaryActive ? summaryText.length : 0) +
    effectiveMessages.reduce((sum, msg) => sum + trimmedLength(msg.content), 0);

  const effectiveCount = summaryActive ? effectiveMessages.length + 1 : effectiveMessages.length;
  const rawRatio = Math.max(effectiveCount / maxMessages, estimatedChars / maxChars);
  const percent = Math.min(100, Math.round(rawRatio * 100));
  const willTruncate =
    (summaryActive ? effectiveMessages.length : dialogMessages.length) > maxMessages || estimatedChars > maxChars;
  const nearLimit = percent >= CONTEXT_WARN_THRESHOLD;
  const highRisk = percent >= CONTEXT_HIGH_THRESHOLD || willTruncate;
  const state: ContextBudgetState = summaryActive ? 'summary' : nearLimit || willTruncate ? 'warn' : 'normal';

  let totalTokens: number | null = null;
  for (const msg of dialogMessages) {
    const usage = resolveMessageUsage(msg);
    if (!usage) continue;
    totalTokens = (totalTokens ?? 0) + usage.total;
  }

  return {
    state,
    percent,
    effectiveCount,
    remainingCount: effectiveMessages.length,
    summaryCoveredCount: coveredMessages.length,
    estimatedChars,
    maxMessages,
    maxChars,
    totalTokens,
    summaryActive,
    nearLimit,
    highRisk,
    willTruncate
  };
};

export type CompressPlan = {
  canCompress: boolean;
  reason: string;
  newAnchorId: number | null;
  coveredCount: number;
  newCount: number;
  keepCount: number;
};

/** 与后端压缩规则一致：至少 6 条已落库消息，保留最近 4 条，锚点为倒数第 5 条消息 ID。 */
export const resolveCompressPlan = (
  messages: readonly ContextBudgetMessage[],
  summaryUpToMessageId?: number | null
): CompressPlan => {
  const persisted = messages
    .filter((msg): msg is ContextBudgetMessage & { id: number } => isPersistedMessageId(msg.id))
    .slice()
    .sort((left, right) => left.id - right.id);

  if (persisted.length < COMPRESS_MIN_MESSAGES) {
    return {
      canCompress: false,
      reason: `当前对话不足 ${COMPRESS_MIN_MESSAGES} 条消息，无需压缩`,
      newAnchorId: null,
      coveredCount: 0,
      newCount: 0,
      keepCount: persisted.length
    };
  }

  const anchorIndex = persisted.length - COMPRESS_KEEP_RECENT_MESSAGES - 1;
  const newAnchorId = persisted[anchorIndex]?.id ?? null;
  if (newAnchorId === null) {
    return {
      canCompress: false,
      reason: '当前暂无可压缩的已保存消息',
      newAnchorId: null,
      coveredCount: 0,
      newCount: 0,
      keepCount: persisted.length
    };
  }

  const oldAnchorId = isPersistedMessageId(summaryUpToMessageId) ? summaryUpToMessageId : null;
  const coveredCount = persisted.filter((msg) => msg.id <= newAnchorId).length;
  const newCount = persisted.filter(
    (msg) => msg.id <= newAnchorId && (oldAnchorId === null || msg.id > oldAnchorId)
  ).length;
  const keepCount = persisted.length - coveredCount;

  if (oldAnchorId !== null && oldAnchorId >= newAnchorId) {
    return {
      canCompress: false,
      reason: '当前对话的摘要已覆盖最新范围，无需重复压缩',
      newAnchorId,
      coveredCount,
      newCount: 0,
      keepCount
    };
  }
  if (newCount <= 0) {
    return {
      canCompress: false,
      reason: '没有可压缩的新增对话内容',
      newAnchorId,
      coveredCount,
      newCount: 0,
      keepCount
    };
  }
  return {
    canCompress: true,
    reason: '',
    newAnchorId,
    coveredCount,
    newCount,
    keepCount
  };
};

export const countSummaryChars = (text: string): number => Array.from(text).length;

export type SummaryDraftState = {
  count: number;
  overLimit: boolean;
  trimmed: string;
  dirty: boolean;
};

export const resolveSummaryDraftState = (draft: string, savedSummary?: string | null): SummaryDraftState => {
  const count = countSummaryChars(draft);
  const trimmed = draft.trim();
  const saved = (savedSummary ?? '').trim();
  return {
    count,
    overLimit: count > SUMMARY_MAX_CHARS,
    trimmed,
    dirty: trimmed !== saved
  };
};

export const STREAMING_ACTION_DISABLED_REASON = '正在生成回复，请等待完成或停止后再操作';

export type SummaryControlState = {
  editDisabled: boolean;
  editDisabledReason: string;
  saveDisabled: boolean;
  saveDisabledReason: string;
  clearDisabled: boolean;
  clearDisabledReason: string;
  compressDisabled: boolean;
  compressDisabledReason: string;
};

export const resolveSummaryControlState = (input: {
  sessionId: string | null;
  streaming: boolean;
  compressing: boolean;
  saving: boolean;
  clearing: boolean;
  hasSummary: boolean;
  draftState: SummaryDraftState;
  plan: CompressPlan;
}): SummaryControlState => {
  const busyReason = input.streaming
    ? STREAMING_ACTION_DISABLED_REASON
    : input.compressing
      ? '正在压缩早期对话，请稍候'
      : input.saving || input.clearing
        ? '正在处理摘要，请稍候'
        : '';
  const editDisabled = Boolean(busyReason) || !input.hasSummary;
  const editDisabledReason = busyReason || (input.hasSummary ? '' : '尚未生成上下文摘要');

  let saveDisabled = editDisabled;
  let saveDisabledReason = editDisabledReason;
  if (!saveDisabled && input.draftState.overLimit) {
    saveDisabled = true;
    saveDisabledReason = `摘要不能超过 ${SUMMARY_MAX_CHARS.toLocaleString()} 字`;
  } else if (!saveDisabled && !input.draftState.trimmed) {
    saveDisabled = true;
    saveDisabledReason = '摘要内容不能为空';
  } else if (!saveDisabled && !input.draftState.dirty) {
    saveDisabled = true;
    saveDisabledReason = '摘要内容未修改';
  }

  const clearDisabled = editDisabled;
  const clearDisabledReason = editDisabledReason;

  const compressDisabled = !input.sessionId || input.streaming || input.compressing || !input.plan.canCompress;
  let compressDisabledReason = !input.sessionId
    ? '请先发送消息创建会话后再压缩'
    : input.streaming
      ? STREAMING_ACTION_DISABLED_REASON
      : input.compressing
        ? '正在压缩早期对话，请稍候'
        : !input.plan.canCompress
          ? input.plan.reason
          : '';
  if (compressDisabled && !compressDisabledReason) {
    compressDisabledReason = input.plan.reason || '当前暂无可压缩的对话内容';
  }

  return {
    editDisabled,
    editDisabledReason,
    saveDisabled,
    saveDisabledReason,
    clearDisabled,
    clearDisabledReason,
    compressDisabled,
    compressDisabledReason
  };
};

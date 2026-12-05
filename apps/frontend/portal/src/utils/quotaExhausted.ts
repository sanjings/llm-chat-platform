/** 与后端 modules/chat/utils/quota-exhausted.ts 使用同一套文案和识别规则。 */
export const QUOTA_EXHAUSTED_CODE = 'quota_exhausted' as const;

export const QUOTA_EXHAUSTED_MESSAGE = '当前模型额度已用完，无法完成本次回复。请稍后再试。';

export const quotaExhaustedMessage = (source?: 'user' | 'platform'): string => {
  if (source === 'user') return `${QUOTA_EXHAUSTED_MESSAGE}这次请求使用的是你配置的 API Key。`;
  if (source === 'platform') return `${QUOTA_EXHAUSTED_MESSAGE}这次请求使用的是平台密钥。`;
  return QUOTA_EXHAUSTED_MESSAGE;
};

const QUOTA_HINT =
  /free\s*quota|quota[-_ ]?(exhausted|exceeded|exceed)|exceeded?\s+quota|insufficient[_\s-]?balance|insufficient[_\s-]?quota|arrearage|allocation[-_ ]?quota|cc_quota|余额不足|额度(已)?(用尽|用完|不足)|配额(已)?(用尽|用完)/i;

const collectText = (value: unknown, into: string[], depth = 0) => {
  if (value == null || depth > 4) return;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text) into.push(text);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return;
  if (Array.isArray(value)) {
    for (const item of value) collectText(item, into, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['message', 'msg', 'code', 'type', 'error', 'upstreamBody']) {
      if (key in record) collectText(record[key], into, depth + 1);
    }
  }
};

export const isQuotaExhausted = (error: unknown): boolean => {
  const parts: string[] = [];
  collectText(error, parts);
  if (error instanceof Error && error.message) parts.push(error.message);
  return QUOTA_HINT.test(parts.join(' '));
};

export const isQuotaExhaustedNotice = (content: string | undefined): boolean =>
  Boolean(content && content.includes(QUOTA_EXHAUSTED_MESSAGE));

export const appendQuotaNotice = (content: string, notice: string = QUOTA_EXHAUSTED_MESSAGE): string => {
  const tip = notice.includes(QUOTA_EXHAUSTED_MESSAGE) ? notice : QUOTA_EXHAUSTED_MESSAGE;
  const body = content.trim();
  if (!body) return tip;
  if (body.includes(QUOTA_EXHAUSTED_MESSAGE)) return body;
  return `${body}\n\n${tip}`;
};

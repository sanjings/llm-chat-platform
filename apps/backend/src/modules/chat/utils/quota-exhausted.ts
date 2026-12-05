import { Readable } from 'node:stream';

/** 与前端 utils/quotaExhausted.ts 使用同一套文案和识别规则。 */
export const QUOTA_EXHAUSTED_CODE = 'quota_exhausted' as const;

export const QUOTA_EXHAUSTED_MESSAGE = '当前模型额度已用完，无法完成本次回复。请稍后再试。';

/** 在锁定原句上区分用户 Key 与平台密钥，不和「Key 无效」混成一句。 */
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

const readableText = (error: unknown): string => {
  const parts: string[] = [];
  collectText(error, parts);
  if (error instanceof Error && error.message) parts.push(error.message);
  if (error && typeof error === 'object') {
    const record = error as { response?: { data?: unknown; status?: unknown }; status?: unknown };
    collectText(record.response?.data, parts);
    if (typeof record.response?.status === 'number') parts.push(String(record.response.status));
    if (typeof record.status === 'number') parts.push(String(record.status));
  }
  return parts.join(' ');
};

/** 只在上游明确表达额度/余额用尽时为真，不把普通 403 或密钥错误当成额度问题。 */
export const isQuotaExhausted = (error: unknown): boolean => QUOTA_HINT.test(readableText(error));

export const appendQuotaNotice = (content: string, notice: string = QUOTA_EXHAUSTED_MESSAGE): string => {
  const tip = notice.includes(QUOTA_EXHAUSTED_MESSAGE) ? notice : QUOTA_EXHAUSTED_MESSAGE;
  const body = content.trim();
  if (!body) return tip;
  if (body.includes(QUOTA_EXHAUSTED_MESSAGE)) return body;
  return `${body}\n\n${tip}`;
};

const isReadableStream = (value: unknown): value is NodeJS.ReadableStream =>
  Boolean(value) && typeof value === 'object' && typeof (value as NodeJS.ReadableStream).on === 'function';

const streamToString = (stream: NodeJS.ReadableStream, limit = 64_000): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onEnd);
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const onData = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (size < limit) chunks.push(size + buf.length > limit ? buf.subarray(0, limit - size) : buf);
      size += buf.length;
      if (size >= limit) finish();
    };
    const onEnd = () => finish();
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onEnd);
    if (typeof stream.resume === 'function') stream.resume();
    if (stream instanceof Readable && stream.readableEnded) finish();
  });

/**
 * axios 在 responseType: 'stream' 时，错误响应的 body 也是流，默认读不到「Free quota exhausted」。
 * 把正文和 HTTP 状态挂到错误对象上，供 classifyStreamError 识别，不把密钥写进文案。
 */
export const attachUpstreamHttpBody = async (error: unknown): Promise<unknown> => {
  if (!error || typeof error !== 'object') return error;
  const record = error as {
    response?: { status?: number; data?: unknown };
    upstreamBody?: string;
    upstreamStatus?: number;
  };
  if (typeof record.upstreamBody === 'string' && record.upstreamBody) return error;
  const data = record.response?.data;
  let body = '';
  if (typeof data === 'string') {
    body = data;
  } else if (isReadableStream(data)) {
    body = await streamToString(data);
  } else if (data && typeof data === 'object') {
    try {
      body = JSON.stringify(data);
    } catch {
      body = '';
    }
  }
  record.upstreamBody = body;
  if (typeof record.response?.status === 'number') record.upstreamStatus = record.response.status;
  return error;
};

export const sessionIdOf = (error: unknown): string | undefined => {
  if (!error || typeof error !== 'object') return undefined;
  const sessionId = (error as { sessionId?: unknown }).sessionId;
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : undefined;
};

export const withSessionId = (error: unknown, sessionId: string): unknown => {
  if (error && typeof error === 'object') {
    (error as { sessionId?: string }).sessionId = sessionId;
    return error;
  }
  return Object.assign(new Error(typeof error === 'string' ? error : 'AI 服务请求失败'), { sessionId });
};

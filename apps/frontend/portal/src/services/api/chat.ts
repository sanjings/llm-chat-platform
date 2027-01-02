import type { Message } from '@/store/chat';
import { ChatStreamError, readStream, type StreamTextDelta, type StreamUsage } from '@/utils/stream';
import { getCache } from '@/utils/cache';
import { safeParse } from '@/utils';
import { ApiResponseCode, requestGet, requestPost } from '@/services/request';
import type { ResponseFormatType } from '@/constants/chat';
import { isQuotaExhausted, QUOTA_EXHAUSTED_CODE } from '@/utils/quotaExhausted';
import { isPersistedMessageId } from '@/utils/messageRewrite';
import {
  asApiKeySource,
  isInvalidApiKey,
  INVALID_API_KEY_CODE,
  resolveChatFailureMessage
} from '@/utils/invalidApiKey';

export class ChatRequestError extends Error {
  readonly code?: string;
  readonly sessionId?: string | null;
  readonly keySource?: 'user' | 'platform';
  readonly assistantMessageId?: number | null;
  readonly userMessageId?: number | null;

  constructor(
    message: string,
    options?: {
      code?: string;
      sessionId?: string | null;
      keySource?: 'user' | 'platform';
      assistantMessageId?: number | null;
      userMessageId?: number | null;
    }
  ) {
    super(message);
    this.name = 'ChatRequestError';
    this.code = options?.code;
    this.sessionId = options?.sessionId;
    this.keySource = options?.keySource;
    this.assistantMessageId = options?.assistantMessageId;
    this.userMessageId = options?.userMessageId;
  }
}

export type ChatModelOption = {
  id: string;
  provider: 'dashscope' | 'openai_compatible';
  available: boolean;
  unavailableReason?: string | null;
  /** 服务端思考能力档位；仅当模型列表接口异常降级占位时可能缺省。 */
  thinkingMode?: 'optional' | 'always' | 'unsupported';
  defaultThinking?: boolean;
};

export type ChatModelList = {
  models: ChatModelOption[];
  defaultModelId: string;
};

/**
 * 流式对话
 * onSessionId：响应头一到就把后端会话 ID 交出来（早于流结束），停止按钮的协作取消要用。
 */
export async function requestChat(
  messages: Message[],
  sessionId: string | null,
  onDelta: (delta: StreamTextDelta) => void,
  options?: {
    modelId?: string;
    signal?: AbortSignal;
    responseFormat?: ResponseFormatType;
    onSessionId?: (sessionId: string) => void;
    editUserMessageId?: number;
    regenerateAssistantMessageId?: number;
    systemPrompt?: string;
    enableThinking?: boolean;
    onUsage?: (usage: StreamUsage) => void;
  }
) {
  const token = safeParse(getCache('STORE_USER'))?.state?.token;
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    signal: options?.signal,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({
      messages,
      sessionId,
      ...(options?.modelId ? { modelId: options.modelId } : {}),
      ...(options?.responseFormat ? { responseFormat: options.responseFormat } : {}),
      ...(options?.editUserMessageId != null ? { editUserMessageId: options.editUserMessageId } : {}),
      ...(options?.regenerateAssistantMessageId != null
        ? { regenerateAssistantMessageId: options.regenerateAssistantMessageId }
        : {}),
      ...(typeof options?.enableThinking === 'boolean' ? { enableThinking: options.enableThinking } : {}),
      ...(options?.systemPrompt != null ? { systemPrompt: options.systemPrompt } : {})
    })
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const body = (await res.json().catch(() => null)) as {
      message?: string;
      data?: { code?: string; sessionId?: string; assistantMessageId?: number; userMessageId?: number } | null;
    } | null;
    const sessionId = body?.data?.sessionId || res.headers.get('session-id') || null;
    const keySource = asApiKeySource(res.headers.get('key-source'));
    const code = typeof body?.data?.code === 'string' ? body.data.code : undefined;
    const raw = body?.message || '请求失败';
    const message = resolveChatFailureMessage(raw, { code, keySource });
    const assistantMessageId = isPersistedMessageId(body?.data?.assistantMessageId)
      ? body!.data!.assistantMessageId
      : undefined;
    const userMessageId = isPersistedMessageId(body?.data?.userMessageId) ? body!.data!.userMessageId : undefined;
    throw new ChatRequestError(message, {
      code:
        code ||
        (isQuotaExhausted(raw) ? QUOTA_EXHAUSTED_CODE : isInvalidApiKey(raw) ? INVALID_API_KEY_CODE : undefined),
      sessionId,
      keySource,
      assistantMessageId,
      userMessageId
    });
  }
  if (!res.ok) throw new ChatRequestError('请求失败');
  const nextSessionId = res.headers.get('session-id');
  const keySource = asApiKeySource(res.headers.get('key-source'));
  if (nextSessionId) options?.onSessionId?.(nextSessionId);
  const reader = res.body!.getReader();
  try {
    await readStream(reader, onDelta, { keySource, onUsage: options?.onUsage });
  } catch (error) {
    const aborted =
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError');
    if (aborted || error instanceof ChatRequestError) throw error;
    const code = error instanceof ChatStreamError ? error.code : undefined;
    const assistantMessageId = error instanceof ChatStreamError ? error.assistantMessageId : undefined;
    const userMessageId = error instanceof ChatStreamError ? error.userMessageId : undefined;
    const raw = error instanceof Error && error.message ? error.message : '请求失败';
    const message = resolveChatFailureMessage(raw, { code, keySource });
    throw new ChatRequestError(message, {
      code:
        code ||
        (isQuotaExhausted(raw) ? QUOTA_EXHAUSTED_CODE : isInvalidApiKey(raw) ? INVALID_API_KEY_CODE : undefined),
      sessionId: nextSessionId,
      keySource,
      assistantMessageId,
      userMessageId
    });
  }
  return { sessionId: nextSessionId };
}

/** 协作停止的超时：cancel 请求发出后流仍未收尾，就放弃等待、直接断开。 */
export const CANCEL_STREAM_GRACE_MS = 8000;

/**
 * 请求后端协作停止某个会话的进行中流。
 * 后端对已结束/不存在的流幂等返回成功；网络失败或超时（内置 signal）时返回 false / 抛错。
 */
export async function requestCancelChatStream(sessionId: string, timeoutMs = CANCEL_STREAM_GRACE_MS): Promise<boolean> {
  const token = safeParse(getCache('STORE_USER'))?.state?.token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/chat/stream/cancel', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ sessionId })
    });
    return res.ok;
  } finally {
    clearTimeout(timer);
  }
}

/** 当前部署的可选模型与默认模型。可用性由服务端按已配置的 API Key 计算。 */
export const requestChatModels = async () => {
  const res = await requestGet<ChatModelList>('/api/chat/models');
  if (res.code !== ApiResponseCode.SUCCESS || !Array.isArray(res.data?.models)) {
    throw new Error(res.message || '模型列表加载失败');
  }
  return {
    models: res.data.models,
    defaultModelId: typeof res.data.defaultModelId === 'string' ? res.data.defaultModelId.trim() : ''
  };
};

export type CompressSummaryResult = {
  contextSummary: string;
  summaryUpToMessageId: number;
};

/** 压缩会话早期对话为上下文摘要（保留最近 4 条消息；失败不覆盖已有摘要）。 */
export const requestChatCompress = async (sessionId: string, modelId?: string): Promise<CompressSummaryResult> => {
  const res = await requestPost<CompressSummaryResult | null>('/api/chat/compress', {
    sessionId,
    ...(modelId ? { modelId } : {})
  });
  const data = res.data;
  if (
    res.code !== ApiResponseCode.SUCCESS ||
    !data ||
    typeof data.contextSummary !== 'string' ||
    !data.contextSummary.trim() ||
    !isPersistedMessageId(data.summaryUpToMessageId)
  ) {
    throw new Error(res.message || '压缩早期对话失败，请稍后重试');
  }
  return {
    contextSummary: data.contextSummary.trim(),
    summaryUpToMessageId: data.summaryUpToMessageId
  };
};

import type { ChatModelOption } from '@/services/api/chat';

export type ThinkingMode = 'optional' | 'always' | 'unsupported';

export type ThinkingControl = {
  mode: ThinkingMode | 'unknown';
  enabled: boolean;
  locked: boolean;
  disabled: boolean;
  pressed: boolean;
  tooltip: string;
};

export type ModelAvailability = {
  option: ChatModelOption | null;
  unavailable: boolean;
  reason: string;
  anyAvailable: boolean;
};

const isThinkingMode = (value: unknown): value is ThinkingMode =>
  value === 'optional' || value === 'always' || value === 'unsupported';

export const getModelOption = (models: readonly ChatModelOption[], modelId?: string | null): ChatModelOption | null => {
  const key = modelId?.trim().toLowerCase();
  if (!key) return null;
  return models.find((item) => item.id.toLowerCase() === key) || null;
};

/** 判断当前模型是否可用；不在当前部署目录中的存量模型按已下线处理。 */
export const resolveModelAvailability = (
  models: readonly ChatModelOption[],
  modelId?: string | null
): ModelAvailability => {
  const option = getModelOption(models, modelId);
  const anyAvailable = models.some((item) => item.available);
  if (option) {
    return {
      option,
      unavailable: !option.available,
      reason: option.unavailableReason?.trim() || '该模型当前不可用',
      anyAvailable
    };
  }
  if (!models.length) {
    return { option: null, unavailable: false, reason: '', anyAvailable: false };
  }
  return {
    option: null,
    unavailable: true,
    reason: '该模型已下线或不在当前部署的可选列表中',
    anyAvailable
  };
};

/**
 * 深度思考胶囊状态：严格消费服务端 thinkingMode / defaultThinking。
 * optional 按会话记忆（remembered 为空时回退 defaultThinking）；always 固定开启；unsupported 禁用。
 */
export const resolveThinkingControl = (options: {
  option?: ChatModelOption | null;
  remembered?: boolean;
  streaming?: boolean;
  unavailable?: boolean;
}): ThinkingControl => {
  const { option, remembered, streaming, unavailable } = options;
  const rawMode = option?.thinkingMode;
  const mode: ThinkingMode | 'unknown' = isThinkingMode(rawMode) ? rawMode : 'unknown';

  let enabled = false;
  if (mode === 'optional') {
    enabled = typeof remembered === 'boolean' ? remembered : Boolean(option?.defaultThinking);
  } else if (mode === 'always') {
    enabled = true;
  }

  if (streaming) {
    return {
      mode,
      enabled: false,
      locked: false,
      disabled: true,
      pressed: false,
      tooltip: '正在生成回复，请等待完成或停止后再切换'
    };
  }
  if (unavailable) {
    return {
      mode,
      enabled: false,
      locked: false,
      disabled: true,
      pressed: false,
      tooltip: '当前模型不可用'
    };
  }
  if (!option || mode === 'unknown') {
    return {
      mode: 'unknown',
      enabled: false,
      locked: false,
      disabled: true,
      pressed: false,
      tooltip: '暂无法确认该模型的思考能力'
    };
  }
  if (mode === 'always') {
    return {
      mode,
      enabled: true,
      locked: true,
      disabled: true,
      pressed: true,
      tooltip: '该模型固定开启深度思考'
    };
  }
  if (mode === 'unsupported') {
    return {
      mode,
      enabled: false,
      locked: false,
      disabled: true,
      pressed: false,
      tooltip: '当前模型不支持深度思考'
    };
  }
  return {
    mode,
    enabled,
    locked: false,
    disabled: false,
    pressed: enabled,
    tooltip: enabled ? '点击关闭深度思考' : '点击开启深度思考'
  };
};

/** 发送请求时携带的 enableThinking：always 固定 true，unsupported 不传，optional 按会话状态。 */
export const resolveEnableThinking = (
  option: ChatModelOption | null | undefined,
  remembered?: boolean
): boolean | undefined => {
  if (!option) return undefined;
  if (option.thinkingMode === 'always') return true;
  if (option.thinkingMode === 'unsupported') return undefined;
  if (option.thinkingMode !== 'optional') return undefined;
  return typeof remembered === 'boolean' ? remembered : Boolean(option.defaultThinking);
};

/** 失败消息可切换的其他可用模型（排除当前失败消息绑定的模型）。 */
export const getAlternativeModels = (
  models: readonly ChatModelOption[],
  currentModelId?: string | null
): ChatModelOption[] => {
  const current = currentModelId?.trim().toLowerCase() || '';
  return models.filter((item) => item.available && item.id.toLowerCase() !== current);
};

export const thinkingModeLabel = (mode?: ChatModelOption['thinkingMode']): string => {
  if (mode === 'optional') return '可切换思考';
  if (mode === 'always') return '固定思考';
  if (mode === 'unsupported') return '无思考链';
  return '';
};

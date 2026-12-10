export type SelectableModelLike = {
  id: string;
  available: boolean;
  provider?: string;
  unavailableReason?: string | null;
};

export type ProviderModelGroup<T extends SelectableModelLike = SelectableModelLike> = {
  provider: string;
  label: string;
  models: T[];
  availableCount: number;
};

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  dashscope: '通义千问',
  openai_compatible: 'DeepSeek'
};

export const getModelProviderLabel = (provider?: string): string => {
  if (!provider) return '其他模型';
  return PROVIDER_DISPLAY_NAMES[provider] || provider;
};

/**
 * 新会话实际使用的模型：个人默认（当前可用）优先，否则系统默认（当前可用），否则第一个可用模型。
 */
export const resolveEffectiveModelId = (
  savedDefaultId: string | null | undefined,
  models: readonly SelectableModelLike[],
  systemDefaultId: string
): string => {
  const saved = savedDefaultId?.trim() || '';
  if (saved && models.some((item) => item.id === saved && item.available)) return saved;

  const system = systemDefaultId?.trim() || '';
  if (system && models.some((item) => item.id === system && item.available)) return system;

  const firstAvailable = models.find((item) => item.available)?.id;
  if (firstAvailable) return firstAvailable;

  return system || saved;
};

/**
 * 解析当前真正可用且生效的模型 ID。
 * 若候选模型不可用或全部模型均不可用，返回空字符串，避免界面把不可用模型误标为「已生效」。
 */
export const resolveAvailableEffectiveModelId = (
  savedDefaultId: string | null | undefined,
  models: readonly SelectableModelLike[],
  systemDefaultId: string,
  preferredEffectiveId?: string | null
): string => {
  const preferred = preferredEffectiveId?.trim() || '';
  if (preferred && models.some((item) => item.id === preferred && item.available)) {
    return preferred;
  }

  const candidate = resolveEffectiveModelId(savedDefaultId, models, systemDefaultId);
  if (candidate && models.some((item) => item.id === candidate && item.available)) {
    return candidate;
  }

  return '';
};

/** 仅当模型本身可用且等于生效模型 ID 时，才判定为「已生效」。 */
export const isModelEffective = (model: SelectableModelLike, effectiveAvailableModelId: string): boolean =>
  Boolean(model.available && effectiveAvailableModelId && model.id === effectiveAvailableModelId);

/** 按模型提供商分组，保留原始顺序并统计各组可用数量。 */
export const groupModelsByProvider = <T extends SelectableModelLike>(models: readonly T[]): ProviderModelGroup<T>[] => {
  const groups = new Map<string, ProviderModelGroup<T>>();
  for (const model of models) {
    const provider = model.provider || 'other';
    const existing = groups.get(provider);
    if (existing) {
      existing.models.push(model);
      if (model.available) existing.availableCount += 1;
    } else {
      groups.set(provider, {
        provider,
        label: getModelProviderLabel(provider),
        models: [model],
        availableCount: model.available ? 1 : 0
      });
    }
  }
  return [...groups.values()];
};

export const unavailableReasons = (models: readonly { available: boolean; unavailableReason?: string | null }[]) => {
  const seen = new Set<string>();
  const reasons: string[] = [];
  for (const item of models) {
    const reason = item.unavailableReason?.trim();
    if (item.available || !reason || seen.has(reason)) continue;
    seen.add(reason);
    reasons.push(reason);
  }
  return reasons;
};

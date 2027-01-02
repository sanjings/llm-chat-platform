import { CompressOutlined, DeleteOutlined, ReloadOutlined, SwapOutlined, WarningOutlined } from '@ant-design/icons';
import { Button, Dropdown, Tooltip } from 'antd';
import { useEffect, useRef } from 'react';
import type { ChatModelOption } from '@/services/api/chat';
import {
  formatCompactNumber,
  formatTokenTotal,
  SUMMARY_MAX_CHARS,
  type CompressPlan,
  type ContextBudget,
  type SummaryControlState,
  type SummaryDraftState
} from '@/utils/contextBudget';
import './index.scss';

const formatErrorSentence = (message: string): string => {
  const trimmed = message.trim();
  if (!trimmed) return '压缩失败，请稍后重试。';
  return /[。.!！]$/.test(trimmed) ? trimmed : `${trimmed}。`;
};

const ContextRing = ({ percent }: { percent: number }) => {
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(100, Math.max(0, percent)) / 100);
  return (
    <svg className="context-ring" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <circle className="context-ring__track" cx="7" cy="7" r={radius} fill="none" strokeWidth="1.8" />
      <circle
        className="context-ring__progress"
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        strokeWidth="1.8"
        strokeDasharray={circumference.toFixed(1)}
        strokeDashoffset={offset.toFixed(1)}
        strokeLinecap="round"
      />
    </svg>
  );
};

const SwitchModelButton = ({
  otherModels,
  disabled,
  onSwitchModel
}: {
  otherModels: ChatModelOption[];
  disabled?: boolean;
  onSwitchModel: (modelId: string) => void;
}) => {
  if (!otherModels.length) return null;
  return (
    <Dropdown
      trigger={['click']}
      disabled={disabled}
      menu={{
        items: otherModels.map((item) => ({ key: item.id, label: item.id })),
        onClick: ({ key }) => onSwitchModel(key)
      }}>
      <Button size="small" icon={<SwapOutlined />} disabled={disabled}>
        切换可用模型
      </Button>
    </Dropdown>
  );
};

export type ContextOccupancyPillProps = {
  budget: ContextBudget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summaryActive: boolean;
  plan: CompressPlan;
  controls: SummaryControlState;
  compressing: boolean;
  compressError: string | null;
  streaming: boolean;
  activeModelId: string;
  otherModels: ChatModelOption[];
  onCompress: () => void;
  onOpenSummaryCard: () => void;
  onSwitchModel: (modelId: string) => void;
};

export const ContextOccupancyPill = ({
  budget,
  open,
  onOpenChange,
  summaryActive,
  plan,
  controls,
  compressing,
  compressError,
  streaming,
  activeModelId,
  otherModels,
  onCompress,
  onOpenSummaryCard,
  onSwitchModel
}: ContextOccupancyPillProps) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        onOpenChange(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onOpenChange(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onOpenChange]);

  const prefix = summaryActive ? '上下文已压缩' : '上下文占用';
  const valueLabel = summaryActive ? '已压缩' : `${budget.percent}%`;

  let notice: { tone: 'warn' | 'brand'; text: string } | null = null;
  if (summaryActive) {
    if (budget.highRisk) {
      notice = { tone: 'warn', text: '当前摘要与近期消息仍接近上下文上限，可再次压缩早期对话。' };
    } else {
      notice = {
        tone: 'brand',
        text:
          budget.summaryCoveredCount > 0
            ? `已启用上下文摘要（覆盖前 ${budget.summaryCoveredCount} 条消息），全部原始历史保留可查。`
            : '已启用上下文摘要，全部原始历史保留可查。'
      };
    }
  } else if (budget.willTruncate) {
    notice = { tone: 'warn', text: '早期消息已被滑窗裁剪，建议压缩早期对话以保留关键前提。' };
  } else if (budget.nearLimit) {
    notice = { tone: 'warn', text: '早期消息即将触发滑窗裁剪，建议压缩早期对话以保留关键前提。' };
  }

  const compressCount = plan.coveredCount > 0 ? plan.newCount || plan.coveredCount : 0;

  return (
    <div className="context-pill-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`context-pill context-pill--${budget.state}`}
        aria-label={`${prefix} ${budget.percent}%`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}>
        <ContextRing percent={budget.percent} />
        <span className="context-pill__label">上下文</span>
        <span className="context-pill__value tabular">{valueLabel}</span>
      </button>
      {open ? (
        <div className="context-popover" role="dialog" aria-label="会话上下文占用详情">
          <div className="context-popover__head">
            <span>上下文窗口占用</span>
            <span className={`context-popover__percent context-popover__percent--${budget.state} tabular`}>
              {summaryActive ? `已压缩 ${budget.percent}%` : `${budget.percent}%`}
            </span>
          </div>
          <div className="context-bar">
            <div
              className={`context-bar__fill context-bar__fill--${budget.state}`}
              style={{ width: `${budget.percent}%` }}
            />
          </div>
          <div className="context-stats">
            <div className="context-stat">
              <small>有效上下文</small>
              <b className="tabular">
                {summaryActive
                  ? `摘要 + ${budget.remainingCount} 条`
                  : `${budget.effectiveCount} / ${budget.maxMessages} 条`}
              </b>
            </div>
            <div className="context-stat">
              <small>估算字符 / 上限</small>
              <b className="tabular">
                {formatCompactNumber(budget.estimatedChars)} / {formatCompactNumber(budget.maxChars)}
              </b>
            </div>
            <div className="context-stat">
              <small>会话累计 Token</small>
              <b className="tabular">
                {budget.totalTokens === null ? '暂无数据' : formatTokenTotal(budget.totalTokens)}
              </b>
            </div>
            <div className="context-stat">
              <small>摘要状态</small>
              <b>{summaryActive ? '已启用' : '未压缩'}</b>
            </div>
          </div>
          {notice ? (
            <div className={`context-notice context-notice--${notice.tone}`}>
              {notice.tone === 'warn' ? (
                <WarningOutlined className="context-notice__icon" />
              ) : (
                <CompressOutlined className="context-notice__icon" />
              )}
              <span>{notice.text}</span>
            </div>
          ) : null}
          {compressing ? (
            <div className="context-status" role="status">
              <span className="summary-pulse" />
              <span>
                正在压缩早期 {compressCount > 0 ? `${compressCount} 条` : ''}消息… 使用 {activeModelId}
              </span>
            </div>
          ) : null}
          {compressError ? (
            <div className="context-notice context-notice--warn" role="alert">
              <WarningOutlined className="context-notice__icon" />
              <div className="context-notice__body">
                <div>
                  <strong>压缩失败：</strong>
                  {formatErrorSentence(compressError)}已有历史消息与原摘要未受影响。
                </div>
                <div className="context-notice__actions">
                  <SwitchModelButton
                    otherModels={otherModels}
                    disabled={streaming || compressing}
                    onSwitchModel={onSwitchModel}
                  />
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    disabled={streaming || compressing}
                    onClick={onCompress}>
                    重试压缩
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
          <div className="context-popover__actions">
            {summaryActive ? (
              <>
                {plan.canCompress && !streaming ? (
                  <Button size="small" icon={<CompressOutlined />} loading={compressing} onClick={onCompress}>
                    压缩新增对话
                  </Button>
                ) : null}
                <Button size="small" type="primary" onClick={onOpenSummaryCard}>
                  查看 / 编辑摘要
                </Button>
              </>
            ) : (
              <Tooltip
                title={controls.compressDisabled ? controls.compressDisabledReason : ''}
                trigger={['hover', 'focus']}>
                <span className="context-action-wrap" tabIndex={controls.compressDisabled ? 0 : -1}>
                  <Button
                    size="small"
                    type="primary"
                    icon={<CompressOutlined />}
                    loading={compressing}
                    disabled={controls.compressDisabled}
                    onClick={onCompress}>
                    压缩早期对话
                  </Button>
                </span>
              </Tooltip>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export const SummaryDivider = ({
  coveredCount,
  cardOpen,
  onToggle
}: {
  coveredCount: number;
  cardOpen: boolean;
  onToggle: () => void;
}) => (
  <div className="summary-divider">
    <button
      type="button"
      className="summary-divider__pill"
      aria-expanded={cardOpen}
      aria-controls="context-summary-card"
      onClick={onToggle}>
      <CompressOutlined />
      <span>
        {coveredCount > 0 ? `以上 ${coveredCount} 条消息已压缩为上下文摘要` : '已启用上下文摘要'} ·{' '}
        {cardOpen ? '收起管理' : '查看 / 编辑'}
      </span>
    </button>
  </div>
);

export const SummaryLoadingCard = ({ count, modelId }: { count: number; modelId: string }) => (
  <div className="summary-card summary-card--loading" role="status">
    <div className="summary-card__head">
      <span className="summary-card__title">
        <span className="summary-pulse" />
        {count > 0 ? `正在压缩早期 ${count} 条消息…` : '正在压缩早期对话…'}
      </span>
      <span className="summary-card__model">使用 {modelId}</span>
    </div>
    <div className="summary-card__loading-note">
      压缩过程中不会删除任何历史消息；如已有旧摘要，失败时将保持原摘要不被覆盖。
    </div>
  </div>
);

const CompressErrorAlert = ({
  message,
  streaming,
  compressing,
  otherModels,
  onRetryCompress,
  onSwitchModel
}: {
  message: string;
  streaming: boolean;
  compressing: boolean;
  otherModels: ChatModelOption[];
  onRetryCompress: () => void;
  onSwitchModel: (modelId: string) => void;
}) => (
  <div className="summary-card__alert" role="alert">
    <div className="summary-card__alert-row">
      <WarningOutlined className="summary-card__alert-icon" />
      <span>
        <strong>压缩失败：</strong>
        {formatErrorSentence(message)}已有历史消息与原摘要未受影响。
      </span>
    </div>
    <div className="summary-card__alert-actions">
      <SwitchModelButton otherModels={otherModels} disabled={streaming || compressing} onSwitchModel={onSwitchModel} />
      <Button size="small" icon={<ReloadOutlined />} disabled={streaming || compressing} onClick={onRetryCompress}>
        重试压缩
      </Button>
    </div>
  </div>
);

export const SummaryErrorCard = ({
  message,
  streaming,
  compressing,
  otherModels,
  onRetryCompress,
  onSwitchModel
}: {
  message: string;
  streaming: boolean;
  compressing: boolean;
  otherModels: ChatModelOption[];
  onRetryCompress: () => void;
  onSwitchModel: (modelId: string) => void;
}) => (
  <div className="summary-card">
    <div className="summary-card__head">
      <span className="summary-card__title">压缩早期对话</span>
    </div>
    <CompressErrorAlert
      message={message}
      streaming={streaming}
      compressing={compressing}
      otherModels={otherModels}
      onRetryCompress={onRetryCompress}
      onSwitchModel={onSwitchModel}
    />
  </div>
);

export type SummaryCardProps = {
  coveredCount: number;
  draft: string;
  onDraftChange: (value: string) => void;
  draftState: SummaryDraftState;
  historyExpanded: boolean;
  onToggleHistory: () => void;
  controls: SummaryControlState;
  saving: boolean;
  clearing: boolean;
  compressing: boolean;
  compressError: string | null;
  actionError: string | null;
  streaming: boolean;
  otherModels: ChatModelOption[];
  onSave: () => void;
  onClear: () => void;
  onClose: () => void;
  onRetryCompress: () => void;
  onSwitchModel: (modelId: string) => void;
};

export const SummaryCard = ({
  coveredCount,
  draft,
  onDraftChange,
  draftState,
  historyExpanded,
  onToggleHistory,
  controls,
  saving,
  clearing,
  compressing,
  compressError,
  actionError,
  streaming,
  otherModels,
  onSave,
  onClear,
  onClose,
  onRetryCompress,
  onSwitchModel
}: SummaryCardProps) => (
  <div className="summary-card" id="context-summary-card">
    <div className="summary-card__head">
      <span className="summary-card__title">
        {coveredCount > 0 ? `上下文摘要（已覆盖前 ${coveredCount} 条消息）` : '上下文摘要'}
      </span>
      <Button size="small" onClick={onToggleHistory} aria-expanded={historyExpanded}>
        {historyExpanded
          ? '收起已压缩历史'
          : coveredCount > 0
            ? `展开查看已压缩的 ${coveredCount} 条原消息`
            : '展开已压缩历史'}
      </Button>
    </div>
    {compressError ? (
      <CompressErrorAlert
        message={compressError}
        streaming={streaming}
        compressing={compressing}
        otherModels={otherModels}
        onRetryCompress={onRetryCompress}
        onSwitchModel={onSwitchModel}
      />
    ) : null}
    {actionError ? (
      <div className="summary-card__error" role="alert">
        {actionError}
      </div>
    ) : null}
    <textarea
      className="summary-card__textarea"
      aria-label="上下文摘要内容"
      placeholder="输入上下文摘要…"
      value={draft}
      disabled={controls.editDisabled}
      onChange={(event) => onDraftChange(event.target.value)}
    />
    <div className="summary-card__meta">
      <span>保留全部原始历史；若编辑或重新生成锚点前的早期消息，将自动清空失效摘要</span>
      <span className={`tabular${draftState.overLimit ? ' summary-card__count--over' : ''}`}>
        {draftState.count.toLocaleString()} / {SUMMARY_MAX_CHARS.toLocaleString()}
      </span>
    </div>
    {draftState.overLimit ? (
      <div className="summary-card__error" role="alert">
        摘要不能超过 {SUMMARY_MAX_CHARS.toLocaleString()} 字
      </div>
    ) : null}
    <div className="summary-card__foot">
      <Tooltip title={controls.clearDisabled ? controls.clearDisabledReason : ''} trigger={['hover', 'focus']}>
        <span className="context-action-wrap" tabIndex={controls.clearDisabled ? 0 : -1}>
          <Button
            size="small"
            type="text"
            danger
            icon={<DeleteOutlined />}
            loading={clearing}
            disabled={controls.clearDisabled}
            onClick={onClear}>
            清除摘要
          </Button>
        </span>
      </Tooltip>
      <div className="summary-card__foot-right">
        <Button size="small" onClick={onClose}>
          收起
        </Button>
        <Tooltip title={controls.saveDisabled ? controls.saveDisabledReason : ''} trigger={['hover', 'focus']}>
          <span className="context-action-wrap" tabIndex={controls.saveDisabled ? 0 : -1}>
            <Button size="small" type="primary" loading={saving} disabled={controls.saveDisabled} onClick={onSave}>
              保存摘要
            </Button>
          </span>
        </Tooltip>
      </div>
    </div>
  </div>
);

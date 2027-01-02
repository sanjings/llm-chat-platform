import {
  CheckOutlined,
  CopyOutlined,
  DownOutlined,
  ReloadOutlined,
  SettingOutlined,
  ShareAltOutlined,
  StopOutlined,
  SwapOutlined
} from '@ant-design/icons';
import { App as AntdApp, Button, Dropdown, Modal, Tooltip, type MenuProps } from 'antd';
import { memo, useEffect, useRef, useState } from 'react';
import Markdown from '@/components/Markdown';
import { useAppStore, selectResolvedTheme } from '@/store/app';
import { stripMarkdownToPlainText, truncateForShareCard } from '@/utils/plainText';
import { ResponseFormatType } from '@/constants/chat';
import { DRAFT_SESSION_KEY, useChatStore, type Message } from '@/store/chat';
import { copyTextToClipboard } from '@/utils/codeBlock';
import { formatTokenSplit, formatTokenTotal, resolveMessageUsage } from '@/utils/contextBudget';
import { parseFileBlocks, extLabel, formatSize } from '@/utils/fileContext';
import {
  isPersistedMessageId,
  REGENERATE_EARLIER_CONFIRM_CONTENT,
  runRegenerateWithConfirm
} from '@/utils/messageRewrite';
import { isQuotaExhaustedNotice } from '@/utils/quotaExhausted';
import type { ChatModelOption } from '@/services/api/chat';
import { getAlternativeModels } from '@/utils/chatModels';
import { getModelProviderLabel } from '@/utils/defaultModel';
import './item.scss';

const COPY_FEEDBACK_MS = 1600;

const ReasoningBlock = ({ text, generating }: { text: string; generating: boolean }) => {
  const [expanded, setExpanded] = useState(generating);
  const [elapsed, setElapsed] = useState(0);
  const manualRef = useRef(false);
  const prevGeneratingRef = useRef(generating);
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    if (generating) {
      if (startRef.current === null) startRef.current = Date.now();
      if (!prevGeneratingRef.current) {
        manualRef.current = false;
        setExpanded(true);
      }
    } else if (prevGeneratingRef.current && startRef.current !== null) {
      const seconds = Math.max(1, Math.round((Date.now() - startRef.current) / 1000));
      setElapsed(seconds);
      if (!manualRef.current) setExpanded(false);
      startRef.current = null;
    }
    prevGeneratingRef.current = generating;
  }, [generating]);

  const label = generating ? '思考中…' : elapsed > 0 ? `已思考 ${elapsed} 秒` : '思考过程';

  return (
    <details className="message-reasoning" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary onClick={() => (manualRef.current = true)}>{label}</summary>
      <div className="message-reasoning-body">{text}</div>
    </details>
  );
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image load failed'));
    image.src = src;
  });
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const result: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph) {
      result.push('');
      continue;
    }
    let line = '';
    for (const char of paragraph) {
      const testLine = line + char;
      if (ctx.measureText(testLine).width > maxWidth && line) {
        result.push(line);
        line = char;
      } else {
        line = testLine;
      }
    }
    if (line) result.push(line);
  }
  return result.length ? result : [''];
}

const MsgItem = ({
  msg,
  sessionId,
  modelId,
  fallbackModelId,
  models,
  modelsLoaded = true,
  thinkingEnabled,
  onModelSwitched,
  onGoSettings,
  systemPrompt,
  hasFollowing = false,
  summaryUpToMessageId,
  onSummaryCleared,
  onSessionCreated,
  onSessionUpdated
}: {
  msg: Message;
  sessionId: string | null;
  modelId?: string;
  fallbackModelId?: string | null;
  models?: ChatModelOption[];
  modelsLoaded?: boolean;
  thinkingEnabled?: boolean;
  onModelSwitched?: (modelId: string) => void;
  onGoSettings?: () => void;
  systemPrompt?: string | null;
  hasFollowing?: boolean;
  summaryUpToMessageId?: number | null;
  onSummaryCleared?: () => void;
  onSessionCreated?: (sessionId: string) => void;
  onSessionUpdated?: () => void;
}) => {
  const isUser = msg.role === 'user';
  const sessionKey = sessionId ?? DRAFT_SESSION_KEY;
  const stream = useChatStore((state) => state.streamBySession[sessionKey]);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const stopSessionStream = useChatStore((state) => state.stopSessionStream);
  const streaming = stream?.status === 'streaming';
  const generating = streaming && Boolean(msg.requestId) && msg.requestId === stream?.requestId;
  const streamError = !streaming && stream?.status === 'error' ? stream?.error : null;
  const isFailedMessage = Boolean(streamError && msg.requestId && msg.requestId === stream?.requestId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(msg.content || '');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [plainCopied, setPlainCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [retryMenuOpen, setRetryMenuOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const resolvedTheme = useAppStore(selectResolvedTheme);
  const { message: antdMessage } = AntdApp.useApp();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const failureNotice = !isUser && isQuotaExhaustedNotice(msg.content);
  const canRewrite = Boolean(sessionId) && isPersistedMessageId(msg.id) && !streaming && !busy;
  const canEdit = isUser && canRewrite;
  const canRegenerate = !isUser && canRewrite && !generating && !isFailedMessage;
  const canCopyAssistant = !isUser && !generating && Boolean(msg.content?.trim());
  const isEditing = editing && !streaming && !generating;
  const failedModelId = msg.modelId?.trim() || modelId?.trim() || '';
  const modelList = models ?? [];
  const anyAvailable = modelList.some((item) => item.available);
  const otherAvail = getAlternativeModels(modelList, failedModelId);
  const modelTag = !isUser && !generating ? msg.modelId?.trim() || fallbackModelId?.trim() || null : null;
  const usage = !isUser && !generating ? resolveMessageUsage(msg) : null;
  const inSummaryRange =
    isPersistedMessageId(msg.id) && isPersistedMessageId(summaryUpToMessageId) && msg.id <= summaryUpToMessageId;
  const retryDisabled = busy || !anyAvailable;
  const thinkingOption = typeof thinkingEnabled === 'boolean' ? { enableThinking: thinkingEnabled } : {};

  const handleRewriteSessionUpdated = () => {
    if (inSummaryRange) {
      onSummaryCleared?.();
      antdMessage.info('已修改摘要覆盖范围内的早期消息，失效摘要已自动清空');
    }
    onSessionUpdated?.();
  };

  const handleRewriteModelSwitched = (nextModelId: string) => {
    if (inSummaryRange) {
      onSummaryCleared?.();
      antdMessage.info('已修改摘要覆盖范围内的早期消息，失效摘要已自动清空');
    }
    onModelSwitched?.(nextModelId);
  };

  const startEdit = () => {
    setDraft(msg.content || '');
    setEditing(true);
  };

  const confirmEdit = async () => {
    if (!sessionId || !isPersistedMessageId(msg.id) || !draft.trim() || busy) return;
    setBusy(true);
    setEditing(false);
    try {
      await sendMessage(sessionId, draft, modelId, ResponseFormatType.MARKDOWN, {
        editUserMessageId: msg.id,
        onSessionUpdated: inSummaryRange ? handleRewriteSessionUpdated : onSessionUpdated,
        ...thinkingOption
      });
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    if (!sessionId || !isPersistedMessageId(msg.id) || busy) return;
    setBusy(true);
    try {
      await sendMessage(sessionId, '', modelId, ResponseFormatType.MARKDOWN, {
        regenerateAssistantMessageId: msg.id,
        onSessionUpdated: inSummaryRange ? handleRewriteSessionUpdated : onSessionUpdated,
        ...thinkingOption
      });
    } finally {
      setBusy(false);
    }
  };

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (sessionId && isPersistedMessageId(msg.id)) {
        await sendMessage(
          sessionId,
          '',
          modelId,
          ResponseFormatType.MARKDOWN,
          {
            regenerateAssistantMessageId: msg.id,
            onSessionCreated,
            onSessionUpdated: inSummaryRange ? handleRewriteSessionUpdated : onSessionUpdated,
            onModelSwitched: inSummaryRange ? handleRewriteModelSwitched : onModelSwitched,
            ...thinkingOption
          },
          systemPrompt ?? undefined
        );
      } else {
        await sendMessage(
          sessionId,
          '',
          modelId,
          ResponseFormatType.MARKDOWN,
          {
            retryFailedLocal: {
              localId: msg.localId,
              id: msg.id,
              requestId: msg.requestId
            },
            onSessionCreated,
            onSessionUpdated,
            onModelSwitched,
            ...thinkingOption
          },
          systemPrompt ?? undefined
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateClick = () => {
    if (!sessionId || !isPersistedMessageId(msg.id) || busy) return;
    runRegenerateWithConfirm(
      hasFollowing,
      () => {
        void regenerate();
      },
      (onConfirm) => {
        Modal.confirm({
          title: '确认重新生成？',
          content: REGENERATE_EARLIER_CONFIRM_CONTENT,
          icon: null,
          okText: '继续',
          okType: 'danger',
          cancelText: '取消',
          onOk: () => onConfirm()
        });
      }
    );
  };

  const retryWithModel = async (targetModelId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (sessionId && isPersistedMessageId(msg.id)) {
        await sendMessage(
          sessionId,
          '',
          targetModelId,
          ResponseFormatType.MARKDOWN,
          {
            regenerateAssistantMessageId: msg.id,
            onSessionCreated,
            onSessionUpdated: inSummaryRange ? handleRewriteSessionUpdated : onSessionUpdated,
            onModelSwitched: inSummaryRange ? handleRewriteModelSwitched : onModelSwitched,
            ...thinkingOption
          },
          systemPrompt ?? undefined
        );
      } else {
        await sendMessage(
          sessionId,
          '',
          targetModelId,
          ResponseFormatType.MARKDOWN,
          {
            retryFailedLocal: {
              localId: msg.localId,
              id: msg.id,
              requestId: msg.requestId
            },
            onSessionCreated,
            onSessionUpdated,
            onModelSwitched,
            ...thinkingOption
          },
          systemPrompt ?? undefined
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const retryMenuItems: MenuProps['items'] = [
    {
      type: 'group',
      key: 'switch-retry-models',
      label: '选择其他可用模型重试',
      children: otherAvail.map((item) => ({
        key: item.id,
        label: (
          <div className="pop-item-main">
            <div className="pop-item-name">
              <span>{item.id}</span>
              <span className="pop-item-cap">{getModelProviderLabel(item.provider)}</span>
            </div>
          </div>
        )
      }))
    }
  ];

  const handleCopyAssistant = async () => {
    const content = msg.content?.trim();
    if (!content) return;
    const ok = await copyTextToClipboard(content);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, COPY_FEEDBACK_MS);
  };

  const handleCopyPlainText = async () => {
    const plain = stripMarkdownToPlainText(msg.content || '');
    if (!plain) return;
    const ok = await copyTextToClipboard(plain);
    if (!ok) return;
    setPlainCopied(true);
    window.setTimeout(() => setPlainCopied(false), COPY_FEEDBACK_MS);
  };

  const shareCardText = truncateForShareCard(msg.content || '');

  const renderShareCardCanvas = async (): Promise<Blob | null> => {
    const canvas = document.createElement('canvas');
    const scale = 2;
    const width = 360 * scale;
    const padding = 20 * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.font = `${14 * scale}px sans-serif`;
    const lines = wrapText(ctx, shareCardText, width - padding * 2);
    const lineHeight = 22 * scale;
    const height = padding + 24 * scale + lines.length * lineHeight + 16 * scale + 40 * scale + padding;
    canvas.width = width;
    canvas.height = height;
    const ctx2 = canvas.getContext('2d');
    if (!ctx2) return null;
    const iconSrc = resolvedTheme === 'dark' ? '/vento-dark-64x64.png' : '/vento-light-64x64.png';
    let icon: HTMLImageElement | null = null;
    try {
      icon = await loadImage(iconSrc);
    } catch {
      icon = null;
    }
    const grad = ctx2.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, resolvedTheme === 'dark' ? '#1b2a42' : '#e8eefa');
    grad.addColorStop(1, resolvedTheme === 'dark' ? '#171a21' : '#ffffff');
    ctx2.fillStyle = grad;
    ctx2.fillRect(0, 0, width, height);
    ctx2.fillStyle = resolvedTheme === 'dark' ? '#f5f7fa' : '#111318';
    ctx2.font = `${14 * scale}px sans-serif`;
    let y = padding + 24 * scale;
    for (const line of lines) {
      ctx2.fillText(line, padding, y);
      y += lineHeight;
    }
    const footerY = height - padding;
    const iconSize = 16 * scale;
    if (icon) {
      ctx2.drawImage(icon, padding, footerY - iconSize, iconSize, iconSize);
    }
    ctx2.fillStyle = resolvedTheme === 'dark' ? '#a1a8b8' : '#525866';
    ctx2.font = `${11 * scale}px sans-serif`;
    ctx2.fillText('Vento · 由 AI 生成，仅供参考', padding + (icon ? iconSize + 6 * scale : 0), footerY);
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
  };

  const handleSaveShareImage = async () => {
    const blob = await renderShareCardCanvas();
    if (!blob) return;
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vento-share-card.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const handleCopyShareImage = async () => {
    const blob = await renderShareCardCanvas();
    if (!blob) {
      antdMessage.error('复制图片失败');
      return;
    }
    try {
      if (navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        antdMessage.success('已复制图片');
      } else {
        antdMessage.error('当前环境不支持复制图片');
      }
    } catch {
      antdMessage.error('复制图片失败');
    }
  };

  const className = [
    'message-item',
    isUser ? 'message-item--user' : 'message-item--assistant',
    failureNotice || isFailedMessage ? 'message-item--failure' : '',
    isEditing ? 'message-item--editing' : '',
    generating ? 'message-item--generating' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const parsedFiles = isUser ? parseFileBlocks(msg.content || '').files : [];
  const displayText = isUser ? parseFileBlocks(msg.content || '').text : msg.content || '';

  return (
    <>
      <div
        className={className}
        id={`chat-msg-${msg.localId || msg.id || ''}`}
        style={{ alignSelf: isUser ? 'flex-end' : 'flex-start' }}>
        {isEditing ? (
          <>
            <div className="message-item__status">编辑中</div>
            {inSummaryRange ? (
              <div className="message-item__summary-hint">该消息位于摘要覆盖范围内，编辑并发送后将自动清空失效摘要</div>
            ) : null}
            <textarea
              className="message-item__editor"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              autoFocus
            />
            <div className="message-item__actions">
              <button type="button" className="message-item__action" onClick={() => setEditing(false)}>
                取消
              </button>
              <button
                type="button"
                className="message-item__action message-item__action--primary"
                disabled={!draft.trim()}
                onClick={() => void confirmEdit()}>
                发送
              </button>
            </div>
          </>
        ) : (
          <>
            {msg.role === 'assistant' ? (
              <>
                {msg.reasoning?.trim() ? <ReasoningBlock text={msg.reasoning} generating={generating} /> : null}
                {msg.content ? <Markdown streaming={generating}>{msg.content}</Markdown> : null}
                {generating ? (
                  <div className="message-item__generating-bar">
                    <span className="message-item__status">正在生成…</span>
                    <button
                      type="button"
                      className="message-item__action message-item__action--stop"
                      onClick={() => stopSessionStream(sessionId)}>
                      <StopOutlined />
                      <span>停止生成 · Esc</span>
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {parsedFiles.length > 0 && (
                  <div className="message-item__files">
                    {parsedFiles.map((file, index) => (
                      <div key={`${file.name}-${index}`} className="message-file-card">
                        <span className="message-file-card__icon">{extLabel(file.name)}</span>
                        <span className="message-file-card__grow">
                          <span className="message-file-card__name">{file.name}</span>
                          <span className="message-file-card__meta">
                            {formatSize(file.size)}
                            {file.lines ? ` · ${file.lines} 行` : ''}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {displayText ? <div className="message-item__body">{displayText}</div> : null}
              </>
            )}
            {canEdit ? (
              <div className="message-item__actions">
                <Tooltip
                  title={inSummaryRange ? '编辑摘要覆盖范围内的早期消息后，将自动清空失效摘要' : undefined}
                  trigger={['hover', 'focus']}>
                  <button type="button" className="message-item__action" onClick={startEdit}>
                    编辑
                  </button>
                </Tooltip>
              </div>
            ) : null}
            {!isUser && !generating && (canCopyAssistant || canRegenerate || isFailedMessage || modelTag || usage) ? (
              <div className="message-item__actions message-item__actions--assistant">
                {canCopyAssistant ? (
                  <button
                    type="button"
                    className={`message-item__action${copied ? ' message-item__action--copied' : ''}`}
                    aria-label={copied ? '已复制回复' : '复制回复'}
                    onClick={() => void handleCopyAssistant()}>
                    {copied ? <CheckOutlined /> : <CopyOutlined />}
                    <span>{copied ? '已复制' : '复制'}</span>
                  </button>
                ) : null}
                {canCopyAssistant ? (
                  <button
                    type="button"
                    className={`message-item__action${plainCopied ? ' message-item__action--copied' : ''}`}
                    aria-label="复制纯文本"
                    onClick={() => void handleCopyPlainText()}>
                    {plainCopied ? <CheckOutlined /> : <CopyOutlined />}
                    <span>{plainCopied ? '已复制' : '复制纯文本'}</span>
                  </button>
                ) : null}
                {canCopyAssistant ? (
                  <button
                    type="button"
                    className="message-item__action"
                    aria-label="生成分享卡片"
                    onClick={() => setShareOpen(true)}>
                    <ShareAltOutlined />
                    <span>生成分享图片</span>
                  </button>
                ) : null}
                {canRegenerate ? (
                  <button
                    type="button"
                    className="message-item__action"
                    aria-label="重新生成"
                    onClick={handleRegenerateClick}>
                    <ReloadOutlined />
                    <span>重新生成</span>
                  </button>
                ) : null}
                {isFailedMessage ? (
                  <>
                    <button
                      type="button"
                      className="message-item__action message-item__action--primary"
                      aria-label="一键重试"
                      disabled={retryDisabled}
                      onClick={() => void retry()}>
                      <ReloadOutlined />
                      <span>一键重试</span>
                    </button>
                    {otherAvail.length > 0 ? (
                      <Dropdown
                        trigger={['click']}
                        placement="topLeft"
                        open={retryMenuOpen}
                        onOpenChange={setRetryMenuOpen}
                        classNames={{ root: 'message-retry-dropdown' }}
                        menu={{
                          items: retryMenuItems,
                          onClick: ({ key }) => {
                            setRetryMenuOpen(false);
                            void retryWithModel(key);
                          }
                        }}>
                        <button
                          type="button"
                          className="message-item__action message-item__action--switch"
                          aria-label="切换模型重试"
                          aria-haspopup="menu"
                          aria-expanded={retryMenuOpen}
                          disabled={busy}
                          onClick={(event) => event.stopPropagation()}>
                          <SwapOutlined />
                          <span>切换模型重试</span>
                          <DownOutlined className="message-item__action-caret" />
                        </button>
                      </Dropdown>
                    ) : modelsLoaded ? (
                      <button
                        type="button"
                        className="message-item__action message-item__action--switch"
                        aria-label="去设置配置 Key"
                        onClick={() => onGoSettings?.()}>
                        <SettingOutlined />
                        <span>去设置配置 Key</span>
                      </button>
                    ) : null}
                  </>
                ) : null}
                {modelTag ? (
                  <span className="msg-model-tag" title="生成模型">
                    {modelTag}
                  </span>
                ) : null}
                {usage ? (
                  <Tooltip
                    title={formatTokenSplit(usage.promptTokens, usage.completionTokens)}
                    trigger={['hover', 'focus']}>
                    <span
                      className={`msg-token-tag tabular${modelTag ? '' : ' msg-token-tag--end'}`}
                      tabIndex={0}
                      aria-label={`本回复用量 ${formatTokenTotal(usage.total)}，${formatTokenSplit(usage.promptTokens, usage.completionTokens)}`}>
                      {formatTokenTotal(usage.total)}
                    </span>
                  </Tooltip>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
      <Modal open={shareOpen} title="分享卡片" onCancel={() => setShareOpen(false)} footer={null} width={400}>
        <div
          className="message-share-card"
          style={{ padding: '16px', borderRadius: 12, background: 'var(--surface-muted)' }}>
          <div style={{ whiteSpace: 'pre-wrap', color: 'var(--app-text)' }}>{shareCardText}</div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              marginTop: 14,
              fontSize: 11,
              color: 'var(--text-secondary)'
            }}>
            <img
              src={resolvedTheme === 'dark' ? '/vento-dark-64x64.png' : '/vento-light-64x64.png'}
              alt="Vento"
              width={16}
              height={16}
              style={{ borderRadius: 5 }}
            />
            <span>Vento · 由 AI 生成，仅供参考</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
          <Button onClick={() => void handleSaveShareImage()}>保存图片</Button>
          <Button onClick={() => void handleCopyShareImage()}>复制图片</Button>
        </div>
      </Modal>
    </>
  );
};

export default memo(MsgItem);

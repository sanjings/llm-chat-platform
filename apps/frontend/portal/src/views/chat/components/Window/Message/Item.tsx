import { CheckOutlined, CopyOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons';
import { Modal } from 'antd';
import { memo, useEffect, useRef, useState } from 'react';
import Markdown from '@/components/Markdown';
import { ResponseFormatType } from '@/constants/chat';
import { DRAFT_SESSION_KEY, useChatStore, type Message } from '@/store/chat';
import { copyTextToClipboard } from '@/utils/codeBlock';
import { parseFileBlocks, extLabel, formatSize } from '@/utils/fileContext';
import {
  isPersistedMessageId,
  REGENERATE_EARLIER_CONFIRM_CONTENT,
  runRegenerateWithConfirm
} from '@/utils/messageRewrite';
import { isQuotaExhaustedNotice } from '@/utils/quotaExhausted';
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

const MsgItem = ({
  msg,
  sessionId,
  modelId,
  systemPrompt,
  hasFollowing = false,
  onSessionUpdated
}: {
  msg: Message;
  sessionId: string | null;
  modelId?: string;
  systemPrompt?: string | null;
  hasFollowing?: boolean;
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
  const copyTimerRef = useRef<number | null>(null);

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
        onSessionUpdated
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
        onSessionUpdated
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
            onSessionUpdated
          },
          systemPrompt ?? undefined
        );
      } else {
        const messages = useChatStore.getState().messagesBySession[sessionKey] || [];
        const index = messages.findIndex((item) => item.localId === msg.localId || item.id === msg.id);
        let lastUserContent = '';
        for (let i = (index >= 0 ? index : messages.length) - 1; i >= 0; i -= 1) {
          if (messages[i].role === 'user' && messages[i].content?.trim()) {
            lastUserContent = messages[i].content.trim();
            break;
          }
        }
        if (lastUserContent) {
          await sendMessage(
            sessionId,
            lastUserContent,
            modelId,
            ResponseFormatType.MARKDOWN,
            {
              onSessionUpdated
            },
            systemPrompt ?? undefined
          );
        }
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

  const className = [
    'message-item',
    isUser ? 'message-item--user' : 'message-item--assistant',
    failureNotice ? 'message-item--failure' : '',
    isEditing ? 'message-item--editing' : '',
    generating ? 'message-item--generating' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const parsedFiles = isUser ? parseFileBlocks(msg.content || '').files : [];
  const displayText = isUser ? parseFileBlocks(msg.content || '').text : msg.content || '';

  return (
    <div
      className={className}
      id={`chat-msg-${msg.localId || msg.id || ''}`}
      style={{ alignSelf: isUser ? 'flex-end' : 'flex-start' }}>
      {isEditing ? (
        <>
          <div className="message-item__status">编辑中</div>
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
              {msg.reasoning ? <ReasoningBlock text={msg.reasoning} generating={generating} /> : null}
              {msg.content ? <Markdown>{msg.content}</Markdown> : null}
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
              <button type="button" className="message-item__action" onClick={startEdit}>
                编辑
              </button>
            </div>
          ) : null}
          {!isUser && !generating && (canCopyAssistant || canRegenerate) ? (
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
                <button
                  type="button"
                  className="message-item__action message-item__action--primary"
                  aria-label="一键重试"
                  disabled={busy}
                  onClick={() => void retry()}>
                  <ReloadOutlined />
                  <span>一键重试</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};

export default memo(MsgItem);

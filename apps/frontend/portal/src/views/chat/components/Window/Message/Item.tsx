import type { Message } from '@/store/chat';
import { memo, useEffect, useState } from 'react';
import Markdown from '@/components/Markdown';
import { isQuotaExhaustedNotice } from '@/utils/quotaExhausted';
import { isPersistedMessageId } from '@/utils/messageRewrite';
import { DRAFT_SESSION_KEY, useChatStore } from '@/store/chat';
import { ResponseFormatType } from '@/constants/chat';
import './item.scss';

const ReasoningBlock = ({ text }: { text: string }) => {
  const [expanded, setExpanded] = useState(true);

  return (
    <details className="message-reasoning" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>思考过程</summary>
      <div className="message-reasoning-body">{text}</div>
    </details>
  );
};

const MsgItem = ({
  msg,
  sessionId,
  modelId,
  onSessionUpdated
}: {
  msg: Message;
  sessionId: string | null;
  modelId?: string;
  onSessionUpdated?: () => void;
}) => {
  const isUser = msg.role === 'user';
  const sessionKey = sessionId ?? DRAFT_SESSION_KEY;
  const stream = useChatStore((state) => state.streamBySession[sessionKey]);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const streaming = stream?.status === 'streaming';
  const generating = streaming && Boolean(msg.requestId) && msg.requestId === stream?.requestId;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(msg.content || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(msg.content || '');
  }, [msg.content, editing]);

  useEffect(() => {
    if (streaming || generating) setEditing(false);
  }, [streaming, generating]);

  const failureNotice = !isUser && isQuotaExhaustedNotice(msg.content);
  const canRewrite = Boolean(sessionId) && isPersistedMessageId(msg.id) && !streaming && !busy;
  const canEdit = isUser && canRewrite;
  const canRegenerate = !isUser && canRewrite && !generating;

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

  const className = [
    'message-item',
    isUser ? 'message-item--user' : 'message-item--assistant',
    failureNotice ? 'message-item--failure' : '',
    editing ? 'message-item--editing' : '',
    generating ? 'message-item--generating' : ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={className} style={{ alignSelf: isUser ? 'flex-end' : 'flex-start' }}>
      {editing ? (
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
              {msg.reasoning ? <ReasoningBlock text={msg.reasoning} /> : null}
              {msg.content ? <Markdown>{msg.content}</Markdown> : null}
              {generating ? <div className="message-item__status">正在生成…</div> : null}
            </>
          ) : (
            <div className="message-item__body">{msg.content}</div>
          )}
          {canEdit ? (
            <div className="message-item__actions">
              <button type="button" className="message-item__action" onClick={() => setEditing(true)}>
                编辑
              </button>
            </div>
          ) : null}
          {canRegenerate ? (
            <div className="message-item__actions">
              <button type="button" className="message-item__action" onClick={() => void regenerate()}>
                重新生成
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};

export default memo(MsgItem);

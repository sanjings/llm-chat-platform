import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'antd';
import { ArrowUpOutlined, PauseOutlined } from '@ant-design/icons';
import './index.scss';
import { DRAFT_SESSION_KEY, useChatStore } from '@/store/chat';

export default function ChatInput({
  sessionId,
  onSend,
  modelPicker
}: {
  sessionId: string | null;
  onSend: (msg: string) => void;
  modelPicker?: ReactNode;
}) {
  const sessionKey = sessionId ?? DRAFT_SESSION_KEY;
  const replying = useChatStore((state) => state.streamBySession[sessionKey]?.status === 'streaming');
  const stopSessionStream = useChatStore((state) => state.stopSessionStream);

  const composingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const text = drafts[sessionKey] ?? '';

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text, sessionKey]);

  const updateText = (value: string) => {
    setDrafts((prev) => ({ ...prev, [sessionKey]: value }));
  };

  const send = () => {
    if (!text.trim() || replying) return;
    onSend(text);
    setDrafts((prev) => ({ ...prev, [sessionKey]: '' }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composingRef.current) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="input-box">
      <textarea
        ref={textareaRef}
        className="input-textarea"
        value={text}
        onChange={(e) => updateText(e.target.value)}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => (composingRef.current = true)}
        onCompositionEnd={() => (composingRef.current = false)}
        placeholder="发消息...（Shift+Enter换行，Enter发送）"
      />
      <div className="actions">
        <div className="actions-left">{modelPicker}</div>
        <div className="actions-right">
          {replying ? (
            <Button
              type="primary"
              shape="circle"
              icon={<PauseOutlined />}
              onClick={() => stopSessionStream(sessionId)}
            />
          ) : (
            <Button type="primary" shape="circle" icon={<ArrowUpOutlined />} onClick={send} disabled={!text.trim()} />
          )}
        </div>
      </div>
    </div>
  );
}

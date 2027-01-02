import { useEffect, useLayoutEffect, useRef, forwardRef, useImperativeHandle, useState, useMemo } from 'react';
import type { Message } from '@/store/chat';
import type { ChatModelOption } from '@/services/api/chat';
import MsgItem from './Item';
import './index.scss';
import { ArrowDownOutlined } from '@ant-design/icons';
import { hasFollowingMessages, isPersistedMessageId } from '@/utils/messageRewrite';

export interface ChatBoxRef {
  scrollToBottom: () => void;
}

const ChatBox = forwardRef<
  ChatBoxRef,
  {
    sessionKey: string;
    sessionId: string | null;
    messages: Message[];
    modelId?: string;
    fallbackModelId?: string | null;
    models?: ChatModelOption[];
    modelsLoaded?: boolean;
    thinkingEnabled?: boolean;
    onModelSwitched?: (modelId: string) => void;
    onGoSettings?: () => void;
    systemPrompt?: string | null;
    onSessionCreated?: (sessionId: string) => void;
    onSessionUpdated?: () => void;
  }
>(
  (
    {
      sessionKey,
      sessionId,
      messages,
      modelId,
      fallbackModelId,
      models,
      modelsLoaded,
      thinkingEnabled,
      onModelSwitched,
      onGoSettings,
      systemPrompt,
      onSessionCreated,
      onSessionUpdated
    },
    forwardedRef
  ) => {
    const listRef = useRef<HTMLDivElement>(null);
    const bottomRef = useRef<HTMLDivElement>(null);
    const shouldAutoScrollRef = useRef(true);
    const programmaticScrollRef = useRef(false);
    const lastScrollTopRef = useRef(0);
    const frameRef = useRef<number | null>(null);
    const [distanceToBottom, setDistanceToBottom] = useState(0);

    const scrollToBottom = () => {
      shouldAutoScrollRef.current = true;
      const el = listRef.current;
      if (!el) return;
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      lastScrollTopRef.current = el.scrollTop;
      if (distance > 80) {
        programmaticScrollRef.current = true;
      }
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      setDistanceToBottom(0);
    };

    useLayoutEffect(() => {
      shouldAutoScrollRef.current = true;
      programmaticScrollRef.current = false;
      const el = listRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      setDistanceToBottom(0);
    }, [sessionKey]);

    useEffect(() => {
      if (frameRef.current != null) {
        cancelAnimationFrame(frameRef.current);
      }
      frameRef.current = requestAnimationFrame(() => {
        if (bottomRef.current && shouldAutoScrollRef.current) {
          bottomRef.current.scrollIntoView({ behavior: 'auto' });
        }
        const el = listRef.current;
        if (el) {
          setDistanceToBottom(el.scrollHeight - el.scrollTop - el.clientHeight);
        }
        frameRef.current = null;
      });
    }, [messages]);

    useEffect(() => {
      return () => {
        if (frameRef.current != null) {
          cancelAnimationFrame(frameRef.current);
        }
      };
    }, []);

    useImperativeHandle(forwardedRef, () => ({
      scrollToBottom
    }));

    const onScroll = () => {
      const el = listRef.current;
      if (!el) return;
      const threshold = 80;
      const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const scrolledUp = el.scrollTop < lastScrollTopRef.current;
      if (programmaticScrollRef.current) {
        if (distanceToBottom <= threshold) {
          programmaticScrollRef.current = false;
          shouldAutoScrollRef.current = true;
        }
      } else if (scrolledUp && distanceToBottom > threshold) {
        shouldAutoScrollRef.current = false;
      } else if (distanceToBottom <= threshold) {
        shouldAutoScrollRef.current = true;
      }
      lastScrollTopRef.current = el.scrollTop;
      setDistanceToBottom(distanceToBottom);
    };

    const showDown = useMemo(() => {
      if (messages.length === 0) return false;
      return distanceToBottom > 200;
    }, [distanceToBottom, messages.length]);

    return (
      <div className="message-container">
        <div className="message-list" ref={listRef} onScroll={onScroll}>
          {messages?.map((m, i) => (
            <MsgItem
              key={m.localId || m.id || `${m.role}-${i}`}
              msg={m}
              sessionId={sessionId}
              modelId={modelId}
              fallbackModelId={fallbackModelId}
              models={models}
              modelsLoaded={modelsLoaded}
              thinkingEnabled={thinkingEnabled}
              onModelSwitched={onModelSwitched}
              onGoSettings={onGoSettings}
              systemPrompt={systemPrompt}
              hasFollowing={
                m.role === 'assistant' && isPersistedMessageId(m.id) && hasFollowingMessages(messages, m.id)
              }
              onSessionCreated={onSessionCreated}
              onSessionUpdated={onSessionUpdated}
            />
          ))}
          <div ref={bottomRef} />
        </div>
        {showDown && (
          <button type="button" className="bottom-icon" aria-label="回到底部" onClick={scrollToBottom}>
            <ArrowDownOutlined />
          </button>
        )}
      </div>
    );
  }
);

ChatBox.displayName = 'ChatBox';

export default ChatBox;

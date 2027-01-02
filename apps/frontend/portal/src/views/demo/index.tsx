import { ArrowUpOutlined, PlusOutlined, StopOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Markdown from '@/components/Markdown';
import ThemeSwitch from '@/components/ThemeSwitch';
import { selectResolvedTheme, useAppStore } from '@/store/app';
import { DEMO_EMPTY_SESSION_TITLE, DEMO_SESSIONS, findDemoSession, type DemoMessage } from './demoFixtures';
import {
  buildDemoReplyText,
  demoStreamCharCount,
  DEMO_DEFAULT_PROMPT,
  DEMO_MAX_PROMPT_LENGTH,
  DEMO_STREAMING_REASONING,
  DEMO_STREAM_CHUNK_SIZE,
  DEMO_STREAM_INTERVAL_MS,
  getDemoInitialMessages,
  sliceDemoStream
} from './demoStream';
import './index.scss';

const DemoMessageView = ({ message, streaming }: { message: DemoMessage; streaming: boolean }) => {
  if (message.role === 'user') {
    return (
      <div className="demo-msg demo-msg--user">
        <div className="demo-msg__user-text">{message.content}</div>
      </div>
    );
  }
  return (
    <div className="demo-msg demo-msg--assistant">
      {message.reasoning ? (
        <details className="demo-reasoning" open={streaming ? true : undefined}>
          <summary className="demo-reasoning__summary">思考过程</summary>
          <div className="demo-reasoning__body">{message.reasoning}</div>
        </details>
      ) : null}
      <Markdown streaming={streaming}>{message.content}</Markdown>
      {message.modelId ? <span className="demo-msg__model">{message.modelId}</span> : null}
    </div>
  );
};

const DemoPage = () => {
  const resolvedTheme = useAppStore(selectResolvedTheme);
  const firstSession = DEMO_SESSIONS[0];
  const [activeDemoId, setActiveDemoId] = useState<string>(firstSession?.id ?? 'empty');
  const [messages, setMessages] = useState<DemoMessage[]>(() => getDemoInitialMessages(firstSession));
  const [input, setInput] = useState('');
  const [thinkingEnabled, setThinkingEnabled] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<{ targetText: string; visibleChars: number; messageId: string } | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const activeSession = useMemo(() => findDemoSession(activeDemoId) ?? null, [activeDemoId]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopSimulation = useCallback(() => {
    clearTimer();
    streamRef.current = null;
    setStreaming(false);
    setStreamingMessageId(null);
  }, [clearTimer]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    },
    []
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (!streaming) return;
      event.preventDefault();
      stopSimulation();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [streaming, stopSimulation]);

  useEffect(() => {
    const container = chatRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages, streaming]);

  const switchDemo = (nextId: string) => {
    clearTimer();
    streamRef.current = null;
    setStreaming(false);
    setStreamingMessageId(null);
    setActiveDemoId(nextId);
    setInput('');
    setMessages(getDemoInitialMessages(nextId === 'empty' ? null : findDemoSession(nextId)));
  };

  const sendSimulated = () => {
    if (streaming) return;
    const title = activeSession?.title ?? DEMO_EMPTY_SESSION_TITLE;
    const prompt = input.trim().slice(0, DEMO_MAX_PROMPT_LENGTH) || DEMO_DEFAULT_PROMPT;
    const timestamp = Date.now();
    const assistantId = `demo-assistant-${timestamp}`;
    const targetText = buildDemoReplyText(prompt, title);
    const totalChars = demoStreamCharCount(targetText);
    const userMessage: DemoMessage = {
      id: `demo-user-${timestamp}`,
      role: 'user',
      content: prompt
    };
    const assistantMessage: DemoMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoning: thinkingEnabled ? DEMO_STREAMING_REASONING : null,
      modelId: 'local-demo'
    };

    setMessages((prev) => [...prev, userMessage, assistantMessage]);
    setInput('');
    setStreaming(true);
    setStreamingMessageId(assistantId);
    clearTimer();
    streamRef.current = { targetText, visibleChars: 0, messageId: assistantId };
    timerRef.current = window.setInterval(() => {
      const current = streamRef.current;
      if (!current) {
        clearTimer();
        return;
      }
      current.visibleChars = Math.min(totalChars, current.visibleChars + DEMO_STREAM_CHUNK_SIZE);
      const visibleText = sliceDemoStream(current.targetText, current.visibleChars);
      setMessages((prev) =>
        prev.map((message) => (message.id === current.messageId ? { ...message, content: visibleText } : message))
      );
      if (current.visibleChars >= totalChars) {
        clearTimer();
        streamRef.current = null;
        setStreaming(false);
        setStreamingMessageId(null);
      }
    }, DEMO_STREAM_INTERVAL_MS);
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    if (streaming) return;
    sendSimulated();
  };

  return (
    <div className="demo-page">
      <header className="demo-banner">
        <div className="demo-banner__brand">
          <img
            className="demo-banner__logo"
            src={resolvedTheme === 'dark' ? '/vento-dark-64x64.png' : '/vento-light-64x64.png'}
            alt="Vento"
            width={28}
            height={28}
          />
          <span className="demo-banner__name">Vento</span>
          <ThemeSwitch />
        </div>
        <div className="demo-banner__notice" role="note">
          <span className="demo-banner__dot" aria-hidden="true" />
          <span>本地演示模式 · 示例数据，零注册零额度消耗</span>
        </div>
        <Link to="/login" className="demo-banner__back">
          返回登录
        </Link>
      </header>
      <div className="demo-body">
        <aside className="demo-sidebar" aria-label="示例会话">
          <div className="demo-sidebar__heading">精选示例</div>
          <div className="demo-sidebar__list">
            {DEMO_SESSIONS.map((session) => {
              const active = session.id === activeDemoId;
              return (
                <button
                  key={session.id}
                  type="button"
                  className={`demo-session${active ? ' demo-session--active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => switchDemo(session.id)}>
                  <span className="demo-session__title">{session.title}</span>
                  <span className="demo-session__subtitle">{session.subtitle}</span>
                </button>
              );
            })}
            <button
              type="button"
              className={`demo-session demo-session--new${activeDemoId === 'empty' ? ' demo-session--active' : ''}`}
              aria-current={activeDemoId === 'empty' ? 'true' : undefined}
              onClick={() => switchDemo('empty')}>
              <PlusOutlined />
              <span className="demo-session__title">新演示空态</span>
            </button>
          </div>
          <p className="demo-sidebar__note">所有示例与模拟回复均在本机生成，不会调用任何后端接口。</p>
        </aside>
        <main className="demo-main">
          <div className="demo-chat" ref={chatRef}>
            {messages.length === 0 ? (
              <div className="demo-empty">
                <img
                  className="demo-empty__logo"
                  src={resolvedTheme === 'dark' ? '/vento-dark-192x192.png' : '/vento-light-192x192.png'}
                  alt="Vento"
                  width={56}
                  height={56}
                />
                <h2 className="demo-empty__title">使用演示模型开始本地体验</h2>
                <p className="demo-empty__desc">这里的示例数据与流式回复都在浏览器本地模拟，不消耗任何额度。</p>
              </div>
            ) : (
              <div className="demo-stream">
                {messages.map((message) => (
                  <DemoMessageView
                    key={message.id}
                    message={message}
                    streaming={streaming && message.id === streamingMessageId}
                  />
                ))}
              </div>
            )}
          </div>
          <div className="demo-composer-slot">
            <div className="demo-composer">
              <textarea
                className="demo-composer__input"
                aria-label="本地演示输入"
                placeholder="输入问题体验本地打字机流式回复（不消耗额度）…"
                value={input}
                rows={2}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleInputKeyDown}
              />
              <div className="demo-composer__bar">
                <div className="demo-composer__pills">
                  <span className="demo-pill">演示模型 · 本地模拟</span>
                  <button
                    type="button"
                    className={`demo-pill demo-pill--toggle${thinkingEnabled ? ' is-on' : ''}`}
                    aria-pressed={thinkingEnabled}
                    disabled={streaming}
                    onClick={() => setThinkingEnabled((enabled) => !enabled)}>
                    深度思考
                  </button>
                  {activeSession?.systemPreset ? (
                    <span className="demo-pill">系统预设：{activeSession.systemPreset}</span>
                  ) : null}
                </div>
                {streaming ? (
                  <Tooltip title="停止生成（Esc）" trigger={['hover', 'focus']}>
                    <Button danger size="small" icon={<StopOutlined />} onClick={stopSimulation}>
                      停止生成 · Esc
                    </Button>
                  </Tooltip>
                ) : (
                  <Button
                    type="primary"
                    size="small"
                    icon={<ArrowUpOutlined />}
                    aria-label="模拟发送"
                    onClick={sendSimulated}>
                    模拟发送
                  </Button>
                )}
              </div>
            </div>
            <p className="demo-tip">本地模拟输出 · 不连接后端 · 不消耗额度</p>
          </div>
        </main>
      </div>
    </div>
  );
};

export default DemoPage;

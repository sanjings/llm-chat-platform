import { CheckOutlined, CopyOutlined, LinkOutlined, ReloadOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Skeleton } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Markdown from '@/components/Markdown';
import ThemeSwitch from '@/components/ThemeSwitch';
import { fetchPublicShare, type PublicShareMessage } from '@/services/api/share';
import { selectResolvedTheme, useAppStore } from '@/store/app';
import { copyTextToClipboard } from '@/utils/codeBlock';
import { formatSessionMarkdown } from '@/utils/exportMarkdown';
import { formatShareTimestamp, resolveSharePageState, type SharePageState } from './shareState';
import './index.scss';

const PublicMessage = ({ message }: { message: PublicShareMessage }) => {
  if (message.role === 'user') {
    return (
      <div className="share-msg share-msg--user">
        <div className="share-msg__user-text">{message.content}</div>
      </div>
    );
  }
  return (
    <div className="share-msg share-msg--assistant">
      {message.reasoning ? (
        <details className="share-reasoning">
          <summary className="share-reasoning__summary">思考过程</summary>
          <div className="share-reasoning__body">{message.reasoning}</div>
        </details>
      ) : null}
      <Markdown>{message.content}</Markdown>
      {message.modelId ? <span className="share-msg__model">{message.modelId}</span> : null}
    </div>
  );
};

const SharePage = () => {
  const { token = '' } = useParams<{ token: string }>();
  const { message: toast } = AntdApp.useApp();
  const resolvedTheme = useAppStore(selectResolvedTheme);
  const [pageRecord, setPageRecord] = useState<{ token: string; state: SharePageState } | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const requestSeqRef = useRef(0);
  const state = useMemo<SharePageState>(
    () => (pageRecord?.token === token ? pageRecord.state : { kind: 'loading' }),
    [pageRecord, token]
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    fetchPublicShare(token).then((result) => {
      if (cancelled || seq !== requestSeqRef.current) return;
      setPageRecord({ token, state: resolveSharePageState(result) });
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    const existing = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (existing) return undefined;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);

  useEffect(() => {
    const previousTitle = document.title;
    if (state.kind === 'ready') {
      document.title = `${state.data.title || '对话分享'} · Vento`;
    } else if (state.kind === 'loading') {
      document.title = '加载分享 · Vento';
    } else {
      document.title = `${state.title} · Vento`;
    }
    return () => {
      document.title = previousTitle;
    };
  }, [state]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const reload = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setPageRecord({ token, state: { kind: 'loading' } });
    fetchPublicShare(token).then((result) => {
      if (seq !== requestSeqRef.current) return;
      setPageRecord({ token, state: resolveSharePageState(result) });
    });
  }, [token]);

  const handleCopyMarkdown = async () => {
    if (state.kind !== 'ready') return;
    const markdown = formatSessionMarkdown(
      state.data.title,
      state.data.messages.map((message) => ({
        role: message.role,
        content: message.content,
        reasoning: message.reasoning
      }))
    );
    const ok = await copyTextToClipboard(markdown);
    if (!ok) {
      toast.error('复制失败，请手动复制');
      return;
    }
    setCopied(true);
    toast.success('已复制 Markdown');
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="share-page">
      <header className="share-header">
        <div className="share-header__brand">
          <img
            className="share-header__logo"
            src={resolvedTheme === 'dark' ? '/vento-dark-64x64.png' : '/vento-light-64x64.png'}
            alt="Vento"
            width={28}
            height={28}
          />
          <div className="share-header__titles">
            <span className="share-header__product">Vento 对话分享</span>
            <h1 className="share-header__title">
              {state.kind === 'ready' ? state.data.title || '未命名对话' : '公开只读快照'}
            </h1>
          </div>
        </div>
        <div className="share-header__actions">
          <ThemeSwitch />
          <Button
            size="small"
            icon={copied ? <CheckOutlined /> : <CopyOutlined />}
            disabled={state.kind !== 'ready'}
            aria-label="复制 Markdown"
            onClick={() => void handleCopyMarkdown()}>
            <span className="share-header__copy-text">{copied ? '已复制' : '复制 Markdown'}</span>
          </Button>
        </div>
      </header>
      <main className="share-main">
        {state.kind === 'loading' ? (
          <div className="share-loading" role="status" aria-label="正在加载分享内容">
            <Skeleton active title={false} paragraph={{ rows: 7 }} />
          </div>
        ) : null}
        {state.kind === 'ready' ? (
          <>
            <div className="share-banner">
              <span className="share-banner__tag">只读分享快照</span>
              <span>快照生成于 {formatShareTimestamp(state.data.createdAt)} · 不含作者隐私与系统提示词</span>
            </div>
            <article className="share-stream">
              {state.data.messages.map((message, index) => (
                <PublicMessage key={index} message={message} />
              ))}
            </article>
            <footer className="share-footer">
              <span>此为只读分享快照 · 由 Vento 生成</span>
              <Link to="/demo">免登录体验演示</Link>
            </footer>
          </>
        ) : null}
        {state.kind !== 'loading' && state.kind !== 'ready' ? (
          <section className="share-empty" role="alert">
            <div className="share-empty__icon" aria-hidden="true">
              <LinkOutlined />
            </div>
            <h2>{state.title}</h2>
            <p>{state.description}</p>
            <div className="share-empty__actions">
              {state.kind === 'error' || state.kind === 'rate_limited' ? (
                <Button type="primary" icon={<ReloadOutlined />} onClick={reload}>
                  重新加载
                </Button>
              ) : null}
              <Link to="/demo" className="share-empty__link">
                免登录体验演示
              </Link>
              <Link to="/login" className="share-empty__link">
                前往登录
              </Link>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
};

export default SharePage;

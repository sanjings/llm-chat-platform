import {
  ApartmentOutlined,
  CheckOutlined,
  CodeOutlined,
  CopyOutlined,
  ReloadOutlined,
  WarningOutlined
} from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '@/utils/codeBlock';
import { selectResolvedTheme, useAppStore } from '@/store/app';
import { resolveMermaidDisplay, type MermaidStatus, type MermaidView } from './mermaidState';

const COPY_FEEDBACK_MS = 1600;

let renderSequence = 0;

const nextRenderId = () => `vento-mermaid-${Date.now().toString(36)}-${(renderSequence += 1)}`;

/** 清理 Mermaid 渲染可能残留到 document.body 的临时/报错节点 */
const cleanupRenderArtifacts = (id: string) => {
  if (typeof document === 'undefined') return;
  for (const key of [id, `d${id}`, `dmermaid-${id}`]) {
    document.getElementById(key)?.remove();
  }
};

const MermaidBlock = ({ code, streaming = false }: { code: string; streaming?: boolean }) => {
  const resolvedTheme = useAppStore(selectResolvedTheme);
  const [view, setView] = useState<MermaidView>('chart');
  const [retryToken, setRetryToken] = useState(0);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const renderKey = `${resolvedTheme}\n${retryToken}\n${code}`;
  const [renderState, setRenderState] = useState<{ key: string; status: MermaidStatus; svg: string }>({
    key: '',
    status: 'loading',
    svg: ''
  });
  const status: MermaidStatus = streaming ? 'idle' : renderState.key === renderKey ? renderState.status : 'loading';
  const svg = !streaming && renderState.key === renderKey ? renderState.svg : '';
  const effectiveStatus: MermaidStatus = streaming ? 'idle' : status;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (streaming) return;

    let cancelled = false;
    const renderId = nextRenderId();

    const renderDiagram = async () => {
      let mermaidModule: typeof import('mermaid');
      try {
        mermaidModule = await import('mermaid');
      } catch {
        if (cancelled) return;
        cleanupRenderArtifacts(renderId);
        setRenderState({ key: renderKey, status: 'load-failed', svg: '' });
        return;
      }
      if (cancelled) return;

      try {
        const mermaid = mermaidModule.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: resolvedTheme === 'dark' ? 'dark' : 'default',
          suppressErrorRendering: true
        });
        const result = await mermaid.render(renderId, code);
        if (cancelled) {
          cleanupRenderArtifacts(renderId);
          return;
        }
        cleanupRenderArtifacts(renderId);
        setRenderState({ key: renderKey, status: 'ready', svg: result.svg });
      } catch {
        if (cancelled) return;
        cleanupRenderArtifacts(renderId);
        setRenderState({ key: renderKey, status: 'syntax-error', svg: '' });
      }
    };

    void renderDiagram();

    return () => {
      cancelled = true;
      cleanupRenderArtifacts(renderId);
    };
  }, [code, streaming, resolvedTheme, retryToken, renderKey]);

  const { activeView, showChart, showChartLoading, chartDisabled } = resolveMermaidDisplay({
    streaming,
    status,
    view,
    svg
  });

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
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

  const handleRetry = () => {
    setView('chart');
    setRetryToken((value) => value + 1);
  };

  return (
    <div className="pre-block-wrapper mmd-wrapper">
      <div className="pre-header">
        <div className="pre-header-left">
          <span className="pre-lang">mermaid</span>
          {streaming ? (
            <span className="mmd-stream-badge">
              <span className="mmd-pulse-dot" />
              生成中
            </span>
          ) : null}
        </div>
        <div className="pre-header-right">
          <div className="mmd-seg" role="tablist" aria-label="Mermaid 视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'chart'}
              className={activeView === 'chart' ? 'active' : undefined}
              disabled={chartDisabled}
              onClick={() => setView('chart')}>
              <ApartmentOutlined />
              <span>图表</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'code'}
              className={activeView === 'code' ? 'active' : undefined}
              onClick={() => setView('code')}>
              <CodeOutlined />
              <span>源码</span>
            </button>
          </div>
          <button
            type="button"
            className={`pre-copy-btn${copied ? ' pre-copy-btn--copied' : ''}`}
            aria-label={copied ? '已复制源码' : '复制源码'}
            onClick={() => void handleCopy()}>
            {copied ? <CheckOutlined /> : <CopyOutlined />}
            <span>{copied ? '已复制' : '复制源码'}</span>
          </button>
        </div>
      </div>
      {effectiveStatus === 'syntax-error' ? (
        <div className="pre-notice" role="status">
          <span className="pre-notice-left">
            <WarningOutlined />
            <span>图表语法有误，已展示源码</span>
          </span>
        </div>
      ) : null}
      {effectiveStatus === 'load-failed' ? (
        <div className="pre-notice" role="status">
          <span className="pre-notice-left">
            <WarningOutlined />
            <span>图表引擎加载失败，已回退展示源码</span>
          </span>
          <button type="button" className="pre-retry-btn" onClick={handleRetry}>
            <ReloadOutlined />
            <span>重试渲染</span>
          </button>
        </div>
      ) : null}
      {showChart ? (
        <div className="mmd-canvas" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : showChartLoading ? (
        <div className="mmd-canvas mmd-canvas--loading">正在渲染图表…</div>
      ) : (
        <pre className="pre-code">
          <code>
            {code}
            {streaming ? <span className="mmd-pulse-dot" /> : null}
          </code>
        </pre>
      )}
    </div>
  );
};

export default MermaidBlock;

import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckOutlined, CopyOutlined } from '@ant-design/icons';
import type { Components } from 'react-markdown';
import { copyTextToClipboard, extractCodeLanguage } from '@/utils/codeBlock';
import './PreBlock.scss';

const COPY_FEEDBACK_MS = 1600;

const extractText = (node: unknown): string => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (typeof node === 'object' && 'props' in (node as Record<string, unknown>)) {
    return extractText((node as { props?: { children?: unknown } }).props?.children);
  }
  return '';
};

const firstCodeProps = (children: ReactNode): { className?: string; innerChildren?: unknown } => {
  const first = Children.toArray(children)[0];
  if (!isValidElement<{ className?: string; children?: unknown }>(first)) {
    return {};
  }
  const { className, children: innerChildren } = first.props;
  return { className, innerChildren };
};

const PreBlock: NonNullable<Components['pre']> = ({ className, children, ...props }) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const { className: codeClassName, innerChildren } = firstCodeProps(children);
  const lang = extractCodeLanguage(codeClassName);
  const codeText = extractText(innerChildren).replace(/\n$/, '');

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(codeText);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, COPY_FEEDBACK_MS);
  };

  return (
    <div className="pre-block-wrapper">
      <div className="pre-header">
        <span className="pre-lang">{lang}</span>
        <button
          className={`pre-copy-btn${copied ? ' pre-copy-btn--copied' : ''}`}
          type="button"
          aria-label={copied ? '已复制代码' : '复制代码'}
          onClick={() => void handleCopy()}>
          {copied ? <CheckOutlined /> : <CopyOutlined />}
          <span>{copied ? '已复制' : '复制代码'}</span>
        </button>
      </div>
      <pre className={className} {...props}>
        {children}
      </pre>
    </div>
  );
};

export default PreBlock;

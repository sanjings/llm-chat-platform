import { useLayoutEffect, useRef, useState, type ReactNode, type DragEvent } from 'react';
import { Button } from 'antd';
import { ArrowUpOutlined, PaperClipOutlined, PauseOutlined } from '@ant-design/icons';
import './index.scss';
import { DRAFT_SESSION_KEY, useChatStore } from '@/store/chat';
import {
  MAX_FILE_SIZE,
  MAX_FILES,
  isTextFile,
  readFileAsText,
  formatSize,
  extLabel,
  buildFileBlocks,
  type AttachedFile
} from '@/utils/fileContext';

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [filesBySession, setFilesBySession] = useState<Record<string, AttachedFile[]>>({});
  const [errorsBySession, setErrorsBySession] = useState<Record<string, string | null>>({});
  const [dragOver, setDragOver] = useState(false);
  const text = drafts[sessionKey] ?? '';
  const files = filesBySession[sessionKey] ?? [];
  const error = errorsBySession[sessionKey] ?? null;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text, sessionKey]);

  const updateText = (value: string) => {
    setDrafts((prev) => ({ ...prev, [sessionKey]: value }));
  };

  const setError = (value: string | null) => {
    setErrorsBySession((prev) => ({ ...prev, [sessionKey]: value }));
  };

  const addFiles = async (incoming: File[]) => {
    setError(null);
    const current = filesBySession[sessionKey] ?? [];
    let next = [...current];
    let rejected: string | null = null;
    for (const file of incoming) {
      if (next.length >= MAX_FILES) {
        rejected = '最多 3 个文件';
        break;
      }
      if (!isTextFile(file)) {
        rejected = '仅支持纯文本与代码文件';
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        rejected = `${file.name} 超过 200KB，未加入上下文。仅支持纯文本与代码文件`;
        continue;
      }
      try {
        const attached = await readFileAsText(file);
        next = [...next, attached];
      } catch {
        rejected = '仅支持纯文本与代码文件';
      }
    }
    setFilesBySession((prev) => ({ ...prev, [sessionKey]: next }));
    if (rejected) setError(rejected);
  };

  const removeFile = (index: number) => {
    setFilesBySession((prev) => {
      const cur = prev[sessionKey] ?? [];
      const next = cur.filter((_, i) => i !== index);
      return { ...prev, [sessionKey]: next };
    });
  };

  const send = () => {
    if (replying) return;
    const hasFiles = files.length > 0;
    if (!text.trim() && !hasFiles) return;
    let content = text.trim();
    if (hasFiles) {
      const blocks = buildFileBlocks(files);
      content = content ? `${content}\n\n${blocks}` : blocks;
    }
    onSend(content);
    setDrafts((prev) => ({ ...prev, [sessionKey]: '' }));
    setFilesBySession((prev) => ({ ...prev, [sessionKey]: [] }));
    setError(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composingRef.current) {
      // Backspace on empty input focuses last capsule: handled separately not here
      e.preventDefault();
      send();
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length) void addFiles(dropped);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.files || []);
    if (items.length) {
      e.preventDefault();
      void addFiles(items);
    }
  };

  const disableAttach = files.length >= MAX_FILES;

  return (
    <div
      className={`input-box${dragOver ? ' input-box--drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}>
      {dragOver && <div className="input-drop-hint">松开以添加文件（还可添加 {MAX_FILES - files.length} 个）</div>}
      {files.length > 0 && (
        <div className="input-capsules">
          {files.map((file, index) => (
            <span key={`${file.name}-${index}`} className="cap-chip">
              <span className="fic">{extLabel(file.name)}</span>
              <span className="grow">
                <span className="fn" style={{ fontSize: 12, display: 'block' }}>
                  {file.name}
                </span>
              </span>
              <span className="fs">{formatSize(file.size)}</span>
              <button type="button" className="x" aria-label={`移除 ${file.name}`} onClick={() => removeFile(index)}>
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {error && <div className="input-error-hint">{error}</div>}
      <textarea
        ref={textareaRef}
        className="input-textarea"
        value={text}
        onChange={(e) => updateText(e.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onCompositionStart={() => (composingRef.current = true)}
        onCompositionEnd={() => (composingRef.current = false)}
        placeholder="发消息...（Shift+Enter换行，Enter发送）"
      />
      <div className="actions">
        <div className="actions-left">
          {modelPicker}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            accept=".txt,.md,.json,.csv,.log,.ts,.tsx,.js,.jsx,.py,.java,.go,.rs,.rb,.php,.c,.cpp,.h,.hpp,.cs,.html,.css,.scss,.less,.xml,.yaml,.yml,.toml,.ini,.sh,.sql,.vue,.svelte"
            onChange={(e) => {
              const picked = Array.from(e.target.files || []);
              if (picked.length) void addFiles(picked);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="attach-btn"
            disabled={disableAttach}
            aria-label="添加文件"
            title={disableAttach ? '最多 3 个' : '添加文件'}
            onClick={() => fileInputRef.current?.click()}>
            <PaperClipOutlined />
            <span className="attach-count">
              {files.length}/{MAX_FILES}
            </span>
          </button>
        </div>
        <div className="actions-right">
          {replying ? (
            <Button
              type="primary"
              shape="circle"
              icon={<PauseOutlined />}
              aria-label="停止生成 · Esc"
              title="停止生成 · Esc"
              onClick={() => stopSessionStream(sessionId)}
            />
          ) : (
            <Button
              type="primary"
              shape="circle"
              icon={<ArrowUpOutlined />}
              onClick={send}
              disabled={!text.trim() && files.length === 0}
            />
          )}
        </div>
      </div>
    </div>
  );
}

import { useLayoutEffect, useRef, useState, type ReactNode, type DragEvent } from 'react';
import { App as AntdApp, Button, Input, Modal, Tooltip } from 'antd';
import {
  ArrowUpOutlined,
  BulbOutlined,
  CloseOutlined,
  LockOutlined,
  PaperClipOutlined,
  PauseOutlined,
  StarOutlined
} from '@ant-design/icons';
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
import { requestSessionUpdateSystemPrompt } from '@/services/api/session';
import type { ThinkingControl } from '@/utils/chatModels';

const SYSTEM_PROMPT_MAX_LENGTH = 2000;

const SYSTEM_PROMPT_PRESETS: { key: string; name: string; description: string; text: string }[] = [
  { key: 'none', name: '无', description: '不附加指令', text: '' },
  {
    key: 'translate',
    name: '翻译助手',
    description: '中英互译，保留格式',
    text: '你是一名专业翻译。将用户输入在中英文之间互译，保留原有 Markdown 与代码块，不额外解释。'
  },
  {
    key: 'review',
    name: '代码审查',
    description: '指出问题并给出修改',
    text: '你是一名资深代码审查员。指出代码中的问题、风险与改进点，并给出具体的修改建议。'
  },
  {
    key: 'concise',
    name: '简洁回答',
    description: '先结论，少铺垫',
    text: '请简洁回答：先给结论，再给必要依据，避免冗长铺垫。'
  },
  {
    key: 'polish',
    name: '写作润色',
    description: '保持原意优化表达',
    text: '你是一名写作编辑。在保持原意的前提下优化表达，提升清晰度与流畅度。'
  }
];

export default function ChatInput({
  sessionId,
  onSend,
  modelPicker,
  thinkingControl,
  onThinkingToggle,
  sendDisabled = false,
  sendDisabledReason = '',
  systemPrompt,
  onSystemPromptChange
}: {
  sessionId: string | null;
  onSend: (msg: string) => void;
  modelPicker?: ReactNode;
  thinkingControl?: ThinkingControl;
  onThinkingToggle?: () => void;
  sendDisabled?: boolean;
  sendDisabledReason?: string;
  systemPrompt?: string | null;
  onSystemPromptChange?: (value: string | null) => void;
}) {
  const { message } = AntdApp.useApp();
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
  const [spOpen, setSpOpen] = useState(false);
  const [spDraft, setSpDraft] = useState(systemPrompt ?? '');
  const [spSaving, setSpSaving] = useState(false);

  const text = drafts[sessionKey] ?? '';
  const files = filesBySession[sessionKey] ?? [];
  const error = errorsBySession[sessionKey] ?? null;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text, sessionKey]);

  useLayoutEffect(() => {
    if (spOpen) setSpDraft(systemPrompt ?? '');
  }, [spOpen, systemPrompt]);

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
    if (replying || sendDisabled) return;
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

  const savedPrompt = (systemPrompt ?? '').trim();
  const presetName =
    SYSTEM_PROMPT_PRESETS.find((item) => item.text === savedPrompt)?.name || (savedPrompt ? '自定义' : '');
  const spTagLabel = savedPrompt ? presetName : '系统提示词';
  const thinkClass = thinkingControl
    ? [
        'think-pill',
        thinkingControl.locked
          ? 'locked'
          : thinkingControl.disabled
            ? 'unsupported'
            : thinkingControl.pressed
              ? 'on'
              : ''
      ]
        .filter(Boolean)
        .join(' ')
    : '';

  const spOverLimit = spDraft.length > SYSTEM_PROMPT_MAX_LENGTH;
  const spNearLimit = spDraft.length >= Math.floor(SYSTEM_PROMPT_MAX_LENGTH * 0.9);
  const spCountClass = spOverLimit ? 'e' : spNearLimit ? 'w' : '';

  const handleSaveSystemPrompt = async () => {
    const value = spDraft.trim() ? spDraft.trim() : null;
    setSpSaving(true);
    try {
      if (sessionId) {
        const updated = await requestSessionUpdateSystemPrompt(sessionId, value);
        onSystemPromptChange?.(updated?.data?.systemPrompt ?? value);
      } else {
        onSystemPromptChange?.(value);
      }
      setSpOpen(false);
    } catch (error) {
      message.error('保存系统提示词失败');
    } finally {
      setSpSaving(false);
    }
  };

  const handleClearSystemPrompt = async () => {
    setSpDraft('');
    try {
      if (sessionId) {
        const updated = await requestSessionUpdateSystemPrompt(sessionId, null);
        onSystemPromptChange?.(updated?.data?.systemPrompt ?? null);
      } else {
        onSystemPromptChange?.(null);
      }
      setSpOpen(false);
    } catch (error) {
      message.error('清除系统提示词失败');
    }
  };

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
                <CloseOutlined />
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
          {thinkingControl ? (
            <Tooltip title={thinkingControl.tooltip}>
              <button
                type="button"
                className={thinkClass}
                aria-label="深度思考"
                aria-pressed={thinkingControl.pressed}
                aria-disabled={thinkingControl.disabled || thinkingControl.locked}
                onClick={() => {
                  if (thinkingControl.disabled || thinkingControl.locked) return;
                  onThinkingToggle?.();
                }}>
                <BulbOutlined />
                <span className="think-full">深度思考</span>
                <span className="think-short">思考</span>
                {thinkingControl.locked ? <LockOutlined className="think-lock" /> : null}
              </button>
            </Tooltip>
          ) : null}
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
          <button
            type="button"
            className={`sp-tag ${savedPrompt ? 'on' : ''}`}
            aria-label={`系统提示词${savedPrompt ? `：${presetName}` : ''}`}
            onClick={() => setSpOpen(true)}
            title={savedPrompt ? `系统提示词：${savedPrompt.slice(0, 60)}` : '系统提示词'}>
            <StarOutlined />
            <span className="sp-label">{spTagLabel}</span>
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
            <Tooltip title={sendDisabled ? sendDisabledReason : ''}>
              <span className="send-btn-wrap" tabIndex={sendDisabled ? 0 : -1}>
                <Button
                  type="primary"
                  shape="circle"
                  icon={<ArrowUpOutlined />}
                  aria-label="发送消息"
                  aria-disabled={sendDisabled}
                  onClick={send}
                  disabled={sendDisabled || (!text.trim() && files.length === 0)}
                />
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      <Modal open={spOpen} title="会话系统提示词" onCancel={() => setSpOpen(false)} footer={null} destroyOnHidden>
        <div className="mb">
          <div className="presets">
            {SYSTEM_PROMPT_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                className={`pre ${spDraft === preset.text ? 'on' : ''}`}
                onClick={() => setSpDraft(preset.text)}>
                {preset.name}
                <small>{preset.description}</small>
              </button>
            ))}
          </div>
          <Input.TextArea
            className="ta"
            value={spDraft}
            onChange={(e) => setSpDraft(e.target.value)}
            autoSize={{ minRows: 4, maxRows: 8 }}
          />
          <div className="cnt">
            <span>仅对当前会话生效，修改后从下一条消息起生效</span>
            <b className={spCountClass}>
              {spDraft.length.toLocaleString()} / {SYSTEM_PROMPT_MAX_LENGTH.toLocaleString()}
            </b>
          </div>
          {spOverLimit ? (
            <div style={{ color: 'var(--danger-color)', fontSize: 12 }}>超出 2,000 字上限，请精简后保存</div>
          ) : null}
        </div>
        <div className="mf">
          {savedPrompt ? (
            <Button type="text" danger onClick={handleClearSystemPrompt} style={{ marginRight: 'auto' }}>
              清除
            </Button>
          ) : null}
          <Button onClick={() => setSpOpen(false)}>取消</Button>
          <Button type="primary" onClick={handleSaveSystemPrompt} disabled={spOverLimit || spSaving} loading={spSaving}>
            保存
          </Button>
        </div>
      </Modal>
    </div>
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type DragEvent } from 'react';
import { App as AntdApp, Button, Modal, Tooltip } from 'antd';
import {
  ArrowUpOutlined,
  BulbOutlined,
  CloseOutlined,
  LockOutlined,
  PaperClipOutlined,
  PauseOutlined,
  PlusOutlined,
  StarOutlined
} from '@ant-design/icons';
import './index.scss';
import {
  PromptPresetGrid,
  PromptPresetInlineBar,
  PromptPresetTextarea,
  type PromptPresetInlineMode
} from '@/components/PromptPresetLibrary';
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
import {
  requestPromptPresetCreate,
  requestPromptPresetDelete,
  requestPromptPresetList,
  requestPromptPresetUpdate,
  type PromptPresetItem
} from '@/services/api/promptPreset';
import type { ThinkingControl } from '@/utils/chatModels';
import {
  describePromptContentCounter,
  PROMPT_PRESET_LIMIT,
  PROMPT_PRESET_LIMIT_ERROR,
  validatePromptPresetContent,
  validatePromptPresetName
} from '@/utils/promptPresets';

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
  const autoPresetsLoadedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [filesBySession, setFilesBySession] = useState<Record<string, AttachedFile[]>>({});
  const [errorsBySession, setErrorsBySession] = useState<Record<string, string | null>>({});
  const [dragOver, setDragOver] = useState(false);
  const [spOpen, setSpOpen] = useState(false);
  const [spDraft, setSpDraft] = useState(systemPrompt ?? '');
  const [spSaving, setSpSaving] = useState(false);
  const [myPresets, setMyPresets] = useState<PromptPresetItem[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [presetsLoadError, setPresetsLoadError] = useState('');
  const [spInlineMode, setSpInlineMode] = useState<PromptPresetInlineMode>(null);
  const [spEditingId, setSpEditingId] = useState<string | null>(null);
  const [spPresetName, setSpPresetName] = useState('');
  const [spConfirmDeleteId, setSpConfirmDeleteId] = useState<string | null>(null);
  const [spPresetSaving, setSpPresetSaving] = useState(false);
  const [spPresetDeletingId, setSpPresetDeletingId] = useState<string | null>(null);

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
  const builtinPresetName = SYSTEM_PROMPT_PRESETS.find((item) => item.text === savedPrompt)?.name;
  const presetName =
    builtinPresetName ||
    (savedPrompt ? myPresets.find((item) => item.content.trim() === savedPrompt)?.name : undefined) ||
    (savedPrompt ? '自定义' : '');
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

  const spContentCounter = describePromptContentCounter(spDraft);
  const spOverLimit = spContentCounter.over;
  const isPresetFull = myPresets.length >= PROMPT_PRESET_LIMIT;
  const confirmPreset = spConfirmDeleteId ? myPresets.find((item) => item.id === spConfirmDeleteId) || null : null;

  const resetPresetEditor = () => {
    setSpInlineMode(null);
    setSpEditingId(null);
    setSpPresetName('');
  };

  const reportPresetError = (err: unknown, fallback: string) => {
    const alreadyToasted = Boolean(err && typeof err === 'object' && 'response' in err);
    if (!alreadyToasted) {
      message.error(err instanceof Error && err.message ? err.message : fallback);
    }
  };

  const loadMyPresets = useCallback(async () => {
    setPresetsLoading(true);
    setPresetsLoadError('');
    try {
      const list = await requestPromptPresetList();
      setMyPresets(list);
    } catch {
      setPresetsLoadError('个人预设加载失败，请稍后重试');
    } finally {
      setPresetsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!savedPrompt || builtinPresetName || autoPresetsLoadedRef.current) return;
    autoPresetsLoadedRef.current = true;
    void loadMyPresets();
  }, [savedPrompt, builtinPresetName, loadMyPresets]);

  const openSystemPrompt = () => {
    setSpDraft(systemPrompt ?? '');
    resetPresetEditor();
    setSpConfirmDeleteId(null);
    setSpOpen(true);
    void loadMyPresets();
  };

  const closeSystemPrompt = () => {
    setSpOpen(false);
    resetPresetEditor();
    setSpConfirmDeleteId(null);
  };

  const handleSelectBuiltin = (value: string) => {
    setSpDraft(value);
    resetPresetEditor();
    setSpConfirmDeleteId(null);
  };

  const handleSelectMyPreset = (preset: PromptPresetItem) => {
    setSpDraft(preset.content);
    resetPresetEditor();
    setSpConfirmDeleteId(null);
  };

  const handleOpenCreatePreset = () => {
    if (isPresetFull || spPresetSaving) return;
    setSpInlineMode('create');
    setSpEditingId(null);
    setSpPresetName('');
    setSpConfirmDeleteId(null);
  };

  const handleEditPreset = (preset: PromptPresetItem) => {
    setSpInlineMode('edit');
    setSpEditingId(preset.id);
    setSpPresetName(preset.name);
    setSpDraft(preset.content);
    setSpConfirmDeleteId(null);
  };

  const handleSubmitPreset = async () => {
    if (!spInlineMode || spPresetSaving) return;
    const nameError = validatePromptPresetName(spPresetName, myPresets, spEditingId);
    const contentError = validatePromptPresetContent(spDraft);
    if (nameError || contentError) return;
    if (spInlineMode === 'create' && isPresetFull) return;

    const trimmedName = spPresetName.trim();
    const trimmedContent = spDraft.trim();
    setSpPresetSaving(true);
    try {
      if (spInlineMode === 'edit' && spEditingId) {
        const updated = await requestPromptPresetUpdate(spEditingId, trimmedName, trimmedContent);
        setMyPresets((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        message.success('预设已更新');
      } else {
        const created = await requestPromptPresetCreate(trimmedName, trimmedContent);
        setMyPresets((prev) => [...prev, created]);
        message.success('已存为我的预设');
      }
      resetPresetEditor();
    } catch (err) {
      reportPresetError(err, '预设保存失败');
    } finally {
      setSpPresetSaving(false);
    }
  };

  const handleConfirmDeletePreset = async (preset: PromptPresetItem) => {
    if (spPresetDeletingId) return;
    setSpPresetDeletingId(preset.id);
    try {
      await requestPromptPresetDelete(preset.id);
      setMyPresets((prev) => prev.filter((item) => item.id !== preset.id));
      if (spEditingId === preset.id) resetPresetEditor();
      setSpConfirmDeleteId(null);
      message.success('已删除预设');
    } catch (err) {
      reportPresetError(err, '预设删除失败');
    } finally {
      setSpPresetDeletingId(null);
    }
  };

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
      closeSystemPrompt();
    } catch {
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
      closeSystemPrompt();
    } catch {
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
            <Tooltip title={thinkingControl.tooltip} trigger={['hover', 'focus']}>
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
            onClick={openSystemPrompt}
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
            <Tooltip title={sendDisabled ? sendDisabledReason : ''} trigger={['hover', 'focus']}>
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

      <Modal
        open={spOpen}
        title="会话系统提示词"
        width={560}
        onCancel={closeSystemPrompt}
        footer={null}
        destroyOnHidden>
        <div className="prompt-modal-body">
          <div>
            <div className="preset-group-head">
              <span className="preset-group-title">内置预设</span>
            </div>
            <div className="preset-grid">
              {SYSTEM_PROMPT_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  className={`preset-card preset-card--builtin${spDraft === preset.text ? ' active' : ''}`}
                  onClick={() => handleSelectBuiltin(preset.text)}>
                  <span className="preset-card-name">{preset.name}</span>
                  <span className="preset-card-desc">{preset.description}</span>
                </button>
              ))}
            </div>
          </div>

          {presetsLoading && myPresets.length === 0 ? (
            <div className="preset-status">正在加载我的预设…</div>
          ) : presetsLoadError ? (
            <div className="preset-load-error" role="alert">
              <span>{presetsLoadError}</span>
              <button type="button" className="preset-link-btn" onClick={() => void loadMyPresets()}>
                重试
              </button>
            </div>
          ) : myPresets.length > 0 ? (
            <div>
              <div className="preset-group-head">
                <span className="preset-group-title">我的预设</span>
                <span className={`preset-group-count${isPresetFull ? ' full' : ''}`}>
                  {myPresets.length} / {PROMPT_PRESET_LIMIT}
                </span>
              </div>
              <PromptPresetGrid
                presets={myPresets}
                activeContent={spDraft}
                confirmPreset={confirmPreset}
                deletingId={spPresetDeletingId}
                onSelect={handleSelectMyPreset}
                onEdit={handleEditPreset}
                onDelete={(preset) => setSpConfirmDeleteId(preset.id)}
                onCancelDelete={() => setSpConfirmDeleteId(null)}
                onConfirmDelete={(preset) => void handleConfirmDeletePreset(preset)}
              />
            </div>
          ) : null}

          <div>
            <div className="editor-head">
              <span className="preset-group-title">当前会话指令</span>
              <button
                type="button"
                className="save-preset-trigger"
                disabled={isPresetFull || spPresetSaving}
                onClick={handleOpenCreatePreset}>
                <PlusOutlined />
                <span>存为我的预设</span>
              </button>
            </div>
            {isPresetFull ? (
              <div className="field-err preset-limit-err" role="alert">
                {PROMPT_PRESET_LIMIT_ERROR}
              </div>
            ) : null}
            {spInlineMode ? (
              <PromptPresetInlineBar
                mode={spInlineMode}
                name={spPresetName}
                content={spDraft}
                presets={myPresets}
                editingId={spEditingId}
                saving={spPresetSaving}
                onNameChange={setSpPresetName}
                onCancel={resetPresetEditor}
                onSubmit={() => void handleSubmitPreset()}
              />
            ) : null}
            <PromptPresetTextarea
              value={spDraft}
              onChange={setSpDraft}
              placeholder="输入对当前会话生效的系统指令…"
              hint="仅对当前会话生效，修改后从下一条消息起生效"
            />
          </div>

          <div className="sp-modal-foot">
            {savedPrompt ? (
              <Button type="text" danger className="preset-clear-btn" onClick={() => void handleClearSystemPrompt()}>
                清除
              </Button>
            ) : null}
            <Button onClick={closeSystemPrompt}>取消</Button>
            <Button
              type="primary"
              onClick={() => void handleSaveSystemPrompt()}
              disabled={spOverLimit || spSaving}
              loading={spSaving}>
              保存
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

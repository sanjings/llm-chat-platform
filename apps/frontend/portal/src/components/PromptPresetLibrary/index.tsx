import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App as AntdApp, Button } from 'antd';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  requestPromptPresetCreate,
  requestPromptPresetDelete,
  requestPromptPresetList,
  requestPromptPresetUpdate,
  type PromptPresetItem
} from '@/services/api/promptPreset';
import {
  describePromptContentCounter,
  promptCharLength,
  PROMPT_PRESET_CONTENT_EMPTY_ERROR,
  PROMPT_PRESET_LIMIT,
  PROMPT_PRESET_LIMIT_ERROR,
  PROMPT_PRESET_NAME_MAX_LENGTH,
  validatePromptPresetContent,
  validatePromptPresetName
} from '@/utils/promptPresets';
import './index.scss';

export type PromptPresetInlineMode = 'create' | 'edit' | null;

type ToastApi = {
  error: (content: string) => void;
  success: (content: string) => void;
};

const reportPresetError = (toast: ToastApi, error: unknown, fallback: string) => {
  const alreadyToasted = Boolean(error && typeof error === 'object' && 'response' in error);
  if (alreadyToasted) return;
  toast.error(error instanceof Error && error.message ? error.message : fallback);
};

export function PromptPresetGrid({
  presets,
  activeContent,
  selectable = true,
  confirmPreset,
  deletingId = null,
  onSelect,
  onEdit,
  onDelete,
  onCancelDelete,
  onConfirmDelete
}: {
  presets: PromptPresetItem[];
  activeContent?: string | null;
  selectable?: boolean;
  confirmPreset?: PromptPresetItem | null;
  deletingId?: string | null;
  onSelect?: (preset: PromptPresetItem) => void;
  onEdit: (preset: PromptPresetItem) => void;
  onDelete: (preset: PromptPresetItem) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (preset: PromptPresetItem) => void;
}) {
  if (presets.length === 0 && !confirmPreset) return null;

  return (
    <div className="preset-grid">
      {presets.map((preset) => {
        const active = activeContent !== undefined && activeContent === preset.content;
        const interactive = selectable && typeof onSelect === 'function';
        const handleSelect = () => {
          if (interactive) onSelect?.(preset);
        };
        const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
          if (!interactive || event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleSelect();
          }
        };
        return (
          <div
            key={preset.id}
            className={`preset-card${active ? ' active' : ''}${interactive ? ' preset-card--interactive' : ''}`}
            role={interactive ? 'button' : undefined}
            tabIndex={interactive ? 0 : undefined}
            aria-pressed={interactive ? active : undefined}
            onClick={handleSelect}
            onKeyDown={handleKeyDown}>
            <span className="preset-card-name">{preset.name}</span>
            <span className="preset-card-desc">{preset.content}</span>
            <div className="preset-card-ops">
              <button
                type="button"
                className="mini-op"
                aria-label={`编辑 ${preset.name}`}
                title="编辑"
                onClick={(event) => {
                  event.stopPropagation();
                  onEdit(preset);
                }}>
                <EditOutlined />
              </button>
              <button
                type="button"
                className="mini-op mini-op--danger"
                aria-label={`删除 ${preset.name}`}
                title="删除"
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(preset);
                }}>
                <DeleteOutlined />
              </button>
            </div>
          </div>
        );
      })}
      {confirmPreset ? (
        <div className="preset-confirm" role="alert">
          <span>
            删除「<strong>{confirmPreset.name}</strong>」？已创建的会话不受影响。
          </span>
          <div className="preset-confirm-btns">
            <Button size="small" onClick={onCancelDelete} disabled={deletingId === confirmPreset.id}>
              取消
            </Button>
            <Button
              size="small"
              danger
              loading={deletingId === confirmPreset.id}
              onClick={() => onConfirmDelete(confirmPreset)}>
              确认删除
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PromptPresetInlineBar({
  mode,
  name,
  content,
  presets,
  editingId,
  saving = false,
  onNameChange,
  onCancel,
  onSubmit
}: {
  mode: Exclude<PromptPresetInlineMode, null>;
  name: string;
  content: string;
  presets: PromptPresetItem[];
  editingId: string | null;
  saving?: boolean;
  onNameChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const nameError = validatePromptPresetName(name, presets, editingId);
  const contentError = validatePromptPresetContent(content);
  const contentEmpty = contentError === PROMPT_PRESET_CONTENT_EMPTY_ERROR;
  const limitBlocked = mode === 'create' && presets.length >= PROMPT_PRESET_LIMIT;
  const canSubmit = !nameError && !contentError && !limitBlocked && !saving;
  const nameLen = promptCharLength(name.trim());

  useEffect(() => {
    inputRef.current?.focus();
  }, [mode, editingId]);

  return (
    <div className="inline-save-bar">
      <div className="inline-save-row">
        <input
          ref={inputRef}
          type="text"
          className={`inline-input${nameError ? ' err' : ''}`}
          value={name}
          placeholder="输入预设名称（≤20 字）"
          aria-label="预设名称"
          aria-invalid={Boolean(nameError)}
          onChange={(event) => onNameChange(event.target.value)}
        />
        <span className={`name-cnt${nameLen > PROMPT_PRESET_NAME_MAX_LENGTH ? ' err' : ''}`}>
          {nameLen} / {PROMPT_PRESET_NAME_MAX_LENGTH}
        </span>
        <div className="inline-save-btns">
          <Button size="small" onClick={onCancel} disabled={saving}>
            取消
          </Button>
          <Button size="small" type="primary" onClick={onSubmit} disabled={!canSubmit} loading={saving}>
            {mode === 'edit' ? '更新预设' : '保存预设'}
          </Button>
        </div>
      </div>
      {nameError ? (
        <div className="field-err" role="alert">
          {nameError}
        </div>
      ) : null}
      {contentEmpty ? (
        <div className="field-err" role="alert">
          {PROMPT_PRESET_CONTENT_EMPTY_ERROR}
        </div>
      ) : null}
    </div>
  );
}

export function PromptPresetTextarea({
  value,
  onChange,
  placeholder,
  hint,
  ariaLabel = '系统提示词正文'
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  hint: string;
  ariaLabel?: string;
}) {
  const counter = describePromptContentCounter(value);

  return (
    <>
      <textarea
        className={`sp-textarea${counter.over ? ' err' : ''}`}
        value={value}
        aria-label={ariaLabel}
        aria-invalid={counter.over}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="sp-meta-row">
        <span>{hint}</span>
        <span className={`sp-counter${counter.className ? ` ${counter.className}` : ''}`}>
          {counter.length.toLocaleString()} / 2,000
        </span>
      </div>
      {counter.over ? (
        <div className="field-err" role="alert" style={{ marginTop: 4 }}>
          超出 2,000 字上限，请精简后保存
        </div>
      ) : null}
    </>
  );
}

/** 设置中心「通用」内的个人预设轻量管理：同款卡片、行内编辑与删除确认。 */
export function PromptPresetManager() {
  const { message } = AntdApp.useApp();
  const [presets, setPresets] = useState<PromptPresetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [inlineMode, setInlineMode] = useState<PromptPresetInlineMode>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    requestPromptPresetList()
      .then((list) => {
        if (cancelled) return;
        setPresets(list);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError('个人预设加载失败，请稍后重试');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const retryLoad = () => {
    setLoading(true);
    setLoadError('');
    setReloadToken((value) => value + 1);
  };

  const isFull = presets.length >= PROMPT_PRESET_LIMIT;
  const confirmPreset = confirmDeleteId ? presets.find((item) => item.id === confirmDeleteId) || null : null;

  const resetInline = () => {
    setInlineMode(null);
    setEditingId(null);
    setNameInput('');
  };

  const openCreate = () => {
    if (isFull || saving) return;
    setInlineMode('create');
    setEditingId(null);
    setNameInput('');
    setContentDraft('');
    setConfirmDeleteId(null);
  };

  const openEdit = (preset: PromptPresetItem) => {
    setInlineMode('edit');
    setEditingId(preset.id);
    setNameInput(preset.name);
    setContentDraft(preset.content);
    setConfirmDeleteId(null);
  };

  const submitInline = async () => {
    if (!inlineMode || saving) return;
    const nameError = validatePromptPresetName(nameInput, presets, editingId);
    const contentError = validatePromptPresetContent(contentDraft);
    if (nameError || contentError) return;
    if (inlineMode === 'create' && isFull) return;

    const trimmedName = nameInput.trim();
    const trimmedContent = contentDraft.trim();
    setSaving(true);
    try {
      if (inlineMode === 'edit' && editingId) {
        const updated = await requestPromptPresetUpdate(editingId, trimmedName, trimmedContent);
        setPresets((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        message.success('预设已更新');
      } else {
        const created = await requestPromptPresetCreate(trimmedName, trimmedContent);
        setPresets((prev) => [...prev, created]);
        message.success('已存为我的预设');
      }
      resetInline();
    } catch (error) {
      reportPresetError(message, error, '预设保存失败');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async (preset: PromptPresetItem) => {
    if (deletingId) return;
    setDeletingId(preset.id);
    try {
      await requestPromptPresetDelete(preset.id);
      setPresets((prev) => prev.filter((item) => item.id !== preset.id));
      if (editingId === preset.id) {
        resetInline();
        setContentDraft('');
      }
      setConfirmDeleteId(null);
      message.success('已删除预设');
    } catch (error) {
      reportPresetError(message, error, '预设删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="preset-manager">
      {loading && presets.length === 0 ? (
        <div className="preset-status">正在加载个人预设…</div>
      ) : loadError ? (
        <div className="preset-load-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="preset-link-btn" onClick={retryLoad}>
            重试
          </button>
        </div>
      ) : (
        <>
          <div className="preset-group-head">
            <span className="preset-group-title">我的预设</span>
            <div className="preset-manager-tools">
              <span className={`preset-group-count${isFull ? ' full' : ''}`}>
                {presets.length} / {PROMPT_PRESET_LIMIT}
              </span>
              <button type="button" className="save-preset-trigger" disabled={isFull || saving} onClick={openCreate}>
                <PlusOutlined />
                <span>新建预设</span>
              </button>
            </div>
          </div>
          {isFull ? (
            <div className="field-err preset-limit-err" role="alert">
              {PROMPT_PRESET_LIMIT_ERROR}
            </div>
          ) : null}
          {inlineMode ? (
            <div className="preset-inline-editor">
              <PromptPresetInlineBar
                mode={inlineMode}
                name={nameInput}
                content={contentDraft}
                presets={presets}
                editingId={editingId}
                saving={saving}
                onNameChange={setNameInput}
                onCancel={resetInline}
                onSubmit={() => void submitInline()}
              />
              <PromptPresetTextarea
                value={contentDraft}
                onChange={setContentDraft}
                placeholder="输入预设提示词正文…"
                hint="保存后可在任意会话的系统提示词弹窗中选择使用"
                ariaLabel="预设提示词正文"
              />
            </div>
          ) : null}
          {presets.length > 0 ? (
            <PromptPresetGrid
              presets={presets}
              selectable={false}
              confirmPreset={confirmPreset}
              deletingId={deletingId}
              onEdit={openEdit}
              onDelete={(preset) => setConfirmDeleteId(preset.id)}
              onCancelDelete={() => setConfirmDeleteId(null)}
              onConfirmDelete={(preset) => void confirmDelete(preset)}
            />
          ) : !inlineMode ? (
            <div className="preset-empty">还没有个人预设，点击「新建预设」保存常用系统提示词。</div>
          ) : null}
        </>
      )}
    </div>
  );
}

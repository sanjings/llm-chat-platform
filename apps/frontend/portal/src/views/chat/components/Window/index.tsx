import { DownloadOutlined, ShareAltOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Skeleton, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_MODEL_ID, ModelType, ResponseFormatType } from '@/constants/chat';
import { useNarrowLayout } from '@/hooks/useNarrowLayout';
import { useAppStore, selectResolvedTheme } from '@/store/app';
import { requestChatCompress, requestChatModels, type ChatModelOption } from '@/services/api/chat';
import { requestSessionUpdateModel, requestSessionUpdateSummary, type SessionItem } from '@/services/api/session';
import { requestUserDefaultModel } from '@/services/api/user';
import { ApiResponseCode } from '@/services/request';
import { requestSessionMessagesSessionId } from '@/services/swagger/session';
import { DRAFT_SESSION_KEY, useChatStore, type Message } from '@/store/chat';
import {
  getAlternativeModels,
  resolveEnableThinking,
  resolveModelAvailability,
  resolveThinkingControl
} from '@/utils/chatModels';
import {
  calcContextBudget,
  CONTEXT_BUDGET_MAX_CHARS,
  CONTEXT_BUDGET_MAX_MESSAGES,
  isSummaryActive,
  resolveCompressPlan,
  resolveSummaryControlState,
  resolveSummaryDraftState
} from '@/utils/contextBudget';
import { resolveEffectiveModelId } from '@/utils/defaultModel';
import {
  DEFAULT_MAX_EXPORT_PAGES,
  downloadMarkdownFile,
  EXPORT_HISTORY_LOAD_ERROR_MESSAGE,
  ExportHistoryError,
  formatSessionMarkdown,
  hasExportableMessages,
  loadCompleteExportMessages,
  sanitizeExportFilename,
  type ExportableMessage
} from '@/utils/exportMarkdown';
import { createSettingsEntryState, SETTINGS_PATH } from '@/views/settings/settingsNavigation';
import {
  ContextOccupancyPill,
  SummaryCard,
  SummaryDivider,
  SummaryErrorCard,
  SummaryLoadingCard
} from './ContextSummary';
import ChatMessage, { type ChatBoxRef } from './Message/index';
import Model from './Model';
import Prompt from './Prompt/index';
import ShareModal from './Share';
import QuestionOutline from '@/components/QuestionOutline';
import './index.scss';

const EMPTY_MESSAGES: Message[] = [];
const EXPORT_PAGE_SIZE = '100';

type SummarySnapshot = {
  contextSummary: string | null;
  summaryUpToMessageId: number | null;
};

const fallbackModels = (available: boolean): ChatModelOption[] =>
  Object.values(ModelType).map((id) => ({
    id,
    provider: id.startsWith('deepseek') ? 'openai_compatible' : 'dashscope',
    available,
    unavailableReason: null
  }));

interface ChatViewProps {
  curSession: SessionItem | null;
  onSessionCreated: (sessionId: string) => void;
  onSessionUpdated: () => void;
}

const fetchCompleteSessionMessages = (sessionId: string): Promise<ExportableMessage[]> =>
  loadCompleteExportMessages(async (cursor) => {
    const res = await requestSessionMessagesSessionId({
      sessionId,
      pageSize: EXPORT_PAGE_SIZE,
      ...(cursor ? { cursor } : {})
    });
    if (res.code !== ApiResponseCode.SUCCESS) {
      return { ok: false, list: [], hasMore: false };
    }
    const list = (res.data.list || []).map((item) => {
      const reasoning = (item as { reasoning?: string | null }).reasoning;
      return {
        role: item.role,
        content: item.content,
        createTime: item.createTime,
        ...(typeof reasoning === 'string' && reasoning ? { reasoning } : {})
      };
    });
    return {
      ok: true,
      list,
      hasMore: Boolean(res.data.hasMore),
      nextCursor: typeof res.data.nextCursor === 'string' ? res.data.nextCursor : null
    };
  }, DEFAULT_MAX_EXPORT_PAGES);

export default function ChatWindow({ curSession, onSessionCreated, onSessionUpdated }: ChatViewProps) {
  const narrowLayout = useNarrowLayout();
  const resolvedTheme = useAppStore(selectResolvedTheme);
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [exporting, setExporting] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState<string | null>(curSession?.systemPrompt ?? null);
  const [draftSystemPrompt, setDraftSystemPrompt] = useState<string | null>(null);
  const [models, setModels] = useState<ChatModelOption[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [systemDefaultModel, setSystemDefaultModel] = useState<string>(DEFAULT_MODEL_ID);
  const [userDefaultModel, setUserDefaultModel] = useState<string | null>(null);
  const [modelHint, setModelHint] = useState('');
  const [selectedBySession, setSelectedBySession] = useState<Record<string, string>>({});
  const [thinkingBySession, setThinkingBySession] = useState<Record<string, boolean>>({});
  const [switchingModel, setSwitchingModel] = useState(false);
  const [summaryBySession, setSummaryBySession] = useState<Record<string, SummarySnapshot>>({});
  const [contextOpenKey, setContextOpenKey] = useState<string | null>(null);
  const [compressingBySession, setCompressingBySession] = useState<Record<string, boolean>>({});
  const [compressErrorBySession, setCompressErrorBySession] = useState<Record<string, string | null>>({});
  const [summaryCardOpenBySession, setSummaryCardOpenBySession] = useState<Record<string, boolean>>({});
  const [summaryHistoryExpandedBySession, setSummaryHistoryExpandedBySession] = useState<Record<string, boolean>>({});
  const [summaryDraftBySession, setSummaryDraftBySession] = useState<Record<string, string>>({});
  const [savingSummaryBySession, setSavingSummaryBySession] = useState<Record<string, boolean>>({});
  const [clearingSummaryBySession, setClearingSummaryBySession] = useState<Record<string, boolean>>({});
  const [summaryActionErrorBySession, setSummaryActionErrorBySession] = useState<Record<string, string | null>>({});
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const sessionId = curSession?.id ?? null;
  const sessionKey = sessionId ?? DRAFT_SESSION_KEY;
  const chatBoxRef = useRef<ChatBoxRef>(null);
  const prevSessionIdRef = useRef<string | null>(sessionId);
  const currentSessionIdRef = useRef<string | null>(sessionId);
  const setActiveSessionId = useChatStore((state) => state.setActiveSessionId);
  const loadSessionMessages = useChatStore((state) => state.loadSessionMessages);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const loading = useChatStore((state) => (sessionId ? state.loadingBySession[sessionId] : false));
  const streaming = useChatStore((state) => state.streamBySession[sessionKey]?.status === 'streaming');

  const messages = useChatStore((state) => state.messagesBySession[sessionKey] ?? EMPTY_MESSAGES);

  const isEmptyView = messages.length === 0;
  const showHistorySkeleton = Boolean(sessionId && loading && isEmptyView);
  const centeredLayout = isEmptyView && !showHistorySkeleton;
  const canExport = hasExportableMessages(messages) && !streaming;
  const exportDisabledReason = streaming ? '正在生成回复，请等待完成后再导出' : '当前暂无可导出的对话内容';
  const canShare = Boolean(sessionId) && hasExportableMessages(messages) && !streaming;
  const shareDisabledReason = streaming ? '正在生成回复，请等待完成或停止后再分享' : '当前暂无可分享的对话内容';

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      requestChatModels(),
      requestUserDefaultModel().catch(() => ({ defaultModelId: null, effectiveModelId: '' }))
    ])
      .then(([{ models: list, defaultModelId }, preference]) => {
        if (cancelled) return;
        setModels(list);
        setSystemDefaultModel(defaultModelId || DEFAULT_MODEL_ID);
        setUserDefaultModel(preference.defaultModelId ?? null);
        setModelHint('');
        setModelsLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setModels(fallbackModels(true));
        setSystemDefaultModel(DEFAULT_MODEL_ID);
        setModelHint('暂时无法确认密钥配置，发送时会按服务端结果校验');
        setModelsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setSystemPrompt(curSession?.systemPrompt ?? null);
    if (sessionId) setDraftSystemPrompt(null);
  }, [curSession?.id, curSession?.systemPrompt, sessionId]);

  useEffect(() => {
    setActiveSessionId(sessionId);
    if (!sessionId) {
      return;
    }
    loadSessionMessages(sessionId);
  }, [sessionId, setActiveSessionId, loadSessionMessages]);

  useEffect(() => {
    if (!sessionId && prevSessionIdRef.current) {
      setSelectedBySession((prev) => {
        if (!(DRAFT_SESSION_KEY in prev)) return prev;
        const next = { ...prev };
        delete next[DRAFT_SESSION_KEY];
        return next;
      });
      setThinkingBySession((prev) => {
        if (!(DRAFT_SESSION_KEY in prev)) return prev;
        const next = { ...prev };
        delete next[DRAFT_SESSION_KEY];
        return next;
      });
    }
    prevSessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    currentSessionIdRef.current = sessionId;
  }, [sessionId]);

  const fallbackSummary: SummarySnapshot = {
    contextSummary: curSession?.contextSummary ?? null,
    summaryUpToMessageId: curSession?.summaryUpToMessageId ?? null
  };
  const sessionSummary = sessionId
    ? (summaryBySession[sessionId] ?? fallbackSummary)
    : { contextSummary: null, summaryUpToMessageId: null };
  const summaryActive = isSummaryActive(sessionSummary.contextSummary, sessionSummary.summaryUpToMessageId);
  const effectiveSystemPrompt = sessionId ? systemPrompt : draftSystemPrompt;
  const contextOpen = contextOpenKey === sessionKey;
  const compressing = Boolean(compressingBySession[sessionKey]);
  const compressError = compressErrorBySession[sessionKey] ?? null;
  const summaryCardOpen = Boolean(summaryCardOpenBySession[sessionKey]);
  const summaryHistoryExpanded = Boolean(summaryHistoryExpandedBySession[sessionKey]);
  const summaryDraft = summaryDraftBySession[sessionKey] ?? sessionSummary.contextSummary ?? '';
  const savingSummary = Boolean(savingSummaryBySession[sessionKey]);
  const clearingSummary = Boolean(clearingSummaryBySession[sessionKey]);
  const summaryActionError = summaryActionErrorBySession[sessionKey] ?? null;
  const handleContextOpenChange = useCallback(
    (open: boolean) => {
      setContextOpenKey(open ? sessionKey : null);
    },
    [sessionKey]
  );

  const sessionBoundModelId = curSession?.llmModelId?.trim() || '';
  const resolvedDefaultModel = useMemo(
    () => resolveEffectiveModelId(userDefaultModel, models, systemDefaultModel),
    [userDefaultModel, models, systemDefaultModel]
  );
  const activeModelId =
    selectedBySession[sessionKey] || sessionBoundModelId || resolvedDefaultModel || DEFAULT_MODEL_ID;
  const availability = useMemo(() => resolveModelAvailability(models, activeModelId), [models, activeModelId]);
  const rememberedThinking = thinkingBySession[sessionKey];
  const thinkingControl = resolveThinkingControl({
    option: availability.option,
    remembered: rememberedThinking,
    streaming,
    unavailable: availability.unavailable
  });
  const enableThinkingForRequest = resolveEnableThinking(availability.option, rememberedThinking);
  const sendDisabled = !modelsLoaded || !availability.anyAvailable || availability.unavailable;
  const sendDisabledReason = !modelsLoaded
    ? '正在加载模型列表'
    : !availability.anyAvailable
      ? '当前所有模型均不可用，请先配置可用 API Key'
      : availability.unavailable
        ? '当前模型不可用，请切换其他可用模型或去设置配置'
        : '';

  const contextBudget = useMemo(
    () =>
      calcContextBudget({
        messages,
        systemPrompt: effectiveSystemPrompt,
        contextSummary: sessionSummary.contextSummary,
        summaryUpToMessageId: sessionSummary.summaryUpToMessageId,
        maxMessages: CONTEXT_BUDGET_MAX_MESSAGES,
        maxChars: CONTEXT_BUDGET_MAX_CHARS
      }),
    [messages, effectiveSystemPrompt, sessionSummary.contextSummary, sessionSummary.summaryUpToMessageId]
  );
  const compressPlan = useMemo(
    () => resolveCompressPlan(messages, sessionSummary.summaryUpToMessageId),
    [messages, sessionSummary.summaryUpToMessageId]
  );
  const summaryDraftState = useMemo(
    () => resolveSummaryDraftState(summaryDraft, sessionSummary.contextSummary),
    [summaryDraft, sessionSummary.contextSummary]
  );
  const summaryControls = resolveSummaryControlState({
    sessionId,
    streaming,
    compressing,
    saving: savingSummary,
    clearing: clearingSummary,
    hasSummary: summaryActive,
    draftState: summaryDraftState,
    plan: compressPlan
  });
  const otherAvailableModels = useMemo(() => getAlternativeModels(models, activeModelId), [models, activeModelId]);

  const handleGoSettings = useCallback(() => {
    navigate(SETTINGS_PATH, { state: createSettingsEntryState(location.pathname, 'models') });
  }, [navigate, location.pathname]);

  const handleSelectModel = async (modelId: string) => {
    if (streaming || switchingModel) return;
    const target = models.find((item) => item.id === modelId);
    if (!target?.available) return;
    if (!sessionId) {
      setSelectedBySession((prev) => ({ ...prev, [sessionKey]: modelId }));
      return;
    }
    setSwitchingModel(true);
    try {
      const res = await requestSessionUpdateModel(sessionId, modelId);
      if (res.code !== ApiResponseCode.SUCCESS) {
        message.error(res.message || '切换模型失败');
        return;
      }
      setSelectedBySession((prev) => ({ ...prev, [sessionKey]: modelId }));
      onSessionUpdated();
    } catch {
      // request 拦截器已给出错误提示
    } finally {
      setSwitchingModel(false);
    }
  };

  const handleSwitchCompressModel = async (modelId: string) => {
    await handleSelectModel(modelId);
  };

  const handleCompressEarly = async () => {
    if (!sessionId || streaming || compressing) return;
    const targetSessionId = sessionId;
    setCompressingBySession((prev) => ({ ...prev, [targetSessionId]: true }));
    setCompressErrorBySession((prev) => ({ ...prev, [targetSessionId]: null }));
    setSummaryActionErrorBySession((prev) => ({ ...prev, [targetSessionId]: null }));
    try {
      const result = await requestChatCompress(targetSessionId, activeModelId);
      setSummaryBySession((prev) => ({
        ...prev,
        [targetSessionId]: {
          contextSummary: result.contextSummary,
          summaryUpToMessageId: result.summaryUpToMessageId
        }
      }));
      if (currentSessionIdRef.current === targetSessionId) {
        setSummaryDraftBySession((prev) => ({ ...prev, [targetSessionId]: result.contextSummary }));
        setSummaryHistoryExpandedBySession((prev) => ({ ...prev, [targetSessionId]: false }));
        setSummaryCardOpenBySession((prev) => ({ ...prev, [targetSessionId]: true }));
        setContextOpenKey(null);
      }
      onSessionUpdated();
    } catch (error) {
      const reason = error instanceof Error && error.message.trim() ? error.message.trim() : '压缩失败，请稍后重试';
      setCompressErrorBySession((prev) => ({ ...prev, [targetSessionId]: reason }));
      if (currentSessionIdRef.current === targetSessionId && summaryActive) {
        setSummaryCardOpenBySession((prev) => ({ ...prev, [targetSessionId]: true }));
      }
    } finally {
      setCompressingBySession((prev) => ({ ...prev, [targetSessionId]: false }));
    }
  };

  const handleOpenSummaryCard = () => {
    setContextOpenKey(null);
    setSummaryDraftBySession((prev) => ({ ...prev, [sessionKey]: sessionSummary.contextSummary ?? '' }));
    setSummaryCardOpenBySession((prev) => ({ ...prev, [sessionKey]: true }));
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.getElementById('context-summary-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  };

  const handleSaveSummary = async () => {
    if (!sessionId || streaming || compressing || savingSummary || clearingSummary) return;
    if (summaryDraftState.overLimit || !summaryDraftState.trimmed) return;
    const targetSessionId = sessionId;
    setSavingSummaryBySession((prev) => ({ ...prev, [targetSessionId]: true }));
    setSummaryActionErrorBySession((prev) => ({ ...prev, [targetSessionId]: null }));
    try {
      const res = await requestSessionUpdateSummary(targetSessionId, summaryDraftState.trimmed);
      if (res.code !== ApiResponseCode.SUCCESS) {
        throw new Error(res.message || '保存摘要失败，请稍后重试');
      }
      const savedSummary = res.data?.contextSummary ?? summaryDraftState.trimmed;
      const savedAnchor = res.data?.summaryUpToMessageId ?? sessionSummary.summaryUpToMessageId ?? null;
      setSummaryBySession((prev) => ({
        ...prev,
        [targetSessionId]: {
          contextSummary: savedSummary,
          summaryUpToMessageId: savedAnchor
        }
      }));
      if (currentSessionIdRef.current === targetSessionId) {
        setSummaryDraftBySession((prev) => ({ ...prev, [targetSessionId]: savedSummary }));
        setCompressErrorBySession((prev) => ({ ...prev, [targetSessionId]: null }));
      }
      message.success('摘要已保存');
      onSessionUpdated();
    } catch (error) {
      setSummaryActionErrorBySession((prev) => ({
        ...prev,
        [targetSessionId]: error instanceof Error && error.message ? error.message : '保存摘要失败，请稍后重试'
      }));
    } finally {
      setSavingSummaryBySession((prev) => ({ ...prev, [targetSessionId]: false }));
    }
  };

  const handleClearSummary = async () => {
    if (!sessionId || streaming || compressing || savingSummary || clearingSummary) return;
    const targetSessionId = sessionId;
    setClearingSummaryBySession((prev) => ({ ...prev, [targetSessionId]: true }));
    setSummaryActionErrorBySession((prev) => ({ ...prev, [targetSessionId]: null }));
    try {
      const res = await requestSessionUpdateSummary(targetSessionId, null);
      if (res.code !== ApiResponseCode.SUCCESS) {
        throw new Error(res.message || '清除摘要失败，请稍后重试');
      }
      setSummaryBySession((prev) => ({
        ...prev,
        [targetSessionId]: { contextSummary: null, summaryUpToMessageId: null }
      }));
      if (currentSessionIdRef.current === targetSessionId) {
        setSummaryDraftBySession((prev) => ({ ...prev, [targetSessionId]: '' }));
        setSummaryCardOpenBySession((prev) => ({ ...prev, [targetSessionId]: false }));
        setSummaryHistoryExpandedBySession((prev) => ({ ...prev, [targetSessionId]: false }));
        setCompressErrorBySession((prev) => ({ ...prev, [targetSessionId]: null }));
      }
      message.success('已清除摘要');
      onSessionUpdated();
    } catch (error) {
      setSummaryActionErrorBySession((prev) => ({
        ...prev,
        [targetSessionId]: error instanceof Error && error.message ? error.message : '清除摘要失败，请稍后重试'
      }));
    } finally {
      setClearingSummaryBySession((prev) => ({ ...prev, [targetSessionId]: false }));
    }
  };

  const handleSummaryCleared = useCallback(() => {
    if (!sessionId) return;
    setSummaryBySession((prev) => ({
      ...prev,
      [sessionId]: { contextSummary: null, summaryUpToMessageId: null }
    }));
    setSummaryCardOpenBySession((prev) => ({ ...prev, [sessionId]: false }));
    setSummaryHistoryExpandedBySession((prev) => ({ ...prev, [sessionId]: false }));
    setSummaryDraftBySession((prev) => ({ ...prev, [sessionId]: '' }));
    setCompressErrorBySession((prev) => ({ ...prev, [sessionId]: null }));
    setSummaryActionErrorBySession((prev) => ({ ...prev, [sessionId]: null }));
  }, [sessionId]);

  const handleToggleThinking = () => {
    if (!availability.option || thinkingControl.disabled || thinkingControl.locked) return;
    setThinkingBySession((prev) => ({ ...prev, [sessionKey]: !thinkingControl.enabled }));
  };

  const handleModelSwitched = useCallback(
    (modelId: string) => {
      setSelectedBySession((prev) => ({ ...prev, [sessionKey]: modelId }));
      onSessionUpdated();
    },
    [sessionKey, onSessionUpdated]
  );

  const handleSessionCreated = useCallback(
    (createdId: string) => {
      setSelectedBySession((prev) => {
        const draft = prev[DRAFT_SESSION_KEY];
        if (!draft) return prev;
        const next = { ...prev, [createdId]: draft };
        delete next[DRAFT_SESSION_KEY];
        return next;
      });
      setThinkingBySession((prev) => {
        if (!(DRAFT_SESSION_KEY in prev)) return prev;
        const next = { ...prev, [createdId]: prev[DRAFT_SESSION_KEY] };
        delete next[DRAFT_SESSION_KEY];
        return next;
      });
      onSessionCreated(createdId);
    },
    [onSessionCreated]
  );

  const handleSend = async (text: string) => {
    const sendTask = sendMessage(
      sessionId,
      text,
      activeModelId,
      ResponseFormatType.MARKDOWN,
      {
        onSessionCreated: handleSessionCreated,
        onSessionUpdated,
        onModelSwitched: handleModelSwitched,
        ...(typeof enableThinkingForRequest === 'boolean' ? { enableThinking: enableThinkingForRequest } : {})
      },
      sessionId ? undefined : (draftSystemPrompt ?? undefined)
    );
    requestAnimationFrame(() => {
      chatBoxRef.current?.scrollToBottom();
    });
    await sendTask;
  };

  const handleExportMarkdown = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    try {
      const exportMessages = sessionId ? await fetchCompleteSessionMessages(sessionId) : messages;
      if (!hasExportableMessages(exportMessages)) {
        message.warning('当前暂无可导出的对话内容');
        return;
      }
      const markdown = formatSessionMarkdown(curSession?.title, exportMessages);
      const filename = sanitizeExportFilename(curSession?.title);
      downloadMarkdownFile(filename, markdown);
      message.success('已导出 Markdown');
    } catch (error) {
      message.error(error instanceof ExportHistoryError ? error.message : EXPORT_HISTORY_LOAD_ERROR_MESSAGE);
    } finally {
      setExporting(false);
    }
  };

  const summarySection =
    summaryActive || compressing || compressError ? (
      <>
        {summaryActive ? (
          <SummaryDivider
            coveredCount={contextBudget.summaryCoveredCount}
            cardOpen={summaryCardOpen}
            onToggle={() => setSummaryCardOpenBySession((prev) => ({ ...prev, [sessionKey]: !summaryCardOpen }))}
          />
        ) : null}
        {compressing ? (
          <SummaryLoadingCard count={compressPlan.coveredCount} modelId={activeModelId} />
        ) : summaryActive && summaryCardOpen ? (
          <SummaryCard
            coveredCount={contextBudget.summaryCoveredCount}
            draft={summaryDraft}
            onDraftChange={(value) => {
              setSummaryDraftBySession((prev) => ({ ...prev, [sessionKey]: value }));
            }}
            draftState={summaryDraftState}
            historyExpanded={summaryHistoryExpanded}
            onToggleHistory={() =>
              setSummaryHistoryExpandedBySession((prev) => ({ ...prev, [sessionKey]: !summaryHistoryExpanded }))
            }
            controls={summaryControls}
            saving={savingSummary}
            clearing={clearingSummary}
            compressing={compressing}
            compressError={compressError}
            actionError={summaryActionError}
            streaming={streaming}
            otherModels={otherAvailableModels}
            onSave={() => void handleSaveSummary()}
            onClear={() => void handleClearSummary()}
            onClose={() => setSummaryCardOpenBySession((prev) => ({ ...prev, [sessionKey]: false }))}
            onRetryCompress={() => void handleCompressEarly()}
            onSwitchModel={(modelId) => void handleSwitchCompressModel(modelId)}
          />
        ) : !summaryActive && compressError ? (
          <SummaryErrorCard
            message={compressError}
            streaming={streaming}
            compressing={compressing}
            otherModels={otherAvailableModels}
            onRetryCompress={() => void handleCompressEarly()}
            onSwitchModel={(modelId) => void handleSwitchCompressModel(modelId)}
          />
        ) : null}
      </>
    ) : null;

  return (
    <div className="chat-window">
      <header className="chat-window-header">
        <h1 className="chat-window-title">{curSession?.title || '新对话'}</h1>
        <div className="chat-window-actions">
          <ContextOccupancyPill
            budget={contextBudget}
            open={contextOpen}
            onOpenChange={handleContextOpenChange}
            summaryActive={summaryActive}
            plan={compressPlan}
            controls={summaryControls}
            compressing={compressing}
            compressError={compressError}
            streaming={streaming}
            activeModelId={activeModelId}
            otherModels={otherAvailableModels}
            onCompress={() => void handleCompressEarly()}
            onOpenSummaryCard={handleOpenSummaryCard}
            onSwitchModel={(modelId) => void handleSwitchCompressModel(modelId)}
          />
          <Tooltip title={!canShare ? shareDisabledReason : '分享当前对话快照'} trigger={['hover', 'focus']}>
            <span className="chat-window-share-wrap" tabIndex={!canShare ? 0 : -1}>
              <Button
                size="small"
                icon={<ShareAltOutlined />}
                disabled={!canShare}
                aria-label="分享对话"
                onClick={() => setShareModalOpen(true)}>
                {!narrowLayout && '分享'}
              </Button>
            </span>
          </Tooltip>
          <Tooltip title={!canExport ? exportDisabledReason : '导出当前会话为 Markdown'} trigger={['hover', 'focus']}>
            <span className="chat-window-export-wrap" tabIndex={!canExport || exporting ? 0 : -1}>
              <Button
                size="small"
                icon={<DownloadOutlined />}
                loading={exporting}
                disabled={!canExport || exporting}
                aria-label="导出 Markdown"
                onClick={() => void handleExportMarkdown()}>
                {!narrowLayout && '导出 Markdown'}
              </Button>
            </span>
          </Tooltip>
        </div>
      </header>
      {shareModalOpen && sessionId ? (
        <ShareModal
          key={sessionId}
          sessionId={sessionId}
          streaming={streaming}
          onClose={() => setShareModalOpen(false)}
        />
      ) : null}
      <div className={`chat-window-inner${centeredLayout ? ' chat-window-inner--empty' : ''}`}>
        {showHistorySkeleton ? (
          <div className="chat-window-skeleton">
            <Skeleton active paragraph={{ rows: 8 }} title={false} />
          </div>
        ) : (
          !isEmptyView && (
            <ChatMessage
              ref={chatBoxRef}
              sessionKey={sessionKey}
              sessionId={sessionId}
              messages={messages}
              modelId={activeModelId}
              fallbackModelId={sessionBoundModelId || null}
              models={models}
              modelsLoaded={modelsLoaded}
              thinkingEnabled={enableThinkingForRequest}
              onModelSwitched={handleModelSwitched}
              onGoSettings={handleGoSettings}
              systemPrompt={sessionId ? systemPrompt : draftSystemPrompt}
              summaryUpToMessageId={summaryActive ? sessionSummary.summaryUpToMessageId : null}
              summaryHistoryExpanded={summaryHistoryExpanded}
              summarySection={summarySection}
              onSummaryCleared={handleSummaryCleared}
              onSessionCreated={handleSessionCreated}
              onSessionUpdated={onSessionUpdated}
            />
          )
        )}
        {!isEmptyView && <QuestionOutline messages={messages} />}
        {centeredLayout ? (
          <div className="chat-window-empty-hero">
            <img
              className="chat-window-empty-logo"
              src={resolvedTheme === 'dark' ? '/vento-dark-192x192.png' : '/vento-light-192x192.png'}
              alt="Vento"
              width={64}
              height={64}
            />
            <Typography.Title level={3} className="chat-window-empty-title">
              使用 {activeModelId} 开始对话
            </Typography.Title>
          </div>
        ) : null}
        <div className="chat-window-composer-slot">
          <Prompt
            sessionId={sessionId}
            onSend={handleSend}
            thinkingControl={thinkingControl}
            onThinkingToggle={handleToggleThinking}
            sendDisabled={sendDisabled}
            sendDisabledReason={sendDisabledReason}
            modelPicker={
              <Model
                models={models}
                activeModelId={activeModelId}
                loaded={modelsLoaded}
                hint={modelHint}
                streaming={streaming}
                switching={switchingModel}
                onSelect={(modelId) => void handleSelectModel(modelId)}
                onGoSettings={handleGoSettings}
              />
            }
            systemPrompt={sessionId ? systemPrompt : draftSystemPrompt}
            onSystemPromptChange={(value) => {
              if (sessionId) {
                setSystemPrompt(value);
                onSessionUpdated();
              } else {
                setDraftSystemPrompt(value);
              }
            }}
          />
          {!isEmptyView && <p className="ai-tip">内容由 AI 生成，请仔细甄别</p>}
        </div>
      </div>
    </div>
  );
}

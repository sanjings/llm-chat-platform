import { DownloadOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Skeleton, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_MODEL_ID, ModelType, ResponseFormatType } from '@/constants/chat';
import { useNarrowLayout } from '@/hooks/useNarrowLayout';
import { useAppStore, selectResolvedTheme } from '@/store/app';
import { requestChatModels, type ChatModelOption } from '@/services/api/chat';
import { requestSessionUpdateModel, type SessionItem } from '@/services/api/session';
import { requestUserDefaultModel } from '@/services/api/user';
import { ApiResponseCode } from '@/services/request';
import { requestSessionMessagesSessionId } from '@/services/swagger/session';
import { DRAFT_SESSION_KEY, useChatStore, type Message } from '@/store/chat';
import { resolveEnableThinking, resolveModelAvailability, resolveThinkingControl } from '@/utils/chatModels';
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
import ChatMessage, { type ChatBoxRef } from './Message/index';
import Model from './Model';
import Prompt from './Prompt/index';
import QuestionOutline from '@/components/QuestionOutline';
import './index.scss';

const EMPTY_MESSAGES: Message[] = [];
const EXPORT_PAGE_SIZE = '100';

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
  const sessionId = curSession?.id ?? null;
  const sessionKey = sessionId ?? DRAFT_SESSION_KEY;
  const chatBoxRef = useRef<ChatBoxRef>(null);
  const prevSessionIdRef = useRef<string | null>(sessionId);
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

  return (
    <div className="chat-window">
      <header className="chat-window-header">
        <h1 className="chat-window-title">{curSession?.title || '新对话'}</h1>
        <div className="chat-window-actions">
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

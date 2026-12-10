import { DownloadOutlined } from '@ant-design/icons';
import { Button, Skeleton, Tooltip, Typography, message } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_MODEL_ID, ResponseFormatType } from '@/constants/chat';
import { useNarrowLayout } from '@/hooks/useNarrowLayout';
import { ApiResponseCode } from '@/services/request';
import { requestSessionMessagesSessionId, type RequestSessionListResponse } from '@/services/swagger/session';
import { DRAFT_SESSION_KEY, useChatStore, type Message } from '@/store/chat';
import {
  downloadMarkdownFile,
  formatSessionMarkdown,
  hasExportableMessages,
  sanitizeExportFilename,
  type ExportableMessage
} from '@/utils/exportMarkdown';
import ChatMessage, { type ChatBoxRef } from './Message/index';
import Model from './Model';
import Prompt from './Prompt/index';
import './index.scss';

const EMPTY_MESSAGES: Message[] = [];
const EXPORT_PAGE_SIZE = '100';
const MAX_EXPORT_PAGES = 50;

interface ChatViewProps {
  curSession: RequestSessionListResponse['list'][number] | null;
  onSessionCreated: (sessionId: string) => void;
  onSessionUpdated: () => void;
}

const fetchCompleteSessionMessages = async (
  sessionId: string,
  fallback: readonly Message[]
): Promise<ExportableMessage[]> => {
  try {
    let cursor: string | undefined;
    let collected: ExportableMessage[] = [];
    for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
      const res = await requestSessionMessagesSessionId({
        sessionId,
        pageSize: EXPORT_PAGE_SIZE,
        ...(cursor ? { cursor } : {})
      });
      if (res.code !== ApiResponseCode.SUCCESS) {
        return [...fallback];
      }
      const batch = (res.data.list || []).map((item) => {
        const reasoning = (item as { reasoning?: string | null }).reasoning;
        return {
          role: item.role,
          content: item.content,
          createTime: item.createTime,
          ...(typeof reasoning === 'string' && reasoning ? { reasoning } : {})
        };
      });
      collected = [...batch, ...collected];
      const nextCursor = typeof res.data.nextCursor === 'string' ? res.data.nextCursor : '';
      if (!res.data.hasMore || !nextCursor) break;
      cursor = nextCursor;
    }
    return collected.length >= fallback.length ? collected : [...fallback];
  } catch {
    return [...fallback];
  }
};

export default function ChatWindow({ curSession, onSessionCreated, onSessionUpdated }: ChatViewProps) {
  const narrowLayout = useNarrowLayout();
  const [curModel, setCurModel] = useState<string>(DEFAULT_MODEL_ID);
  const [exporting, setExporting] = useState(false);
  const sessionId = curSession?.id ?? null;
  const sessionKey = sessionId ?? DRAFT_SESSION_KEY;
  const chatBoxRef = useRef<ChatBoxRef>(null);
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
  const exportDisabledReason = streaming ? '正在生成回复，请等待完成后导出' : '当前暂无可导出的对话内容';

  useEffect(() => {
    setActiveSessionId(sessionId);
    if (!sessionId) {
      return;
    }
    loadSessionMessages(sessionId);
  }, [sessionId, setActiveSessionId, loadSessionMessages]);

  const handleSend = async (text: string) => {
    const modelForRequest = curSession?.llmModelId?.trim() || curModel;
    const sendTask = sendMessage(sessionId, text, modelForRequest, ResponseFormatType.MARKDOWN, {
      onSessionCreated,
      onSessionUpdated
    });
    requestAnimationFrame(() => {
      chatBoxRef.current?.scrollToBottom();
    });
    await sendTask;
  };

  const handleExportMarkdown = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    try {
      const exportMessages = sessionId ? await fetchCompleteSessionMessages(sessionId, messages) : messages;
      if (!hasExportableMessages(exportMessages)) {
        message.warning('当前暂无可导出的对话内容');
        return;
      }
      const markdown = formatSessionMarkdown(curSession?.title, exportMessages);
      const filename = sanitizeExportFilename(curSession?.title);
      downloadMarkdownFile(filename, markdown);
      message.success('已导出 Markdown');
    } catch {
      message.error('导出失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="chat-window">
      <header className="chat-window-header">
        <h1 className="chat-window-title">{curSession?.title || '新对话'}</h1>
        <div className="chat-window-actions">
          <Tooltip title={!canExport ? exportDisabledReason : '导出当前会话为 Markdown'}>
            <span className="chat-window-export-wrap">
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
      <div className="chat-window-inner" style={{ justifyContent: centeredLayout ? 'center' : 'flex-start' }}>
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
              modelId={curSession?.llmModelId?.trim() || curModel}
              onSessionUpdated={onSessionUpdated}
            />
          )
        )}
        <div>
          {centeredLayout ? (
            <Typography.Title level={3} className="chat-window-empty-title">
              使用 {curSession?.llmModelId?.trim() || curModel} 开始对话
            </Typography.Title>
          ) : null}
          <Prompt
            sessionId={sessionId}
            onSend={handleSend}
            modelPicker={
              <Model
                key={curSession?.llmModelId?.trim() || sessionKey}
                boundModelId={curSession?.llmModelId}
                onChange={setCurModel}
              />
            }
          />
          {!isEmptyView && <p className="ai-tip">内容由 AI 生成，请仔细甄别</p>}
        </div>
      </div>
    </div>
  );
}

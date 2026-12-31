import {
  CheckSquareOutlined,
  DeleteOutlined,
  EllipsisOutlined,
  FormOutlined,
  PlusCircleOutlined,
  PushpinFilled,
  PushpinOutlined,
  SearchOutlined
} from '@ant-design/icons';
import { App as AntdApp, Button, Checkbox, Dropdown, Input, Modal, Tooltip } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useNarrowLayout } from '@/hooks/useNarrowLayout';
import {
  requestBatchDeleteSessions,
  requestSessionListPage,
  requestSessionPin,
  type SessionItem
} from '@/services/api/session';
import { ApiResponseCode } from '@/services/request';
import { requestSessionDeleteId, requestSessionDetailId } from '@/services/swagger/session';
import { useAppStore } from '@/store/app';
import { useChatStore } from '@/store/chat';
import RenameModal from './Rename';
import {
  createSessionListPager,
  resolveSessionForRoute,
  shouldLoadToFillViewport,
  type SessionListState
} from './sessionListPaging';
import {
  areAllLoadedSelected,
  BATCH_DELETE_LIMIT_MESSAGE,
  BATCH_DELETE_MAX_SELECTION,
  BATCH_DELETE_SELECT_ALL_TRUNCATED_MESSAGE,
  includesActiveSession,
  isSessionPinned,
  pruneSelectedSessionIds,
  splitPinnedSessions,
  toggleSelectAllLoadedWithLimit,
  toggleSessionSelectionWithLimit
} from './sessionManagement';
import { normalizeSessionSearchKeyword, SESSION_SEARCH_DEBOUNCE_MS, SESSION_SEARCH_MAX_LENGTH } from './sessionSearch';
import './index.scss';

/** 距底部多少像素开始预取下一页，避免滚动到底才发请求产生空档。 */
const LOAD_NEXT_THRESHOLD = 48;

export default function SessionBox({
  listVersion,
  onSelectSession,
  onCreateSession
}: {
  listVersion: number;
  onSelectSession: (session: SessionItem) => void;
  onCreateSession: () => void;
}) {
  const navigate = useNavigate();
  const narrowLayout = useNarrowLayout();
  const setCollapsed = useAppStore((state) => state.setCollapsed);
  const removeSession = useChatStore((state) => state.removeSession);
  const { sessionId } = useParams();
  const listRef = useRef<HTMLUListElement>(null);
  const { message } = AntdApp.useApp();
  const [state, setState] = useState<SessionListState>({
    list: [],
    total: 0,
    nextPageNo: 1,
    loading: false,
    error: null,
    hasMore: true,
    loaded: false,
    scrollRestoreVersion: 0
  });
  const [curSession, setCurSession] = useState<SessionItem | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const scrollTopBeforeAppend = useRef(0);
  const shouldRestoreScroll = useRef(false);
  const detailCache = useRef<Record<string, SessionItem | null>>({});
  const [keywordInput, setKeywordInput] = useState('');
  const [appliedKeyword, setAppliedKeyword] = useState('');
  const keywordRef = useRef('');

  const captureScrollTop = useCallback(() => {
    scrollTopBeforeAppend.current = listRef.current?.scrollTop ?? 0;
  }, []);
  const markScrollRestore = useCallback(() => {
    shouldRestoreScroll.current = true;
  }, []);

  const pagerRef = useRef<ReturnType<typeof createSessionListPager> | null>(null);
  useEffect(() => {
    const pager = createSessionListPager({
      fetchPage: async (pageNo, pageSize) => {
        const res = await requestSessionListPage({
          pageNo: String(pageNo),
          pageSize: String(pageSize),
          ...(keywordRef.current ? { q: keywordRef.current } : {})
        });
        if (res.code !== ApiResponseCode.SUCCESS) {
          throw new Error(res.message || '会话列表加载失败');
        }
        return { list: res.data.list || [], total: Number(res.data.total) || 0, pageSize: res.data.pageSize };
      },
      onChange: setState,
      onBeforeAppend: captureScrollTop,
      onAfterAppend: markScrollRestore
    });
    pagerRef.current = pager;
    return () => {
      pager.dispose();
      if (pagerRef.current === pager) pagerRef.current = null;
    };
  }, [captureScrollTop, markScrollRestore]);

  // 追加的条目渲染后把滚动位置放回原处，避免内容变多时列表跳动。
  useLayoutEffect(() => {
    if (!shouldRestoreScroll.current || !listRef.current) return;
    listRef.current.scrollTop = scrollTopBeforeAppend.current;
    shouldRestoreScroll.current = false;
  }, [state.scrollRestoreVersion]);

  // 视口没填满时（列表没有滚动条：高窗口、服务端下调 pageSize）继续拉下一页，直到填满、末页或出错。
  const fillViewportIfPossible = useCallback(() => {
    const el = listRef.current;
    const pager = pagerRef.current;
    if (!el || !pager) return;
    const rect = el.getBoundingClientRect();
    // 抽屉关闭时面板被 translateX 移出视口（高度仍在），必须按不可见处理，否则会把剩余页全部拉完。
    const visible = rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
    const metrics = { visible, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, scrollTop: el.scrollTop };
    if (shouldLoadToFillViewport(pager.getState(), metrics)) void pager.loadNext();
  }, []);

  // 每次渲染后判定：加载完成、抽屉开合、父级重渲染都会走到这里；判定为 true 时由分页状态机保证一次只发一页。
  useLayoutEffect(() => {
    fillViewportIfPossible();
  });

  // 视口/列表容器尺寸变化时重新判定；卸载时移除监听并断开 observer。
  useEffect(() => {
    window.addEventListener('resize', fillViewportIfPossible);
    const el = listRef.current;
    const observer = new ResizeObserver(fillViewportIfPossible);
    if (el) observer.observe(el);
    return () => {
      window.removeEventListener('resize', fillViewportIfPossible);
      observer.disconnect();
    };
  }, [fillViewportIfPossible]);

  const resetList = useCallback(() => {
    shouldRestoreScroll.current = false;
    detailCache.current = {};
    if (listRef.current) listRef.current.scrollTop = 0;
    void pagerRef.current?.reset();
  }, []);

  useEffect(() => {
    const next = normalizeSessionSearchKeyword(keywordInput);
    const timer = window.setTimeout(() => setAppliedKeyword(next), SESSION_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    keywordRef.current = appliedKeyword;
    resetList();
  }, [listVersion, appliedKeyword, resetList]);

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    const fetchDetail = async (id: string) => {
      if (id in detailCache.current) return detailCache.current[id];
      const res = await requestSessionDetailId({ id });
      const detail = res.code === ApiResponseCode.SUCCESS ? (res.data as SessionItem) : null;
      detailCache.current[id] = detail;
      return detail;
    };
    void resolveSessionForRoute(sessionId, state.list, fetchDetail)
      .then((session) => {
        // 快速切换会话时，晚到的详情不能覆盖当前路由选中的会话。
        if (active && session) onSelectSession(session);
      })
      .catch(() => {
        // 详情拉取失败时保留父级占位，不打断会话切换。
      });
    return () => {
      active = false;
    };
  }, [sessionId, state.list, onSelectSession]);

  const loadedIds = useMemo(() => state.list.map((item) => item.id), [state.list]);
  const effectiveSelectedIds = useMemo(() => pruneSelectedSessionIds(selectedIds, loadedIds), [selectedIds, loadedIds]);
  const selectedSet = useMemo(() => new Set(effectiveSelectedIds), [effectiveSelectedIds]);
  const allLoadedSelected = useMemo(
    () => areAllLoadedSelected(effectiveSelectedIds, loadedIds),
    [effectiveSelectedIds, loadedIds]
  );
  const { pinned: pinnedSessions, unpinned: unpinnedSessions } = useMemo(
    () => splitPinnedSessions(state.list),
    [state.list]
  );

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - LOAD_NEXT_THRESHOLD) {
      void pagerRef.current?.loadNext();
    }
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds([]);
  };

  const toggleBatchMode = () => {
    if (batchMode) {
      exitBatchMode();
    } else {
      setBatchMode(true);
      setSelectedIds([]);
    }
  };

  const handleToggleItemSelection = (id: string) => {
    const current = pruneSelectedSessionIds(selectedIds, loadedIds, BATCH_DELETE_MAX_SELECTION);
    const result = toggleSessionSelectionWithLimit(current, id, BATCH_DELETE_MAX_SELECTION);
    if (result.limitReached) {
      message.warning(BATCH_DELETE_LIMIT_MESSAGE);
      return;
    }
    setSelectedIds(result.selectedIds);
  };

  const handleToggleSelectAll = () => {
    const current = pruneSelectedSessionIds(selectedIds, loadedIds, BATCH_DELETE_MAX_SELECTION);
    const result = toggleSelectAllLoadedWithLimit(current, loadedIds, BATCH_DELETE_MAX_SELECTION);
    setSelectedIds(result.selectedIds);
    if (result.truncated) {
      message.info(BATCH_DELETE_SELECT_ALL_TRUNCATED_MESSAGE);
    }
  };

  const onTogglePin = async (item: SessionItem) => {
    if (pinningId) return;
    const nextPinned = !isSessionPinned(item);
    setPinningId(item.id);
    try {
      const res = await requestSessionPin(item.id, nextPinned);
      if (res.code === ApiResponseCode.SUCCESS) {
        message.success(nextPinned ? '已置顶' : '已取消置顶');
        if (sessionId && item.id === sessionId && res.data) {
          onSelectSession(res.data);
        }
        resetList();
      } else {
        message.error(res.message || (nextPinned ? '置顶失败' : '取消置顶失败'));
      }
    } finally {
      setPinningId(null);
    }
  };

  const onDeleteSession = async (id: string) => {
    Modal.confirm({
      title: '永久删除对话？',
      content: '删除后，该对话将不可恢复。确认删除吗？',
      icon: null,
      okText: '确认',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        const res = await requestSessionDeleteId({ id });
        if (res.code === ApiResponseCode.SUCCESS) {
          message.success('删除成功');
          removeSession(id);
          if (sessionId && id === sessionId) {
            onCreateSession();
            navigate('/chat', { replace: true });
          }
          resetList();
        } else {
          message.error(res.message || '删除失败');
          return Promise.reject();
        }
      }
    });
  };

  const onBatchDelete = () => {
    const ids = effectiveSelectedIds;
    if (!ids.length || batchDeleting) return;
    if (ids.length > BATCH_DELETE_MAX_SELECTION) {
      message.warning(BATCH_DELETE_LIMIT_MESSAGE);
      return;
    }
    const containsActive = includesActiveSession(ids, sessionId);
    Modal.confirm({
      title: `确认删除选中的 ${ids.length} 个会话？`,
      content: containsActive
        ? '删除后不可恢复。选中的会话包含当前正在查看的对话，删除后将平滑切回空白新对话。'
        : '删除后不可恢复，确认继续批量删除吗？',
      icon: null,
      okText: `删除 (${ids.length})`,
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        setBatchDeleting(true);
        try {
          const res = await requestBatchDeleteSessions(ids);
          if (res.code !== ApiResponseCode.SUCCESS) {
            message.error(res.message || '批量删除失败');
            return Promise.reject();
          }
          const deletedIds = res.data?.deletedIds?.length ? res.data.deletedIds : ids;
          const deletedCount = typeof res.data?.deletedCount === 'number' ? res.data.deletedCount : deletedIds.length;
          for (const id of deletedIds) {
            removeSession(id);
          }
          if (includesActiveSession(deletedIds, sessionId)) {
            onCreateSession();
            navigate('/chat', { replace: true });
          }
          exitBatchMode();
          resetList();
          message.success(`已删除 ${deletedCount} 个会话`);
        } finally {
          setBatchDeleting(false);
        }
      }
    });
  };

  const renderSessionItem = (item: SessionItem) => {
    const pinned = isSessionPinned(item);
    const selected = batchMode && selectedSet.has(item.id);
    const active = !batchMode && item.id === sessionId;
    const itemClassName = [
      'session-list-item',
      active ? 'active' : '',
      selected ? 'selected' : '',
      pinned ? 'pinned' : ''
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <li
        key={item.id}
        className={itemClassName}
        onClick={() => {
          if (batchMode) {
            handleToggleItemSelection(item.id);
            return;
          }
          if (narrowLayout) {
            setCollapsed(true);
          }
          onSelectSession(item);
          navigate(`/chat/${item.id}`);
        }}>
        {batchMode ? (
          <Checkbox
            className="session-list-item-check"
            checked={selected}
            aria-label={`选择会话 ${item.title}`}
            onClick={(event) => event.stopPropagation()}
            onChange={() => handleToggleItemSelection(item.id)}
          />
        ) : null}

        <span className="session-list-item-title">{item.title}</span>

        {pinned ? (
          <span className="session-list-item-pin-badge" title="已置顶" aria-label="已置顶">
            <PushpinFilled />
          </span>
        ) : null}

        {!batchMode ? (
          <div className="session-list-item-actions" onClick={(event) => event.stopPropagation()}>
            <Tooltip title={pinned ? '取消置顶' : '置顶会话'}>
              <button
                type="button"
                className="session-list-item-pin-btn"
                aria-label={pinned ? '取消置顶' : '置顶会话'}
                disabled={pinningId === item.id}
                onClick={() => void onTogglePin(item)}>
                {pinned ? <PushpinFilled /> : <PushpinOutlined />}
              </button>
            </Tooltip>
            <Dropdown
              menu={{
                items: [
                  {
                    label: pinned ? '取消置顶' : '置顶会话',
                    key: 'pin',
                    icon: pinned ? <PushpinFilled /> : <PushpinOutlined />,
                    onClick: ({ domEvent }) => {
                      domEvent.stopPropagation();
                      void onTogglePin(item);
                    }
                  },
                  {
                    label: '重命名',
                    key: 'rename',
                    icon: <FormOutlined />,
                    onClick: ({ domEvent }) => {
                      domEvent.stopPropagation();
                      setCurSession(item);
                      setRenameOpen(true);
                    }
                  },
                  {
                    label: '删除',
                    key: 'delete',
                    danger: true,
                    icon: <DeleteOutlined />,
                    onClick: ({ domEvent }) => {
                      domEvent.stopPropagation();
                      void onDeleteSession(item.id);
                    }
                  }
                ]
              }}
              arrow={false}
              trigger={['click']}>
              <div className="session-list-item-ellipsis" aria-label="更多操作">
                <EllipsisOutlined style={{ fontSize: 16 }} />
              </div>
            </Dropdown>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className={`session-container${batchMode ? ' session-container--batch' : ''}`}>
      <Button
        type="primary"
        icon={<PlusCircleOutlined />}
        shape="round"
        size="large"
        block
        disabled={batchMode}
        onClick={() => {
          if (narrowLayout) {
            setCollapsed(true);
          }
          onCreateSession();
          navigate('/chat');
        }}>
        开启新对话
      </Button>

      <Input
        allowClear
        className="session-search"
        maxLength={SESSION_SEARCH_MAX_LENGTH}
        prefix={<SearchOutlined />}
        placeholder="搜索会话标题或消息"
        aria-label="搜索会话标题或消息"
        value={keywordInput}
        onChange={(event) => setKeywordInput(event.target.value)}
        onPressEnter={() => setAppliedKeyword(normalizeSessionSearchKeyword(keywordInput))}
        onClear={() => {
          setKeywordInput('');
          setAppliedKeyword('');
        }}
      />

      <div className="session-toolbar">
        <span className="session-toolbar__label">{appliedKeyword ? '搜索结果' : '历史会话'}</span>
        <button
          type="button"
          className={`session-toolbar__batch-btn${batchMode ? ' session-toolbar__batch-btn--active' : ''}`}
          disabled={!batchMode && state.list.length === 0}
          onClick={toggleBatchMode}>
          <CheckSquareOutlined />
          <span>{batchMode ? '退出批量' : '批量管理'}</span>
        </button>
      </div>

      <ul className="session-list" ref={listRef} onScroll={onListScroll}>
        {pinnedSessions.length > 0 ? (
          <>
            <li className="session-list-group" aria-label="已置顶会话">
              <PushpinFilled className="session-list-group__icon" />
              <span>已置顶</span>
            </li>
            {pinnedSessions.map(renderSessionItem)}
            {unpinnedSessions.length > 0 ? (
              <li className="session-list-group">{appliedKeyword ? '其他匹配' : '全部会话'}</li>
            ) : null}
          </>
        ) : null}

        {unpinnedSessions.map(renderSessionItem)}

        {state.loaded && !state.loading && !state.error && appliedKeyword && state.list.length === 0 && (
          <li className="session-list-empty">
            <p>没有找到相关会话</p>
            <Button
              type="link"
              onClick={() => {
                setKeywordInput('');
                setAppliedKeyword('');
              }}>
              清除搜索
            </Button>
          </li>
        )}
        {state.error && (
          <li className="session-list-error" onClick={() => void pagerRef.current?.retry()}>
            {state.error}，点击重试
          </li>
        )}
      </ul>

      {batchMode ? (
        <div className="session-batch-bar" role="region" aria-label="批量管理操作条">
          <div className="session-batch-bar__row">
            <button
              type="button"
              className="session-batch-bar__select-all"
              disabled={loadedIds.length === 0 || batchDeleting}
              onClick={handleToggleSelectAll}>
              {allLoadedSelected ? '取消全选' : '全选当前'}
            </button>
            <span className="session-batch-bar__count">已选 {effectiveSelectedIds.length} 项</span>
          </div>
          <div className="session-batch-bar__row">
            <Button size="small" block disabled={batchDeleting} onClick={exitBatchMode}>
              取消
            </Button>
            <Button
              size="small"
              type="primary"
              danger
              block
              loading={batchDeleting}
              disabled={effectiveSelectedIds.length === 0 || batchDeleting}
              onClick={onBatchDelete}>
              删除 ({effectiveSelectedIds.length})
            </Button>
          </div>
        </div>
      ) : null}

      <RenameModal
        open={renameOpen}
        sessionId={curSession?.id}
        sessionTitle={curSession?.title}
        onFinish={resetList}
        onCancel={() => setRenameOpen(false)}
      />
    </div>
  );
}

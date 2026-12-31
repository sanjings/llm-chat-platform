import {
  BgColorsOutlined,
  CheckSquareOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  EllipsisOutlined,
  FolderOutlined,
  FormOutlined,
  MoreOutlined,
  PlusCircleOutlined,
  PlusOutlined,
  PushpinFilled,
  PushpinOutlined,
  RightOutlined,
  SearchOutlined
} from '@ant-design/icons';
import { App as AntdApp, Button, Checkbox, Dropdown, Input, Modal, Tooltip } from 'antd';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useNarrowLayout } from '@/hooks/useNarrowLayout';
import {
  requestBatchDeleteSessions,
  requestSessionGroupCreate,
  requestSessionGroupDelete,
  requestSessionGroupList,
  requestSessionGroupUpdate,
  requestSessionListPage,
  requestSessionMoveToGroup,
  requestSessionPin,
  type SessionGroupColor,
  type SessionGroupItem,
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

const GROUP_COLOR_MAP: Record<string, string> = {
  blue: '#2E64C7',
  amber: '#B7791F',
  green: '#2F8F65',
  rose: '#B5476B',
  violet: '#7A5BC4'
};

const GROUP_COLOR_OPTIONS: SessionGroupColor[] = ['blue', 'amber', 'green', 'rose', 'violet'];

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
  const [groups, setGroups] = useState<SessionGroupItem[]>([]);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('vento-collapsed-groups') || '[]'));
    } catch {
      return new Set();
    }
  });
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameGroupValue, setRenameGroupValue] = useState('');
  const [groupRenameError, setGroupRenameError] = useState('');
  const [groupRenameSubmitting, setGroupRenameSubmitting] = useState(false);
  const [colorPickerGroupId, setColorPickerGroupId] = useState<string | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<SessionGroupItem | null>(null);
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState<SessionGroupColor>('blue');
  const [newGroupError, setNewGroupError] = useState('');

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

  const fetchGroups = useCallback(async () => {
    const res = await requestSessionGroupList();
    if (res.code === ApiResponseCode.SUCCESS) {
      setGroups(res.data || []);
    }
  }, []);

  const resetList = useCallback(() => {
    shouldRestoreScroll.current = false;
    detailCache.current = {};
    if (listRef.current) listRef.current.scrollTop = 0;
    void pagerRef.current?.reset();
    void fetchGroups();
  }, [fetchGroups]);

  useEffect(() => {
    void fetchGroups();
  }, [fetchGroups]);

  const toggleGroupCollapse = useCallback((id: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem('vento-collapsed-groups', JSON.stringify([...next]));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleCreateGroup = async () => {
    const name = newGroupName.trim();
    if (!name) {
      setNewGroupError('分组名称不能为空');
      return;
    }
    if (name.length > 20) {
      setNewGroupError('分组名称不能超过 20 字');
      return;
    }
    if (groups.some((g) => g.name === name)) {
      setNewGroupError('已有同名分组');
      return;
    }
    try {
      const res = await requestSessionGroupCreate(name, newGroupColor);
      if (res.code === ApiResponseCode.SUCCESS) {
        setNewGroupOpen(false);
        setNewGroupName('');
        setNewGroupError('');
        await fetchGroups();
        message.success('分组已创建');
      } else {
        message.error(res.message || '创建分组失败');
      }
    } catch {
      message.error('创建分组失败');
    }
  };

  const handleRenameGroupCommit = async (group: SessionGroupItem) => {
    if (groupRenameSubmitting) return;
    const name = renameGroupValue.trim();
    if (!name) {
      setGroupRenameError('分组名称不能为空');
      return;
    }
    if (name.length > 20) {
      setGroupRenameError('分组名称不能超过 20 字');
      return;
    }
    if (groups.some((g) => g.id !== group.id && g.name === name)) {
      setGroupRenameError('已有同名分组');
      return;
    }
    setGroupRenameSubmitting(true);
    try {
      const res = await requestSessionGroupUpdate(group.id, { name });
      if (res.code === ApiResponseCode.SUCCESS) {
        setRenamingGroupId(null);
        setGroupRenameError('');
        await fetchGroups();
        message.success('已重命名');
      } else {
        message.error(res.message || '重命名失败');
      }
    } finally {
      setGroupRenameSubmitting(false);
    }
  };

  const handleChangeGroupColor = async (group: SessionGroupItem, color: SessionGroupColor) => {
    try {
      const res = await requestSessionGroupUpdate(group.id, { color });
      if (res.code === ApiResponseCode.SUCCESS) {
        setColorPickerGroupId(null);
        await fetchGroups();
      } else {
        message.error(res.message || '换色失败');
      }
    } catch {
      message.error('换色失败');
    }
  };

  const handleDeleteGroup = async () => {
    if (!deleteGroupTarget) return;
    setDeletingGroup(true);
    try {
      try {
        const res = await requestSessionGroupDelete(deleteGroupTarget.id);
        if (res.code === ApiResponseCode.SUCCESS) {
          message.success('分组已删除，会话已回到未分组');
          setDeleteGroupTarget(null);
          await fetchGroups();
          resetList();
        } else {
          message.error(res.message || '删除分组失败');
        }
      } catch {
        message.error('删除分组失败');
      }
    } finally {
      setDeletingGroup(false);
    }
  };

  const handleMoveSessionToGroup = async (sessionId: string, groupId: string | null) => {
    try {
      const res = await requestSessionMoveToGroup(sessionId, groupId);
      if (res.code === ApiResponseCode.SUCCESS) {
        message.success(groupId ? '已移入分组' : '已移出分组');
        resetList();
        await fetchGroups();
      } else {
        message.error(res.message || '移动失败');
      }
    } catch {
      message.error('移动失败');
    }
  };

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
  const { pinned: pinnedSessions } = useMemo(() => splitPinnedSessions(state.list), [state.list]);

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
                    label: '移入分组',
                    key: 'move-in',
                    icon: <FolderOutlined />,
                    children: groups.length
                      ? groups.map((g) => ({
                          label: g.name,
                          key: `move-${g.id}`,
                          icon: <FolderOutlined style={{ color: GROUP_COLOR_MAP[g.color] || g.color }} />,
                          onClick: ({ domEvent }: { domEvent: { stopPropagation: () => void } }) => {
                            domEvent.stopPropagation();
                            void handleMoveSessionToGroup(item.id, g.id);
                          }
                        }))
                      : [{ label: '无分组', key: 'no-group', disabled: true }]
                  },
                  item.groupId
                    ? {
                        label: '移出分组',
                        key: 'move-out',
                        icon: <FormOutlined />,
                        onClick: ({ domEvent }: { domEvent: { stopPropagation: () => void } }) => {
                          domEvent.stopPropagation();
                          void handleMoveSessionToGroup(item.id, null);
                        }
                      }
                    : { label: '移出分组', key: 'move-out-disabled', disabled: true, icon: <FormOutlined /> },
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
          className="session-toolbar__group-btn"
          disabled={batchMode}
          onClick={() => setNewGroupOpen(true)}>
          <PlusOutlined />
          <span>新建分组</span>
        </button>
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
          </>
        ) : null}

        {groups.map((group) => {
          const groupSessions = state.list.filter((item) => item.groupId === group.id && !isSessionPinned(item));
          const collapsed = collapsedGroupIds.has(group.id);
          return (
            <Fragment key={group.id}>
              <li
                className="session-list-group session-group-header"
                style={{ cursor: 'pointer' }}
                onClick={() => toggleGroupCollapse(group.id)}>
                {collapsed ? (
                  <RightOutlined style={{ fontSize: 12, color: 'var(--text-tertiary)' }} />
                ) : (
                  <DownOutlined style={{ fontSize: 12, color: 'var(--text-tertiary)' }} />
                )}
                <FolderOutlined style={{ color: GROUP_COLOR_MAP[group.color] || group.color, fontSize: 16 }} />
                {renamingGroupId === group.id ? (
                  <input
                    autoFocus
                    value={renameGroupValue}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      setRenameGroupValue(e.target.value);
                      setGroupRenameError('');
                    }}
                    onBlur={() => {
                      if (!groupRenameSubmitting) void handleRenameGroupCommit(group);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (!groupRenameSubmitting) {
                          setGroupRenameSubmitting(true);
                          void handleRenameGroupCommit(group).finally(() => setGroupRenameSubmitting(false));
                        }
                      }
                      if (e.key === 'Escape') {
                        setRenamingGroupId(null);
                        setGroupRenameError('');
                      }
                    }}
                    style={{ flex: 1, height: 24, padding: '0 8px', borderRadius: 6 }}
                    maxLength={20}
                  />
                ) : (
                  <span className="session-group-name" style={{ flex: 1, fontWeight: 500 }}>
                    {group.name}
                  </span>
                )}
                <span className="session-group-count" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                  {groupSessions.length}
                </span>
                <Dropdown
                  menu={{
                    items: [
                      {
                        label: '重命名',
                        key: 'rename',
                        icon: <EditOutlined />,
                        onClick: ({ domEvent }) => {
                          domEvent.stopPropagation();
                          setRenamingGroupId(group.id);
                          setRenameGroupValue(group.name);
                          setGroupRenameError('');
                        }
                      },
                      {
                        label: '换色',
                        key: 'color',
                        icon: <BgColorsOutlined />,
                        onClick: ({ domEvent }) => {
                          domEvent.stopPropagation();
                          setColorPickerGroupId(colorPickerGroupId === group.id ? null : group.id);
                        }
                      },
                      {
                        label: '删除分组',
                        key: 'delete',
                        danger: true,
                        icon: <DeleteOutlined />,
                        onClick: ({ domEvent }) => {
                          domEvent.stopPropagation();
                          setDeleteGroupTarget(group);
                        }
                      }
                    ]
                  }}
                  trigger={['click']}>
                  <div
                    className="session-group-more"
                    aria-label="更多操作"
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: 22, height: 22, display: 'grid', placeItems: 'center' }}>
                    <MoreOutlined style={{ fontSize: 16 }} />
                  </div>
                </Dropdown>
              </li>
              {groupRenameError && renamingGroupId === group.id ? (
                <li
                  className="session-group-error"
                  style={{
                    fontSize: 11,
                    color: 'var(--danger-color)',
                    padding: '2px 10px 4px 32px',
                    listStyle: 'none'
                  }}>
                  {groupRenameError}
                </li>
              ) : null}
              {colorPickerGroupId === group.id ? (
                <li style={{ listStyle: 'none', padding: '4px 10px 8px 32px', display: 'flex', gap: 6 }}>
                  {GROUP_COLOR_OPTIONS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => void handleChangeGroupColor(group, c)}
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        border: c === group.color ? '2px solid var(--app-text)' : '1px solid var(--border-subtle)',
                        background: GROUP_COLOR_MAP[c],
                        cursor: 'pointer'
                      }}
                      aria-label={c}
                    />
                  ))}
                </li>
              ) : null}
              {!collapsed
                ? groupSessions.length === 0
                  ? [
                      <li
                        key={`${group.id}-empty`}
                        className="session-group-empty"
                        style={{
                          color: 'var(--text-tertiary)',
                          padding: '4px 10px 4px 32px',
                          fontSize: 12,
                          listStyle: 'none'
                        }}>
                        通过会话菜单移入
                      </li>
                    ]
                  : groupSessions.map(renderSessionItem)
                : null}
            </Fragment>
          );
        })}

        {(() => {
          const ungrouped = state.list.filter((item) => !item.groupId && !isSessionPinned(item));
          if (ungrouped.length === 0) return null;
          return (
            <>
              <li className="session-list-group">{appliedKeyword ? '其他匹配' : '未分组'}</li>
              {ungrouped.map(renderSessionItem)}
            </>
          );
        })()}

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

      <Modal
        title="新建分组"
        open={newGroupOpen}
        onOk={() => void handleCreateGroup()}
        onCancel={() => {
          setNewGroupOpen(false);
          setNewGroupName('');
          setNewGroupError('');
        }}
        okText="创建"
        cancelText="取消">
        <Input
          value={newGroupName}
          onChange={(e) => {
            setNewGroupName(e.target.value);
            setNewGroupError('');
          }}
          maxLength={20}
          placeholder="分组名称"
          status={newGroupError ? 'error' : undefined}
        />
        {newGroupError ? (
          <div style={{ color: 'var(--danger-color)', fontSize: 12, marginTop: 4 }}>{newGroupError}</div>
        ) : null}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          {GROUP_COLOR_OPTIONS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setNewGroupColor(c)}
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                border: c === newGroupColor ? '2px solid var(--app-text)' : '1px solid var(--border-subtle)',
                background: GROUP_COLOR_MAP[c],
                cursor: 'pointer'
              }}
              aria-label={c}
            />
          ))}
        </div>
      </Modal>

      <Modal
        title={deleteGroupTarget ? `删除分组「${deleteGroupTarget.name}」？` : '删除分组'}
        open={Boolean(deleteGroupTarget)}
        onOk={() => void handleDeleteGroup()}
        onCancel={() => setDeleteGroupTarget(null)}
        okText="删除分组"
        okType="danger"
        confirmLoading={deletingGroup}
        cancelText="取消">
        <p>
          分组内{' '}
          {deleteGroupTarget
            ? state.list.filter((i) => i.groupId === deleteGroupTarget.id && !isSessionPinned(i)).length
            : 0}{' '}
          个会话不会被删除，将回到「未分组」。
        </p>
      </Modal>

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

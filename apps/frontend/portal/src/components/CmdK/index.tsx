import { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { requestSessionListPage } from '@/services/api/session';
import type { SessionItem } from '@/services/api/session';
import { ApiResponseCode } from '@/services/request';
import './index.scss';

const RECENT_PAGE_SIZE = '8';

export default function CmdK({
  open: openProp,
  onOpenChange
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const navigate = useNavigate();
  const [internalOpen, setInternalOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? (openProp as boolean) : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlled) onOpenChange?.(next);
      else setInternalOpen(next);
    },
    [controlled, onOpenChange]
  );
  const [query, setQuery] = useState('');
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<number | null>(null);

  const fetchSessions = useCallback(async (q: string) => {
    try {
      const res = await requestSessionListPage({ pageNo: '1', pageSize: RECENT_PAGE_SIZE, ...(q ? { q } : {}) });
      if (res.code === ApiResponseCode.SUCCESS && res.data?.list) {
        setSessions(res.data.list);
      } else if (res.data?.list) {
        setSessions(res.data.list);
      }
    } catch {
      // ignore
    }
  }, []);

  // global toggle
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const isCmdK = (e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K');
      if (isCmdK) {
        e.preventDefault();
        if (open) {
          setOpen(false);
        } else {
          setQuery('');
          setActiveIndex(0);
          void fetchSessions('');
          setTimeout(() => inputRef.current?.focus(), 0);
          setOpen(true);
        }
        return;
      }
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, fetchSessions, setOpen]);

  useEffect(() => {
    if (!open) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void fetchSessions(query.trim());
    }, 200);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, open, fetchSessions]);

  // items: new chat + sessions
  const items: { type: 'new' | 'session'; label: string; id?: string }[] = [];
  items.push({ type: 'new', label: query.trim() ? `新建对话 “${query.trim()}”` : '新建对话' });
  sessions.forEach((s) => items.push({ type: 'session', label: s.title || '未命名会话', id: s.id }));

  const handleSelect = (index: number) => {
    const item = items[index];
    if (!item) return;
    setOpen(false);
    if (item.type === 'new') {
      navigate('/chat');
    } else if (item.id) {
      navigate(`/chat/${item.id}`);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      // IME guard
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      handleSelect(activeIndex);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  if (!open) return null;

  return (
    <div className="cmdk-overlay" onClick={() => setOpen(false)}>
      <div className="cmdk-panel" onClick={(e) => e.stopPropagation()}>
        <div className="cmdk-search">
          <span className="cmdk-search-icon">🔍</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索会话或新建对话…"
            className="cmdk-input"
          />
        </div>
        <div className="cmdk-list">
          <div className="cmdk-group">操作</div>
          {items.slice(0, 1).map((item, idx) => (
            <div
              key="new"
              className={`cmdk-item${activeIndex === idx ? ' cmdk-item--active' : ''}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => handleSelect(idx)}>
              <span>＋</span>
              <span>{item.label}</span>
              <span className="cmdk-item-meta">↵</span>
            </div>
          ))}
          {sessions.length > 0 && <div className="cmdk-group">会话</div>}
          {sessions.map((s, i) => {
            const idx = i + 1;
            return (
              <div
                key={s.id}
                className={`cmdk-item${activeIndex === idx ? ' cmdk-item--active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => handleSelect(idx)}>
                <span>💬</span>
                <span className="cmdk-item-label">{highlight(s.title || '未命名会话', query)}</span>
                <span className="cmdk-item-meta">{s.updateTime || ''}</span>
              </div>
            );
          })}
          {query.trim() && sessions.length === 0 && (
            <div className="cmdk-empty">
              没有匹配的会话
              <div
                className="cmdk-item cmdk-item--active"
                style={{ justifyContent: 'center' }}
                onClick={() => handleSelect(0)}>
                ＋ 新建对话 “{query.trim()}”
              </div>
            </div>
          )}
        </div>
        <div className="cmdk-footer">
          <span>↑↓ 选择</span>
          <span>↵ 打开</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}

function highlight(text: string, q: string) {
  if (!q.trim()) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  return (
    <>
      {before}
      <em>{match}</em>
      {after}
    </>
  );
}

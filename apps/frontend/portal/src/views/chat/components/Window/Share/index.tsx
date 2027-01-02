import {
  CheckCircleOutlined,
  CheckOutlined,
  CopyOutlined,
  DisconnectOutlined,
  EyeOutlined,
  LinkOutlined,
  ReloadOutlined,
  WarningOutlined
} from '@ant-design/icons';
import { App as AntdApp, Button, Input, Modal, Skeleton, Tooltip } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildPublicShareUrl,
  requestSessionShareCreate,
  requestSessionShareGet,
  requestSessionShareRevoke,
  type ShareItem
} from '@/services/api/share';
import { copyTextToClipboard } from '@/utils/codeBlock';
import { formatShareTimestamp } from '@/views/share/shareState';
import './index.scss';

type ShareModalProps = {
  sessionId: string;
  streaming: boolean;
  onClose: () => void;
};

const errorMessageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message.trim() ? error.message.trim() : fallback;

const ShareModal = ({ sessionId, streaming, onClose }: ShareModalProps) => {
  const { message: toast } = AntdApp.useApp();
  const [share, setShare] = useState<ShareItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyAction, setBusyAction] = useState<'create' | 'refresh' | 'revoke' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    requestSessionShareGet(sessionId)
      .then((item) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setShare(item);
        setLoadFailed(false);
      })
      .catch((loadError: unknown) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setLoadFailed(true);
        setError(errorMessageOf(loadError, '获取分享信息失败，请稍后重试'));
      })
      .finally(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const reloadShare = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    try {
      const item = await requestSessionShareGet(sessionId);
      if (seq !== requestSeqRef.current) return;
      setShare(item);
    } catch (loadError: unknown) {
      if (seq !== requestSeqRef.current) return;
      setLoadFailed(true);
      setError(errorMessageOf(loadError, '获取分享信息失败，请稍后重试'));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [sessionId]);

  const createOrRefresh = async (refresh: boolean) => {
    if (busyAction) return;
    setBusyAction(refresh ? 'refresh' : 'create');
    setError(null);
    try {
      const item = await requestSessionShareCreate(sessionId, refresh ? { refreshSnapshot: true } : undefined);
      setShare(item);
      setLoadFailed(false);
      setConfirmRevoke(false);
      toast.success(refresh ? '快照已更新' : '已生成只读分享链接');
    } catch (actionError: unknown) {
      setError(errorMessageOf(actionError, refresh ? '刷新快照失败，请稍后重试' : '生成分享链接失败，请稍后重试'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async () => {
    if (!share) return;
    const ok = await copyTextToClipboard(buildPublicShareUrl(share.token, window.location.origin));
    if (!ok) {
      toast.error('复制失败，请手动复制链接');
      return;
    }
    setCopied(true);
    toast.success('分享链接已复制');
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const handlePreview = () => {
    if (!share) return;
    window.open(buildPublicShareUrl(share.token, window.location.origin), '_blank', 'noopener,noreferrer');
  };

  const handleConfirmRevoke = async () => {
    if (busyAction) return;
    setBusyAction('revoke');
    setError(null);
    try {
      await requestSessionShareRevoke(sessionId);
      setShare(null);
      setConfirmRevoke(false);
      setCopied(false);
      toast.success('已撤销分享链接');
    } catch (actionError: unknown) {
      setError(errorMessageOf(actionError, '撤销分享链接失败，请稍后重试'));
    } finally {
      setBusyAction(null);
    }
  };

  const shareUrl = share ? buildPublicShareUrl(share.token, window.location.origin) : '';
  const closeDisabled = Boolean(busyAction);
  const shareBusy = Boolean(busyAction);

  return (
    <Modal
      open
      centered
      width={480}
      title="分享对话快照"
      closable={!closeDisabled}
      keyboard={!closeDisabled}
      maskClosable={!closeDisabled}
      onCancel={() => {
        if (!closeDisabled) onClose();
      }}
      footer={null}
      destroyOnHidden>
      <div className="share-modal">
        <p className="share-modal__desc">
          将创建当前对话的只读快照链接；之后继续聊天不会同步到该链接，也不包含你的账号信息与系统提示词。
        </p>
        {error ? (
          <div className="share-modal__error" role="alert">
            <WarningOutlined />
            <span>{error}</span>
          </div>
        ) : null}
        {loading ? (
          <div className="share-modal__loading" role="status" aria-label="正在加载分享状态">
            <Skeleton active title={false} paragraph={{ rows: 3 }} />
          </div>
        ) : loadFailed && !share ? (
          <div className="share-modal__actions">
            <Button onClick={onClose} disabled={closeDisabled}>
              取消
            </Button>
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => void reloadShare()}>
              重新加载分享状态
            </Button>
          </div>
        ) : !share ? (
          <>
            <div className="share-modal__empty">
              <LinkOutlined className="share-modal__empty-icon" aria-hidden="true" />
              <div>
                <div className="share-modal__state-title">尚未生成分享链接</div>
                <p className="share-modal__state-desc">生成后会锁定当前消息快照，可随时刷新或撤销。</p>
              </div>
            </div>
            <div className="share-modal__actions">
              <Button onClick={onClose} disabled={shareBusy}>
                取消
              </Button>
              <Tooltip title={streaming ? '当前会话正在生成回复，请先停止或等待完成' : ''} trigger={['hover', 'focus']}>
                <span className="share-modal__action-wrap" tabIndex={streaming ? 0 : -1}>
                  <Button
                    type="primary"
                    icon={<LinkOutlined />}
                    loading={busyAction === 'create'}
                    disabled={streaming || shareBusy}
                    onClick={() => void createOrRefresh(false)}>
                    生成分享链接
                  </Button>
                </span>
              </Tooltip>
            </div>
          </>
        ) : (
          <>
            <div className="share-modal__generated-head">
              <span className="share-modal__badge">
                <CheckCircleOutlined /> 已生成只读快照
              </span>
              <span className="share-modal__meta">
                {formatShareTimestamp(share.updateTime || share.createTime) || '刚刚'} 更新 · 禁止搜索引擎收录
              </span>
            </div>
            <div className="share-modal__linkrow">
              <Input
                readOnly
                value={shareUrl}
                aria-label="分享链接地址"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button icon={copied ? <CheckOutlined /> : <CopyOutlined />} onClick={() => void handleCopy()}>
                {copied ? '已复制' : '复制链接'}
              </Button>
            </div>
            <div className="share-modal__actions share-modal__actions--generated">
              <Button icon={<EyeOutlined />} onClick={handlePreview}>
                预览公开页
              </Button>
              <Button
                icon={<ReloadOutlined />}
                loading={busyAction === 'refresh'}
                disabled={shareBusy}
                onClick={() => void createOrRefresh(true)}>
                刷新快照
              </Button>
              {!confirmRevoke ? (
                <Button
                  danger
                  type="text"
                  icon={<DisconnectOutlined />}
                  disabled={shareBusy}
                  onClick={() => setConfirmRevoke(true)}>
                  撤销链接
                </Button>
              ) : null}
            </div>
            {confirmRevoke ? (
              <div className="share-modal__confirm" role="alert">
                <p>撤销后原链接将立即失效，任何访客都无法继续打开此快照（再次生成会创建全新 token）。确定撤销吗？</p>
                <div className="share-modal__confirm-actions">
                  <Button size="small" disabled={shareBusy} onClick={() => setConfirmRevoke(false)}>
                    取消
                  </Button>
                  <Button
                    size="small"
                    danger
                    type="primary"
                    loading={busyAction === 'revoke'}
                    disabled={shareBusy}
                    onClick={() => void handleConfirmRevoke()}>
                    确认撤销
                  </Button>
                </div>
              </div>
            ) : null}
            <p className="share-modal__footnote">
              快照不包含作者隐私与系统提示词，默认禁止搜索引擎收录（noindex, nofollow）。
            </p>
          </>
        )}
      </div>
    </Modal>
  );
};

export default ShareModal;

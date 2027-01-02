import { CheckOutlined, DownOutlined, ExclamationCircleOutlined, SettingOutlined } from '@ant-design/icons';
import { Dropdown, Tooltip, type MenuProps } from 'antd';
import { useMemo, useState } from 'react';
import './index.scss';
import { DEFAULT_MODEL_ID } from '@/constants/chat';
import type { ChatModelOption } from '@/services/api/chat';
import { resolveModelAvailability, thinkingModeLabel } from '@/utils/chatModels';
import { groupModelsByProvider } from '@/utils/defaultModel';

const STREAMING_SWITCH_TIP = '正在生成回复，请等待完成或停止后再切换';

type ModelPickerProps = {
  models: ChatModelOption[];
  activeModelId?: string | null;
  loaded?: boolean;
  hint?: string;
  streaming?: boolean;
  switching?: boolean;
  onSelect: (modelId: string) => void;
  onGoSettings: () => void;
};

const Model: React.FC<ModelPickerProps> = ({
  models,
  activeModelId,
  loaded = true,
  hint = '',
  streaming = false,
  switching = false,
  onSelect,
  onGoSettings
}) => {
  const [open, setOpen] = useState(false);
  const displayModel = activeModelId?.trim() || DEFAULT_MODEL_ID;
  const availability = resolveModelAvailability(models, displayModel);
  const locked = streaming || switching;
  const warn = loaded && availability.unavailable;
  const groups = useMemo(() => groupModelsByProvider(models), [models]);

  const menuItems: MenuProps['items'] = groups.map((group) => ({
    type: 'group',
    key: `group-${group.provider}`,
    label: group.label,
    children: group.models.map((item) => {
      const selected = item.id.toLowerCase() === displayModel.toLowerCase();
      const cap = thinkingModeLabel(item.thinkingMode);
      return {
        key: item.id,
        disabled: !item.available,
        label: (
          <div className="pop-item-row">
            <div className={`pop-item-main${selected ? ' selected' : ''}`}>
              <div className="pop-item-name">
                <span>{item.id}</span>
                {cap ? <span className="pop-item-cap">{cap}</span> : null}
              </div>
              {!item.available ? (
                <div className="pop-item-reason">{item.unavailableReason?.trim() || '该模型当前不可用'}</div>
              ) : null}
            </div>
            {selected ? <CheckOutlined className="pop-item-check" /> : null}
          </div>
        )
      };
    })
  }));

  const triggerTip = streaming ? STREAMING_SWITCH_TIP : switching ? '正在切换模型' : hint || undefined;

  const banner = !loaded ? null : !availability.anyAvailable ? (
    <div className="pop-banner" role="alert">
      <ExclamationCircleOutlined className="pop-banner-icon" />
      <div>当前所有模型均不可用，请先配置可用 API Key。</div>
    </div>
  ) : availability.unavailable ? (
    <div className="pop-banner" role="alert">
      <ExclamationCircleOutlined className="pop-banner-icon" />
      <div>
        原绑定模型 <strong>{displayModel}</strong> 不可用（{availability.reason}），可直接切换其他可用模型或
        <button type="button" className="pop-banner-link" onClick={onGoSettings}>
          去设置配置
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="model-picker">
      <Dropdown
        trigger={['click']}
        placement="topLeft"
        disabled={locked}
        open={open}
        onOpenChange={(next) => {
          if (locked) {
            setOpen(false);
            return;
          }
          setOpen(next);
        }}
        classNames={{ root: 'model-dropdown' }}
        popupRender={(menu) => (
          <div className="model-popover" role="menu" aria-label="选择会话模型">
            {banner}
            {!availability.anyAvailable && loaded ? (
              <div className="pop-footer">
                <button type="button" className="pop-cta" onClick={onGoSettings}>
                  <SettingOutlined />
                  <span>去设置配置 API Key</span>
                </button>
              </div>
            ) : null}
            {loaded && !availability.anyAvailable ? null : menu}
          </div>
        )}
        menu={{
          items: menuItems,
          onClick: ({ key }) => {
            const target = models.find((item) => item.id === key);
            if (!target?.available || locked) return;
            setOpen(false);
            if (target.id === displayModel) return;
            onSelect(target.id);
          }
        }}>
        <Tooltip title={triggerTip} trigger={['hover', 'focus']}>
          <button
            type="button"
            className={`model-trigger${warn ? ' model-trigger--warn' : ''}`}
            aria-label={`选择会话模型：${displayModel}`}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-disabled={locked}
            onClick={(event) => {
              if (locked) event.preventDefault();
            }}>
            {warn ? <ExclamationCircleOutlined className="model-trigger-warn-icon" /> : null}
            <span className="model-trigger-name">{displayModel}</span>
            <DownOutlined className="model-trigger-arrow" />
          </button>
        </Tooltip>
      </Dropdown>
    </div>
  );
};

export default Model;

import { DownOutlined } from '@ant-design/icons';
import { Dropdown, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import './index.scss';
import { DEFAULT_MODEL_ID, ModelType } from '@/constants/chat';
import { requestChatModels, type ChatModelOption } from '@/services/api/chat';
import { requestUserDefaultModel } from '@/services/api/user';
import { resolveEffectiveModelId } from '@/utils/defaultModel';

const fallbackModels = (available: boolean): ChatModelOption[] =>
  Object.values(ModelType).map((id) => ({
    id,
    provider: id.startsWith('deepseek') ? 'openai_compatible' : 'dashscope',
    available,
    unavailableReason: null
  }));

type ModelPickerProps = {
  boundModelId?: string | null;
  onChange: (model: string) => void;
};

const Model: React.FC<ModelPickerProps> = ({ boundModelId, onChange }) => {
  const bound = boundModelId?.trim() || '';
  const readOnly = Boolean(bound);
  const [models, setModels] = useState<ChatModelOption[]>(() => fallbackModels(false));
  const [model, setModel] = useState<string>(DEFAULT_MODEL_ID);
  const [hint, setHint] = useState('正在确认模型是否可用');
  const pickedByUser = useRef(false);

  useEffect(() => {
    if (readOnly) return;
    let cancelled = false;
    Promise.all([
      requestChatModels(),
      requestUserDefaultModel().catch(() => ({ defaultModelId: null, effectiveModelId: '' }))
    ])
      .then(([{ models: list, defaultModelId }, preference]) => {
        if (cancelled || !list.length) return;
        setModels(list);
        setHint('');
        setModel((current) => {
          if (pickedByUser.current && list.some((item) => item.id === current && item.available)) return current;
          return resolveEffectiveModelId(preference.defaultModelId, list, defaultModelId) || current;
        });
      })
      .catch(() => {
        if (cancelled) return;
        setModels(fallbackModels(true));
        setHint('暂时无法确认密钥配置，发送时会按服务端结果校验');
      });
    return () => {
      cancelled = true;
    };
  }, [readOnly]);

  useEffect(() => {
    if (readOnly) return;
    pickedByUser.current = false;
  }, [readOnly]);

  useEffect(() => {
    onChange(readOnly ? bound : model);
  }, [bound, model, onChange, readOnly]);

  const displayModel = readOnly ? bound : model;

  const trigger = (
    <button
      type="button"
      className="model-picker-trigger"
      disabled={readOnly}
      aria-label={readOnly ? '当前会话已绑定模型' : '选择模型'}
      title={displayModel}>
      <span className="model-picker-name">{displayModel}</span>
      {readOnly ? null : <DownOutlined className="model-picker-arrow" />}
    </button>
  );

  if (readOnly) {
    return <div className="model-picker model-picker--readonly">{trigger}</div>;
  }

  return (
    <div className="model-picker">
      <Dropdown
        trigger={['click']}
        placement="topLeft"
        menu={{
          selectable: true,
          selectedKeys: displayModel ? [displayModel] : [],
          items: models.map((item) => ({
            key: item.id,
            disabled: !item.available,
            label: (
              <div className="model-picker-option">
                <span className="model-picker-option-name">{item.id}</span>
                {!item.available && item.unavailableReason ? (
                  <Typography.Text type="warning" className="model-picker-option-reason">
                    {item.unavailableReason}
                  </Typography.Text>
                ) : null}
              </div>
            )
          })),
          onClick: ({ key }) => {
            const target = models.find((item) => item.id === key);
            if (!target?.available) return;
            pickedByUser.current = true;
            setModel(key);
          }
        }}>
        {trigger}
      </Dropdown>
      {hint ? (
        <Typography.Text type="secondary" className="model-picker-hint">
          {hint}
        </Typography.Text>
      ) : null}
    </div>
  );
};

export default Model;

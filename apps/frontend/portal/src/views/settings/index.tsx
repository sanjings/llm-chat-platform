import {
  ApiOutlined,
  ArrowLeftOutlined,
  KeyOutlined,
  LockOutlined,
  LogoutOutlined,
  SafetyCertificateOutlined,
  SettingOutlined
} from '@ant-design/icons';
import { App as AntdApp, Button, Form, Input, Modal, Typography, type FormInstance } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ThemeSwitch from '@/components/ThemeSwitch';
import { PromptPresetManager } from '@/components/PromptPresetLibrary';
import { useNarrowLayout } from '@/hooks/useNarrowLayout';
import { requestLogoutAllDevices, updateCurrentUserPassword } from '@/services/api/auth';
import { requestChatModels, type ChatModelOption } from '@/services/api/chat';
import {
  clearUserProviderKey,
  requestUserDefaultModel,
  requestUserProfile,
  requestUserProviderKeys,
  updateUserDefaultModel,
  updateUserProfile,
  updateUserProviderKey,
  type ProviderKeyStatus,
  type UserProfile
} from '@/services/api/user';
import { useUserStore } from '@/store/user';
import {
  groupModelsByProvider,
  isModelEffective,
  resolveAvailableEffectiveModelId,
  resolveEffectiveModelId
} from '@/utils/defaultModel';
import { validateNickname } from '@/utils/nickname';
import { validatePassword } from '@/utils/password';
import {
  resolveSettingsReturnPath,
  resolveSettingsSection,
  SETTINGS_SECTIONS,
  type SettingsSectionKey
} from './settingsNavigation';
import './index.scss';

const CONFIGURED_KEY_MASK = '••••••••••••';

const nicknameRules = [
  {
    validator: async (_: unknown, value: string) => {
      const error = validateNickname(typeof value === 'string' ? value : '');
      if (error) throw new Error(error);
    }
  }
];

const passwordRules = [
  {
    validator: async (_: unknown, value: string) => {
      const error = validatePassword(typeof value === 'string' ? value : '');
      if (error) throw new Error(error);
    }
  }
];

const confirmNewPasswordRules = [
  ({ getFieldValue }: { getFieldValue: (name: string) => string }) => ({
    validator: async (_: unknown, value: string) => {
      if (value !== getFieldValue('newPassword')) {
        throw new Error('两次输入的新密码不一致');
      }
    }
  })
];

const applyCurrentUserProfile = (
  profile: UserProfile,
  form: FormInstance<{ nickname: string }>,
  setPhone: (phone: string) => void,
  setSavedNickname: (nickname: string) => void
) => {
  setPhone(profile.phone);
  setSavedNickname(profile.nickname);
  form.setFieldsValue({ nickname: profile.nickname });
  const current = useUserStore.getState().userInfo;
  if (current) {
    useUserStore.getState().setUserInfo({ ...current, nickname: profile.nickname, phone: profile.phone });
  }
};

const renderSectionIcon = (key: SettingsSectionKey) => {
  if (key === 'general') return <SettingOutlined />;
  if (key === 'models') return <ApiOutlined />;
  return <SafetyCertificateOutlined />;
};

const resolveAvatarInitial = (nickname: string, phone: string) => {
  const source = nickname.trim() || phone.trim();
  return source ? source.slice(0, 1).toUpperCase() : 'U';
};

export default function SettingsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const narrowLayout = useNarrowLayout();
  const returnPath = resolveSettingsReturnPath(location.state);
  const { message } = AntdApp.useApp();
  const [activeSection, setActiveSection] = useState<SettingsSectionKey>(() => resolveSettingsSection(location.state));
  const contentRef = useRef<HTMLDivElement>(null);
  const providerKeySectionRef = useRef<HTMLElement>(null);

  const [profileForm] = Form.useForm<{ nickname: string }>();
  const nicknameDraft = Form.useWatch('nickname', profileForm);
  const [phone, setPhone] = useState('');
  const [savedNickname, setSavedNickname] = useState('');
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');

  const [passwordExpanded, setPasswordExpanded] = useState(false);
  const [passwordForm] = Form.useForm<{
    currentPassword: string;
    newPassword: string;
    confirmNewPassword: string;
  }>();
  const currentPasswordDraft = Form.useWatch('currentPassword', passwordForm);
  const newPasswordDraft = Form.useWatch('newPassword', passwordForm);
  const confirmNewPasswordDraft = Form.useWatch('confirmNewPassword', passwordForm);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [logoutAllLoading, setLogoutAllLoading] = useState(false);

  const [models, setModels] = useState<ChatModelOption[]>([]);
  const [savedDefaultId, setSavedDefaultId] = useState<string | null>(null);
  const [systemDefaultId, setSystemDefaultId] = useState('');
  const [effectiveModelId, setEffectiveModelId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [providerKeys, setProviderKeys] = useState<ProviderKeyStatus[]>([]);
  const [providerKeyDrafts, setProviderKeyDrafts] = useState<Record<string, string>>({});
  const [expandedProvider, setExpandedProvider] = useState<ProviderKeyStatus['provider'] | null>(null);
  const [providerKeysLoading, setProviderKeysLoading] = useState(true);
  const [providerKeysError, setProviderKeysError] = useState('');
  const [providerKeySaving, setProviderKeySaving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    requestUserProfile()
      .then((profile) => {
        if (cancelled) return;
        applyCurrentUserProfile(profile, profileForm, setPhone, setSavedNickname);
        setProfileError('');
      })
      .catch(() => {
        if (cancelled) return;
        setProfileError('账号资料加载失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profileForm]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([requestChatModels(), requestUserDefaultModel()])
      .then(([{ models: list, defaultModelId }, preference]) => {
        if (cancelled) return;
        const fallback = resolveEffectiveModelId(preference.defaultModelId, list, defaultModelId);
        const effective = resolveAvailableEffectiveModelId(
          preference.defaultModelId,
          list,
          defaultModelId,
          preference.effectiveModelId || fallback
        );
        setModels(list);
        setSystemDefaultId(defaultModelId);
        setSavedDefaultId(preference.defaultModelId);
        setEffectiveModelId(effective);
        setLoadError('');
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError('默认模型列表加载失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const applyProviderKeys = (list: ProviderKeyStatus[]) => {
    setProviderKeys(list);
    setProviderKeyDrafts({});
    setExpandedProvider(null);
  };

  const reloadDefaultModels = () =>
    Promise.all([requestChatModels(), requestUserDefaultModel()]).then(
      ([{ models: list, defaultModelId }, preference]) => {
        const fallback = resolveEffectiveModelId(preference.defaultModelId, list, defaultModelId);
        const effective = resolveAvailableEffectiveModelId(
          preference.defaultModelId,
          list,
          defaultModelId,
          preference.effectiveModelId || fallback
        );
        setModels(list);
        setSystemDefaultId(defaultModelId);
        setSavedDefaultId(preference.defaultModelId);
        setEffectiveModelId(effective);
        setLoadError('');
      }
    );

  useEffect(() => {
    let cancelled = false;
    requestUserProviderKeys()
      .then((data) => {
        if (cancelled) return;
        applyProviderKeys(data.providers);
        setProviderKeysError('');
      })
      .catch(() => {
        if (cancelled) return;
        setProviderKeysError('API Key 配置加载失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setProviderKeysLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSwitchSection = (section: SettingsSectionKey) => {
    setActiveSection(section);
    if (contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  };

  const handleOpenProviderEditor = (provider: ProviderKeyStatus['provider']) => {
    setExpandedProvider(provider);
    requestAnimationFrame(() => {
      providerKeySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleCancelProviderEditor = (provider: ProviderKeyStatus['provider']) => {
    setExpandedProvider((current) => (current === provider ? null : current));
    setProviderKeyDrafts((current) => {
      if (!(provider in current)) return current;
      const next = { ...current };
      delete next[provider];
      return next;
    });
  };

  const handleSaveProviderKey = (provider: ProviderKeyStatus['provider']) => {
    const apiKey = (providerKeyDrafts[provider] || '').trim();
    if (!apiKey || providerKeySaving) return;
    setProviderKeySaving(provider);
    updateUserProviderKey(provider, apiKey)
      .then((data) => {
        applyProviderKeys(data.providers);
        message.success('已保存');
        return reloadDefaultModels();
      })
      .catch((error: unknown) => {
        message.error(error instanceof Error && error.message ? error.message : 'API Key 保存失败');
      })
      .finally(() => {
        setProviderKeySaving(null);
      });
  };

  const handleClearProviderKey = (provider: ProviderKeyStatus['provider']) => {
    if (providerKeySaving) return;
    Modal.confirm({
      title: '清除该服务商的 API Key？',
      content: '清除后，该服务商的对话将改用平台密钥。',
      okText: '清除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        setProviderKeySaving(provider);
        return clearUserProviderKey(provider)
          .then((data) => {
            applyProviderKeys(data.providers);
            message.success('已清除');
            return reloadDefaultModels();
          })
          .catch((error: unknown) => {
            message.error(error instanceof Error && error.message ? error.message : 'API Key 清除失败');
          })
          .finally(() => {
            setProviderKeySaving(null);
          });
      }
    });
  };

  const effectiveAvailableModelId = resolveAvailableEffectiveModelId(
    savedDefaultId,
    models,
    systemDefaultId,
    effectiveModelId
  );
  const hasAnyAvailableModel = models.some((item) => item.available);
  const savedUnavailable = Boolean(
    savedDefaultId && !models.some((item) => item.id === savedDefaultId && item.available)
  );
  const savedUnavailableReason =
    (savedDefaultId && models.find((item) => item.id === savedDefaultId)?.unavailableReason?.trim()) ||
    '该模型当前不可用或不在当前部署的可选列表中';
  const modelGroups = groupModelsByProvider(models);

  const handleSelectDefaultModel = (value: string) => {
    const target = models.find((item) => item.id === value);
    if (!target?.available || saving || value === savedDefaultId) return;
    const previousSaved = savedDefaultId;
    const previousEffective = effectiveModelId;
    setSavedDefaultId(value);
    setEffectiveModelId(value);
    setSaving(true);
    updateUserDefaultModel(value)
      .then((preference) => {
        setSavedDefaultId(preference.defaultModelId);
        setEffectiveModelId(
          resolveAvailableEffectiveModelId(
            preference.defaultModelId,
            models,
            systemDefaultId,
            preference.effectiveModelId
          )
        );
        message.success('默认模型已更新');
      })
      .catch(() => {
        setSavedDefaultId(previousSaved);
        setEffectiveModelId(previousEffective);
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const handleSaveProfile = (values: { nickname: string }) => {
    if (profileSaving || values.nickname === savedNickname) return;
    setProfileSaving(true);
    updateUserProfile(values.nickname)
      .then((profile) => {
        applyCurrentUserProfile(profile, profileForm, setPhone, setSavedNickname);
        message.success('昵称已保存');
      })
      .catch((error: unknown) => {
        profileForm.setFieldsValue({ nickname: savedNickname });
        const alreadyToasted = Boolean(error && typeof error === 'object' && 'response' in error);
        if (!alreadyToasted) {
          message.error(error instanceof Error ? error.message : '资料保存失败');
        }
      })
      .finally(() => {
        setProfileSaving(false);
      });
  };

  const handleChangePassword = (values: {
    currentPassword: string;
    newPassword: string;
    confirmNewPassword: string;
  }) => {
    if (passwordSaving) return;
    setPasswordSaving(true);
    updateCurrentUserPassword(values)
      .then(() => {
        passwordForm.resetFields();
        setPasswordExpanded(false);
        message.success('密码已修改');
      })
      .catch((error: unknown) => {
        const alreadyToasted = Boolean(error && typeof error === 'object' && 'response' in error);
        if (!alreadyToasted) {
          message.error(error instanceof Error ? error.message : '密码修改失败');
        }
      })
      .finally(() => {
        setPasswordSaving(false);
      });
  };

  const handleCancelPassword = () => {
    passwordForm.resetFields();
    setPasswordExpanded(false);
  };

  const handleLogoutAll = () => {
    Modal.confirm({
      title: '退出全部设备',
      content: '将立即退出全部已登录设备，包括当前设备，需要重新登录。',
      okText: '退出全部设备',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        setLogoutAllLoading(true);
        return requestLogoutAllDevices()
          .then(() => {
            useUserStore.getState().logout();
          })
          .catch((error: unknown) => {
            const alreadyToasted = Boolean(error && typeof error === 'object' && 'response' in error);
            if (!alreadyToasted) {
              message.error(error instanceof Error ? error.message : '退出全部设备失败');
            }
            return Promise.reject(error);
          })
          .finally(() => {
            setLogoutAllLoading(false);
          });
      }
    });
  };

  return (
    <div className="settings-page">
      <div className="settings-page__shell">
        <header className="settings-page__header">
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            className="settings-page__back"
            aria-label="返回对话"
            onClick={() => navigate(returnPath, { replace: true })}>
            {!narrowLayout && '返回对话'}
          </Button>
          <Typography.Title level={4} className="settings-page__title">
            设置中心
          </Typography.Title>
        </header>

        <div className="settings-page__body">
          <nav className="settings-page__nav" role="tablist" aria-label="设置分组">
            {SETTINGS_SECTIONS.map((section) => {
              const active = activeSection === section.key;
              return (
                <button
                  key={section.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`settings-page__nav-item${active ? ' settings-page__nav-item--active' : ''}`}
                  onClick={() => handleSwitchSection(section.key)}>
                  <span className="settings-page__nav-icon">{renderSectionIcon(section.key)}</span>
                  <span>{section.label}</span>
                </button>
              );
            })}
          </nav>

          <main className="settings-page__content" ref={contentRef}>
            {activeSection === 'general' ? (
              <>
                <section className="settings-page__section" role="tabpanel" aria-label="通用">
                  <div className="settings-page__section-head">
                    <Typography.Title level={5} className="settings-page__section-title">
                      外观主题
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" className="settings-page__description">
                      选择界面主题；跟随系统会随设备外观自动切换。
                    </Typography.Paragraph>
                  </div>
                  <ThemeSwitch block />
                </section>
                <section className="settings-page__section" role="tabpanel" aria-label="个人预设">
                  <div className="settings-page__section-head">
                    <Typography.Title level={5} className="settings-page__section-title">
                      个人预设
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" className="settings-page__description">
                      保存跨会话常用的系统提示词；应用到会话后会写入该会话的快照，之后修改或删除预设不影响已创建的会话。
                    </Typography.Paragraph>
                  </div>
                  <PromptPresetManager />
                </section>
              </>
            ) : null}

            {activeSection === 'models' ? (
              <>
                <section className="settings-page__section" role="tabpanel" aria-label="默认模型">
                  <div className="settings-page__section-head">
                    <Typography.Title level={5} className="settings-page__section-title">
                      默认模型
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" className="settings-page__description">
                      选择新会话使用的默认模型。列表和可用性以当前部署为准；在某个新会话里临时改选不会改写这里的默认。
                    </Typography.Paragraph>
                  </div>

                  {loadError ? (
                    <Typography.Text type="danger">{loadError}</Typography.Text>
                  ) : loading && !models.length ? (
                    <Typography.Text type="secondary">正在加载模型列表…</Typography.Text>
                  ) : (
                    <>
                      <div className="settings-page__model-groups" role="radiogroup" aria-label="默认模型">
                        {modelGroups.map((group) => {
                          const canConfigureKey = providerKeys.some((item) => item.provider === group.provider);
                          return (
                            <div key={group.provider} className="settings-page__provider-group">
                              <div className="settings-page__provider-group-head">
                                <span>{group.label}</span>
                                <span className="settings-page__provider-group-count">
                                  {group.availableCount}/{group.models.length} 可用
                                </span>
                              </div>
                              <div className="settings-page__model-list">
                                {group.models.map((item) => {
                                  const effective = isModelEffective(item, effectiveAvailableModelId);
                                  const isSavedPreference = savedDefaultId === item.id;
                                  const disabled = !item.available || loading || saving;
                                  return (
                                    <div
                                      key={item.id}
                                      role="radio"
                                      aria-checked={effective}
                                      aria-disabled={disabled}
                                      tabIndex={disabled ? -1 : 0}
                                      className={`settings-page__model-row${effective ? ' settings-page__model-row--selected' : ''}${!item.available ? ' settings-page__model-row--disabled' : ''}`}
                                      onClick={() => {
                                        if (!disabled) handleSelectDefaultModel(item.id);
                                      }}
                                      onKeyDown={(event) => {
                                        if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
                                          event.preventDefault();
                                          handleSelectDefaultModel(item.id);
                                        }
                                      }}>
                                      <div className="settings-page__model-row-main">
                                        <span className="settings-page__radio-dot" aria-hidden="true" />
                                        <div className="settings-page__model-meta">
                                          <div className="settings-page__model-title-line">
                                            <span className="settings-page__model-id">{item.id}</span>
                                            {effective ? (
                                              <span className="settings-page__pill settings-page__pill--accent">
                                                已生效
                                              </span>
                                            ) : null}
                                            {isSavedPreference && effective ? (
                                              <span className="settings-page__pill settings-page__pill--neutral">
                                                个人默认
                                              </span>
                                            ) : null}
                                            {isSavedPreference && !item.available ? (
                                              <span className="settings-page__pill settings-page__pill--warn">
                                                原个人默认（不可用）
                                              </span>
                                            ) : null}
                                            {!item.available && !isSavedPreference ? (
                                              <span className="settings-page__pill settings-page__pill--neutral">
                                                不可用
                                              </span>
                                            ) : null}
                                          </div>
                                          {!item.available ? (
                                            <div className="settings-page__model-reason">
                                              <span>{item.unavailableReason?.trim() || '当前模型不可用'}</span>
                                              {canConfigureKey ? (
                                                <button
                                                  type="button"
                                                  className="settings-page__inline-link"
                                                  onClick={(event) => {
                                                    event.stopPropagation();
                                                    handleOpenProviderEditor(
                                                      group.provider as ProviderKeyStatus['provider']
                                                    );
                                                  }}>
                                                  去配置 Key
                                                </button>
                                              ) : null}
                                            </div>
                                          ) : null}
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {!hasAnyAvailableModel ? (
                        <div className="settings-page__status-banner settings-page__status-banner--warn">
                          当前部署下暂无可用模型，请先在下方配置模型服务商 API Key。
                        </div>
                      ) : savedUnavailable && savedDefaultId ? (
                        <div className="settings-page__status-banner settings-page__status-banner--warn">
                          已保存的默认模型 {savedDefaultId} 当前不可用（{savedUnavailableReason}）。新会话实际使用{' '}
                          {effectiveAvailableModelId}。
                        </div>
                      ) : !savedDefaultId && effectiveAvailableModelId ? (
                        <Typography.Paragraph type="secondary" className="settings-page__effective">
                          尚未设置个人默认，新会话当前实际使用 {effectiveAvailableModelId}。
                        </Typography.Paragraph>
                      ) : savedDefaultId &&
                        !savedUnavailable &&
                        effectiveAvailableModelId &&
                        savedDefaultId === effectiveAvailableModelId ? (
                        <Typography.Paragraph type="secondary" className="settings-page__effective">
                          新会话将使用 {effectiveAvailableModelId}。
                        </Typography.Paragraph>
                      ) : null}
                    </>
                  )}
                </section>

                <section className="settings-page__section" ref={providerKeySectionRef} aria-label="模型 API Key">
                  <div className="settings-page__section-head">
                    <Typography.Title level={5} className="settings-page__section-title">
                      模型 API Key
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" className="settings-page__description">
                      为已接入的模型服务商填写自己的 API Key。已配置时，该服务商的对话会使用你的
                      Key；未配置则仍使用平台密钥。保存后只显示配置状态，不会回显密钥内容。
                    </Typography.Paragraph>
                  </div>

                  {providerKeysError ? <Typography.Text type="danger">{providerKeysError}</Typography.Text> : null}
                  {providerKeysLoading && !providerKeys.length && !providerKeysError ? (
                    <Typography.Text type="secondary">正在加载…</Typography.Text>
                  ) : null}

                  {providerKeys.length > 0 ? (
                    <div className="settings-page__key-list">
                      {providerKeys.map((item) => {
                        const expanded = expandedProvider === item.provider;
                        const savingThis = providerKeySaving === item.provider;
                        return (
                          <div key={item.provider} className="settings-page__provider-key">
                            <div className="settings-page__provider-key-head">
                              <div className="settings-page__provider-key-info">
                                <div className="settings-page__provider-key-title">
                                  <KeyOutlined className="settings-page__provider-key-icon" />
                                  <Typography.Text strong>{item.name}</Typography.Text>
                                  <span
                                    className={`settings-page__pill ${item.configured ? 'settings-page__pill--success' : 'settings-page__pill--neutral'}`}>
                                    {item.configured ? '已配置' : '未配置'}
                                  </span>
                                </div>
                                {item.configured ? (
                                  <span className="settings-page__provider-key-mask" aria-label="已保存密钥掩码">
                                    {CONFIGURED_KEY_MASK}
                                  </span>
                                ) : (
                                  <span className="settings-page__provider-key-hint">当前使用平台默认密钥</span>
                                )}
                              </div>

                              <div className="settings-page__provider-key-actions">
                                <Button
                                  size="small"
                                  disabled={Boolean(providerKeySaving) && !savingThis}
                                  onClick={() =>
                                    expanded
                                      ? handleCancelProviderEditor(item.provider)
                                      : setExpandedProvider(item.provider)
                                  }>
                                  {expanded ? '收起' : item.configured ? '更新' : '配置'}
                                </Button>
                                {item.configured ? (
                                  <Button
                                    size="small"
                                    danger
                                    disabled={savingThis}
                                    onClick={() => handleClearProviderKey(item.provider)}>
                                    清除
                                  </Button>
                                ) : null}
                              </div>
                            </div>

                            {expanded ? (
                              <div className="settings-page__provider-key-editor">
                                <Input.Password
                                  value={providerKeyDrafts[item.provider] ?? ''}
                                  autoComplete="off"
                                  placeholder={item.configured ? '重新输入以更新 API Key' : '请输入 API Key'}
                                  disabled={savingThis}
                                  onChange={(event) => {
                                    const next = event.target.value;
                                    setProviderKeyDrafts((current) => ({ ...current, [item.provider]: next }));
                                  }}
                                />
                                <div className="settings-page__provider-key-editor-actions">
                                  <Button
                                    type="primary"
                                    size="small"
                                    disabled={!(providerKeyDrafts[item.provider] || '').trim()}
                                    loading={savingThis}
                                    onClick={() => handleSaveProviderKey(item.provider)}>
                                    保存
                                  </Button>
                                  <Button
                                    size="small"
                                    disabled={savingThis}
                                    onClick={() => handleCancelProviderEditor(item.provider)}>
                                    取消
                                  </Button>
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </section>
              </>
            ) : null}

            {activeSection === 'account' ? (
              <>
                <section className="settings-page__section" role="tabpanel" aria-label="账号资料">
                  <div className="settings-page__section-head">
                    <Typography.Title level={5} className="settings-page__section-title">
                      账号资料
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" className="settings-page__description">
                      查看当前账号资料。可以修改昵称，手机号只读不可改。
                    </Typography.Paragraph>
                  </div>

                  {profileError ? (
                    <Typography.Text type="danger">{profileError}</Typography.Text>
                  ) : (
                    <div className="settings-page__card-box">
                      <div className="settings-page__account-summary">
                        <span className="settings-page__avatar" aria-hidden="true">
                          {resolveAvatarInitial(savedNickname, phone)}
                        </span>
                        <div className="settings-page__account-meta">
                          <div className="settings-page__account-name">{savedNickname || '加载中…'}</div>
                          <div className="settings-page__account-phone">{phone || '—'}</div>
                        </div>
                      </div>

                      <Form
                        form={profileForm}
                        layout="vertical"
                        className="settings-page__profile-form"
                        onFinish={handleSaveProfile}>
                        <Form.Item
                          name="nickname"
                          label="昵称"
                          rules={nicknameRules}
                          className="settings-page__profile-field">
                          <Input placeholder="请输入昵称" disabled={profileLoading || profileSaving} allowClear />
                        </Form.Item>
                        <Form.Item label="手机号" className="settings-page__profile-field">
                          <Input value={phone} disabled readOnly />
                        </Form.Item>
                        <Button
                          type="primary"
                          htmlType="submit"
                          loading={profileSaving}
                          disabled={profileLoading || profileSaving || nicknameDraft === savedNickname}>
                          保存昵称
                        </Button>
                      </Form>
                    </div>
                  )}
                </section>

                <section className="settings-page__section" aria-label="登录密码">
                  <div className="settings-page__section-head">
                    <Typography.Title level={5} className="settings-page__section-title">
                      登录密码
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" className="settings-page__description">
                      修改登录密码需要验证当前密码，修改成功后保持当前登录状态。
                    </Typography.Paragraph>
                  </div>

                  <div className="settings-page__card-box">
                    <div className="settings-page__collapse-head">
                      <div className="settings-page__collapse-info">
                        <LockOutlined className="settings-page__collapse-icon" />
                        <div>
                          <div className="settings-page__collapse-title">账号密码</div>
                          <div className="settings-page__collapse-sub">已设置登录密码，建议定期更换</div>
                        </div>
                      </div>
                      <Button
                        size="small"
                        disabled={passwordSaving}
                        onClick={() => (passwordExpanded ? handleCancelPassword() : setPasswordExpanded(true))}>
                        {passwordExpanded ? '收起' : '修改密码'}
                      </Button>
                    </div>

                    {passwordExpanded ? (
                      <Form
                        form={passwordForm}
                        layout="vertical"
                        className="settings-page__password-form"
                        onFinish={handleChangePassword}>
                        <Form.Item
                          name="currentPassword"
                          label="当前密码"
                          rules={passwordRules}
                          className="settings-page__profile-field">
                          <Input.Password placeholder="请输入当前密码" maxLength={32} disabled={passwordSaving} />
                        </Form.Item>
                        <Form.Item
                          name="newPassword"
                          label="新密码"
                          rules={passwordRules}
                          className="settings-page__profile-field">
                          <Input.Password placeholder="请输入6-32位新密码" maxLength={32} disabled={passwordSaving} />
                        </Form.Item>
                        <Form.Item
                          name="confirmNewPassword"
                          label="确认新密码"
                          dependencies={['newPassword']}
                          rules={[...passwordRules, ...confirmNewPasswordRules]}
                          className="settings-page__profile-field">
                          <Input.Password placeholder="请再次输入新密码" maxLength={32} disabled={passwordSaving} />
                        </Form.Item>
                        <div className="settings-page__form-actions">
                          <Button
                            type="primary"
                            htmlType="submit"
                            loading={passwordSaving}
                            disabled={
                              passwordSaving || !currentPasswordDraft || !newPasswordDraft || !confirmNewPasswordDraft
                            }>
                            保存新密码
                          </Button>
                          <Button disabled={passwordSaving} onClick={handleCancelPassword}>
                            取消
                          </Button>
                        </div>
                      </Form>
                    ) : null}
                  </div>
                </section>

                <section className="settings-page__section" aria-label="退出全部设备">
                  <div className="settings-page__danger-box">
                    <div className="settings-page__danger-info">
                      <div className="settings-page__danger-title">退出全部设备</div>
                      <div className="settings-page__danger-desc">
                        立即退出当前账号在所有浏览器和设备上的登录状态，包括当前设备。
                      </div>
                    </div>
                    <Button
                      danger
                      icon={<LogoutOutlined />}
                      loading={logoutAllLoading}
                      disabled={logoutAllLoading || passwordSaving}
                      onClick={handleLogoutAll}>
                      退出全部设备
                    </Button>
                  </div>
                </section>
              </>
            ) : null}
          </main>
        </div>
      </div>
    </div>
  );
}

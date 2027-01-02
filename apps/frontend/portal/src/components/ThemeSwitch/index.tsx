import { Tooltip } from 'antd';
import { useRef } from 'react';
import { useAppStore } from '@/store/app';
import { normalizeThemePreference, THEME_PREFERENCE_OPTIONS, type ThemePreference } from '@/utils/theme';
import './index.scss';

type ThemeSwitchProps = {
  block?: boolean;
};

const ThemeIcon = ({ theme }: { theme: ThemePreference }) => {
  if (theme === 'light') {
    return (
      <svg className="theme-capsule__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (theme === 'dark') {
    return (
      <svg className="theme-capsule__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
      </svg>
    );
  }
  return (
    <svg className="theme-capsule__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
};

const ThemeSwitch: React.FC<ThemeSwitchProps> = ({ block = false }) => {
  const themeMode = useAppStore((state) => state.themeMode);
  const setThemeMode = useAppStore((state) => state.setThemeMode);
  const current = normalizeThemePreference(themeMode);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  if (block) {
    return (
      <div className="theme-switch-cards" role="radiogroup" aria-label="外观主题">
        {THEME_PREFERENCE_OPTIONS.map((option) => {
          const active = current === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`theme-switch-card${active ? ' theme-switch-card--active' : ''}`}
              onClick={() => setThemeMode(option.value as ThemePreference)}>
              <div className={`theme-switch-card__preview theme-switch-card__preview--${option.value}`}>
                <span className="theme-switch-card__bar theme-switch-card__bar--lg" />
                <span className="theme-switch-card__bar theme-switch-card__bar--sm" />
              </div>
              <div className="theme-switch-card__footer">
                <span className="theme-switch-card__label">{option.label}</span>
                {active ? <span className="theme-switch-card__badge">当前</span> : null}
              </div>
            </button>
          );
        })}
      </div>
    );
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!forward && !backward) return;
    event.preventDefault();
    const total = THEME_PREFERENCE_OPTIONS.length;
    const nextIndex = (index + (forward ? 1 : -1) + total) % total;
    const next = THEME_PREFERENCE_OPTIONS[nextIndex];
    setThemeMode(next.value as ThemePreference);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="theme-capsule" role="radiogroup" aria-label="外观主题">
      {THEME_PREFERENCE_OPTIONS.map((option, index) => {
        const active = current === option.value;
        return (
          <Tooltip key={option.value} title={option.label}>
            <button
              ref={(node) => {
                buttonRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={option.label}
              tabIndex={active ? 0 : -1}
              className={`theme-capsule__btn${active ? ' theme-capsule__btn--active' : ''}`}
              onClick={() => setThemeMode(option.value as ThemePreference)}
              onKeyDown={(event) => handleKeyDown(event, index)}>
              <ThemeIcon theme={option.value} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
};

export default ThemeSwitch;

import { Segmented } from 'antd';
import { useAppStore } from '@/store/app';
import { normalizeThemePreference, THEME_PREFERENCE_OPTIONS, type ThemePreference } from '@/utils/theme';
import './index.scss';

type ThemeSwitchProps = {
  block?: boolean;
};

const ThemeSwitch: React.FC<ThemeSwitchProps> = ({ block = false }) => {
  const themeMode = useAppStore((state) => state.themeMode);
  const setThemeMode = useAppStore((state) => state.setThemeMode);
  const current = normalizeThemePreference(themeMode);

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

  return (
    <Segmented
      size="small"
      className="theme-switch"
      options={THEME_PREFERENCE_OPTIONS}
      value={current}
      aria-label="外观主题"
      onChange={(value) => setThemeMode(value as ThemePreference)}
    />
  );
};

export default ThemeSwitch;

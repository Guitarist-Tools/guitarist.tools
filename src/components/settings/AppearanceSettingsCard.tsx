import { useId } from 'react';
import { THEME_PREFERENCES, type AccentPreference, type ThemePreference } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { useTheme, getAppearance } from '../../state/useTheme';
import { Card } from '../ui/Primitives';
import { InterfaceScaleSection } from './InterfaceScaleSection';
import styles from './AppearanceSettingsCard.module.css';

const accents = ['default', 'indigo', 'teal', 'copper', 'blue'] as const;

function FretboardSample({ theme, accent }: { theme: ThemePreference; accent: AccentPreference }) {
  const preset = getAppearance().getPreset(theme);
  const color = accent === 'default' ? preset.accent : accent;
  return (
    <span data-sample={theme} data-scheme={preset.scheme} className={styles.neck}>
      <span className={styles.root} style={{ backgroundColor: `var(--accent-${color})` }} />
    </span>
  );
}

export function AppearanceSettingsCard() {
  const { preference, setPreference, accent, setAccent } = useTheme();
  const { t } = useI18n();
  const themeId = useId();
  const accentId = useId();
  const defaultAccent = getAppearance().getPreset(preference).accent;

  return (
    <Card className={styles.card}>
      <h3 id={themeId} className={styles.title}>{t('settings.appearance.title')}</h3>
      <div role="radiogroup" aria-labelledby={themeId} className={styles.themes}>
        {THEME_PREFERENCES.map((theme) => (
          <label key={theme} className={styles.choice}>
            <input
              type="radio"
              name={themeId}
              value={theme}
              checked={preference === theme}
              onChange={() => setPreference(theme)}
            />
            <span className={styles.sample} aria-hidden="true">
              {theme === 'system' ? (
                <>
                  <FretboardSample theme="light" accent={accent} />
                  <FretboardSample theme="dark" accent={accent} />
                </>
              ) : <FretboardSample theme={theme} accent={accent} />}
            </span>
            <span className={styles.name}>{t(`settings.appearance.${theme}`)}</span>
          </label>
        ))}
      </div>

      <div className={styles.accentRow}>
        <span id={accentId}>{t('settings.appearance.accent')}</span>
        <div role="radiogroup" aria-labelledby={accentId} className={styles.accents}>
          {accents.map((color) => (
            <label key={color} className={styles.choice}>
              <input
                type="radio"
                name={accentId}
                value={color}
                checked={accent === color}
                onChange={() => setAccent(color)}
              />
              <span
                aria-hidden="true"
                className={styles.swatch}
                style={{ backgroundColor: `var(--accent-${color === 'default' ? defaultAccent : color})` }}
              />
              {t(`settings.accent.${color}`)}
            </label>
          ))}
        </div>
      </div>

      <InterfaceScaleSection />
    </Card>
  );
}

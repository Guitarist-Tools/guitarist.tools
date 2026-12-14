import { useId } from 'react';
import {
  FRET_MARKER_STYLES,
  THEME_PREFERENCES,
  type AccentPreference,
  type ThemePreference,
} from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { useTheme, useFretMarkers, getAppearance } from '../../state/useTheme';
import { FretMarker } from '../fretboard/FretMarker';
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

export function AppearanceSettingsCard({ leftHanded }: { leftHanded?: boolean }) {
  const { preference, setPreference, accent, setAccent } = useTheme();
  const fretMarkers = useFretMarkers();
  const { setFretMarkers } = getAppearance();
  const { t } = useI18n();
  const themeId = useId();
  const accentId = useId();
  const markerId = useId();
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

      <div className={styles.markerSection}>
        <h4 id={markerId} className={styles.markerTitle}>{t('settings.appearance.fretMarkers')}</h4>
        <div role="radiogroup" aria-labelledby={markerId} className={styles.markers}>
          {FRET_MARKER_STYLES.map((variant) => (
            <label key={variant} className={styles.choice}>
              <input
                type="radio"
                name={markerId}
                value={variant}
                checked={fretMarkers === variant}
                onChange={() => setFretMarkers(variant)}
              />
              <span
                aria-hidden="true"
                className={styles.markerSample}
                style={leftHanded ? { transform: 'scaleX(-1)' } : undefined}
              >
                <FretMarker fret={9} variant={variant} width="25%" sideY={6} />
                <FretMarker fret={12} variant={variant} width="25%" sideY={6} />
              </span>
              <span className={styles.name}>{t(`settings.fretMarkers.${variant}`)}</span>
            </label>
          ))}
        </div>
      </div>

      <InterfaceScaleSection />
    </Card>
  );
}

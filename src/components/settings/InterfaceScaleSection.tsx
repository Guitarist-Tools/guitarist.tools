import { useId } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  UI_SCALE_PRESETS,
  useUiScale,
} from '../../state/uiScale';
import { isMacKeyboard } from '../../utils/keyboardShortcuts';
import switchStyles from './LeftHandedSettingsCard.module.css';
import styles from './AppearanceSettingsCard.module.css';

const WHEEL_MODIFIER_LABEL = isMacKeyboard ? 'Ctrl / ⌘' : 'Ctrl';
const SHORTCUT_HINTS_LABEL = isMacKeyboard ? '⌘+ / ⌘− / ⌘0' : 'Ctrl + / Ctrl − / Ctrl+0';

/**
 * Desktop-only native HiDPI interface scaling controls embedded inside AppearanceSettingsCard.
 * Hidden in web browsers (native browser zoom applies) and mobile apps (native viewport scaling).
 */
export function InterfaceScaleSection() {
  const { t } = useI18n();
  const {
    scale,
    wheelZoomEnabled,
    isSupported,
    setScale,
    zoomIn,
    zoomOut,
    resetScale,
    setWheelZoomEnabled,
  } = useUiScale();

  const scaleHeadingId = useId();
  const wheelSwitchId = useId();
  const wheelTitleId = useId();
  const wheelSubId = useId();

  if (!isSupported) return null;

  const isMin = scale <= MIN_UI_SCALE + 0.001;
  const isMax = scale >= MAX_UI_SCALE - 0.001;
  const isDefault = Math.abs(scale - DEFAULT_UI_SCALE) < 0.001;

  return (
    <div className={styles.scaleSection} data-testid="interface-scale-section">
      <div className={styles.scaleHeader}>
        <div className={styles.scaleCopy}>
          <h4 id={scaleHeadingId} className={styles.scaleTitle}>
            {t('settings.appearance.scaleTitle')}
          </h4>
          <p className={styles.scaleSub}>{t('settings.appearance.scaleSub')}</p>
        </div>

        <div className={styles.scaleStepper} role="group" aria-labelledby={scaleHeadingId}>
          <button
            type="button"
            className={styles.stepBtn}
            onClick={() => zoomOut({ showHud: false })}
            disabled={isMin}
            aria-label={t('settings.appearance.scaleDecrease')}
          >
            −
          </button>
          <span className={styles.scaleValue} aria-live="polite" data-testid="ui-scale-value">
            {formatUiScalePercent(scale)}
          </span>
          <button
            type="button"
            className={styles.stepBtn}
            onClick={() => zoomIn({ showHud: false })}
            disabled={isMax}
            aria-label={t('settings.appearance.scaleIncrease')}
          >
            +
          </button>
        </div>
      </div>

      <div className={styles.scalePresetRow}>
        <div className={styles.scalePresets} role="group" aria-label={t('settings.appearance.scaleTitle')}>
          {UI_SCALE_PRESETS.map((preset) => {
            const active = Math.abs(scale - preset) < 0.001;
            const label = formatUiScalePercent(preset);
            return (
              <button
                key={preset}
                type="button"
                className={`${styles.presetBtn} ${active ? styles.presetBtnActive : ''}`}
                aria-pressed={active}
                onClick={() => setScale(preset, { showHud: false })}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className={styles.resetScaleBtn}
          disabled={isDefault}
          onClick={() => resetScale({ showHud: false })}
          title={t('settings.appearance.scaleReset')}
        >
          {t('common.reset')}
        </button>
      </div>

      <div className={styles.scaleToggleRow}>
        <div className={styles.scaleCopy}>
          <span id={wheelTitleId} className={styles.scaleToggleTitle}>
            {t('settings.appearance.scaleWheelTitle', { shortcut: WHEEL_MODIFIER_LABEL })}
          </span>
          <p id={wheelSubId} className={styles.scaleSub}>
            {t('settings.appearance.scaleWheelSub', { shortcuts: SHORTCUT_HINTS_LABEL })}
          </p>
        </div>

        <label htmlFor={wheelSwitchId} className={switchStyles.switchLabel}>
          <input
            id={wheelSwitchId}
            type="checkbox"
            role="switch"
            className={switchStyles.switchInput}
            checked={wheelZoomEnabled}
            aria-labelledby={wheelTitleId}
            aria-describedby={wheelSubId}
            onChange={(e) => setWheelZoomEnabled(e.target.checked)}
            {...({ switch: '' } as Record<string, string>)}
          />
          <span className={switchStyles.switchText} aria-hidden="true">
            {wheelZoomEnabled ? t('settings.leftHanded.enabled') : t('settings.leftHanded.disabled')}
          </span>
        </label>
      </div>
    </div>
  );
}

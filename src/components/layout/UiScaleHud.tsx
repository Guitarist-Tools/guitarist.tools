import { useI18n } from '../../i18n/useI18n';
import {
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  pauseUiScaleHudTimer,
  resumeUiScaleHudTimer,
  useUiScale,
} from '../../state/uiScale';
import { isMacKeyboard } from '../../utils/keyboardShortcuts';
import styles from './UiScaleHud.module.css';

const RESET_SHORTCUT_LABEL = isMacKeyboard ? '⌘0' : 'Ctrl+0';

/**
 * Transient floating pill shown in the bottom-right corner whenever the user adjusts
 * desktop interface scale via keyboard shortcuts, Ctrl/Cmd + scrollwheel, or Command Palette.
 */
export function UiScaleHud() {
  const { t } = useI18n();
  const { scale, isSupported, hudVisible, resetScale } = useUiScale();

  if (!isSupported || !hudVisible) return null;

  const percent = formatUiScalePercent(scale);
  const isDefault = Math.abs(scale - DEFAULT_UI_SCALE) < 0.001;

  return (
    <div
      className={styles.hud}
      data-testid="ui-scale-hud"
      onMouseEnter={pauseUiScaleHudTimer}
      onMouseLeave={resumeUiScaleHudTimer}
      onFocus={pauseUiScaleHudTimer}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          resumeUiScaleHudTimer();
        }
      }}
    >
      <div className={styles.status} role="status" aria-live="polite" aria-atomic="true">
        <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">
          zoom_in
        </span>
        <span className={styles.percent}>{percent}</span>
        <span className={styles.dot} aria-hidden="true">·</span>
        <span className={styles.label}>{t('settings.appearance.scaleTitle')}</span>
      </div>

      {!isDefault && (
        <>
          <span className={styles.divider} aria-hidden="true" />
          <button
            type="button"
            className={styles.resetBtn}
            onClick={() => {
              resumeUiScaleHudTimer();
              resetScale({ showHud: true });
            }}
            title={`${t('settings.appearance.scaleReset')} (${RESET_SHORTCUT_LABEL})`}
            aria-keyshortcuts={isMacKeyboard ? 'Meta+0' : 'Control+0'}
          >
            <span>{t('common.reset')}</span>
            <kbd className={styles.kbd} aria-hidden="true">{RESET_SHORTCUT_LABEL}</kbd>
          </button>
        </>
      )}
    </div>
  );
}

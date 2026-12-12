import { useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  dismissAppToast,
  getAppToastsSnapshot,
  subscribeAppToasts,
  type AppToastTone,
} from './AppToast';
import styles from './AppToastHost.module.css';

const TONE_ICONS: Record<AppToastTone, string> = {
  success: 'check_circle',
  info: 'info',
  danger: 'error',
};

/** Fixed-position toast stack that delivers non-blocking status feedback with zero layout shift. */
export function AppToastHost() {
  const { t } = useI18n();
  const items = useSyncExternalStore(subscribeAppToasts, getAppToastsSnapshot, getAppToastsSnapshot);

  return (
    <div className={styles.host} aria-live="polite" aria-atomic="false">
      {items.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'danger' ? 'alert' : 'status'}
          className={`${styles.toast} ${styles[`tone_${item.tone}`]}`}
        >
          <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">
            {TONE_ICONS[item.tone]}
          </span>
          <span className={styles.message}>{item.message}</span>
          {item.action && (
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => {
                item.action?.onClick();
                dismissAppToast(item.id);
              }}
            >
              {item.action.label}
            </button>
          )}
          <button
            type="button"
            className={styles.closeBtn}
            aria-label={t('ui.dismiss')}
            onClick={() => dismissAppToast(item.id)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}

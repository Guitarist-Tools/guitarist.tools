import type { Ref } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabImportStatus.module.css';

export interface TabImportStatusProps {
  state: 'running' | 'attention' | 'saved';
  name: string;
  current?: number;
  done?: number;
  total?: number;
  onOpen: () => void;
  onDismiss?: () => void;
  openButtonRef?: Ref<HTMLButtonElement>;
}

export function TabImportStatus({
  state,
  name,
  current,
  done = 0,
  total,
  onOpen,
  onDismiss,
  openButtonRef,
}: TabImportStatusProps) {
  const { t } = useI18n();
  const saved = state === 'saved';
  const attention = state === 'attention';
  const showProgress = total !== undefined && total > 1;
  const label = t('tabs.importActivity');
  const action = saved ? t('tabs.openImportedTab') : t('tabs.importRestore');
  const count = showProgress ? t('tabs.stripsComplete', { done, total }) : '';
  const running =
    current && count
      ? `${t('tabs.stripLabel', { number: current })} · ${count}`
      : count || t('tabs.importRunning');
  const status = saved ? t('tabs.importSaved') : attention ? t('tabs.importAttention') : running;
  const trimmedName = name.trim();

  return (
    <div className={styles.banner} data-tab-import={state}>
      <button
        ref={openButtonRef}
        type="button"
        className={styles.open}
        onClick={onOpen}
        title={trimmedName || undefined}
      >
        <span className="sr-only">{label} · </span>
        <span aria-hidden="true" className={`material-symbols-outlined ${styles.icon}`}>
          {saved ? 'check_circle' : attention ? 'error' : 'upload_file'}
        </span>
        {trimmedName && (
          <>
            <span className={styles.name}>{trimmedName}</span>
            <span className="sr-only"> · </span>
          </>
        )}
        <span className={styles.status}>{status}</span>
        <span className="sr-only"> · </span>
        <span className={styles.action}>{action}</span>
        <span className={`material-symbols-outlined ${styles.chevron}`} aria-hidden="true">
          chevron_right
        </span>
      </button>
      {onDismiss && (
        <button
          type="button"
          aria-label={t('common.dismiss')}
          className={styles.dismiss}
          onClick={onDismiss}
        >
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      )}
      {showProgress && (
        <progress className={styles.progress} value={done} max={total} aria-label={label} />
      )}
    </div>
  );
}

import { useI18n } from '../../i18n/useI18n';
import styles from './TabImportStatus.module.css';

interface Props {
  state: 'running' | 'attention' | 'saved';
  name: string;
  current?: number;
  done?: number;
  total?: number;
  onOpen: () => void;
  onDismiss?: () => void;
}

export function TabImportStatus({ state, name, current, done = 0, total, onOpen, onDismiss }: Props) {
  const { t } = useI18n();
  const saved = state === 'saved';
  const attention = state === 'attention';
  const label = t('tabs.importActivity');
  const action = saved ? t('tabs.openImportedTab') : t('tabs.importRestore');
  const count = total ? t('tabs.stripsComplete', { done, total }) : '';
  const running = current && count ? t('tabs.stripLabel', { number: current }) + ' · ' + count : count || t('tabs.importRunning');
  const status = saved ? t('tabs.importSaved') : attention ? t('tabs.importAttention') : running;

  return (
    <div className={styles.banner} data-tab-import={state}>
      <button type="button" className={styles.open} onClick={onOpen}
        aria-label={[label, name, status, action].join(' · ')} title={name}>
        <span aria-hidden="true" className={`material-symbols-outlined ${styles.icon}`}>
          {saved ? 'check_circle' : attention ? 'error' : 'upload_file'}
        </span>
        <span className={styles.name}>{name}</span>
        <span className={styles.status} aria-live="polite">{status}</span>
        <span className={styles.action}>{action}</span>
        <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>
      </button>
      {onDismiss && (
        <button type="button" aria-label={t('common.dismiss')} className={styles.dismiss} onClick={onDismiss}>
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      )}
      {total && <progress className={styles.progress} value={done} max={total} aria-label={label} />}
    </div>
  );
}

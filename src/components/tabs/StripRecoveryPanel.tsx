import { useEffect, useRef, useState } from 'react';
import type { StripCheckpoint } from '../../audio/tabImport/stripCheckpoint';
import { PROVIDER_NAME, type TabProvider } from '../../audio/tabImport/tabAiTransport';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import styles from './UploadTabModal.module.css';

interface Props {
  checkpoint: StripCheckpoint;
  persistent: boolean;
  provider: TabProvider;
  busy: boolean;
  retry: (index?: number) => void;
  discard: () => void;
  inlineAction?: string;
}

export function StripRecoveryPanel({ checkpoint, persistent, provider, busy, retry, discard, inlineAction }: Props) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!busy) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [busy]);
  const total = checkpoint.labels.length;
  const done = Object.keys(checkpoint.completed).length;
  const failures = Object.entries(checkpoint.failures);

  return (
    <section ref={panel} className={styles.statusPanel} aria-live="polite">
      <div className={styles.statusTop}>
        <strong className={styles.statusMessage}>{t('tabs.stripsComplete', { done, total })}</strong>
        {!busy && (confirming ? (
          <div className={styles.previewActions}>
            <Button size="sm" onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
            <Button size="sm" variant="danger" onClick={discard}>{t('common.delete')}</Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>{t('tabs.discardProgress')}</Button>
        ))}
      </div>
      <div className={styles.evidence}>
        {failures.map(([key, reason]) => {
          const index = Number(key);
          const label = t('tabs.stripLabel', { number: index + 1 });
          return (
            <div key={key} className={styles.row}>
              <p><strong className={styles.caution}>{label} · {checkpoint.labels[index]}</strong><br/>{reason}</p>
              {!busy && total - done > 1 && (
                <Button size="sm" icon="refresh" aria-label={t('common.retry') + ' ' + label}
                  onClick={() => retry(index)}>{t('common.retry')}</Button>
              )}
            </div>
          );
        })}
        <p>{t(persistent ? 'tabs.keepProgress' : 'tabs.temporaryProgress')}</p>
        {!busy && done < total && <p>{t('tabs.sendGaps', { provider: PROVIDER_NAME[provider] })}</p>}
      </div>
      {!busy && inlineAction && <Button size="sm" onClick={() => retry()}>{inlineAction}</Button>}
    </section>
  );
}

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
  const [prevCheckpoint, setPrevCheckpoint] = useState(checkpoint);
  const panel = useRef<HTMLElement>(null);
  const discardTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelConfirmRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);

  if (prevCheckpoint !== checkpoint) {
    setPrevCheckpoint(checkpoint);
    if (confirming) setConfirming(false);
  }
  if (busy && confirming) {
    setConfirming(false);
  }

  useEffect(() => {
    if (!busy) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [busy]);

  useEffect(() => {
    if (confirming) {
      cancelConfirmRef.current?.focus();
      return;
    }
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      discardTriggerRef.current?.focus();
    }
  }, [confirming]);

  const total = checkpoint.labels.length;
  const done = Object.keys(checkpoint.completed).length;
  const failures = Object.entries(checkpoint.failures);
  const discardLabel = t('tabs.discardProgress');

  return (
    <section ref={panel} className={styles.statusPanel}>
      <div className={styles.statusTop}>
        <p
          className={styles.statusMessage}
          aria-live={busy ? 'off' : 'polite'}
          aria-atomic="true"
        >
          {t('tabs.stripsComplete', { done, total })}
        </p>
        {!busy && (confirming ? (
          <div className={styles.previewActions}>
            <Button
              ref={cancelConfirmRef}
              size="sm"
              aria-label={`${t('common.cancel')} · ${discardLabel}`}
              onClick={() => {
                restoreFocusRef.current = true;
                setConfirming(false);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              aria-label={`${t('common.delete')} · ${discardLabel}`}
              onClick={discard}
            >
              {t('common.delete')}
            </Button>
          </div>
        ) : (
          <Button
            ref={discardTriggerRef}
            size="sm"
            variant="ghost"
            onClick={() => setConfirming(true)}
          >
            {discardLabel}
          </Button>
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

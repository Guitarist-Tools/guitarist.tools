import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { generateQrMatrix } from '../../sync/qrCodeSvg';
import type { DeviceSyncStatus } from '../../sync/syncApi';
import { Button } from '../ui/Primitives';
import styles from './DeviceSyncCard.module.css';

interface HostSyncSectionProps {
  readonly headingTag: 'h3' | 'h4';
  readonly hideHeading?: boolean;
  readonly status: DeviceSyncStatus | null;
  readonly pairedClients: readonly string[];
  readonly lastSyncLabel: string | null;
  readonly busyAction: string | null;
  readonly onStartHost: () => void;
  readonly onStopHost: () => void;
  readonly onForgetPairedClients: () => void;
}

function QrCodeGraphic({ value, label }: { readonly value: string; readonly label: string }) {
  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  if (!matrix) return null;
  const n = matrix.length;
  const quiet = 2;
  const viewSize = n + quiet * 2;
  return (
    <div className={styles.qrWrap}>
      <svg
        className={styles.qrSvg}
        viewBox={`0 0 ${viewSize} ${viewSize}`}
        role="img"
        aria-label={label}
      >
        <rect width={viewSize} height={viewSize} fill="#ffffff" />
        {matrix.map((row, r) =>
          row.map((on, c) =>
            on ? (
              <rect
                key={`${r}-${c}`}
                x={c + quiet}
                y={r + quiet}
                width={1}
                height={1}
                fill="#09090b"
              />
            ) : null,
          ),
        )}
      </svg>
    </div>
  );
}

function formatPinDisplay(pin: string): string {
  return pin.length === 6 ? `${pin.slice(0, 3)} ${pin.slice(3)}` : pin;
}

function legacyCopyText(text: string): boolean {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopyText(text);
  }
}

interface CopyValueButtonProps {
  readonly value: string;
  readonly ariaLabel: string;
  readonly visibleLabel?: string;
}

function CopyValueButton({ value, ariaLabel, visibleLabel }: CopyValueButtonProps) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [liveMessage, setLiveMessage] = useState('');
  const timerRef = useRef<number | null>(null);
  const lastMsgRef = useRef('');

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    const ok = await copyToClipboard(value);
    const baseMsg = ok ? t('sync.copied') : t('sync.copyFailed');
    const nextMsg = baseMsg === lastMsgRef.current ? `${baseMsg}\u00A0` : baseMsg;
    lastMsgRef.current = nextMsg;
    setState(ok ? 'copied' : 'failed');
    setLiveMessage(nextMsg);
    timerRef.current = window.setTimeout(() => {
      setState('idle');
      setLiveMessage('');
    }, 2000);
  };

  return (
    <span className={styles.copyGroup}>
      <Button
        variant="ghost"
        size="sm"
        icon={state === 'copied' ? 'check' : 'content_copy'}
        aria-label={visibleLabel ? undefined : ariaLabel}
        onClick={() => void handleCopy()}
      >
        {visibleLabel}
      </Button>
      <span className={styles.copyStatus} role="status" aria-live="polite">
        {liveMessage}
      </span>
    </span>
  );
}

/**
 * Host controls for sharing this device on local Wi-Fi (works on both Desktop and Mobile).
 */
export function HostSyncSection({
  headingTag: Heading,
  hideHeading = false,
  status,
  pairedClients,
  lastSyncLabel,
  busyAction,
  onStartHost,
  onStopHost,
  onForgetPairedClients,
}: HostSyncSectionProps) {
  const { t } = useI18n();
  const hasPairedClients = pairedClients.length > 0;

  return (
    <section className={hideHeading ? styles.embeddedWrap : styles.syncSection}>
      {hideHeading ? (
        <p className={styles.subtitle}>{t('sync.shareHelp')}</p>
      ) : (
        <div className={styles.sectionHeader}>
          <div className={styles.sectionCopy}>
            <Heading className={styles.songsTitle}>{t('sync.shareTitle')}</Heading>
            <p className={styles.subtitle}>{t('sync.shareHelp')}</p>
          </div>
        </div>
      )}

      {hasPairedClients && (
        <div className={styles.pairedBanner}>
          <div className={styles.pairedMeta}>
            <span className={styles.pairedName}>{pairedClients.join(', ')}</span>
            <span className={styles.pairedSub}>
              {status?.serverRunning && status.serverHost
                ? t('sync.readyAt', { host: status.serverHost })
                : t('sync.serverPaused')}
              {lastSyncLabel ? ` · ${t('sync.lastSync', { time: lastSyncLabel })}` : ''}
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            icon="link_off"
            disabled={busyAction !== null}
            onClick={onForgetPairedClients}
          >
            {t('sync.unpairAll')}
          </Button>
        </div>
      )}

      <div className={styles.actionsRow}>
        {status?.serverRunning ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              icon="refresh"
              disabled={busyAction !== null}
              onClick={onStartHost}
            >
              {t('sync.newPin')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon="stop_circle"
              disabled={busyAction !== null}
              onClick={onStopHost}
            >
              {t('sync.stopPairing')}
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            size="md"
            icon="phonelink_setup"
            disabled={busyAction !== null}
            onClick={onStartHost}
          >
            {t('sync.startPairing')}
          </Button>
        )}
      </div>

      {status?.serverRunning && status.serverHost && status.pairingPin && (
        <div className={styles.hostPanel}>
          {status.pairingUri && (
            <QrCodeGraphic value={status.pairingUri} label={t('sync.qrAriaLabel')} />
          )}
          <div className={styles.hostDetails}>
            <div className={styles.pinBox}>
              <span className={styles.pinLabel}>{t('sync.pinLabel')}</span>
              <span className={styles.pinCode}>{formatPinDisplay(status.pairingPin)}</span>
              <CopyValueButton value={status.pairingPin} ariaLabel={t('sync.copyPinAria')} />
            </div>
            <div className={styles.addrRow}>
              <span className={styles.pinLabel}>{t('sync.addressLabel')}</span>
              <code className={styles.addrCode}>{status.serverHost}</code>
              <CopyValueButton value={status.serverHost} ariaLabel={t('sync.copyAddressAria')} />
            </div>
            {status.pairingUri && (
              <div className={styles.addrRow}>
                <CopyValueButton
                  value={status.pairingUri}
                  ariaLabel={t('sync.copyLink')}
                  visibleLabel={t('sync.copyLink')}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { flushPracticeToDisk } from '../../state/practiceFlush';
import { usePractice } from '../../state/store';
import { flushTabLibraryToDisk } from '../../state/tabLibraryDb';
import {
  formatSyncSummary,
  getDeviceSyncStatus,
  subscribeSyncDataUpdated,
  subscribeSyncStatusUpdated,
  syncProgressTwoWay,
  type DeviceSyncStatus,
} from '../../sync/syncApi';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './DeviceSyncTrigger.module.css';

const LazyDeviceSyncCard = lazy(() =>
  import('./DeviceSyncCard').then((mod) => ({ default: mod.DeviceSyncCard })),
);

interface DeviceSyncTriggerProps {
  /** Compact size matching sibling page header controls. */
  readonly size?: 'sm' | 'md';
  /** Optional external modal open state (e.g. from mobile overflow action sheets). */
  readonly modalOpen?: boolean;
  readonly onModalOpenChange?: (open: boolean) => void;
  /** Optional callback after a successful sync. */
  readonly onSynced?: () => void;
}

/**
 * Clean header entry point for two-way LAN sync (progress, stats, routines & exercises)
 * in the Exercise Builder and Statistics views.
 *
 * - On paired mobile devices: 1-tap triggers immediate two-way sync with a toast action to
 *   open full Sync & Pairing settings (and opens the sheet automatically if offline).
 * - On unpaired mobile or Desktop: opens a focused modal hosting `DeviceSyncCard` without
 *   leaving the current workspace.
 */
export function DeviceSyncTrigger({
  size = 'md',
  modalOpen,
  onModalOpenChange,
  onSynced,
}: DeviceSyncTriggerProps) {
  const { t } = useI18n();
  const { webAutosavePaused } = usePractice();
  const caps = getRuntimeCapabilities();
  const isNative = caps.isDesktopApp;
  const isMobileRole = caps.isMobileNativeApp;

  const [internalOpen, setInternalOpen] = useState(false);
  const [status, setStatus] = useState<DeviceSyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);

  const onSyncedRef = useRef(onSynced);
  useEffect(() => {
    onSyncedRef.current = onSynced;
  }, [onSynced]);

  const isOpen = modalOpen ?? internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (onModalOpenChange) {
        onModalOpenChange(next);
      } else {
        setInternalOpen(next);
      }
    },
    [onModalOpenChange],
  );

  const refreshStatus = useCallback(async () => {
    if (!isNative) return;
    const next = await getDeviceSyncStatus().catch(() => null);
    if (next) setStatus(next);
  }, [isNative]);

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    let unsub: (() => void) | null = null;
    let unsubStatus: (() => void) | null = null;
    void getDeviceSyncStatus()
      .then((next) => {
        if (active && next) setStatus(next);
      })
      .catch(() => {});
    void subscribeSyncDataUpdated(() => {
      if (!active) return;
      void refreshStatus();
      onSyncedRef.current?.();
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    void subscribeSyncStatusUpdated(() => {
      if (!active) return;
      void refreshStatus();
    }).then((fn) => {
      if (active) unsubStatus = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
      unsubStatus?.();
    };
  }, [isNative, refreshStatus]);

  const handleClick = useCallback(async () => {
    if (isMobileRole && status?.isPaired) {
      if (webAutosavePaused) {
        showAppToast({
          tone: 'danger',
          message: t('practice.autosavePaused'),
        });
        return;
      }
      setSyncing(true);
      try {
        await Promise.all([
          flushPracticeToDisk(),
          flushTabLibraryToDisk().catch(() => {}),
        ]);
        const result = await syncProgressTwoWay();
        await refreshStatus();
        onSyncedRef.current?.();
        showAppToast({
          tone: 'success',
          message: formatSyncSummary(result.summary, result.pushedSummary, t),
          action: {
            label: t('sync.manageAction'),
            onClick: () => setOpen(true),
          },
        });
      } catch (err) {
        showAppToast({
          tone: 'danger',
          message: err instanceof Error ? err.message : t('sync.offlineHint'),
        });
        setOpen(true);
      } finally {
        setSyncing(false);
      }
      return;
    }
    setOpen(true);
  }, [isMobileRole, refreshStatus, setOpen, status?.isPaired, t, webAutosavePaused]);

  if (!isNative) return null;

  const isPaired = isMobileRole
    ? Boolean(status?.isPaired)
    : (status?.pairedClients.length ?? 0) > 0;
  const isListening = Boolean(status?.serverRunning);
  const dotTone = isPaired ? styles.dotSuccess : isListening ? styles.dotAccent : null;
  const statusSrLabel = isPaired
    ? t('sync.pairedBadge')
    : isListening
      ? t('sync.listeningBadge')
      : null;
  const buttonLabel = syncing
    ? t('sync.syncing')
    : isMobileRole && isPaired
      ? t('sync.quickSyncBtn')
      : t('sync.devicesBtn');

  return (
    <>
      <Button
        variant="secondary"
        size={size}
        disabled={syncing}
        aria-busy={syncing || undefined}
        title={t('sync.modalTitle')}
        className={styles.triggerBtn}
        aria-haspopup={isMobileRole && isPaired ? undefined : 'dialog'}
        onClick={() => void handleClick()}
      >
        <span
          className={`material-symbols-outlined ${syncing ? styles.spinIcon : ''}`}
          aria-hidden="true"
        >
          sync
        </span>
        <span>{buttonLabel}</span>
        {dotTone && <span className={`${styles.statusDot} ${dotTone}`} aria-hidden="true" />}
        {statusSrLabel && <span className="sr-only"> ({statusSrLabel})</span>}
      </Button>

      <ModalDialog
        open={isOpen}
        onClose={() => {
          setOpen(false);
          void refreshStatus();
        }}
        title={t('sync.modalTitle')}
      >
        <Suspense fallback={<p className={styles.loadingText}>{t('sync.syncing')}</p>}>
          <LazyDeviceSyncCard embedded />
        </Suspense>
      </ModalDialog>
    </>
  );
}

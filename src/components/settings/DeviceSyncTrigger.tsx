import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { flushPracticeToDisk } from '../../state/practiceFlush';
import { usePractice } from '../../state/store';
import { flushTabLibraryToDisk } from '../../state/tabLibraryDb';
import {
  formatSyncSummary,
  getDeviceSyncStatus,
  getNormalizedPairedPeers,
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
 * Clean header entry point for peer-to-peer LAN sync (progress, stats, tabs, rigs & routines)
 * in the Tab Library, Routine Builder, and Statistics views.
 *
 * - On any device paired with at least one peer: 1-click triggers immediate two-way sync across
 *   paired peer(s) with a toast action to open full Sync & Pairing settings (and opens the modal
 *   automatically if the peer is offline).
 * - When not paired outbound: opens a focused modal hosting `DeviceSyncCard` without leaving
 *   the current workspace.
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
    const peers = getNormalizedPairedPeers(status);
    if (status?.isPaired || peers.length > 0) {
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
        const targetIds = peers.length > 1 ? peers.map((p) => p.id) : [undefined];
        let lastResult = null;
        let syncedCount = 0;
        let firstError: unknown = null;
        for (const peerId of targetIds) {
          try {
            lastResult = await syncProgressTwoWay(peerId);
            syncedCount += 1;
          } catch (err) {
            firstError ??= err;
          }
        }
        if (syncedCount === 0 && firstError) {
          throw firstError;
        }
        await refreshStatus();
        onSyncedRef.current?.();
        showAppToast({
          tone: 'success',
          message:
            syncedCount === 1 && lastResult
              ? formatSyncSummary(lastResult.summary, lastResult.pushedSummary, t)
              : t('sync.allDevicesSynced', { count: syncedCount }),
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
  }, [refreshStatus, setOpen, status, t, webAutosavePaused]);

  if (!isNative) return null;

  const hasOutboundPeer = Boolean(status?.isPaired) || getNormalizedPairedPeers(status).length > 0;
  const isPaired = hasOutboundPeer || (status?.pairedClients.length ?? 0) > 0;
  const isListening = Boolean(status?.serverRunning);
  const dotTone = isPaired ? styles.dotSuccess : isListening ? styles.dotAccent : null;
  const statusSrLabel = isPaired
    ? t('sync.pairedBadge')
    : isListening
      ? t('sync.listeningBadge')
      : null;
  const buttonLabel = syncing
    ? t('sync.syncing')
    : hasOutboundPeer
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
        aria-haspopup={hasOutboundPeer ? undefined : 'dialog'}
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

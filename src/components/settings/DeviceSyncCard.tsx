import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { formatStorageBytes } from '../../state/desktopStorage';
import { flushPracticeToDisk } from '../../state/practiceFlush';
import { usePractice } from '../../state/store';
import { flushTabLibraryToDisk } from '../../state/tabLibraryDb';
import { generateQrMatrix } from '../../sync/qrCodeSvg';
import type { ParsedPairingQr } from '../../sync/pairingQr';
import {
  collectRoutineSongIds,
  computeLocalSyncSnapshot,
  deleteSyncedSong,
  downloadRemoteRig,
  downloadRemoteSong,
  forgetPairedClients,
  formatSyncSummary,
  getDeviceSyncStatus,
  listRemoteRigs,
  listRemoteSongs,
  pairWithDesktop,
  setSyncInstrumentPreferences,
  startDevicePairingServer,
  stopDevicePairingServer,
  subscribeSongSyncProgress,
  subscribeSyncDataUpdated,
  subscribeSyncStatusUpdated,
  syncProgressTwoWay,
  unpairDesktop,
  type DeviceSyncStatus,
  type RemoteRigSummary,
  type RemoteSongSummary,
  type SongSyncProgressEvent,
  type SyncMergeSummary,
} from '../../sync/syncApi';
import { mirrorAllIndexedDbRigAssetsToDisk } from '../../sync/rigAssetSync';
import {
  listMobileRecordings,
  revealDesktopRecording,
  subscribeDesktopRecordingsUpdated,
} from '../../recordings/mobileRecordingApi';
import {
  formatRecordingSize,
  formatTakeDuration,
  getCaptureModeLabelKey,
} from '../../recordings/mobileRecordingMath';
import type { RecordingTake } from '../../recordings/mobileRecordingTypes';
import type { TrackJobRecord } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Badge, Button, Card, ModalDialog, ProgressBar, Switch } from '../ui/Primitives';
import { QrPairScannerSheet } from './QrPairScannerSheet';
import { RemoteRigsSection } from './RemoteRigsSection';
import styles from './DeviceSyncCard.module.css';

interface DeviceSyncCardProps {
  /** Optional callback invoked after songs finish downloading (used by Mobile Songs Studio). */
  readonly onSongsSynced?: (downloadedJob?: TrackJobRecord) => void;
  /** Shows the pairing/client flow even in browser preview for mobile testing & inspection. */
  readonly forceMobileClientPreview?: boolean;
  /** Strips outer card border and duplicate title when rendered inside a bottom sheet. */
  readonly embedded?: boolean;
}

function QrCodeGraphic({ value, label }: { value: string; label: string }) {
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

function formatLastSync(iso: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function DeviceSyncCard({
  onSongsSynced,
  forceMobileClientPreview = false,
  embedded = false,
}: DeviceSyncCardProps) {
  const { t } = useI18n();
  const { data, webAutosavePaused } = usePractice();
  const caps = getRuntimeCapabilities();
  const instrumentSyncId = useId();
  const isNative = caps.isDesktopApp;
  const isMobileRole = caps.isMobileNativeApp || forceMobileClientPreview;

  const [status, setStatus] = useState<DeviceSyncStatus | null>(null);
  const [hostInput, setHostInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const visibleError = !webAutosavePaused && error === t('practice.autosavePaused') ? null : error;
  const [remoteSongs, setRemoteSongs] = useState<RemoteSongSummary[]>([]);
  const [remoteRigs, setRemoteRigs] = useState<RemoteRigSummary[]>([]);
  const [pendingDeleteSong, setPendingDeleteSong] = useState<RemoteSongSummary | null>(null);
  const [syncedRecordings, setSyncedRecordings] = useState<RecordingTake[]>([]);
  const [songProgress, setSongProgress] = useState<SongSyncProgressEvent | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<{
    readonly summary: SyncMergeSummary;
    readonly pushedSummary?: SyncMergeSummary;
    readonly syncedAtIso: string;
  } | null>(null);

  const localSnapshot = useMemo(() => computeLocalSyncSnapshot(data), [data]);
  const routineSongIds = useMemo(
    () => collectRoutineSongIds(data.customWorkouts),
    [data.customWorkouts],
  );

  const refreshStatus = useCallback(async () => {
    if (!isNative) return;
    try {
      const next = await getDeviceSyncStatus();
      setStatus(next);
      if (next?.isPaired) {
        const [songs, rigs] = await Promise.all([
          listRemoteSongs().catch(() => []),
          listRemoteRigs().catch(() => []),
        ]);
        setRemoteSongs(Array.isArray(songs) ? songs : []);
        setRemoteRigs(Array.isArray(rigs) ? rigs : []);
      } else {
        setRemoteSongs([]);
        setRemoteRigs([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [isNative]);

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    void getDeviceSyncStatus()
      .then(async (next) => {
        if (!active) return;
        setStatus(next);
        if (next?.isPaired) {
          const [songs, rigs] = await Promise.all([
            listRemoteSongs().catch(() => []),
            listRemoteRigs().catch(() => []),
          ]);
          if (active) {
            setRemoteSongs(Array.isArray(songs) ? songs : []);
            setRemoteRigs(Array.isArray(rigs) ? rigs : []);
          }
        } else {
          setRemoteSongs([]);
          setRemoteRigs([]);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isNative]);

  useEffect(() => {
    if (!isNative || isMobileRole) return;
    let active = true;
    const loadDesktopTakes = () => {
      void listMobileRecordings()
        .then((list) => {
          if (active) setSyncedRecordings(Array.isArray(list) ? list : []);
        })
        .catch(() => {});
    };
    loadDesktopTakes();
    let unsub: (() => void) | null = null;
    void subscribeDesktopRecordingsUpdated(loadDesktopTakes).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [isNative, isMobileRole]);

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    let unsubSong: (() => void) | null = null;
    let unsubData: (() => void) | null = null;
    let unsubStatus: (() => void) | null = null;
    void subscribeSongSyncProgress((ev) => {
      if (active) setSongProgress(ev);
    }).then((fn) => {
      if (active) unsubSong = fn;
      else fn();
    });
    void subscribeSyncDataUpdated((summary) => {
      if (!active) return;
      setLastSyncResult({ summary, syncedAtIso: new Date().toISOString() });
      void refreshStatus();
    }).then((fn) => {
      if (active) unsubData = fn;
      else fn();
    });
    void subscribeSyncStatusUpdated((detail) => {
      if (!active) return;
      if (detail.event === 'paired') {
        showAppToast({
          tone: 'success',
          message: detail.clientName ? t('sync.paired', { name: detail.clientName }) : t('sync.pairedBadge'),
        });
      }
      void refreshStatus();
    }).then((fn) => {
      if (active) unsubStatus = fn;
      else fn();
    });
    return () => {
      active = false;
      unsubSong?.();
      unsubData?.();
      unsubStatus?.();
    };
  }, [isNative, refreshStatus, t]);

  const handleStartHost = async () => {
    if (webAutosavePaused) {
      setError(t('practice.autosavePaused'));
      return;
    }
    setBusyAction('host');
    setError(null);
    try {
      // Flush latest practice (stats, routines & exercises, rigs) and tab library to disk before serving.
      await Promise.all([
        flushPracticeToDisk().catch(() => {}),
        flushTabLibraryToDisk().catch(() => {}),
        mirrorAllIndexedDbRigAssetsToDisk().catch(() => 0),
      ]);
      const next = await startDevicePairingServer();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopHost = async () => {
    setBusyAction('host');
    setError(null);
    try {
      const next = await stopDevicePairingServer();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleForgetPairedClients = async () => {
    setBusyAction('unpair');
    setError(null);
    try {
      const next = await forgetPairedClients();
      setStatus(next);
      showAppToast({ tone: 'info', message: t('sync.devicesUnpaired') });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePair = async (overrideHost?: string, overridePin?: string) => {
    const targetHost = (overrideHost ?? hostInput).trim();
    const targetPin = (overridePin ?? pinInput).trim();
    if (!targetHost) return;
    if (!isNative) {
      setError(t('sync.nativeOnly'));
      return;
    }
    setBusyAction('pair');
    setError(null);
    try {
      const next = await pairWithDesktop(targetHost, targetPin);
      setStatus(next);
      setPinInput('');
      showAppToast({
        tone: 'success',
        message: t('sync.paired', { name: next.pairedDeviceName ?? t('common.desktop') }),
      });
      const [songs, rigs] = await Promise.all([
        listRemoteSongs().catch(() => []),
        listRemoteRigs().catch(() => []),
      ]);
      setRemoteSongs(Array.isArray(songs) ? songs : []);
      setRemoteRigs(Array.isArray(rigs) ? rigs : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleQrScanned = (parsed: ParsedPairingQr) => {
    setScannerOpen(false);
    setHostInput(parsed.hostPort);
    setPinInput(parsed.pin);
    void handlePair(parsed.hostPort, parsed.pin);
  };

  const handleUnpair = async () => {
    setBusyAction('unpair');
    setError(null);
    try {
      const next = await unpairDesktop();
      setStatus(next);
      setRemoteSongs([]);
      setRemoteRigs([]);
      showAppToast({ tone: 'info', message: t('sync.unpaired') });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstrumentSync = async (enabled: boolean) => {
    setBusyAction('instrument');
    setError(null);
    try {
      setStatus(await setSyncInstrumentPreferences(enabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTwoWaySync = async () => {
    if (webAutosavePaused) {
      setError(t('practice.autosavePaused'));
      return;
    }
    setBusyAction('sync');
    setError(null);
    try {
      // Flush latest in-memory statistics, routines & exercises, and tab library to disk before merging.
      await Promise.all([
        flushPracticeToDisk(),
        flushTabLibraryToDisk().catch(() => {}),
      ]);
      const result = await syncProgressTwoWay();
      setLastSyncResult({
        summary: result.summary,
        pushedSummary: result.pushedSummary,
        syncedAtIso: result.syncedAtIso,
      });
      await refreshStatus();
      showAppToast({
        tone: 'success',
        message: formatSyncSummary(result.summary, result.pushedSummary, t),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSong = async (song: RemoteSongSummary) => {
    setBusyAction(`song:${song.id}`);
    setError(null);
    try {
      const downloaded = await downloadRemoteSong(song.id);
      setSongProgress(null);
      await refreshStatus();
      onSongsSynced?.(downloaded);
      showAppToast({ tone: 'success', message: t('sync.songAvailable', { name: song.title }) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSongProgress(null);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveSyncedSong = async (song: RemoteSongSummary) => {
    setBusyAction(`remove:${song.id}`);
    setError(null);
    try {
      await deleteSyncedSong(song.id);
      await refreshStatus();
      onSongsSynced?.();
      showAppToast({ tone: 'info', message: t('sync.songRemoved', { name: song.title }) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRemoveSyncedSong = async () => {
    if (!pendingDeleteSong) return;
    const target = pendingDeleteSong;
    setPendingDeleteSong(null);
    await handleRemoveSyncedSong(target);
  };

  const handleSyncAllSongs = async () => {
    const unsynced = remoteSongs.filter((s) => !s.syncedLocally);
    if (unsynced.length === 0) {
      showAppToast({ tone: 'info', message: t('sync.allSongsSynced') });
      return;
    }
    setBusyAction('songs-all');
    setError(null);
    try {
      for (const song of unsynced) {
        const downloaded = await downloadRemoteSong(song.id);
        onSongsSynced?.(downloaded);
      }
      setSongProgress(null);
      await refreshStatus();
      showAppToast({
        tone: 'success',
        message: t('sync.songsSynced', { count: unsynced.length }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSongProgress(null);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadRig = async (rig: RemoteRigSummary) => {
    setBusyAction(`rig:${rig.id}`);
    setError(null);
    try {
      await downloadRemoteRig(rig.id);
      await refreshStatus();
      showAppToast({ tone: 'success', message: t('sync.rigAvailable', { name: rig.name }) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncAllRigs = async () => {
    const unsynced = remoteRigs.filter((r) => !r.syncedLocally);
    if (unsynced.length === 0) {
      showAppToast({ tone: 'info', message: t('sync.allRigsSynced') });
      return;
    }
    setBusyAction('rigs-all');
    setError(null);
    try {
      for (const rig of unsynced) {
        await downloadRemoteRig(rig.id);
      }
      await refreshStatus();
      showAppToast({
        tone: 'success',
        message: t('sync.rigsSynced', { count: unsynced.length }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const lastSyncLabel = formatLastSync(lastSyncResult?.syncedAtIso ?? status?.lastSyncIso ?? null);
  const unsyncedCount = remoteSongs.filter((s) => !s.syncedLocally).length;
  const routineUnsyncedCount = remoteSongs.filter(
    (s) => !s.syncedLocally && routineSongIds.has(s.id),
  ).length;

  const scopeOverview = (
    <dl className={styles.scopeGrid} aria-label={t('sync.scopeLabel')}>
      <div className={styles.scopeItem}>
        <dt className={styles.scopeLabel}>{t('sync.scopeRoutines')}</dt>
        <dd className={`${styles.scopeValue} mono-tabular`}>
          {localSnapshot.routineCount}{' '}
          {localSnapshot.routineCount === 1 ? t('sync.scopeRoutineOne') : t('sync.scopeRoutineMany')}
          {' · '}
          {localSnapshot.routineExerciseCount}{' '}
          {localSnapshot.routineExerciseCount === 1 ? t('common.exercise') : t('common.exercises')}
        </dd>
      </div>
      <div className={styles.scopeItem}>
        <dt className={styles.scopeLabel}>{t('sync.scopeStats')}</dt>
        <dd className={`${styles.scopeValue} mono-tabular`}>
          {localSnapshot.statsCount} {t('sync.scopeLogged')}
        </dd>
      </div>
      <div className={styles.scopeItem}>
        <dt className={styles.scopeLabel}>{t('sync.scopeProgress')}</dt>
        <dd className={`${styles.scopeValue} mono-tabular`}>
          {localSnapshot.bpmRecordCount} BPM · {localSnapshot.graduatedStageCount}{' '}
          {t('sync.scopeStages')}
        </dd>
      </div>
    </dl>
  );

  const lastSyncBanner = lastSyncResult ? (
    <div className={styles.syncResultBanner} role="status" aria-live="polite">
      <span className="material-symbols-outlined" aria-hidden="true">
        check_circle
      </span>
      <span className={styles.syncResultText}>
        {lastSyncLabel ? `${lastSyncLabel} · ` : ''}
        {formatSyncSummary(lastSyncResult.summary, lastSyncResult.pushedSummary, t)}
      </span>
    </div>
  ) : null;

  const pairedClients = Array.isArray(status?.pairedClients) ? status.pairedClients : [];
  const hasPairedPhones = !isMobileRole && pairedClients.length > 0;
  const isHostOrClientPaired = isMobileRole ? Boolean(status?.isPaired) : hasPairedPhones;

  const statusBadge = isHostOrClientPaired ? (
    <Badge tone="success">{t('sync.pairedBadge')}</Badge>
  ) : status?.serverRunning ? (
    <Badge tone="accent">{t('sync.listeningBadge')}</Badge>
  ) : (
    <Badge tone="neutral">{t('sync.localWifiBadge')}</Badge>
  );

  const Subheading = embedded ? 'h3' : 'h4';
  const cardContent = (
    <>
      <div className={styles.header}>
        <div className={styles.headerCopy}>
          {!embedded && <h3 className={styles.title}>{t('sync.title')}</h3>}
          <p className={styles.subtitle}>
            {isMobileRole ? t('sync.mobileSubtitle') : t('sync.desktopSubtitle')}
          </p>
        </div>
        {statusBadge}
      </div>

      {scopeOverview}
      {lastSyncBanner}

      {isNative && status && (
        <div>
          <div className={styles.songsHeader}>
            <Subheading className={styles.songsTitle} id={instrumentSyncId}>
              {t('sync.instrumentPreferences')}
            </Subheading>
            <Switch
              checked={status.syncInstrumentPreferences ?? false}
              disabled={busyAction !== null}
              ariaLabelledBy={instrumentSyncId}
              ariaDescribedBy={`${instrumentSyncId}-help`}
              onChange={handleInstrumentSync}
            />
          </div>
          <p className={styles.subtitle} id={`${instrumentSyncId}-help`}>
            {t('sync.instrumentPreferencesHelp')}
          </p>
        </div>
      )}

      {/* Desktop Host Mode: Allow iPhone / Android to pair and sync two-way */}
      {!isMobileRole && isNative && (
        <>
          {hasPairedPhones && (
            <div className={styles.pairedBanner}>
              <div className={styles.pairedMeta}>
                <span className={styles.pairedName}>
                  {pairedClients.join(', ')}
                </span>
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
                onClick={() => void handleForgetPairedClients()}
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
                  onClick={() => void handleStartHost()}
                >
                  {t('sync.newPin')}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  icon="stop_circle"
                  disabled={busyAction !== null}
                  onClick={() => void handleStopHost()}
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
                onClick={() => void handleStartHost()}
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
                </div>
                <div className={styles.addrRow}>
                  <span className={styles.pinLabel}>{t('sync.addressLabel')}</span>
                  <code className={styles.addrCode}>{status.serverHost}</code>
                </div>
              </div>
            </div>
          )}

          {syncedRecordings.length > 0 && (
            <div className={styles.songsSection}>
              <div className={styles.songsHeader}>
                <Subheading className={styles.songsTitle}>
                  {t('sync.syncedRecordings')} ({syncedRecordings.length})
                </Subheading>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="folder_open"
                  onClick={() => void revealDesktopRecording()}
                >
                  {t('settings.storage.open')}
                </Button>
              </div>
              <div className={styles.songList}>
                {syncedRecordings.slice(0, 8).map((take) => (
                  <div key={take.id} className={styles.songRow}>
                    <div className={styles.songInfo}>
                      <span className={styles.songTitleRow}>
                        <span className={styles.songTitle}>{take.title}</span>
                        <Badge tone="neutral">{t(getCaptureModeLabelKey(take.captureMode))}</Badge>
                      </span>
                      <span className={styles.songMeta}>
                        {take.source === 'song_take'
                          ? (take.songTitle ?? t('sync.songTake'))
                          : (take.rigName ?? t('sync.rigJam'))}{' '}
                        · {formatTakeDuration(take.durationSec)} ·{' '}
                        {formatRecordingSize(take.totalBytes)}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="folder_open"
                      onClick={() => void revealDesktopRecording(take.id)}
                    >
                      {t('sync.reveal')}<span className="sr-only"> {take.title}</span>
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Mobile Client Mode: Pair with Computer + Two-Way Progress/Stats Sync + Download Songs */}
      {isMobileRole && (
        <>
          {status?.isPaired ? (
            <>
              <div className={styles.pairedBanner}>
                <div className={styles.pairedMeta}>
                  <span className={styles.pairedName}>
                    {status.pairedDeviceName ?? t('common.desktop')}
                  </span>
                  <span className={styles.pairedSub}>
                    {status.pairedHost}
                    {lastSyncLabel ? ` · ${t('sync.lastSync', { time: lastSyncLabel })}` : ''}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="link_off"
                  disabled={busyAction !== null}
                  onClick={() => void handleUnpair()}
                >
                  {t('sync.unpair')}
                </Button>
              </div>

              <div className={styles.actionsRow}>
                <Button
                  variant="primary"
                  size="md"
                  icon="sync"
                  disabled={busyAction !== null}
                  onClick={() => void handleTwoWaySync()}
                >
                  {busyAction === 'sync' ? t('sync.syncing') : t('sync.syncNow')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  icon="refresh"
                  disabled={busyAction !== null}
                  onClick={() => void refreshStatus()}
                >
                  {t('settings.refresh')}
                </Button>
              </div>

              <div className={styles.songsSection}>
                <div className={styles.songsHeader}>
                  <Subheading className={styles.songsTitle}>
                    {t('sync.computerSongs')} ({remoteSongs.length})
                  </Subheading>
                  {unsyncedCount > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="download"
                      disabled={busyAction !== null}
                      onClick={() => void handleSyncAllSongs()}
                    >
                      {t('sync.syncAllSongs')} ({unsyncedCount})
                    </Button>
                  )}
                </div>

                {songProgress && (
                  <div className={styles.field}>
                    <span className={styles.songMeta}>
                      {songProgress.songTitle}: {songProgress.currentFile} (
                      {songProgress.completedFiles}/{songProgress.totalFiles})
                    </span>
                    <ProgressBar
                      percent={Math.round(
                        (songProgress.completedFiles / Math.max(1, songProgress.totalFiles)) * 100,
                      )}
                      label={t('settings.models.download', { name: songProgress.songTitle })}
                    />
                  </div>
                )}

                {remoteSongs.length === 0 ? (
                  <p className={styles.subtitle}>{t('sync.noComputerSongs')}</p>
                ) : (
                  <div className={styles.songList}>
                    {remoteSongs.map((song) => {
                      const inRoutine = routineSongIds.has(song.id);
                      return (
                        <div key={song.id} className={styles.songRow}>
                          <div className={styles.songInfo}>
                            <span className={styles.songTitleRow}>
                              <span className={styles.songTitle}>{song.title}</span>
                              {inRoutine && <Badge tone="accent">{t('sync.inRoutineBadge')}</Badge>}
                            </span>
                            <span className={styles.songMeta}>
                              {song.artist ? `${song.artist} · ` : ''}
                              {t('sync.stems', { count: song.stemCount })} · {formatStorageBytes(song.totalBytes)}
                            </span>
                          </div>
                          {song.syncedLocally ? (
                            <div className={styles.songSyncedActions}>
                              <Badge tone="success">{t('sync.syncedBadge')}</Badge>
                              <Button
                                variant="ghost"
                                size="sm"
                                icon="delete_outline"
                                disabled={busyAction !== null}
                                aria-label={t('sync.removeSong', { name: song.title })}
                                onClick={() => setPendingDeleteSong(song)}
                              />
                            </div>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon="download"
                              disabled={busyAction !== null}
                              onClick={() => void handleDownloadSong(song)}
                            >
                              {t('sync.downloadSong')}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {routineUnsyncedCount > 0 && (
                  <p className={styles.subtitle}>
                    {t('sync.routineSongsHint', { count: routineUnsyncedCount })}
                  </p>
                )}
              </div>

              <RemoteRigsSection
                headingTag={Subheading}
                remoteRigs={remoteRigs}
                busyAction={busyAction}
                onDownloadRig={(rig) => void handleDownloadRig(rig)}
                onSyncAllRigs={() => void handleSyncAllRigs()}
              />
            </>
          ) : (
            <div className={styles.pairFlow}>
              <div className={styles.qrHero}>
                <Button
                  variant="primary"
                  size="md"
                  icon="qr_code_scanner"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setError(null);
                    setScannerOpen(true);
                  }}
                >
                  {busyAction === 'pair' ? t('sync.pairing') : t('sync.scan')}
                </Button>
                <p className={styles.qrHeroHint}>
                  {t('sync.scanHint', { action: t('sync.startPairing') })}
                </p>
              </div>

              <MobileDisclosure label={t('sync.enterManually')} icon="keyboard">
                <div className={styles.manualForm}>
                  <div className={styles.formGrid}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>{t('sync.addressLabel')}</span>
                      <input
                        type="text"
                        inputMode="url"
                        autoCapitalize="off"
                        autoCorrect="off"
                        placeholder="192.168.1.42:51234"
                        value={hostInput}
                        onChange={(e) => setHostInput(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>{t('sync.pinLabel')}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        placeholder="482 917"
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className={styles.actionsRow}>
                    <Button
                      variant="secondary"
                      size="md"
                      icon="phonelink_ring"
                      disabled={busyAction !== null || !hostInput.trim()}
                      onClick={() => void handlePair()}
                    >
                      {busyAction === 'pair' ? t('sync.pairing') : t('sync.pairButton')}
                    </Button>
                  </div>
                </div>
              </MobileDisclosure>

              <QrPairScannerSheet
                open={scannerOpen}
                onScanned={handleQrScanned}
                onClose={() => setScannerOpen(false)}
              />
            </div>
          )}
        </>
      )}

      {visibleError && (
        <p className={styles.errorText} role="alert">
          {visibleError}
        </p>
      )}

      <ModalDialog
        open={Boolean(pendingDeleteSong)}
        title={t('songs.removePhone')}
        onClose={() => setPendingDeleteSong(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setPendingDeleteSong(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={busyAction !== null}
              onClick={() => void handleConfirmRemoveSyncedSong()}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          {t('songs.removeLocal', { title: pendingDeleteSong?.title ?? '' })}
        </p>
      </ModalDialog>
    </>
  );

  if (embedded) {
    return <div className={styles.embeddedWrap}>{cardContent}</div>;
  }

  return <Card className={styles.card}>{cardContent}</Card>;
}

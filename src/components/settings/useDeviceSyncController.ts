import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  listMobileRecordings,
  subscribeDesktopRecordingsUpdated,
} from '../../recordings/mobileRecordingApi';
import type { RecordingTake } from '../../recordings/mobileRecordingTypes';
import { flushPracticeToDisk } from '../../state/practiceFlush';
import { flushTabLibraryToDisk } from '../../state/tabLibraryDb';
import type { ParsedPairingQr } from '../../sync/pairingQr';
import { mirrorAllIndexedDbRigAssetsToDisk } from '../../sync/rigAssetSync';
import {
  deleteSyncedSong,
  discoverLanPeers,
  downloadRemoteRig,
  downloadRemoteSong,
  forgetPairedClients,
  formatSyncSummary,
  getDeviceSyncStatus,
  getNormalizedPairedPeers,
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
  type DiscoveredLanPeer,
  type RemoteRigSummary,
  type RemoteSongSummary,
  type SongSyncProgressEvent,
  type SyncMergeSummary,
} from '../../sync/syncApi';
import type { TrackJobRecord } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';

interface LastSyncResult {
  readonly summary: SyncMergeSummary;
  readonly pushedSummary?: SyncMergeSummary;
  readonly syncedAtIso: string;
}

interface UseDeviceSyncControllerOptions {
  readonly isNative: boolean;
  readonly isMobileRole: boolean;
  readonly webAutosavePaused: boolean;
  readonly onSongsSynced?: (downloadedJob?: TrackJobRecord) => void;
}

/**
 * Coordinates P2P LAN device sync state, multi-peer selection, local Wi-Fi discovery,
 * two-way progress/tab/rig syncing, and host pairing controls.
 */
export function useDeviceSyncController({
  isNative,
  isMobileRole,
  webAutosavePaused,
  onSongsSynced,
}: UseDeviceSyncControllerOptions) {
  const { t } = useI18n();
  const [status, setStatus] = useState<DeviceSyncStatus | null>(null);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [hostInput, setHostInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [discoveredPeers, setDiscoveredPeers] = useState<DiscoveredLanPeer[]>([]);
  const [hasScannedNetwork, setHasScannedNetwork] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remoteSongs, setRemoteSongs] = useState<RemoteSongSummary[]>([]);
  const [remoteRigs, setRemoteRigs] = useState<RemoteRigSummary[]>([]);
  const [pendingDeleteSong, setPendingDeleteSong] = useState<RemoteSongSummary | null>(null);
  const [syncedRecordings, setSyncedRecordings] = useState<RecordingTake[]>([]);
  const [songProgress, setSongProgress] = useState<SongSyncProgressEvent | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<LastSyncResult | null>(null);

  const pairedPeers = useMemo(() => getNormalizedPairedPeers(status), [status]);
  const activePeerId = useMemo(() => {
    if (pairedPeers.length === 0) return null;
    if (selectedPeerId && pairedPeers.some((p) => p.id === selectedPeerId)) return selectedPeerId;
    return pairedPeers[0]!.id;
  }, [pairedPeers, selectedPeerId]);

  const loadPeerCatalog = useCallback(async (peerId: string | null) => {
    if (!peerId) {
      setRemoteSongs([]);
      setRemoteRigs([]);
      return;
    }
    const [songs, rigs] = await Promise.all([
      listRemoteSongs(peerId).catch(() => []),
      listRemoteRigs(peerId).catch(() => []),
    ]);
    setRemoteSongs(Array.isArray(songs) ? songs : []);
    setRemoteRigs(Array.isArray(rigs) ? rigs : []);
  }, []);

  const refreshStatus = useCallback(
    async (preferredPeerId?: string | null) => {
      if (!isNative) return;
      try {
        const next = await getDeviceSyncStatus();
        setStatus(next);
        const peers = getNormalizedPairedPeers(next);
        const targetId =
          preferredPeerId && peers.some((p) => p.id === preferredPeerId)
            ? preferredPeerId
            : activePeerId && peers.some((p) => p.id === activePeerId)
              ? activePeerId
              : (peers[0]?.id ?? null);
        setSelectedPeerId(targetId);
        await loadPeerCatalog(targetId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [activePeerId, isNative, loadPeerCatalog],
  );

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    void getDeviceSyncStatus()
      .then(async (next) => {
        if (!active) return;
        setStatus(next);
        const initialPeerId = getNormalizedPairedPeers(next)[0]?.id ?? null;
        setSelectedPeerId(initialPeerId);
        if (!initialPeerId) {
          setRemoteSongs([]);
          setRemoteRigs([]);
          return;
        }
        const [songs, rigs] = await Promise.all([
          listRemoteSongs(initialPeerId).catch(() => []),
          listRemoteRigs(initialPeerId).catch(() => []),
        ]);
        if (active) {
          setRemoteSongs(Array.isArray(songs) ? songs : []);
          setRemoteRigs(Array.isArray(rigs) ? rigs : []);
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
          message: detail.clientName
            ? t('sync.paired', { name: detail.clientName })
            : t('sync.pairedBadge'),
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

  const runAction = async (actionKey: string, task: () => Promise<void>) => {
    setBusyAction(actionKey);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectPeer = (peerId: string) =>
    runAction('refresh', async () => {
      setSelectedPeerId(peerId);
      await loadPeerCatalog(peerId);
    });

  const handleDiscoverPeers = () => {
    if (!isNative) {
      setError(t('sync.nativeOnly'));
      return Promise.resolve();
    }
    return runAction('discover', async () => {
      const peers = await discoverLanPeers();
      setDiscoveredPeers(Array.isArray(peers) ? peers : []);
      setHasScannedNetwork(true);
    });
  };

  const handleStartHost = () => {
    if (webAutosavePaused) {
      setError(t('practice.autosavePaused'));
      return Promise.resolve();
    }
    return runAction('host', async () => {
      await Promise.all([
        flushPracticeToDisk().catch(() => {}),
        flushTabLibraryToDisk().catch(() => {}),
        mirrorAllIndexedDbRigAssetsToDisk().catch(() => 0),
      ]);
      setStatus(await startDevicePairingServer());
    });
  };

  const handleStopHost = () =>
    runAction('host', async () => {
      setStatus(await stopDevicePairingServer());
    });

  const handleForgetPairedClients = () =>
    runAction('unpair', async () => {
      setStatus(await forgetPairedClients());
      showAppToast({ tone: 'info', message: t('sync.devicesUnpaired') });
    });

  const handlePair = (overrideHost?: string, overridePin?: string) => {
    const targetHost = (overrideHost ?? hostInput).trim();
    const targetPin = (overridePin ?? pinInput).trim();
    if (!targetHost) return Promise.resolve();
    if (!isNative) {
      setError(t('sync.nativeOnly'));
      return Promise.resolve();
    }
    return runAction('pair', async () => {
      const next = await pairWithDesktop(targetHost, targetPin);
      setStatus(next);
      setHostInput('');
      setPinInput('');
      const nextPeers = getNormalizedPairedPeers(next);
      const newestPeer = nextPeers[nextPeers.length - 1] ?? null;
      const targetPeerId = newestPeer?.id ?? null;
      setSelectedPeerId(targetPeerId);
      showAppToast({
        tone: 'success',
        message: t('sync.paired', {
          name: newestPeer?.deviceName ?? next.pairedDeviceName ?? t('common.desktop'),
        }),
      });
      await loadPeerCatalog(targetPeerId);
    });
  };

  const handleQrScanned = (parsed: ParsedPairingQr) => {
    setScannerOpen(false);
    setHostInput(parsed.hostPort);
    setPinInput(parsed.pin);
    void handlePair(parsed.hostPort, parsed.pin);
  };

  const handleUnpairPeer = (peerId: string) =>
    runAction('unpair', async () => {
      const next = await unpairDesktop(peerId);
      setStatus(next);
      const nextActive = getNormalizedPairedPeers(next)[0]?.id ?? null;
      setSelectedPeerId(nextActive);
      await loadPeerCatalog(nextActive);
      showAppToast({ tone: 'info', message: t('sync.unpaired') });
    });

  const handleInstrumentSync = (enabled: boolean) =>
    runAction('instrument', async () => {
      setStatus(await setSyncInstrumentPreferences(enabled));
    });

  const handleTwoWaySync = (peerId?: string) => {
    if (webAutosavePaused) {
      setError(t('practice.autosavePaused'));
      return Promise.resolve();
    }
    const targetId = peerId ?? activePeerId ?? undefined;
    return runAction(targetId ? `sync:${targetId}` : 'sync', async () => {
      await Promise.all([flushPracticeToDisk(), flushTabLibraryToDisk().catch(() => {})]);
      const result = await syncProgressTwoWay(targetId);
      setLastSyncResult({
        summary: result.summary,
        pushedSummary: result.pushedSummary,
        syncedAtIso: result.syncedAtIso,
      });
      await refreshStatus(targetId);
      showAppToast({
        tone: 'success',
        message: formatSyncSummary(result.summary, result.pushedSummary, t),
      });
    });
  };

  const handleSyncAllPeers = () => {
    if (webAutosavePaused) {
      setError(t('practice.autosavePaused'));
      return Promise.resolve();
    }
    if (pairedPeers.length === 0) return Promise.resolve();
    return runAction('sync-all', async () => {
      await Promise.all([flushPracticeToDisk(), flushTabLibraryToDisk().catch(() => {})]);
      let syncedCount = 0;
      const failures: string[] = [];
      let latestResult: LastSyncResult | null = null;
      for (const peer of pairedPeers) {
        try {
          const result = await syncProgressTwoWay(peer.id);
          syncedCount += 1;
          latestResult = {
            summary: result.summary,
            pushedSummary: result.pushedSummary,
            syncedAtIso: result.syncedAtIso,
          };
        } catch (err) {
          failures.push(`${peer.deviceName}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (latestResult) setLastSyncResult(latestResult);
      await refreshStatus(activePeerId);
      if (syncedCount > 0) {
        showAppToast({
          tone: 'success',
          message:
            syncedCount === 1 && latestResult
              ? formatSyncSummary(latestResult.summary, latestResult.pushedSummary, t)
              : t('sync.allDevicesSynced', { count: syncedCount }),
        });
      }
      if (failures.length > 0) setError(failures.join(' · '));
    });
  };

  const handleDownloadSong = (song: RemoteSongSummary) =>
    runAction(`song:${song.id}`, async () => {
      try {
        const downloaded = await downloadRemoteSong(song.id, activePeerId ?? undefined);
        await refreshStatus(activePeerId);
        onSongsSynced?.(downloaded);
        showAppToast({ tone: 'success', message: t('sync.songAvailable', { name: song.title }) });
      } finally {
        setSongProgress(null);
      }
    });

  const handleConfirmRemoveSyncedSong = () => {
    if (!pendingDeleteSong) return Promise.resolve();
    const target = pendingDeleteSong;
    setPendingDeleteSong(null);
    return runAction(`remove:${target.id}`, async () => {
      await deleteSyncedSong(target.id);
      await refreshStatus(activePeerId);
      onSongsSynced?.();
      showAppToast({ tone: 'info', message: t('sync.songRemoved', { name: target.title }) });
    });
  };

  const handleSyncAllSongs = () => {
    const unsynced = remoteSongs.filter((s) => !s.syncedLocally);
    if (unsynced.length === 0) {
      showAppToast({ tone: 'info', message: t('sync.allSongsSynced') });
      return Promise.resolve();
    }
    return runAction('songs-all', async () => {
      try {
        for (const song of unsynced) {
          const downloaded = await downloadRemoteSong(song.id, activePeerId ?? undefined);
          onSongsSynced?.(downloaded);
        }
        await refreshStatus(activePeerId);
        showAppToast({ tone: 'success', message: t('sync.songsSynced', { count: unsynced.length }) });
      } finally {
        setSongProgress(null);
      }
    });
  };

  const handleDownloadRig = (rig: RemoteRigSummary) =>
    runAction(`rig:${rig.id}`, async () => {
      await downloadRemoteRig(rig.id, activePeerId ?? undefined);
      await refreshStatus(activePeerId);
      showAppToast({ tone: 'success', message: t('sync.rigAvailable', { name: rig.name }) });
    });

  const handleSyncAllRigs = () => {
    const unsynced = remoteRigs.filter((r) => !r.syncedLocally);
    if (unsynced.length === 0) {
      showAppToast({ tone: 'info', message: t('sync.allRigsSynced') });
      return Promise.resolve();
    }
    return runAction('rigs-all', async () => {
      for (const rig of unsynced) {
        await downloadRemoteRig(rig.id, activePeerId ?? undefined);
      }
      await refreshStatus(activePeerId);
      showAppToast({ tone: 'success', message: t('sync.rigsSynced', { count: unsynced.length }) });
    });
  };

  return {
    status,
    pairedPeers,
    activePeerId,
    hostInput,
    setHostInput,
    pinInput,
    setPinInput,
    scannerOpen,
    setScannerOpen,
    discoveredPeers,
    hasScannedNetwork,
    busyAction,
    error,
    setError,
    remoteSongs,
    remoteRigs,
    pendingDeleteSong,
    setPendingDeleteSong,
    syncedRecordings,
    songProgress,
    lastSyncResult,
    refreshStatus,
    handleSelectPeer,
    handleDiscoverPeers,
    handleStartHost,
    handleStopHost,
    handleForgetPairedClients,
    handlePair,
    handleQrScanned,
    handleUnpairPeer,
    handleInstrumentSync,
    handleTwoWaySync,
    handleSyncAllPeers,
    handleDownloadSong,
    handleConfirmRemoveSyncedSong,
    handleSyncAllSongs,
    handleDownloadRig,
    handleSyncAllRigs,
  };
}

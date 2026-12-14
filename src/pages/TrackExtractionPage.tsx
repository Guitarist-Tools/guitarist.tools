import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveSongRig } from '../audio/liveSongRigController';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { useI18n } from '../i18n/useI18n';
import { revealDesktopDataDir } from '../state/desktopStorage';
import { usePractice } from '../state/store';
import {
  deleteTrackJob,
  deleteTrackJobArtwork,
  fetchTracksHealth,
  getTrackJob,
  getTracksEngineStatus,
  listAllTrackJobs,
  reseparateTrackJob,
  setupTracksEngine,
  startTracksEngine,
  subscribeToTrackJob,
  subscribeTracksSetupLogs,
  updateTrackJobMetadata,
  uploadTrackForExtraction,
  uploadTrackJobArtwork,
} from '../tracks/tracksApi';
import {
  readSongsLibraryCache,
  writeSongsEngineSnapshot,
  writeSongsLibraryJobs,
} from '../tracks/songsLibraryCache';
import { getTrackDisplayMetadata } from '../tracks/trackMetadata';
import type {
  BeatMap,
  SeparationMode,
  TrackJobMetadataPatch,
  TrackJobRecord,
  TracksEngineStatus,
  TracksHealthInfo,
  TrackUploadOptions,
} from '../tracks/types';
import {
  EditTrackMetadataModal,
  type TrackArtworkChange,
} from '../components/tracks/EditTrackMetadataModal';
import { LiveRigPicker } from '../components/tracks/LiveRigPicker';
import { MobileSongsStudio } from '../components/tracks/MobileSongsStudio';
import { ReseparateTrackModal } from '../components/tracks/ReseparateTrackModal';
import { StemMixer } from '../components/tracks/StemMixer';
import { TrackExtractionWebGate } from '../components/tracks/TrackExtractionWebGate';
import {
  TrackJobContextMenu,
  type TrackJobContextMenuState,
} from '../components/tracks/TrackJobContextMenu';
import { TrackJobProgress } from '../components/tracks/TrackJobProgress';
import { TrackLibraryView } from '../components/tracks/TrackLibraryView';
import { TrackUploadDropzone } from '../components/tracks/TrackUploadDropzone';
import { showAppToast } from '../components/ui/AppToast';
import { Badge, Button, ModalDialog } from '../components/ui/Primitives';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './TrackExtractionPage.module.css';

type TrackStudioView = 'library' | 'upload' | 'song';

const SSE_RECONNECT_BASE_DELAY_MS = 2_000;
const SSE_RECONNECT_MAX_DELAY_MS = 10_000;
const SSE_MAX_RECONNECT_ATTEMPTS = 5;
const SSE_POLL_FALLBACK_DELAY_MS = 2_000;

function isTerminalJobStatus(status: TrackJobRecord['status']): boolean {
  return status === 'completed' || status === 'failed';
}

function upsertJob(jobs: readonly TrackJobRecord[], updated: TrackJobRecord): TrackJobRecord[] {
  const exists = jobs.some((job) => job.id === updated.id);
  if (!exists) return [updated, ...jobs];
  return jobs.map((job) => (job.id === updated.id ? updated : job));
}

export default function TrackExtractionPage() {
  const { isTrackExtractionAvailable, isMobileNativeApp } = getRuntimeCapabilities();
  if (isMobileNativeApp) {
    return <MobileSongsStudio />;
  }
  if (!isTrackExtractionAvailable) {
    return <TrackExtractionWebGate />;
  }
  return <DesktopTrackExtractionStudio />;
}

function DesktopTrackExtractionStudio() {
  const { t } = useI18n();
  const { data: practiceData } = usePractice();
  const liveRig = useLiveSongRig(practiceData.savedRigs);
  const [rigPickerOpen, setRigPickerOpen] = useState(false);
  const initialCache = readSongsLibraryCache();
  const [engineStatus, setEngineStatus] = useState<TracksEngineStatus | null>(
    () => initialCache.engineStatus,
  );
  const [health, setHealth] = useState<TracksHealthInfo | null>(() => initialCache.health);
  const [booting, setBooting] = useState<boolean>(
    () => !(initialCache.engineStatus?.running && initialCache.hasLoadedFromEngine),
  );
  const [hasLoadedJobs, setHasLoadedJobs] = useState<boolean>(
    () => initialCache.hasLoadedFromEngine || initialCache.jobs.length > 0,
  );
  const [hasFreshJobs, setHasFreshJobs] = useState<boolean>(false);
  const [setupLog, setSetupLog] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const [jobs, setJobs] = useState<TrackJobRecord[]>(() => [...initialCache.jobs]);
  const [pendingDelete, setPendingDelete] = useState<TrackJobRecord | null>(null);
  const [editingMetadataJobId, setEditingMetadataJobId] = useState<string | null>(null);
  const [reseparatingJobId, setReseparatingJobId] = useState<string | null>(null);
  const [reseparateInitialError, setReseparateInitialError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<TrackJobContextMenuState | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null);

  const selectedJobId = searchParams.get('song');
  const requestedView = searchParams.get('view');
  const view: TrackStudioView = selectedJobId
    ? 'song'
    : requestedView === 'upload'
      ? 'upload'
      : 'library';

  const apiBaseUrl = engineStatus?.running ? engineStatus.apiUrl : null;
  const selectedJob = jobs.find((job) => job.id === selectedJobId) ?? null;
  const editingMetadataJob = jobs.find((job) => job.id === editingMetadataJobId) ?? null;
  const reseparatingJob = jobs.find((job) => job.id === reseparatingJobId) ?? null;
  const isWaitingForDeepLinkedSong = Boolean(
    selectedJobId && !selectedJob && (booting || !hasFreshJobs) && !engineError,
  );
  const activeView: TrackStudioView = view === 'song' && !selectedJob ? 'library' : view;

  useEffect(() => {
    if (booting || !hasFreshJobs || !selectedJobId || selectedJob) return;
    const next = new URLSearchParams(searchParams);
    next.delete('song');
    setSearchParams(next, { replace: true });
  }, [booting, hasFreshJobs, searchParams, selectedJob, selectedJobId, setSearchParams]);

  const updateJobs = useCallback(
    (updater: TrackJobRecord[] | ((prev: TrackJobRecord[]) => TrackJobRecord[])) => {
      setJobs((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        writeSongsLibraryJobs(next);
        return next;
      });
    },
    [],
  );

  const hydrateFromEngine = useCallback(
    async (status: TracksEngineStatus) => {
      setEngineStatus(status);
      writeSongsEngineSnapshot(status, null);
      if (!status.running || !status.apiUrl) {
        if (status.error) {
          setEngineError(status.error);
        }
        return;
      }
      try {
        const [nextHealth, initialJobs] = await Promise.all([
          fetchTracksHealth(status.apiUrl),
          listAllTrackJobs(status.apiUrl),
        ]);
        setHealth(nextHealth);
        writeSongsEngineSnapshot(status, nextHealth);
        updateJobs(initialJobs);
        setHasLoadedJobs(true);
        setHasFreshJobs(true);
        setEngineError(null);
      } catch (err) {
        const fallbackMessage = err instanceof Error ? err.message : String(err);
        const refreshed = await getTracksEngineStatus().catch(() => null);
        if (refreshed) {
          setEngineStatus(refreshed);
          writeSongsEngineSnapshot(refreshed, null);
        }
        setEngineError(refreshed?.error ?? fallbackMessage);
      }
    },
    [updateJobs],
  );

  useEffect(() => {
    let active = true;
    let unsubLogs: (() => void) | null = null;

    void subscribeTracksSetupLogs((line) => {
      if (active) setSetupLog(line);
    })
      .then((fn) => {
        if (!active) {
          fn();
        } else {
          unsubLogs = fn;
        }
      })
      .catch(() => {
        // Non-fatal if event listener registration fails during teardown.
      });

    const init = async () => {
      try {
        const current = await getTracksEngineStatus();
        if (!active || !current) return;
        setEngineStatus(current);
        if (current.running && current.apiUrl) {
          await hydrateFromEngine(current);
        } else if (current.pythonReady) {
          const started = await startTracksEngine();
          if (active) await hydrateFromEngine(started);
        } else if (current.error) {
          setEngineError(current.error);
        }
      } catch (err) {
        if (active) setEngineError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setBooting(false);
      }
    };
    void init();

    return () => {
      active = false;
      unsubLogs?.();
    };
  }, [hydrateFromEngine]);

  const isSelectedJobActive =
    selectedJob !== null && !isTerminalJobStatus(selectedJob.status);

  useEffect(() => {
    if (!apiBaseUrl || !selectedJobId || !isSelectedJobActive) return;

    let disposed = false;
    let reconnectAttempt = 0;
    let recoveryTimer: number | null = null;
    let unsubscribeStream: (() => void) | null = null;

    const clearRecoveryTimer = () => {
      if (recoveryTimer !== null) {
        window.clearTimeout(recoveryTimer);
        recoveryTimer = null;
      }
    };

    const applyUpdate = (record: TrackJobRecord) => {
      if (disposed) return;
      setLastHeartbeatAt(record.updated_at);
      updateJobs((prev) => upsertJob(prev, record));
    };

    const schedulePollFallback = () => {
      if (disposed) return;
      clearRecoveryTimer();
      recoveryTimer = window.setTimeout(() => {
        recoveryTimer = null;
        if (disposed) return;
        void getTrackJob(apiBaseUrl, selectedJobId)
          .then((latest) => {
            if (disposed) return;
            applyUpdate(latest);
            if (!isTerminalJobStatus(latest.status)) {
              schedulePollFallback();
            }
          })
          .catch(() => {
            if (!disposed) {
              schedulePollFallback();
            }
          });
      }, SSE_POLL_FALLBACK_DELAY_MS);
    };

    const scheduleRecovery = () => {
      if (disposed) return;
      if (reconnectAttempt < SSE_MAX_RECONNECT_ATTEMPTS) {
        const delayMs = Math.min(
          SSE_RECONNECT_BASE_DELAY_MS * 2 ** reconnectAttempt,
          SSE_RECONNECT_MAX_DELAY_MS,
        );
        reconnectAttempt += 1;
        clearRecoveryTimer();
        recoveryTimer = window.setTimeout(() => {
          recoveryTimer = null;
          if (!disposed) connectStream();
        }, delayMs);
        return;
      }
      schedulePollFallback();
    };

    const connectStream = () => {
      if (disposed) return;
      unsubscribeStream?.();
      unsubscribeStream = null;
      let closed = false;
      const closeCurrentStream = () => {
        if (closed) return;
        closed = true;
        const unsub = unsubscribeStream;
        unsubscribeStream = null;
        unsub?.();
      };
      unsubscribeStream = subscribeToTrackJob(
        apiBaseUrl,
        selectedJobId,
        (updated) => {
          if (disposed || closed) return;
          reconnectAttempt = 0;
          clearRecoveryTimer();
          if (isTerminalJobStatus(updated.status)) {
            closed = true;
            unsubscribeStream = null;
          }
          applyUpdate(updated);
        },
        () => {
          if (disposed || closed) return;
          closeCurrentStream();
          void getTrackJob(apiBaseUrl, selectedJobId)
            .then((latest) => {
              if (disposed) return;
              applyUpdate(latest);
              if (!isTerminalJobStatus(latest.status)) {
                scheduleRecovery();
              }
            })
            .catch(() => {
              if (!disposed) {
                scheduleRecovery();
              }
            });
        },
        (heartbeatIso) => {
          if (disposed || closed) return;
          reconnectAttempt = 0;
          setLastHeartbeatAt(heartbeatIso);
        },
      );
    };

    connectStream();

    return () => {
      disposed = true;
      clearRecoveryTimer();
      unsubscribeStream?.();
      unsubscribeStream = null;
    };
  }, [apiBaseUrl, selectedJobId, isSelectedJobActive, updateJobs]);

  const runEngineAction = useCallback(
    async (action: () => Promise<TracksEngineStatus>) => {
      setBooting(true);
      setEngineError(null);
      setSetupLog(null);
      try {
        const next = await action();
        await hydrateFromEngine(next);
      } catch (err) {
        const fallbackMessage = err instanceof Error ? err.message : String(err);
        const refreshed = await getTracksEngineStatus().catch(() => null);
        if (refreshed) {
          setEngineStatus(refreshed);
          writeSongsEngineSnapshot(refreshed, null);
        }
        setEngineError(refreshed?.error ?? fallbackMessage);
      } finally {
        setBooting(false);
        setSetupLog(null);
      }
    },
    [hydrateFromEngine],
  );

  const handleStartOrSetup = () =>
    runEngineAction(() => (engineStatus?.pythonReady ? startTracksEngine() : setupTracksEngine()));

  const handleReinstallEngine = () => runEngineAction(() => setupTracksEngine());

  const openTrackInUrl = useCallback(
    (jobId: string, replace = false) => {
      if (!replace && searchParams.get('song') === jobId && !searchParams.has('view')) return;
      const next = new URLSearchParams(searchParams);
      next.set('song', jobId);
      next.delete('view');
      setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams],
  );

  const navigateToLibraryUrl = useCallback(
    (replace = false) => {
      if (!searchParams.has('song') && !searchParams.has('view')) return;
      const next = new URLSearchParams(searchParams);
      next.delete('song');
      next.delete('view');
      setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams],
  );

  const handleUpload = useCallback(
    async (file: File, options: TrackUploadOptions) => {
      if (!apiBaseUrl) return;
      setIsUploading(true);
      setUploadError(null);
      try {
        const created = await uploadTrackForExtraction(apiBaseUrl, file, options);
        updateJobs((prev) => upsertJob(prev, created));
        openTrackInUrl(created.id, true);
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : t('songs.uploadFailed'));
      } finally {
        setIsUploading(false);
      }
    },
    [apiBaseUrl, openTrackInUrl, t, updateJobs],
  );

  const handleConfirmDelete = async () => {
    if (!apiBaseUrl || !pendingDelete) return;
    const targetId = pendingDelete.id;
    setPendingDelete(null);
    try {
      await deleteTrackJob(apiBaseUrl, targetId);
      updateJobs((prev) => prev.filter((job) => job.id !== targetId));
      if (selectedJobId === targetId) {
        navigateToLibraryUrl(true);
      }
    } catch (error) {
      showAppToast({
        tone: 'danger',
        message: error instanceof Error ? error.message : t('songs.deleteFailed'),
      });
    }
  };

  const handleUpgradeBeatTracker = () => runEngineAction(() => setupTracksEngine());

  const handleBeatMapDetected = useCallback(
    (jobId: string, beatMap: BeatMap) => {
      updateJobs((prev) =>
        prev.map((job) =>
          job.id === jobId
            ? {
                ...job,
                beat_map_status: 'ready',
                median_bpm: beatMap.beats.length > 0 ? beatMap.median_bpm : null,
                dominant_beats_per_bar:
                  beatMap.beats.length > 0 ? beatMap.dominant_beats_per_bar : null,
                is_variable_tempo: beatMap.is_variable_tempo,
              }
            : job,
        ),
      );
    },
    [updateJobs],
  );

  const handleOpenUpload = useCallback(() => {
    setUploadError(null);
    if (!searchParams.has('song') && searchParams.get('view') === 'upload') return;
    const next = new URLSearchParams(searchParams);
    next.delete('song');
    next.set('view', 'upload');
    setSearchParams(next, { replace: false });
  }, [searchParams, setSearchParams]);

  const handleBackToLibrary = useCallback(() => {
    setUploadError(null);
    navigateToLibraryUrl(false);
  }, [navigateToLibraryUrl]);

  const handleOpenTrack = useCallback(
    (jobId: string) => {
      openTrackInUrl(jobId, false);
    },
    [openTrackInUrl],
  );

  const handleOpenContextMenu = useCallback(
    (job: TrackJobRecord, x: number, y: number, showOpenAction: boolean) => {
      setContextMenu((prev) => ({
        job,
        x,
        y,
        seq: (prev?.seq ?? 0) + 1,
        showOpenAction,
      }));
    },
    [],
  );

  const handleReseparateTrack = useCallback(
    async (jobId: string, mode: SeparationMode) => {
      if (!apiBaseUrl) {
        throw new Error(t('songs.engineOfflineError'));
      }
      const updated = await reseparateTrackJob(apiBaseUrl, jobId, { mode });
      updateJobs((prev) => upsertJob(prev, updated));
      openTrackInUrl(updated.id, selectedJobId === updated.id);
    },
    [apiBaseUrl, openTrackInUrl, selectedJobId, t, updateJobs],
  );

  const handleSaveMetadata = useCallback(
    async (
      jobId: string,
      patch: TrackJobMetadataPatch,
      artworkChange: TrackArtworkChange,
    ) => {
      if (!apiBaseUrl) {
        throw new Error(t('songs.engineOfflineError'));
      }
      let latest = await updateTrackJobMetadata(apiBaseUrl, jobId, patch);
      updateJobs((prev) => upsertJob(prev, latest));
      try {
        if (artworkChange.kind === 'upload') {
          latest = await uploadTrackJobArtwork(apiBaseUrl, jobId, artworkChange.file);
          updateJobs((prev) => upsertJob(prev, latest));
        } else if (artworkChange.kind === 'remove') {
          latest = await deleteTrackJobArtwork(apiBaseUrl, jobId);
          updateJobs((prev) => upsertJob(prev, latest));
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : t('songs.artworkUpdateFallback');
        throw new Error(t('songs.artworkSavePartialError', { detail }), {
          cause: err,
        });
      }
    },
    [apiBaseUrl, t, updateJobs],
  );

  const hasAudioDecoder = Boolean(engineStatus?.nativeDecoderReady || engineStatus?.ffmpegReady);
  const isEngineReady = Boolean(apiBaseUrl) && hasAudioDecoder && !engineError;
  const supportsSixStemRoformer = health?.roformer_six_stem_supported !== false;

  const deletingActiveJob = pendingDelete && pendingDelete.status !== 'completed' && pendingDelete.status !== 'failed';
  const rigName = liveRig.activeRig?.name ?? t('songs.bypass');
  const engineBadges = (
    <>
      {health?.accelerator && <Badge tone="success">{health.accelerator}</Badge>}
      {health?.beat_tracker === 'beat_this' && (
        <Badge tone="accent">Beat This! {health.beat_model ?? 'final0'}</Badge>
      )}
    </>
  );

  if (isWaitingForDeepLinkedSong) {
    return (
      <div className={styles.page}>
        <PageHeader title={t('songs.title')} subtitle={t('songs.subtitle')} badges={engineBadges} />
        <p role="status" aria-busy="true">
          {t('songs.loadingLibrary')}
        </p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {activeView === 'library' && (
        <PageHeader
          title={t('songs.title')}
          stackActionsOnPhone
          subtitle={t('songs.subtitle')}
          badges={engineBadges}
          actions={
            <>
              <Button
                variant={liveRig.activeRig ? 'primary' : 'secondary'}
                size="sm"
                icon="speaker"
                aria-haspopup="dialog"
                title={t('songs.playRig', { name: rigName })}
                onClick={() => setRigPickerOpen(true)}
              >
                <span className={styles.rigButtonName}>{t('songs.rigSelection', { rig: t('tabs.rig'), name: rigName })}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="folder_open"
                onClick={() => void revealDesktopDataDir('tracks')}
              >
                {t('tabs.folders')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon="add"
                disabled={!isEngineReady}
                onClick={handleOpenUpload}
              >
                {t('songs.addSong')}
              </Button>
            </>
          }
        />
      )}

      {activeView === 'upload' && (
        <PageHeader
          title={t('songs.addSong')}
          subtitle={t('songs.addSubtitle')}
          badges={engineBadges}
          leading={
            <Button variant="secondary" size="sm" icon="arrow_back" onClick={handleBackToLibrary}>
              {t('songs.backToLibrary')}
            </Button>
          }
        />
      )}

      {apiBaseUrl && health?.beat_tracker === 'dsp_fallback' && (
        <div className={styles.engineBanner}>
          <div className={styles.engineBannerInfo}>
            <div className={styles.engineBannerTitle}>
              <span className={`${styles.statusDot} ${styles.statusDotLive}`} aria-hidden="true" />
              <span>{t('songs.beatFallback')}</span>
            </div>
            <p className={styles.engineBannerSub}>
              {t('songs.beatUpgrade')}
            </p>
          </div>

          <Button
            variant="primary"
            size="sm"
            icon="auto_awesome"
            disabled={booting}
            onClick={() => void handleUpgradeBeatTracker()}
          >
            {booting ? t('jam.installing') : t('songs.installBeatThis')}
          </Button>
        </div>
      )}

      {(engineError || (!booting && (!apiBaseUrl || !hasAudioDecoder))) && (
        <section className={styles.engineBanner} aria-label={t('songs.engineStatus')}>
          <div className={styles.engineBannerInfo}>
            <div className={styles.engineBannerTitle}>
              <span
                className={`${styles.statusDot} ${
                  booting
                    ? styles.statusDotLive
                    : engineError || !apiBaseUrl || !hasAudioDecoder
                      ? styles.statusDotErr
                      : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {booting
                  ? t('songs.engineStarting')
                  : !engineStatus?.pythonReady
                    ? engineError
                      ? t('songs.engineRepairNeeded')
                      : t('songs.engineNotInstalled')
                    : !hasAudioDecoder
                      ? t('songs.decoderNeeded')
                      : engineError
                        ? t('songs.engineError')
                        : t('songs.engineOffline')}
              </span>
            </div>
            <p className={styles.engineBannerSub}>
              {engineError ??
                (!engineStatus?.pythonReady
                  ? t('songs.runtimeHint')
                  : !hasAudioDecoder
                    ? t('songs.decoderHint')
                    : t('songs.startHint'))}
            </p>
          </div>

          <div className={styles.engineBannerActions}>
            {engineStatus?.pythonReady && engineError && !booting && (
              <Button
                variant="secondary"
                size="sm"
                icon="refresh"
                disabled={booting}
                onClick={() => void handleReinstallEngine()}
              >
                {t('songs.reinstallEngine')}
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              icon={engineStatus?.pythonReady ? 'play_arrow' : 'download'}
              disabled={booting}
              onClick={() => void handleStartOrSetup()}
            >
              {booting
                ? t('common.loading')
                : engineStatus?.pythonReady
                  ? t('songs.startEngine')
                  : engineError
                    ? t('songs.repairEngine')
                    : t('songs.installEngine')}
            </Button>
          </div>
        </section>
      )}

      {setupLog && (
        <div className={styles.setupLog} role="status" aria-live="polite">
          {setupLog}
        </div>
      )}

      {activeView === 'library' && (
        <TrackLibraryView
          apiBaseUrl={apiBaseUrl}
          jobs={jobs}
          isEngineReady={isEngineReady}
          isLoading={booting && !hasLoadedJobs}
          onAddNewTrack={handleOpenUpload}
          onOpenTrack={handleOpenTrack}
          onEditMetadata={(job) => setEditingMetadataJobId(job.id)}
          onContextMenuTrack={(job, x, y) => handleOpenContextMenu(job, x, y, true)}
          onRequestDeleteJob={setPendingDelete}
        />
      )}

      {activeView === 'upload' && (
        <div className={styles.uploadViewWrap}>
          <TrackUploadDropzone
            isUploading={isUploading}
            isEngineReady={isEngineReady}
            supportsSixStemRoformer={supportsSixStemRoformer}
            errorMessage={uploadError}
            onSubmit={(file, options) => void handleUpload(file, options)}
          />
        </div>
      )}

      {activeView === 'song' && selectedJob && (
        <div className={styles.songFullScreen}>
          {selectedJob.status === 'completed' && apiBaseUrl ? (
            <StemMixer
              key={selectedJob.id}
              apiBaseUrl={apiBaseUrl}
              job={selectedJob}
              activeRigName={liveRig.activeRig?.name ?? null}
              onOpenRigPicker={() => setRigPickerOpen(true)}
              onBackToLibrary={handleBackToLibrary}
              onEditMetadata={(job) => setEditingMetadataJobId(job.id)}
              onReseparateTrack={(job) => {
                setReseparateInitialError(null);
                setReseparatingJobId(job.id);
              }}
              supportsSixStemRoformer={supportsSixStemRoformer}
              onQuickUpgradeToUltra={
                supportsSixStemRoformer
                  ? (job) => {
                      void handleReseparateTrack(job.id, 'ultra_roformer_6s').catch((err) => {
                        setReseparateInitialError(
                          err instanceof Error ? err.message : t('songs.reseparateFailed'),
                        );
                        setReseparatingJobId(job.id);
                      });
                    }
                  : undefined
              }
              onContextMenuTrack={(job, x, y) => handleOpenContextMenu(job, x, y, false)}
              onBeatMapDetected={handleBeatMapDetected}
            />
          ) : (
            <TrackJobProgress
              apiBaseUrl={apiBaseUrl}
              job={selectedJob}
              lastHeartbeatAt={lastHeartbeatAt}
              onReset={handleOpenUpload}
              onBackToLibrary={handleBackToLibrary}
              onEditMetadata={(job) => setEditingMetadataJobId(job.id)}
              onRequestDeleteJob={setPendingDelete}
            />
          )}
        </div>
      )}

      <TrackJobContextMenu
        menuState={contextMenu}
        onClose={() => setContextMenu(null)}
        onOpenTrack={(job) => handleOpenTrack(job.id)}
        onEditMetadata={(job) => setEditingMetadataJobId(job.id)}
        onReseparateTrack={(job) => {
          setReseparateInitialError(null);
          setReseparatingJobId(job.id);
        }}
        onRevealFolder={(job) => void revealDesktopDataDir(job.id)}
        onDeleteTrack={setPendingDelete}
      />

      <EditTrackMetadataModal
        apiBaseUrl={apiBaseUrl}
        job={editingMetadataJob}
        onClose={() => setEditingMetadataJobId(null)}
        onSave={handleSaveMetadata}
      />

      <ReseparateTrackModal
        job={reseparatingJob}
        supportsSixStemRoformer={supportsSixStemRoformer}
        initialError={reseparateInitialError}
        onClose={() => {
          setReseparatingJobId(null);
          setReseparateInitialError(null);
        }}
        onConfirm={handleReseparateTrack}
      />

      <LiveRigPicker open={rigPickerOpen} onClose={() => setRigPickerOpen(false)} />

      <ModalDialog
        open={pendingDelete !== null}
        title={t(deletingActiveJob ? 'songs.stopDeleteTitle' : 'songs.deleteTitle')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void handleConfirmDelete()}>
              {t(deletingActiveJob ? 'songs.stopDelete' : 'songs.deleteStems')}
            </Button>
          </>
        }
      >
        <p className={styles.dialogDescription}>
          {pendingDelete && t(
            deletingActiveJob ? 'songs.stopDeleteDetail' : 'songs.deleteDetail',
            { title: getTrackDisplayMetadata(pendingDelete).title },
          )}
        </p>
      </ModalDialog>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { useLiveSongRig } from '../audio/liveSongRigController';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { formatRigButtonLabel } from '../domain/rigSearch';
import { useI18n } from '../i18n/useI18n';
import { revealDesktopDataDir } from '../state/desktopStorage';
import { usePractice } from '../state/store';
import {
  deleteTrackJob,
  deleteTrackJobArtwork,
  fetchTracksHealth,
  getTrackJob,
  getTracksEngineStatus,
  listTrackJobs,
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
import { StemMixer } from '../components/tracks/StemMixer';
import { TrackExtractionWebGate } from '../components/tracks/TrackExtractionWebGate';
import {
  TrackJobContextMenu,
  type TrackJobContextMenuState,
} from '../components/tracks/TrackJobContextMenu';
import { TrackJobProgress } from '../components/tracks/TrackJobProgress';
import { TrackLibraryView } from '../components/tracks/TrackLibraryView';
import { TrackUploadDropzone } from '../components/tracks/TrackUploadDropzone';
import { Badge, Button, ModalDialog } from '../components/ui/Primitives';
import styles from './TrackExtractionPage.module.css';

type TrackStudioView = 'library' | 'upload' | 'song';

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
  const [setupLog, setSetupLog] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [jobs, setJobs] = useState<TrackJobRecord[]>(() => [...initialCache.jobs]);
  const [view, setView] = useState<TrackStudioView>('library');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TrackJobRecord | null>(null);
  const [editingMetadataJobId, setEditingMetadataJobId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<TrackJobContextMenuState | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null);

  const apiBaseUrl = engineStatus?.running ? engineStatus.apiUrl : null;
  const selectedJob = jobs.find((job) => job.id === selectedJobId) ?? null;
  const editingMetadataJob = jobs.find((job) => job.id === editingMetadataJobId) ?? null;
  const activeView: TrackStudioView = view === 'song' && !selectedJob ? 'library' : view;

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
          listTrackJobs(status.apiUrl),
        ]);
        setHealth(nextHealth);
        writeSongsEngineSnapshot(status, nextHealth);
        updateJobs(initialJobs);
        setHasLoadedJobs(true);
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
    selectedJob !== null && selectedJob.status !== 'completed' && selectedJob.status !== 'failed';

  useEffect(() => {
    if (!apiBaseUrl || !selectedJobId || !isSelectedJobActive) return;

    return subscribeToTrackJob(
      apiBaseUrl,
      selectedJobId,
      (updated) => {
        setLastHeartbeatAt(updated.updated_at);
        updateJobs((prev) => upsertJob(prev, updated));
      },
      () => {
        void getTrackJob(apiBaseUrl, selectedJobId)
          .then((latest) => {
            setLastHeartbeatAt(latest.updated_at);
            updateJobs((prev) => upsertJob(prev, latest));
          })
          .catch(() => {});
      },
      (heartbeatIso) => setLastHeartbeatAt(heartbeatIso),
    );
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

  const handleUpload = useCallback(
    async (file: File, options: TrackUploadOptions) => {
      if (!apiBaseUrl) return;
      setIsUploading(true);
      setUploadError(null);
      try {
        const created = await uploadTrackForExtraction(apiBaseUrl, file, options);
        updateJobs((prev) => upsertJob(prev, created));
        setSelectedJobId(created.id);
        setView('song');
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : 'Upload failed.');
      } finally {
        setIsUploading(false);
      }
    },
    [apiBaseUrl, updateJobs],
  );

  const handleConfirmDelete = async () => {
    if (!apiBaseUrl || !pendingDelete) return;
    const targetId = pendingDelete.id;
    setPendingDelete(null);
    try {
      await deleteTrackJob(apiBaseUrl, targetId);
      updateJobs((prev) => prev.filter((job) => job.id !== targetId));
      setSelectedJobId((current) => {
        if (current === targetId) {
          setView('library');
          return null;
        }
        return current;
      });
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Failed to delete extracted track.');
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

  const handleOpenUpload = () => {
    setUploadError(null);
    setView('upload');
  };

  const handleBackToLibrary = () => {
    setView('library');
    setUploadError(null);
  };

  const handleOpenTrack = (jobId: string) => {
    setSelectedJobId(jobId);
    setView('song');
  };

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

  const handleSaveMetadata = useCallback(
    async (
      jobId: string,
      patch: TrackJobMetadataPatch,
      artworkChange: TrackArtworkChange,
    ) => {
      if (!apiBaseUrl) {
        throw new Error('Track Extraction engine is offline.');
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
        const detail = err instanceof Error ? err.message : 'Artwork update failed.';
        throw new Error(`Song details were saved, but updating cover artwork failed: ${detail}`, {
          cause: err,
        });
      }
    },
    [apiBaseUrl, updateJobs],
  );

  const hasAudioDecoder = Boolean(engineStatus?.nativeDecoderReady || engineStatus?.ffmpegReady);
  const isEngineReady = Boolean(apiBaseUrl) && hasAudioDecoder && !engineError;

  return (
    <div className={styles.page}>
      {activeView === 'library' && (
        <header className={styles.header}>
          <div>
            <span className={styles.kicker}>{t('songs.kicker')}</span>
            <h1 className={styles.title}>{t('songs.title')}</h1>
            <p className={styles.subtitle}>{t('songs.subtitle')}</p>
          </div>

          <div className={styles.headerActions}>
            {health?.accelerator && <Badge tone="success">{health.accelerator}</Badge>}
            {health?.beat_tracker === 'beat_this' && (
              <Badge tone="accent">Beat This! {health.beat_model ?? 'final0'}</Badge>
            )}
            <Button
              variant={liveRig.activeRig ? 'primary' : 'secondary'}
              size="sm"
              icon="speaker"
              aria-haspopup="dialog"
              title={liveRig.activeRig ? `Play-through rig: ${liveRig.activeRig.name}` : 'Play-through rig: Bypass'}
              onClick={() => setRigPickerOpen(true)}
            >
              {formatRigButtonLabel(liveRig.activeRig?.name)}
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
          </div>
        </header>
      )}

      {activeView === 'upload' && (
        <header className={styles.header}>
          <div className={styles.uploadHeaderLeft}>
            <Button variant="secondary" size="sm" icon="arrow_back" onClick={handleBackToLibrary}>
              {t('songs.backToLibrary')}
            </Button>
            <div>
              <span className={styles.kicker}>{t('songs.kicker')}</span>
              <h1 className={styles.title}>{t('songs.addSong')}</h1>
            </div>
          </div>

          <div className={styles.headerActions}>
            {health?.accelerator && <Badge tone="success">{health.accelerator}</Badge>}
            {health?.beat_tracker === 'beat_this' && (
              <Badge tone="accent">Beat This! {health.beat_model ?? 'final0'}</Badge>
            )}
          </div>
        </header>
      )}

      {apiBaseUrl && health?.beat_tracker === 'dsp_fallback' && (
        <div className={styles.engineBanner}>
          <div className={styles.engineBannerInfo}>
            <div className={styles.engineBannerTitle}>
              <span className={`${styles.statusDot} ${styles.statusDotLive}`} aria-hidden="true" />
              <span>Upgrade Engine for AI Beat Tracking (Beat This! final0)</span>
            </div>
            <p className={styles.engineBannerSub}>
              Your local Python environment is running the basic DSP beat fallback. Install Beat This! (78 MB) for
              accurate variable-tempo and downbeat detection.
            </p>
          </div>

          <Button
            variant="primary"
            size="sm"
            icon="auto_awesome"
            disabled={booting}
            onClick={() => void handleUpgradeBeatTracker()}
          >
            {booting ? 'Installing…' : 'Install Beat This!'}
          </Button>
        </div>
      )}

      {(engineError || (!booting && (!apiBaseUrl || !hasAudioDecoder))) && (
        <section className={styles.engineBanner} aria-label="Track extraction engine status">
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
                  ? 'Starting Local Track Extraction Engine…'
                  : !engineStatus?.pythonReady
                    ? engineError
                      ? 'Local AI Extraction Runtime Needs Repair'
                      : 'Local AI Extraction Runtime Not Installed Yet'
                    : !hasAudioDecoder
                      ? 'Audio Decoder Required for Song Imports'
                      : engineError
                        ? 'Local Track Extraction Engine Error'
                        : 'Local Track Extraction Engine Offline'}
              </span>
            </div>
            <p className={styles.engineBannerSub}>
              {engineError ??
                (!engineStatus?.pythonReady
                  ? 'Automatically downloads a self-contained Python 3.12 runtime and open-source stem models into your Desktop data folder (no pre-installed Python or FFmpeg required).'
                  : !hasAudioDecoder
                    ? 'Install FFmpeg or restart the Desktop app so audio files can be decoded natively.'
                    : 'Start the local FastAPI + HT-Demucs / BS-RoFormer worker to extract stems.')}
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
                Reinstall Engine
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
                ? 'Working…'
                : engineStatus?.pythonReady
                  ? 'Start Engine'
                  : engineError
                    ? 'Repair Extraction Engine'
                    : 'Install Extraction Engine'}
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
        onRevealFolder={(job) => void revealDesktopDataDir(job.id)}
        onDeleteTrack={setPendingDelete}
      />

      <EditTrackMetadataModal
        apiBaseUrl={apiBaseUrl}
        job={editingMetadataJob}
        onClose={() => setEditingMetadataJobId(null)}
        onSave={handleSaveMetadata}
      />

      <LiveRigPicker open={rigPickerOpen} onClose={() => setRigPickerOpen(false)} />

      <ModalDialog
        open={pendingDelete !== null}
        title={
          pendingDelete && pendingDelete.status !== 'completed' && pendingDelete.status !== 'failed'
            ? 'Cancel processing and delete track?'
            : 'Delete extracted track?'
        }
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleConfirmDelete()}>
              {pendingDelete && pendingDelete.status !== 'completed' && pendingDelete.status !== 'failed'
                ? 'Stop & Delete Track'
                : 'Delete Track & Stems'}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          {pendingDelete && pendingDelete.status !== 'completed' && pendingDelete.status !== 'failed' ? (
            <>
              This immediately stops stem separation for{' '}
              <strong>{getTrackDisplayMetadata(pendingDelete).title}</strong> and removes its temporary files from your
              Desktop data folder.
            </>
          ) : (
            <>
              This permanently removes{' '}
              <strong>{pendingDelete ? getTrackDisplayMetadata(pendingDelete).title : ''}</strong> and its extracted
              audio stems from your Desktop data folder.
            </>
          )}
        </p>
      </ModalDialog>
    </div>
  );
}

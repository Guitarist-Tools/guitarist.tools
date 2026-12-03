import { useCallback, useEffect, useState } from 'react';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { revealDesktopDataDir } from '../state/desktopStorage';
import {
  deleteTrackJob,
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
import { EditTrackMetadataModal } from '../components/tracks/EditTrackMetadataModal';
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
  const { isTrackExtractionAvailable } = getRuntimeCapabilities();
  if (!isTrackExtractionAvailable) {
    return <TrackExtractionWebGate />;
  }
  return <DesktopTrackExtractionStudio />;
}

function DesktopTrackExtractionStudio() {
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
  const [editingMetadataJob, setEditingMetadataJob] = useState<TrackJobRecord | null>(null);
  const [contextMenu, setContextMenu] = useState<TrackJobContextMenuState | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null);

  const apiBaseUrl = engineStatus?.running ? engineStatus.apiUrl : null;
  const selectedJob = jobs.find((job) => job.id === selectedJobId) ?? null;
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
      if (!status.running || !status.apiUrl) return;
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
        setEngineError(err instanceof Error ? err.message : String(err));
      }
    },
    [updateJobs],
  );

  useEffect(() => {
    let active = true;
    let unsubLogs: (() => void) | null = null;

    void subscribeTracksSetupLogs((line) => {
      if (active) setSetupLog(line);
    }).then((fn) => {
      unsubLogs = fn;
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

  const handleStartOrSetup = async () => {
    setBooting(true);
    setEngineError(null);
    setSetupLog(null);
    try {
      const next = engineStatus?.pythonReady
        ? await startTracksEngine()
        : await setupTracksEngine();
      await hydrateFromEngine(next);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
      const refreshed = await getTracksEngineStatus().catch(() => null);
      if (refreshed) setEngineStatus(refreshed);
    } finally {
      setBooting(false);
      setSetupLog(null);
    }
  };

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

  const handleUpgradeBeatTracker = async () => {
    setBooting(true);
    setEngineError(null);
    setSetupLog(null);
    try {
      const next = await setupTracksEngine();
      await hydrateFromEngine(next);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
      const refreshed = await getTracksEngineStatus().catch(() => null);
      if (refreshed) setEngineStatus(refreshed);
    } finally {
      setBooting(false);
      setSetupLog(null);
    }
  };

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
    async (jobId: string, patch: TrackJobMetadataPatch) => {
      if (!apiBaseUrl) {
        throw new Error('Track Extraction engine is offline.');
      }
      const updated = await updateTrackJobMetadata(apiBaseUrl, jobId, patch);
      updateJobs((prev) => upsertJob(prev, updated));
    },
    [apiBaseUrl, updateJobs],
  );

  const hasAudioDecoder = Boolean(engineStatus?.nativeDecoderReady || engineStatus?.ffmpegReady);
  const isEngineReady = Boolean(apiBaseUrl) && hasAudioDecoder;

  return (
    <div className={styles.page}>
      {activeView === 'library' && (
        <header className={styles.header}>
          <div>
            <span className={styles.kicker}>Studio · Multi-Track Song Practice</span>
            <h1 className={styles.title}>Songs</h1>
            <p className={styles.subtitle}>
              Separate vocals, drums, bass, lead &amp; rhythm guitar, piano, and other stems locally on your machine,
              practice with synced tabs, loops, variable speed, and record play-along videos.
            </p>
          </div>

          <div className={styles.headerActions}>
            {health?.accelerator && <Badge tone="success">{health.accelerator}</Badge>}
            {health?.beat_tracker === 'beat_this' && (
              <Badge tone="accent">Beat This! {health.beat_model ?? 'final0'}</Badge>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon="folder_open"
              onClick={() => void revealDesktopDataDir('tracks')}
            >
              Open Stems Folder
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon="add"
              disabled={!isEngineReady}
              onClick={handleOpenUpload}
            >
              Add a New Song
            </Button>
          </div>
        </header>
      )}

      {activeView === 'upload' && (
        <header className={styles.header}>
          <div className={styles.uploadHeaderLeft}>
            <Button variant="secondary" size="sm" icon="arrow_back" onClick={handleBackToLibrary}>
              Back to Songs
            </Button>
            <div>
              <span className={styles.kicker}>Studio · Songs</span>
              <h1 className={styles.title}>Add a New Song</h1>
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
                  apiBaseUrl ? '' : booting ? styles.statusDotLive : styles.statusDotErr
                }`}
                aria-hidden="true"
              />
              <span>
                {booting
                  ? 'Starting Local Track Extraction Engine…'
                  : !engineStatus?.pythonReady
                    ? 'Local AI Extraction Runtime Not Installed Yet'
                    : !hasAudioDecoder
                      ? 'Audio Decoder Required for Song Imports'
                      : 'Local Track Extraction Engine Offline'}
              </span>
            </div>
            <p className={styles.engineBannerSub}>
              {engineError ??
                (!engineStatus?.pythonReady
                  ? 'Automatically downloads a self-contained Python 3.12 runtime and open-source stem models into your Desktop data folder (no pre-installed Python or FFmpeg required).'
                  : !hasAudioDecoder
                    ? 'Install FFmpeg or restart the Desktop app so audio files can be decoded natively.'
                    : 'Start the local FastAPI + HT-Demucs / BS-RoFormer worker to extract stems.' )}
            </p>
          </div>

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
                : 'Install Extraction Engine'}
          </Button>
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
              onBackToLibrary={handleBackToLibrary}
              onEditMetadata={setEditingMetadataJob}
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
              onEditMetadata={setEditingMetadataJob}
              onRequestDeleteJob={setPendingDelete}
            />
          )}
        </div>
      )}

      <TrackJobContextMenu
        menuState={contextMenu}
        onClose={() => setContextMenu(null)}
        onOpenTrack={(job) => handleOpenTrack(job.id)}
        onEditMetadata={setEditingMetadataJob}
        onRevealFolder={(job) => void revealDesktopDataDir(job.id)}
        onDeleteTrack={setPendingDelete}
      />

      <EditTrackMetadataModal
        job={editingMetadataJob}
        onClose={() => setEditingMetadataJob(null)}
        onSave={handleSaveMetadata}
      />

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
            <Button variant="danger" onClick={() => void handleConfirmDelete()}>
              {pendingDelete && pendingDelete.status !== 'completed' && pendingDelete.status !== 'failed'
                ? 'Stop & Delete Track'
                : 'Delete Track & Stems'}
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              Cancel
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

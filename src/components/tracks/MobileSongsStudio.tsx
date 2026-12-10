import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import {
  applySyncedSongUpdate,
  deleteSyncedSong,
  getDeviceSyncStatus,
  SYNC_SONGS_UPDATED_EVENT,
  type DeviceSyncStatus,
  type SyncedSongsUpdateDetail,
} from '../../sync/syncApi';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { listTrackJobs } from '../../tracks/tracksApi';
import type { TrackJobRecord } from '../../tracks/types';
import { DeviceSyncCard } from '../settings/DeviceSyncCard';
import { showAppToast } from '../ui/AppToast';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import { Button, ModalDialog } from '../ui/Primitives';
import { MobileStemMixer } from './MobileStemMixer';
import { TrackArtwork } from './TrackArtwork';
import styles from './MobileSongsStudio.module.css';

interface MobileSongsStudioProps {
  /** Optional seeded jobs for deterministic mobile preview & screenshot inspection. */
  readonly previewJobs?: readonly TrackJobRecord[];
  readonly previewApiBaseUrl?: string;
}

/**
 * Moises-inspired mobile Song Studio: clean offline library of desktop-separated songs
 * that open into the full-bleed vertical-fader `MobileStemMixer`.
 */
export function MobileSongsStudio({
  previewJobs,
  previewApiBaseUrl,
}: MobileSongsStudioProps) {
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const [syncStatus, setSyncStatus] = useState<DeviceSyncStatus | null>(null);
  const [jobs, setJobs] = useState<TrackJobRecord[]>(() => (previewJobs ? [...previewJobs] : []));
  const [selectedJobId, setSelectedJobId] = useState<string | null>(() => searchParams.get('song'));
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TrackJobRecord | null>(null);
  const [loading, setLoading] = useState(!previewJobs);

  const apiBaseUrl = previewApiBaseUrl ?? syncStatus?.syncedTracksApiUrl ?? null;
  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;

  const loadLocalSongs = useCallback(async () => {
    if (previewJobs) return;
    setLoading(true);
    try {
      const st = await getDeviceSyncStatus();
      setSyncStatus(st);
      if (st?.syncedTracksApiUrl) {
        const list = await listTrackJobs(st.syncedTracksApiUrl);
        setJobs(list);
      } else {
        setJobs([]);
      }
    } catch {
      // Preserve existing in-memory synced songs if a background refresh transiently fails.
    } finally {
      setLoading(false);
    }
  }, [previewJobs]);

  useEffect(() => {
    if (previewJobs) return;
    let active = true;
    void getDeviceSyncStatus()
      .then(async (st) => {
        if (!active) return;
        setSyncStatus(st);
        if (st?.syncedTracksApiUrl) {
          const list = await listTrackJobs(st.syncedTracksApiUrl).catch(() => null);
          if (active && list) setJobs(list);
        } else {
          setJobs([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [previewJobs]);

  useEffect(() => {
    if (previewJobs || typeof window === 'undefined') return;
    const onSongsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<SyncedSongsUpdateDetail>).detail ?? {};
      if (detail.addedJob || detail.removedJobId) {
        setJobs((prev) => applySyncedSongUpdate(prev, detail));
      }
      void loadLocalSongs();
    };
    window.addEventListener(SYNC_SONGS_UPDATED_EVENT, onSongsUpdated);
    return () => {
      window.removeEventListener(SYNC_SONGS_UPDATED_EVENT, onSongsUpdated);
    };
  }, [previewJobs, loadLocalSongs]);

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    const meta = getTrackDisplayMetadata(target);
    setPendingDelete(null);
    if (selectedJobId === target.id) setSelectedJobId(null);
    try {
      if (!previewJobs) {
        await deleteSyncedSong(target.id);
      }
      setJobs((prev) => prev.filter((j) => j.id !== target.id));
      showAppToast({ tone: 'info', message: `Removed "${meta.title}" from device.` });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const pendingDeleteTitle = pendingDelete ? getTrackDisplayMetadata(pendingDelete).title : '';

  if (selectedJob && apiBaseUrl) {
    return (
      <>
        <MobileStemMixer
          key={selectedJob.id}
          apiBaseUrl={apiBaseUrl}
          job={selectedJob}
          onBackToLibrary={() => setSelectedJobId(null)}
          onRequestDelete={(job) => setPendingDelete(job)}
        />
        <ModalDialog
          open={Boolean(pendingDelete)}
          title={t('common.delete')}
          onClose={() => setPendingDelete(null)}
          footer={
            <>
              <Button variant="danger" onClick={() => void handleConfirmDelete()}>
                {t('common.delete')}
              </Button>
              <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
                {t('common.cancel')}
              </Button>
            </>
          }
        >
          <p className={styles.modalText}>
            Remove synced stems for <strong>{pendingDeleteTitle}</strong> from this phone?
          </p>
        </ModalDialog>
      </>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerTitleRow}>
          <h1 className={styles.title}>{t('nav.songs')}</h1>
          <span className={`${styles.countPill} mono-tabular`}>{jobs.length}</span>
        </div>
        <button
          type="button"
          className={styles.syncIconBtn}
          onClick={() => setSyncSheetOpen(true)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">sync</span>
          <span>Sync</span>
        </button>
      </header>

      {!loading && jobs.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
            album
          </span>
          <p className={styles.emptyTitle}>No songs on this phone</p>
          <p className={styles.emptyHint}>
            Separate songs on your computer, then sync them over Wi-Fi for offline stem playback.
          </p>
          <Button variant="primary" icon="sync" onClick={() => setSyncSheetOpen(true)}>
            {t('sync.syncSongsBtn')}
          </Button>
        </div>
      ) : (
        <div className={styles.songGrid} role="list">
          {jobs.map((job) => {
            const meta = getTrackDisplayMetadata(job);
            const bpm = job.median_bpm ? `${Math.round(job.median_bpm)} BPM` : null;
            const dur = job.duration_seconds ? formatTrackTime(job.duration_seconds) : null;
            const detail = [meta.artist, bpm, dur].filter(Boolean).join(' · ');
            return (
              <div key={job.id} className={styles.songCard} role="listitem">
                <button
                  type="button"
                  className={styles.songOpenBtn}
                  onClick={() => setSelectedJobId(job.id)}
                >
                  <TrackArtwork
                    apiBaseUrl={apiBaseUrl}
                    jobId={job.id}
                    hasArtwork={job.has_artwork}
                    size="sm"
                  />
                  <div className={styles.songCopy}>
                    <span className={styles.songTitle}>{meta.title}</span>
                    <span className={styles.songMeta}>{detail}</span>
                  </div>
                  <span className={`material-symbols-outlined ${styles.chevron}`} aria-hidden="true">
                    chevron_right
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      <MobileActionSheet
        open={syncSheetOpen}
        onClose={() => setSyncSheetOpen(false)}
        title={t('sync.syncSongsBtn')}
      >
        <DeviceSyncCard
          embedded
          forceMobileClientPreview={Boolean(previewJobs)}
          onSongsSynced={(downloadedJob) => {
            if (downloadedJob) {
              setJobs((prev) => applySyncedSongUpdate(prev, { addedJob: downloadedJob }));
            }
            void loadLocalSongs();
          }}
        />
      </MobileActionSheet>

      <ModalDialog
        open={Boolean(pendingDelete)}
        title={t('common.delete')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button variant="danger" onClick={() => void handleConfirmDelete()}>
              {t('common.delete')}
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              {t('common.cancel')}
            </Button>
          </>
        }
      >
        <p className={styles.modalText}>
          Remove synced stems for <strong>{pendingDeleteTitle}</strong> from this phone?
        </p>
      </ModalDialog>
    </div>
  );
}

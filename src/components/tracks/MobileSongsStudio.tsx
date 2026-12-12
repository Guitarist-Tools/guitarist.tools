import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveSongRig } from '../../audio/liveSongRigController';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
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
import { LiveRigPicker } from './LiveRigPicker';
import { MobileStemMixer } from './MobileStemMixer';
import { TrackArtwork } from './TrackArtwork';
import { PageHeader } from '../ui/PageHeader';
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
  const { data: practiceData } = usePractice();
  const liveRig = useLiveSongRig(practiceData.savedRigs);
  const [searchParams] = useSearchParams();
  const [syncStatus, setSyncStatus] = useState<DeviceSyncStatus | null>(null);
  const [jobs, setJobs] = useState<TrackJobRecord[]>(() => (previewJobs ? [...previewJobs] : []));
  const [selectedJobId, setSelectedJobId] = useState<string | null>(() => searchParams.get('song'));
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [rigPickerOpen, setRigPickerOpen] = useState(false);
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
      showAppToast({ tone: 'info', message: t('songs.removed', { title: meta.title }) });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const pendingDeleteTitle = pendingDelete ? getTrackDisplayMetadata(pendingDelete).title : '';

  const deleteConfirmModal = (
    <ModalDialog
      open={Boolean(pendingDelete)}
      title={t('songs.removePhone')}
      onClose={() => setPendingDelete(null)}
      footer={
        <>
          <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={() => void handleConfirmDelete()}>
            {t('common.delete')}
          </Button>
        </>
      }
    >
      <p className={styles.modalText}>
        {t('songs.removeLocal', { title: pendingDeleteTitle })}
      </p>
    </ModalDialog>
  );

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
        {deleteConfirmModal}
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('nav.songs')}
        subtitle={t('songs.mobileSubtitle')}
        badges={<span className={`${styles.countPill} mono-tabular`}>{jobs.length}</span>}
        actions={
          <>
            <button
              type="button"
              className={`${styles.rigBtn} ${liveRig.activeRig ? styles.rigBtnActive : ''}`}
              aria-label={
                liveRig.activeRig
                  ? t('songs.playRig', { name: liveRig.activeRig.name })
                  : `${t('tabs.rig')}: ${t('songs.bypass')}`
              }
              aria-haspopup="dialog"
              onClick={() => setRigPickerOpen(true)}
            >
              {liveRig.isLive && <span className={styles.liveDot} aria-hidden="true" />}
              <span className="material-symbols-outlined" aria-hidden="true">speaker</span>
              <span className={styles.rigBtnLabel}>
                {liveRig.activeRig?.name ?? t('tabs.rig')}
              </span>
            </button>
            <button
              type="button"
              className={styles.syncIconBtn}
              onClick={() => setSyncSheetOpen(true)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">sync</span>
              <span>{t('songs.sync')}</span>
            </button>
          </>
        }
      />

      {!loading && jobs.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
            album
          </span>
          <p className={styles.emptyTitle}>{t('songs.emptyMobile')}</p>
          <p className={styles.emptyHint}>
            {t('songs.syncHint')}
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
                <button
                  type="button"
                  className={styles.songDeleteBtn}
                  aria-label={t('songs.removeNamed', { title: meta.title })}
                  onClick={() => setPendingDelete(job)}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    delete_outline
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

      <LiveRigPicker open={rigPickerOpen} onClose={() => setRigPickerOpen(false)} />

      {deleteConfirmModal}
    </div>
  );
}

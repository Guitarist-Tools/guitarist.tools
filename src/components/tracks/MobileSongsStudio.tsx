import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveSongRig } from '../../audio/liveSongRigController';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import {
  listMobileRecordings,
  subscribeMobileRecordingsChanged,
} from '../../recordings/mobileRecordingApi';
import {
  countTakesBySongId,
  isMobileRecordingEnabled,
} from '../../recordings/mobileRecordingMath';
import type { RecordingFilterId, RecordingTake } from '../../recordings/mobileRecordingTypes';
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
import { decodedStemCache } from '../../tracks/decodedStemCache';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { listTrackJobs } from '../../tracks/tracksApi';
import type { TrackJobRecord } from '../../tracks/types';
import { DeviceSyncCard } from '../settings/DeviceSyncCard';
import { MobileRecordingsLibrary } from '../recordings/MobileRecordingsLibrary';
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
  const recordingEnabled = isMobileRecordingEnabled(
    getRuntimeCapabilities(),
    Boolean(previewJobs),
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const studioTabId = useId();
  const songsTabRef = useRef<HTMLButtonElement | null>(null);
  const recordingsTabRef = useRef<HTMLButtonElement | null>(null);
  const activeTab: 'songs' | 'recordings' =
    recordingEnabled && searchParams.get('view') === 'recordings' ? 'recordings' : 'songs';
  const selectStudioTab = (next: 'songs' | 'recordings') => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('song');
    if (next === 'recordings') {
      nextParams.set('view', 'recordings');
    } else {
      nextParams.delete('view');
      nextParams.delete('filter');
      nextParams.delete('q');
    }
    setSearchParams(nextParams, { replace: true });
  };
  const handleStudioTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(target)) return;
    event.preventDefault();
    const nextTab: 'songs' | 'recordings' =
      target === 'Home'
        ? 'songs'
        : target === 'End'
          ? 'recordings'
          : activeTab === 'songs'
            ? 'recordings'
            : 'songs';
    selectStudioTab(nextTab);
    (nextTab === 'songs' ? songsTabRef : recordingsTabRef).current?.focus();
  };
  const [recordings, setRecordings] = useState<RecordingTake[]>([]);
  const [syncStatus, setSyncStatus] = useState<DeviceSyncStatus | null>(null);
  const [jobs, setJobs] = useState<TrackJobRecord[]>(() => (previewJobs ? [...previewJobs] : []));
  const selectedJobId = searchParams.get('song');
  const selectSongId = useCallback(
    (jobId: string | null) => {
      if (jobId && searchParams.get('song') === jobId) return;
      const nextParams = new URLSearchParams(searchParams);
      if (jobId) {
        nextParams.set('song', jobId);
        nextParams.delete('view');
      } else {
        nextParams.delete('song');
      }
      setSearchParams(nextParams, { replace: jobId === null });
    },
    [searchParams, setSearchParams],
  );
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [rigPickerOpen, setRigPickerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TrackJobRecord | null>(null);
  const [loading, setLoading] = useState(!previewJobs);

  const rawFilter = searchParams.get('filter');
  const initialFilter: RecordingFilterId =
    rawFilter === 'song_take' ||
    rawFilter === 'rig_jam' ||
    rawFilter === 'starred' ||
    rawFilter === 'has_di'
      ? rawFilter
      : 'all';
  const initialQuery = searchParams.get('q') ?? '';
  const apiBaseUrl = previewApiBaseUrl ?? syncStatus?.syncedTracksApiUrl ?? null;
  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const takesBySongId = useMemo(() => countTakesBySongId(recordings), [recordings]);

  useEffect(() => {
    if (loading || !selectedJobId) return;
    if (selectedJob && apiBaseUrl) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('song');
    setSearchParams(nextParams, { replace: true });
  }, [apiBaseUrl, loading, searchParams, selectedJob, selectedJobId, setSearchParams]);

  useEffect(() => {
    if (!recordingEnabled) return;
    let active = true;
    const refreshTakes = () => {
      void listMobileRecordings()
        .then((list) => {
          if (active) setRecordings(list);
        })
        .catch(() => {});
    };
    refreshTakes();
    const unsub = subscribeMobileRecordingsChanged(refreshTakes);
    return () => {
      active = false;
      unsub();
    };
  }, [recordingEnabled]);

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
    if (selectedJobId === target.id) selectSongId(null);
    try {
      if (!previewJobs) {
        await deleteSyncedSong(target.id);
      }
      decodedStemCache.invalidateJob(target.id);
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

  if (selectedJobId && loading && !selectedJob) {
    return (
      <div className={styles.page}>
        <PageHeader title={t('nav.songs')} subtitle={t('songs.mobileSubtitle')} />
        <p role="status" aria-busy="true" className={styles.emptyHint}>
          {t('common.loading')}
        </p>
      </div>
    );
  }

  if (selectedJob && apiBaseUrl) {
    return (
      <>
        <MobileStemMixer
          key={selectedJob.id}
          apiBaseUrl={apiBaseUrl}
          job={selectedJob}
          onBackToLibrary={() => selectSongId(null)}
          onOpenRecordings={(_songId, songTitle) => {
            const next = new URLSearchParams(searchParams);
            next.delete('song');
            next.set('view', 'recordings');
            next.set('filter', 'song_take');
            if (songTitle) {
              next.set('q', songTitle);
            } else {
              next.delete('q');
            }
            setSearchParams(next, { replace: true });
          }}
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
        badges={
          <span className={`${styles.countPill} mono-tabular`}>
            {activeTab === 'recordings' ? recordings.length : jobs.length}
          </span>
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              className={`${styles.rigBtn} ${liveRig.activeRig ? styles.rigBtnActive : ''}`}
              aria-label={
                liveRig.activeRig
                  ? t('songs.playRig', { name: liveRig.activeRig.name })
                  : `${t('tabs.rig')}: ${t('songs.bypass')}`
              }
              aria-haspopup="dialog"
              aria-expanded={rigPickerOpen}
              onClick={() => setRigPickerOpen(true)}
            >
              {liveRig.isLive && <span className={styles.liveDot} aria-hidden="true" />}
              <span className="material-symbols-outlined" aria-hidden="true">speaker</span>
              <span className={styles.rigBtnLabel}>
                {liveRig.activeRig?.name ?? t('tabs.rig')}
              </span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon="sync"
              className={styles.syncBtn}
              aria-haspopup="dialog"
              aria-expanded={syncSheetOpen}
              onClick={() => setSyncSheetOpen(true)}
            >
              {t('songs.sync')}
            </Button>
          </>
        }
      />

      {recordingEnabled && (
        <div
          className={styles.segmentBar}
          role="tablist"
          aria-label={t('songs.studioTabs')}
          onKeyDown={handleStudioTabKeyDown}
        >
          <button
            ref={songsTabRef}
            id={`${studioTabId}-tab-songs`}
            type="button"
            role="tab"
            tabIndex={activeTab === 'songs' ? 0 : -1}
            aria-selected={activeTab === 'songs'}
            aria-controls={`${studioTabId}-panel`}
            className={`${styles.segmentBtn} ${activeTab === 'songs' ? styles.segmentBtnActive : ''}`}
            onClick={() => selectStudioTab('songs')}
          >
            <span>{t('songs.title')}</span>
            <span className={`${styles.segmentCount} mono-tabular`}>{jobs.length}</span>
          </button>
          <button
            ref={recordingsTabRef}
            id={`${studioTabId}-tab-recordings`}
            type="button"
            role="tab"
            tabIndex={activeTab === 'recordings' ? 0 : -1}
            aria-selected={activeTab === 'recordings'}
            aria-controls={`${studioTabId}-panel`}
            className={`${styles.segmentBtn} ${activeTab === 'recordings' ? styles.segmentBtnActive : ''}`}
            onClick={() => selectStudioTab('recordings')}
          >
            <span>{t('recordings.tabRecordings')}</span>
            <span className={`${styles.segmentCount} mono-tabular`}>{recordings.length}</span>
          </button>
        </div>
      )}

      <div
        id={`${studioTabId}-panel`}
        role={recordingEnabled ? 'tabpanel' : undefined}
        aria-labelledby={
          recordingEnabled ? `${studioTabId}-tab-${activeTab}` : undefined
        }
      >
      {recordingEnabled && activeTab === 'recordings' ? (
        <MobileRecordingsLibrary
          apiBaseUrl={apiBaseUrl}
          syncStatus={syncStatus}
          initialFilter={initialFilter}
          initialQuery={initialQuery}
          onOpenSyncSheet={() => setSyncSheetOpen(true)}
          onSyncStatusChanged={(nextStatus) => setSyncStatus(nextStatus)}
        />
      ) : loading && jobs.length === 0 ? (
        <div className={styles.loadingState} role="status" aria-live="polite" aria-busy="true">
          <span className={`material-symbols-outlined ${styles.loadingIcon}`} aria-hidden="true">
            progress_activity
          </span>
          <p className={styles.loadingTitle}>{t('songs.loadingLibrary')}</p>
        </div>
      ) : !loading && jobs.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
            album
          </span>
          <p className={styles.emptyTitle}>{t('songs.emptyMobile')}</p>
          <p className={styles.emptyHint}>
            {t('songs.syncHint')}
          </p>
          <Button
            variant="primary"
            icon="sync"
            aria-haspopup="dialog"
            aria-expanded={syncSheetOpen}
            onClick={() => setSyncSheetOpen(true)}
          >
            {t('sync.syncSongsBtn')}
          </Button>
        </div>
      ) : (
        <div className={styles.songGrid} role="list">
          {jobs.map((job) => {
            const meta = getTrackDisplayMetadata(job);
            const bpm = job.median_bpm
              ? t('songs.bpmValue', { bpm: Math.round(job.median_bpm) })
              : null;
            const dur = job.duration_seconds ? formatTrackTime(job.duration_seconds) : null;
            const takeCount = takesBySongId.get(job.id) ?? 0;
            const takeBadge =
              takeCount > 0
                ? t(
                    takeCount === 1
                      ? 'recordings.takeSingularCount'
                      : 'recordings.takePluralCount',
                    { count: takeCount },
                  )
                : null;
            const detail = [meta.artist, bpm, dur, takeBadge].filter(Boolean).join(' · ');
            return (
              <div key={job.id} className={styles.songCard} role="listitem">
                <button
                  type="button"
                  className={styles.songOpenBtn}
                  onClick={() => selectSongId(job.id)}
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
      </div>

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

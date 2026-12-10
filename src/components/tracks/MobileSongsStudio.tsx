import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { deleteSyncedSong, getDeviceSyncStatus, type DeviceSyncStatus } from '../../sync/syncApi';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { listTrackJobs } from '../../tracks/tracksApi';
import type { TrackJobRecord } from '../../tracks/types';
import { DeviceSyncCard } from '../settings/DeviceSyncCard';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, Card, ModalDialog } from '../ui/Primitives';
import { StemMixer } from './StemMixer';
import { TrackLibraryView } from './TrackLibraryView';
import styles from './MobileSongsStudio.module.css';

interface MobileSongsStudioProps {
  /** Optional seeded jobs for deterministic mobile preview & screenshot inspection. */
  readonly previewJobs?: readonly TrackJobRecord[];
  readonly previewApiBaseUrl?: string;
}

export function MobileSongsStudio({
  previewJobs,
  previewApiBaseUrl,
}: MobileSongsStudioProps) {
  const { t } = useI18n();
  const [syncStatus, setSyncStatus] = useState<DeviceSyncStatus | null>(null);
  const [jobs, setJobs] = useState<TrackJobRecord[]>(() => (previewJobs ? [...previewJobs] : []));
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [showSyncDrawer, setShowSyncDrawer] = useState(false);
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
        const list = await listTrackJobs(st.syncedTracksApiUrl).catch(() => []);
        setJobs(list);
      } else {
        setJobs([]);
      }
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
          const list = await listTrackJobs(st.syncedTracksApiUrl).catch(() => []);
          if (active) setJobs(list);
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
      <div className={styles.page}>
        <StemMixer
          apiBaseUrl={apiBaseUrl}
          job={selectedJob}
          onBackToLibrary={() => setSelectedJobId(null)}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerCopy}>
          <span className={styles.kicker}>Mobile Song Studio</span>
          <h1 className={styles.title}>{t('nav.songs')}</h1>
          <p className={styles.subtitle}>{t('sync.mobileSongsSubtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            variant={showSyncDrawer ? 'secondary' : 'primary'}
            size="sm"
            icon="sync"
            onClick={() => setShowSyncDrawer((prev) => !prev)}
          >
            {showSyncDrawer ? t('common.close') : t('sync.syncSongsBtn')}
          </Button>
        </div>
      </header>

      {(showSyncDrawer || (!loading && jobs.length === 0)) && (
        <DeviceSyncCard
          forceMobileClientPreview={Boolean(previewJobs)}
          onSongsSynced={() => {
            void loadLocalSongs();
          }}
        />
      )}

      {!loading && jobs.length === 0 ? (
        <Card className={styles.emptyCard}>
          <div className={styles.featurePills}>
            <Badge tone="accent">8-Stem Mixer</Badge>
            <Badge tone="neutral">Offline Playback</Badge>
            <Badge tone="neutral">A–B Loop &amp; Speed</Badge>
            <Badge tone="neutral">Smart Metronome</Badge>
          </div>
          <p className={styles.emptyHint}>{t('sync.mobileSongsEmpty')}</p>
        </Card>
      ) : (
        apiBaseUrl && (
          <TrackLibraryView
            apiBaseUrl={apiBaseUrl}
            jobs={jobs}
            isEngineReady
            isLoading={loading}
            onAddNewTrack={() => setShowSyncDrawer(true)}
            onOpenTrack={(jobId) => setSelectedJobId(jobId)}
            onContextMenuTrack={() => {}}
            onRequestDeleteJob={(job) => setPendingDelete(job)}
          />
        )
      )}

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
        <p className={styles.subtitle}>
          Remove synced stems for <strong>{pendingDeleteTitle}</strong> from this phone?
        </p>
      </ModalDialog>
    </div>
  );
}

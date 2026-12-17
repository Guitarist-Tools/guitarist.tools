import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import {
  listMobileRecordings,
  subscribeMobileRecordingsChanged,
  subscribeRecordingSyncProgress,
  syncAllMobileRecordings,
  syncMobileRecordingToComputer,
} from '../../recordings/mobileRecordingApi';
import {
  buildRecordingAudioUrl,
  computeRecordingsSyncCounts,
  filterRecordings,
  formatRecordingSize,
  formatTakeDuration,
  getCaptureModeLabelKey,
  resolveDefaultAuditionTrack,
} from '../../recordings/mobileRecordingMath';
import type {
  RecordingFilterId,
  RecordingSyncProgressEvent,
  RecordingTake,
} from '../../recordings/mobileRecordingTypes';
import { setAutoSyncRecordings, type DeviceSyncStatus } from '../../sync/syncApi';
import { showAppToast } from '../ui/AppToast';
import { MobileTakesSheet } from './MobileTakesSheet';
import { pauseAudioAndSelectTake } from './takeReviewHelpers';
import styles from './MobileRecordingsLibrary.module.css';

interface MobileRecordingsLibraryProps {
  readonly apiBaseUrl: string | null;
  readonly syncStatus: DeviceSyncStatus | null;
  readonly initialFilter?: RecordingFilterId;
  readonly initialQuery?: string;
  readonly onOpenSyncSheet: () => void;
  readonly onSyncStatusChanged?: (status: DeviceSyncStatus) => void;
}

const FILTER_OPTIONS: readonly { readonly id: RecordingFilterId; readonly labelKey: TranslationKey }[] = [
  { id: 'all', labelKey: 'recordings.filterAll' },
  { id: 'song_take', labelKey: 'recordings.filterSongTakes' },
  { id: 'rig_jam', labelKey: 'recordings.filterRigJams' },
  { id: 'starred', labelKey: 'recordings.filterStarred' },
  { id: 'has_di', labelKey: 'recordings.filterHasDi' },
];

export function MobileRecordingsLibrary({
  apiBaseUrl,
  syncStatus,
  initialFilter = 'all',
  initialQuery = '',
  onOpenSyncSheet,
  onSyncStatusChanged,
}: MobileRecordingsLibraryProps) {
  const { t } = useI18n();
  const [takes, setTakes] = useState<RecordingTake[]>([]);
  const [loading, setLoading] = useState(true);
  const [trackedInitialFilter, setTrackedInitialFilter] = useState<RecordingFilterId>(initialFilter);
  const [filter, setFilter] = useState<RecordingFilterId>(initialFilter);
  if (trackedInitialFilter !== initialFilter) {
    setTrackedInitialFilter(initialFilter);
    setFilter(initialFilter);
  }
  const [trackedInitialQuery, setTrackedInitialQuery] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  if (trackedInitialQuery !== initialQuery) {
    setTrackedInitialQuery(initialQuery);
    setQuery(initialQuery);
  }
  const [selectedTake, setSelectedTake] = useState<RecordingTake | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncAllBusy, setSyncAllBusy] = useState(false);
  const [progressByTake, setProgressByTake] = useState<Record<string, RecordingSyncProgressEvent>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const loadTakes = useCallback(async () => {
    try {
      const list = await listMobileRecordings();
      setTakes(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const audioEl = audioRef.current;
    void loadTakes();
    const unsubChanged = subscribeMobileRecordingsChanged(() => {
      void loadTakes();
    });
    let active = true;
    let unsubProgress: (() => void) | null = null;
    void subscribeRecordingSyncProgress((ev) => {
      if (!active) return;
      setProgressByTake((prev) => ({ ...prev, [ev.recordingId]: ev }));
    }).then((fn) => {
      if (active) unsubProgress = fn;
      else fn();
    });
    return () => {
      active = false;
      unsubChanged();
      unsubProgress?.();
      audioEl?.pause();
    };
  }, [loadTakes]);

  const filteredTakes = useMemo(
    () => filterRecordings(takes, { filter, query }),
    [takes, filter, query],
  );
  const syncCounts = useMemo(() => computeRecordingsSyncCounts(takes), [takes]);

  const openTakeReview = (take: RecordingTake) => {
    pauseAudioAndSelectTake(audioRef.current, () => setPlayingId(null), setSelectedTake, take);
  };

  const handleTogglePlay = (take: RecordingTake) => {
    const el = audioRef.current;
    if (!el) return;
    if (playingId === take.id) {
      el.pause();
      setPlayingId(null);
      return;
    }
    const track = resolveDefaultAuditionTrack(take);
    const url = buildRecordingAudioUrl(apiBaseUrl, take.id, track);
    if (!url) {
      openTakeReview(take);
      return;
    }
    el.src = url;
    void el
      .play()
      .then(() => setPlayingId(take.id))
      .catch(() => {
        setPlayingId(null);
        openTakeReview(take);
      });
  };

  const handleSyncSingle = async (take: RecordingTake) => {
    if (!syncStatus?.isPaired) {
      onOpenSyncSheet();
      return;
    }
    setSyncingId(take.id);
    try {
      await syncMobileRecordingToComputer(take.id);
      await loadTakes();
      showAppToast({ tone: 'success', message: t('recordings.syncedToast', { title: take.title }) });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncAll = async () => {
    if (!syncStatus?.isPaired) {
      onOpenSyncSheet();
      return;
    }
    setSyncAllBusy(true);
    try {
      const res = await syncAllMobileRecordings();
      await loadTakes();
      showAppToast({
        tone: 'success',
        message:
          res.syncedCount > 0
            ? res.syncedCount === 1
              ? t('recordings.syncedOneToast')
              : t('recordings.syncedManyToast', { count: res.syncedCount })
            : t('recordings.allOnComputerToast'),
      });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncAllBusy(false);
    }
  };

  const handleToggleAutoSync = async () => {
    const next = !(syncStatus?.autoSyncRecordings ?? false);
    try {
      const updated = await setAutoSyncRecordings(next);
      if (updated) onSyncStatusChanged?.(updated);
      showAppToast({
        tone: 'info',
        message: next
          ? t('recordings.autoSyncEnabledToast')
          : t('recordings.autoSyncPausedToast'),
      });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const computerName = syncStatus?.pairedDeviceName ?? t('recordings.defaultComputer');

  return (
    <div className={styles.wrap}>
      <audio ref={audioRef} onEnded={() => setPlayingId(null)} />

      <div className={styles.syncCard}>
        <div className={styles.syncCardTop}>
          <div className={styles.syncMeta}>
            <span className={styles.syncTitle}>
              <span className="material-symbols-outlined" aria-hidden="true">
                laptop_mac
              </span>
              <span>{syncStatus?.isPaired ? computerName : t('recordings.wifiSyncTitle')}</span>
            </span>
            <span className={`${styles.syncSub} mono-tabular`}>
              {syncStatus?.isPaired
                ? syncCounts.unsynced > 0
                  ? t('recordings.syncStatusPending', {
                      unsynced: syncCounts.unsynced,
                      synced: syncCounts.synced,
                    })
                  : t('recordings.syncStatusDone', { synced: syncCounts.synced })
                : t('recordings.pairHint')}
            </span>
          </div>

          <button
            type="button"
            className={styles.syncAllBtn}
            disabled={syncAllBusy || (syncStatus?.isPaired && syncCounts.unsynced === 0)}
            onClick={() => void handleSyncAll()}
          >
            {syncStatus?.isPaired
              ? syncAllBusy
                ? t('recordings.syncing')
                : t('recordings.syncAll')
              : t('recordings.pairComputer')}
          </button>
        </div>

        {syncStatus?.isPaired && (
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(syncStatus.autoSyncRecordings)}
            className={styles.autoSyncRow}
            onClick={() => void handleToggleAutoSync()}
          >
            <span className={styles.autoSyncLabel}>{t('recordings.autoSyncLabel')}</span>
            <span
              className={`${styles.switchTrack} ${syncStatus.autoSyncRecordings ? styles.switchTrackOn : ''}`}
              aria-hidden="true"
            >
              <span className={styles.switchThumb} />
            </span>
          </button>
        )}
      </div>

      <div className={styles.searchWrap}>
        <span className="material-symbols-outlined" aria-hidden="true">
          search
        </span>
        <input
          type="search"
          className={styles.searchInput}
          placeholder={t('recordings.searchPlaceholder')}
          aria-label={t('recordings.searchAria')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className={styles.filterRow} role="group" aria-label={t('recordings.filterAria')}>
        {FILTER_OPTIONS.map((opt) => {
          const active = filter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              className={`${styles.filterPill} ${active ? styles.filterPillActive : ''}`}
              onClick={() => setFilter(opt.id)}
            >
              {t(opt.labelKey)}
            </button>
          );
        })}
      </div>

      {loading && takes.length === 0 ? (
        <div className={styles.loadingState} role="status" aria-live="polite" aria-busy="true">
          <span className={`material-symbols-outlined ${styles.loadingIcon}`} aria-hidden="true">
            progress_activity
          </span>
          <p className={styles.loadingTitle}>{t('recordings.loading')}</p>
        </div>
      ) : !loading && filteredTakes.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
            mic
          </span>
          <p className={styles.emptyTitle}>
            {takes.length === 0 ? t('recordings.emptyTitle') : t('recordings.noMatchTitle')}
          </p>
          <p className={styles.emptyHint}>
            {takes.length === 0
              ? t('recordings.emptyHint')
              : t('recordings.noMatchHint')}
          </p>
        </div>
      ) : (
        <div className={styles.list} role="list">
          {filteredTakes.map((take) => {
            const isThisPlaying = playingId === take.id;
            const prog = progressByTake[take.id];
            const isUploading = syncingId === take.id || (syncAllBusy && !take.syncedToDesktop);
            const peaks = take.mixPeaks.length > 0 ? take.mixPeaks : take.wetPeaks;
            const contextLabel =
              take.source === 'song_take'
                ? take.songTitle ?? t('recordings.songTakeLabel')
                : take.rigName ?? t('recordings.rigJamLabel');

            return (
              <div key={take.id} className={styles.takeCard} role="listitem">
                <div className={styles.takeTop}>
                  <button
                    type="button"
                    className={styles.playCircle}
                    aria-label={
                      isThisPlaying
                        ? t('recordings.pauseNamed', { title: take.title })
                        : t('recordings.playNamed', { title: take.title })
                    }
                    onClick={() => handleTogglePlay(take)}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {isThisPlaying ? 'pause' : 'play_arrow'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className={styles.takeMainBtn}
                    onClick={() => openTakeReview(take)}
                  >
                    <div className={styles.takeTitleRow}>
                      <span className={styles.takeTitle}>{take.title}</span>
                      {take.starred && (
                        <span className={styles.starMark}>
                          <span aria-hidden="true">★</span>
                          <span className="sr-only">{t('recordings.starredSr')}</span>
                        </span>
                      )}
                    </div>
                    <div className={`${styles.takeMeta} mono-tabular`}>
                      <span>{contextLabel}</span>
                      <span>·</span>
                      <span>{t(getCaptureModeLabelKey(take.captureMode))}</span>
                      <span>·</span>
                      <span>{formatTakeDuration(take.durationSec)}</span>
                      <span>·</span>
                      <span>{formatRecordingSize(take.totalBytes)}</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    className={`${styles.syncChip} ${take.syncedToDesktop ? styles.syncChipDone : ''}`}
                    disabled={isUploading}
                    onClick={() => void handleSyncSingle(take)}
                  >
                    {isUploading
                      ? `${prog?.percent ?? 0}%`
                      : take.syncedToDesktop
                        ? t('recordings.syncedChip')
                        : t('recordings.syncChip')}
                  </button>
                </div>

                <button
                  type="button"
                  className={styles.miniWaveBtn}
                  aria-label={t('recordings.inspectNamed', { title: take.title })}
                  onClick={() => openTakeReview(take)}
                >
                  {(peaks.length > 0 ? peaks.slice(0, 48) : Array.from({ length: 32 }, () => 0.35)).map(
                    (p, idx) => (
                      <span
                        key={idx}
                        className={styles.miniBar}
                        style={{ height: `${Math.max(16, Math.min(100, Math.round(p * 100)))}%` }}
                      />
                    ),
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <MobileTakesSheet
        open={Boolean(selectedTake)}
        take={selectedTake}
        apiBaseUrl={apiBaseUrl}
        onClose={() => setSelectedTake(null)}
        onTakeUpdated={(updated) => {
          setSelectedTake((cur) => (cur?.id === updated.id ? updated : cur));
          setTakes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        }}
        onTakeDeleted={(id) => {
          setSelectedTake(null);
          setTakes((prev) => prev.filter((item) => item.id !== id));
        }}
      />
    </div>
  );
}

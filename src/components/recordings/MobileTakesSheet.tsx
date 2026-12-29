import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import {
  deleteMobileRecording,
  exportMobileRecording,
  shareMobileRecording,
  subscribeRecordingSyncProgress,
  syncMobileRecordingToComputer,
  trimMobileRecording,
  updateMobileRecording,
} from '../../recordings/mobileRecordingApi';
import {
  buildRecordingAudioUrl,
  clampTrimRange,
  formatLiveRecTimer,
  formatRecordingSize,
  formatTakeDuration,
  getAvailableAuditionTracks,
  resolveDefaultAuditionTrack,
} from '../../recordings/mobileRecordingMath';
import type {
  AuditionTrackKind,
  RecordingSyncProgressEvent,
  RecordingTake,
} from '../../recordings/mobileRecordingTypes';
import { showAppToast } from '../ui/AppToast';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import { TakeWaveformCropper } from './TakeWaveformCropper';
import { commitTakeTitleDraft, type TitleCommitInFlight } from './takeReviewHelpers';
import styles from './MobileTakesSheet.module.css';

interface MobileTakesSheetProps {
  readonly open: boolean;
  readonly take: RecordingTake | null;
  readonly takes?: readonly RecordingTake[];
  readonly apiBaseUrl: string | null;
  readonly onClose: () => void;
  readonly onSelectTake?: (take: RecordingTake) => void;
  readonly onAnalyzeTake?: (take: RecordingTake) => void;
  readonly onViewAllTakes?: () => void;
  readonly onTakeUpdated?: (take: RecordingTake) => void;
  readonly onTakeDeleted?: (id: string) => void;
}

const TRACK_LABEL_KEYS: Record<AuditionTrackKind, TranslationKey> = {
  mix: 'recordings.track.mix',
  wet: 'recordings.track.wet',
  dry_di: 'recordings.track.dryDi',
};

export function MobileTakesSheet({
  open,
  take,
  takes,
  apiBaseUrl,
  onClose,
  onSelectTake,
  onAnalyzeTake,
  onViewAllTakes,
  onTakeUpdated,
  onTakeDeleted,
}: MobileTakesSheetProps) {
  const { t } = useI18n();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackTabListId = useId();
  const trackTabRefs = useRef<Partial<Record<AuditionTrackKind, HTMLButtonElement | null>>>({});
  const scrubbingRef = useRef(false);
  const enforceTrimStopRef = useRef(true);
  const pendingSeekRef = useRef<number | null>(null);
  const titleSaveInFlightRef = useRef<TitleCommitInFlight | null>(null);
  const playheadListenersRef = useRef(new Set<(sec: number) => void>());
  const livePlayheadRef = useRef(0);
  const lastUiWholeSecRef = useRef(-1);
  const [titleDraft, setTitleDraft] = useState('');
  const [activeTrack, setActiveTrack] = useState<AuditionTrackKind>('wet');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [audioReloadSeq, setAudioReloadSeq] = useState(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [syncProgress, setSyncProgress] = useState<RecordingSyncProgressEvent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const takeId = take?.id ?? null;
  const takeAudioKey = take ? `${take.id}:${take.totalBytes}:${take.durationSec.toFixed(2)}` : null;
  const takeTitleKey = take ? `${take.id}:${take.title}` : null;
  const [trackedAudioKey, setTrackedAudioKey] = useState<string | null>(null);
  const [trackedTitleKey, setTrackedTitleKey] = useState<string | null>(null);
  const [trackedOpen, setTrackedOpen] = useState(open);
  if (trackedOpen !== open) {
    setTrackedOpen(open);
    setConfirmDelete(false);
  }
  if (take && trackedTitleKey !== takeTitleKey) {
    setTrackedTitleKey(takeTitleKey);
    setTitleDraft(take.title);
  }
  if (take && trackedAudioKey !== takeAudioKey) {
    setTrackedAudioKey(takeAudioKey);
    setActiveTrack(resolveDefaultAuditionTrack(take));
    setTrimStart(0);
    setTrimEnd(Number(Math.max(0.5, take.durationSec).toFixed(2)));
    setPlayheadSec(0);
    setIsPlaying(false);
    setConfirmDelete(false);
    setSyncProgress(null);
  }

  useEffect(() => {
    if (!open || !takeId) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeRecordingSyncProgress((ev) => {
      if (active && ev.recordingId === takeId) {
        setSyncProgress(ev);
      }
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [open, takeId]);

  useEffect(() => {
    scrubbingRef.current = false;
    pendingSeekRef.current = null;
    livePlayheadRef.current = 0;
    lastUiWholeSecRef.current = 0;
    playheadListenersRef.current.forEach((fn) => fn(0));
    if (!open && audioRef.current) {
      audioRef.current.pause();
    }
  }, [open, takeAudioKey]);

  const publishPlayhead = useCallback((sec: number, forceUiSync: boolean) => {
    livePlayheadRef.current = sec;
    playheadListenersRef.current.forEach((fn) => fn(sec));
    const whole = Math.floor(sec);
    if (forceUiSync || whole !== lastUiWholeSecRef.current) {
      lastUiWholeSecRef.current = whole;
      setPlayheadSec(sec);
    }
  }, []);

  const subscribePlayhead = useCallback((listener: (sec: number) => void) => {
    playheadListenersRef.current.add(listener);
    listener(livePlayheadRef.current);
    return () => {
      playheadListenersRef.current.delete(listener);
    };
  }, []);

  // Smooth 60fps playhead tracking while audio is playing (imperative ref updates, whole-second React updates).
  useEffect(() => {
    if (!open || !isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el && !scrubbingRef.current) {
        const t = el.currentTime;
        if (enforceTrimStopRef.current && t >= trimEnd - 0.03) {
          el.pause();
          el.currentTime = trimEnd;
          publishPlayhead(trimEnd, true);
          setIsPlaying(false);
          return;
        }
        publishPlayhead(t, false);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, isPlaying, trimEnd, publishPlayhead]);

  const availableTracks = useMemo(
    () => (take ? getAvailableAuditionTracks(take) : []),
    [take],
  );
  const audioUrl = useMemo(
    () =>
      take
        ? buildRecordingAudioUrl(
            apiBaseUrl,
            take.id,
            activeTrack,
            take.totalBytes + audioReloadSeq,
          )
        : null,
    [apiBaseUrl, take, activeTrack, audioReloadSeq],
  );

  const safeDur = Math.max(0.5, take?.durationSec ?? 0.5);

  const handleSeek = useCallback(
    (targetSec: number) => {
      const clamped = Math.max(0, Math.min(safeDur, targetSec));
      // Allow freely auditioning past trimEnd if the user intentionally scrubs into the tail.
      enforceTrimStopRef.current = clamped < trimEnd - 0.05;
      publishPlayhead(clamped, true);
      const el = audioRef.current;
      if (el) {
        if (el.readyState < 1) {
          pendingSeekRef.current = clamped;
        } else {
          pendingSeekRef.current = null;
          try {
            el.currentTime = clamped;
          } catch {
            pendingSeekRef.current = clamped;
          }
        }
      }
    },
    [publishPlayhead, safeDur, trimEnd],
  );

  const handleTrimChange = useCallback(
    (nextStart: number, nextEnd: number) => {
      setTrimStart(nextStart);
      setTrimEnd(nextEnd);
      const el = audioRef.current;
      const curSec = livePlayheadRef.current;
      // Keep playhead aligned when dragging handles while paused or when outside the new range.
      if (!isPlaying || curSec < nextStart || curSec > nextEnd) {
        const nextPlayhead =
          Math.abs(nextStart - trimStart) >= Math.abs(nextEnd - trimEnd)
            ? nextStart
            : Math.min(curSec, nextEnd);
        const clamped = Math.max(nextStart, Math.min(nextEnd, nextPlayhead));
        publishPlayhead(clamped, true);
        enforceTrimStopRef.current = true;
        if (el) {
          if (el.readyState < 1) {
            pendingSeekRef.current = clamped;
          } else {
            pendingSeekRef.current = null;
            try {
              el.currentTime = clamped;
            } catch {
              pendingSeekRef.current = clamped;
            }
          }
        }
      }
    },
    [isPlaying, publishPlayhead, trimEnd, trimStart],
  );

  if (!take) return null;

  const peaks = activeTrack === 'mix' && take.mixPeaks.length > 0 ? take.mixPeaks : take.wetPeaks;
  const hasTrimChange = trimStart > 0.05 || trimEnd < safeDur - 0.05;

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) {
      showAppToast({ tone: 'info', message: t('recordings.playbackRequiresStream') });
      return;
    }
    if (isPlaying) {
      el.pause();
      publishPlayhead(el.currentTime, true);
      setIsPlaying(false);
    } else {
      const curSec = livePlayheadRef.current;
      const targetStart =
        curSec < trimStart || curSec >= trimEnd - 0.05 ? trimStart : curSec;
      if (Math.abs(el.currentTime - targetStart) > 0.12) {
        if (el.readyState < 1) {
          pendingSeekRef.current = targetStart;
        } else {
          try {
            el.currentTime = targetStart;
          } catch {
            pendingSeekRef.current = targetStart;
          }
        }
      }
      publishPlayhead(targetStart, true);
      enforceTrimStopRef.current = targetStart < trimEnd - 0.05;
      void el.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    }
  };

  const handleSaveTitle = (draftValue = titleDraft) =>
    commitTakeTitleDraft({
      draftValue,
      take,
      inFlightRef: titleSaveInFlightRef,
      updateTake: updateMobileRecording,
      onUpdated: onTakeUpdated,
      onError: (err) =>
        showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) }),
    });

  const handleCloseSheet = () => {
    setConfirmDelete(false);
    void handleSaveTitle();
    onClose();
  };

  const handleToggleStar = async () => {
    try {
      const updated = await updateMobileRecording({ id: take.id, starred: !take.starred });
      onTakeUpdated?.(updated);
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleApplyTrim = async () => {
    setBusyAction('trim');
    try {
      const clamped = clampTrimRange(trimStart, trimEnd, safeDur);
      const updated = await trimMobileRecording({
        id: take.id,
        startSec: clamped.startSec,
        endSec: clamped.endSec,
      });
      audioRef.current?.pause();
      setIsPlaying(false);
      setTrimStart(0);
      setTrimEnd(Number(updated.durationSec.toFixed(2)));
      publishPlayhead(0, true);
      setAudioReloadSeq((n) => n + 1);
      onTakeUpdated?.(updated);
      showAppToast({
        tone: 'success',
        message: t('recordings.trimmedToast', { duration: formatTakeDuration(updated.durationSec) }),
      });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetTrim = () => {
    setTrimStart(0);
    setTrimEnd(Number(safeDur.toFixed(2)));
  };

  const handleShare = async () => {
    setBusyAction('share');
    try {
      await shareMobileRecording(take.id, activeTrack);
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExport = async () => {
    setBusyAction('export');
    try {
      const res = await exportMobileRecording(take.id, activeTrack);
      showAppToast({ tone: 'success', message: t('recordings.exportedToast', { file: res.fileName }) });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSync = async () => {
    setBusyAction('sync');
    try {
      const updated = await syncMobileRecordingToComputer(take.id);
      onTakeUpdated?.(updated);
      showAppToast({ tone: 'success', message: t('recordings.syncedToComputerToast') });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
      setSyncProgress(null);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusyAction('delete');
    try {
      await deleteMobileRecording(take.id);
      setConfirmDelete(false);
      onTakeDeleted?.(take.id);
      onClose();
      showAppToast({ tone: 'info', message: t('recordings.deletedToast') });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const metaLine = [
    take.source === 'song_take' ? take.songTitle : take.rigName,
    t('recordings.wavMeta', { khz: Math.round(take.sampleRate / 1000) }),
    formatTakeDuration(take.durationSec),
    formatRecordingSize(take.totalBytes),
  ]
    .filter(Boolean)
    .join(' · ');

  const hasTakeSwitcher = Boolean(takes && takes.length > 1 && onSelectTake);

  return (
    <MobileActionSheet open={open} onClose={handleCloseSheet} title={t('recordings.sheetTitle')}>
      <div className={styles.stack}>
        {(hasTakeSwitcher || onViewAllTakes) && (
          <div className={styles.switcherSection}>
            <div className={styles.switcherHeader}>
              <span className={`${styles.switcherCount} mono-tabular`}>
                {takes && takes.length > 0
                  ? t(
                      takes.length === 1
                        ? 'recordings.savedTakeCountOne'
                        : 'recordings.savedTakesCount',
                      { count: takes.length },
                    )
                  : t('recordings.savedTakeFallback')}
              </span>
              {onViewAllTakes && (
                <button
                  type="button"
                  className={styles.viewAllBtn}
                  onClick={() => {
                    void handleSaveTitle();
                    onViewAllTakes();
                  }}
                >
                  <span>{t('recordings.viewAllTakes')}</span>
                  <span className="material-symbols-outlined" aria-hidden="true">
                    chevron_right
                  </span>
                </button>
              )}
            </div>

            {hasTakeSwitcher && takes && onSelectTake && (
              <div
                className={styles.takeSwitcherRow}
                role="group"
                aria-label={t('recordings.switchTakeAria')}
              >
                {takes.map((item, idx) => {
                  const selected = item.id === take.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      className={`${styles.takeChip} ${selected ? styles.takeChipActive : ''}`}
                      onClick={() => {
                        if (selected) return;
                        void handleSaveTitle();
                        audioRef.current?.pause();
                        scrubbingRef.current = false;
                        pendingSeekRef.current = null;
                        setIsPlaying(false);
                        onSelectTake(item);
                      }}
                    >
                      <span className={styles.takeChipTitle}>
                        {item.starred ? '★ ' : ''}
                        {item.title || t('recordings.takeTitleFallback', { number: takes.length - idx })}
                      </span>
                      <span className={`${styles.takeChipDur} mono-tabular`}>
                        {formatTakeDuration(item.durationSec)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className={styles.titleRow}>
          <input
            type="text"
            className={styles.titleInput}
            aria-label={t('recordings.takeTitleAria')}
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void handleSaveTitle()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSaveTitle(e.currentTarget.value);
                e.currentTarget.blur();
              }
            }}
          />
          <button
            type="button"
            className={`${styles.starBtn} ${take.starred ? styles.starBtnActive : ''}`}
            aria-label={take.starred ? t('recordings.unstarTake') : t('recordings.starTake')}
            aria-pressed={take.starred}
            onClick={() => void handleToggleStar()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {take.starred ? 'star' : 'star_outline'}
            </span>
          </button>
        </div>

        <p className={`${styles.metaLine} mono-tabular`}>{metaLine}</p>

        {availableTracks.length > 1 && (
          <div
            className={styles.trackSwitch}
            role="tablist"
            aria-label={t('recordings.auditionTrackAria')}
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
              const currentIdx = availableTracks.indexOf(activeTrack);
              const last = availableTracks.length - 1;
              const nextIdx =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? last
                    : (Math.max(0, currentIdx) + (e.key === 'ArrowLeft' ? -1 : 1) + availableTracks.length) %
                      availableTracks.length;
              const nextTrack = availableTracks[nextIdx];
              if (!nextTrack) return;
              e.preventDefault();
              audioRef.current?.pause();
              scrubbingRef.current = false;
              pendingSeekRef.current = null;
              setIsPlaying(false);
              publishPlayhead(trimStart, true);
              setActiveTrack(nextTrack);
              trackTabRefs.current[nextTrack]?.focus();
            }}
          >
            {availableTracks.map((track) => {
              const selected = activeTrack === track;
              return (
                <button
                  key={track}
                  ref={(el) => {
                    trackTabRefs.current[track] = el;
                  }}
                  id={`${trackTabListId}-tab-${track}`}
                  type="button"
                  role="tab"
                  tabIndex={selected ? 0 : -1}
                  aria-selected={selected}
                  aria-controls={`${trackTabListId}-panel`}
                  className={`${styles.trackTab} ${selected ? styles.trackTabActive : ''}`}
                  onClick={() => {
                    audioRef.current?.pause();
                    scrubbingRef.current = false;
                    pendingSeekRef.current = null;
                    setIsPlaying(false);
                    publishPlayhead(trimStart, true);
                    setActiveTrack(track);
                  }}
                >
                  {t(TRACK_LABEL_KEYS[track])}
                </button>
              );
            })}
          </div>
        )}

        <div
          id={`${trackTabListId}-panel`}
          role={availableTracks.length > 1 ? 'tabpanel' : undefined}
          aria-labelledby={
            availableTracks.length > 1 ? `${trackTabListId}-tab-${activeTrack}` : undefined
          }
        >
        <TakeWaveformCropper
          peaks={peaks}
          durationSec={safeDur}
          playheadSec={playheadSec}
          isPlaying={isPlaying}
          subscribePlayhead={subscribePlayhead}
          trimStart={trimStart}
          trimEnd={trimEnd}
          markers={take.markers}
          onSeek={handleSeek}
          onScrubStateChange={(scrubbing) => {
            scrubbingRef.current = scrubbing;
          }}
          onTrimChange={handleTrimChange}
        />

        <div className={styles.transportRow}>
          <button
            type="button"
            className={styles.playBtn}
            aria-label={isPlaying ? t('recordings.pauseTake') : t('recordings.playTake')}
            onClick={handleTogglePlay}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {isPlaying ? 'pause' : 'play_arrow'}
            </span>
          </button>

          <div className={styles.timeMeta}>
            <span className={`${styles.timeMain} mono-tabular`}>
              {formatLiveRecTimer(playheadSec)} / {formatLiveRecTimer(safeDur)}
            </span>
            <span className={`${styles.timeSub} mono-tabular`}>
              {hasTrimChange
                ? t('recordings.cropRange', {
                    start: formatTakeDuration(trimStart),
                    end: formatTakeDuration(trimEnd),
                  })
                : t('recordings.cropHint')}
            </span>
          </div>

          {hasTrimChange && (
            <div className={styles.trimActionGroup}>
              <button
                type="button"
                className={styles.resetTrimBtn}
                disabled={busyAction !== null}
                aria-label={t('recordings.resetCropAria')}
                onClick={handleResetTrim}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  restart_alt
                </span>
              </button>
              <button
                type="button"
                className={styles.applyTrimBtn}
                disabled={busyAction !== null}
                onClick={() => void handleApplyTrim()}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  content_cut
                </span>
                <span>{busyAction === 'trim' ? t('recordings.trimming') : t('recordings.applyTrim')}</span>
              </button>
            </div>
          )}
        </div>
        </div>

        {audioUrl && (
          <audio
            ref={audioRef}
            src={audioUrl}
            preload="metadata"
            onLoadedMetadata={(e) => {
              if (pendingSeekRef.current !== null) {
                const target = Math.max(0, Math.min(safeDur, pendingSeekRef.current));
                pendingSeekRef.current = null;
                try {
                  e.currentTarget.currentTime = target;
                } catch {
                  // Ignore seek errors on transient reloads.
                }
              }
            }}
            onTimeUpdate={(e) => {
              if (scrubbingRef.current) return;
              const t = e.currentTarget.currentTime;
              if (enforceTrimStopRef.current && t >= trimEnd - 0.03) {
                e.currentTarget.pause();
                e.currentTarget.currentTime = trimEnd;
                publishPlayhead(trimEnd, true);
                setIsPlaying(false);
                return;
              }
              publishPlayhead(t, false);
            }}
            onPause={() => {
              setIsPlaying(false);
            }}
            onEnded={(e) => {
              publishPlayhead(e.currentTarget.currentTime, true);
              setIsPlaying(false);
            }}
          />
        )}

        {onAnalyzeTake && (
          <button
            type="button"
            className={styles.analyzeTakeBtn}
            disabled={busyAction !== null}
            onClick={() => {
              audioRef.current?.pause();
              setIsPlaying(false);
              onAnalyzeTake(take);
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              graphic_eq
            </span>
            <span>{t('takeAnalysis.analyzeBtn')}</span>
          </button>
        )}

        <div className={styles.actionsGrid}>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
            disabled={busyAction !== null}
            onClick={() => void handleShare()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              ios_share
            </span>
            <span>{busyAction === 'share' ? t('recordings.opening') : t('recordings.share')}</span>
          </button>

          <button
            type="button"
            className={styles.actionBtn}
            disabled={busyAction !== null}
            onClick={() => void handleExport()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              folder_open
            </span>
            <span>{busyAction === 'export' ? t('recordings.exporting') : t('recordings.exportWav')}</span>
          </button>

          <button
            type="button"
            className={`${styles.actionBtn} ${take.syncedToDesktop ? styles.actionBtnSynced : styles.actionBtnAccent}`}
            disabled={busyAction !== null}
            onClick={() => void handleSync()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {take.syncedToDesktop ? 'check_circle' : 'laptop_mac'}
            </span>
            <span>
              {busyAction === 'sync'
                ? `${syncProgress?.percent ?? 0}%`
                : take.syncedToDesktop
                  ? t('recordings.synced')
                  : t('recordings.syncPc')}
            </span>
          </button>

          <button
            type="button"
            className={`${styles.actionBtn} ${confirmDelete ? styles.actionBtnDanger : ''}`}
            disabled={busyAction !== null}
            onClick={() => void handleDelete()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              delete_outline
            </span>
            <span>{confirmDelete ? t('recordings.confirm') : t('common.delete')}</span>
          </button>
        </div>
      </div>
    </MobileActionSheet>
  );
}

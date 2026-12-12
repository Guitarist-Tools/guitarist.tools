import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteMobileRecording,
  exportMobileRecording,
  subscribeRecordingSyncProgress,
  syncMobileRecordingToComputer,
  trimMobileRecording,
  updateMobileRecording,
} from '../../recordings/mobileRecordingApi';
import {
  buildRecordingAudioUrl,
  clampTrimRange,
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
import styles from './MobileTakesSheet.module.css';

interface MobileTakesSheetProps {
  readonly open: boolean;
  readonly take: RecordingTake | null;
  readonly apiBaseUrl: string | null;
  readonly onClose: () => void;
  readonly onTakeUpdated?: (take: RecordingTake) => void;
  readonly onTakeDeleted?: (id: string) => void;
}

const TRACK_LABELS: Record<AuditionTrackKind, string> = {
  mix: 'Full Mix',
  wet: 'Guitar Only',
  dry_di: 'Dry DI',
};

export function MobileTakesSheet({
  open,
  take,
  apiBaseUrl,
  onClose,
  onTakeUpdated,
  onTakeDeleted,
}: MobileTakesSheetProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [activeTrack, setActiveTrack] = useState<AuditionTrackKind>('wet');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [syncProgress, setSyncProgress] = useState<RecordingSyncProgressEvent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const takeId = take?.id ?? null;
  const takeAudioKey = take ? `${take.id}:${take.totalBytes}:${take.durationSec.toFixed(2)}` : null;
  const takeTitleKey = take ? `${take.id}:${take.title}` : null;
  const [trackedAudioKey, setTrackedAudioKey] = useState<string | null>(null);
  const [trackedTitleKey, setTrackedTitleKey] = useState<string | null>(null);
  if (take && trackedTitleKey !== takeTitleKey) {
    setTrackedTitleKey(takeTitleKey);
    setTitleDraft(take.title);
  }
  if (take && trackedAudioKey !== takeAudioKey) {
    setTrackedAudioKey(takeAudioKey);
    setActiveTrack(resolveDefaultAuditionTrack(take));
    setTrimStart(0);
    setTrimEnd(Number(take.durationSec.toFixed(2)));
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
    if (!open && audioRef.current) {
      audioRef.current.pause();
    }
  }, [open]);

  const availableTracks = useMemo(
    () => (take ? getAvailableAuditionTracks(take) : []),
    [take],
  );
  const audioUrl = useMemo(
    () => (take ? buildRecordingAudioUrl(apiBaseUrl, take.id, activeTrack, take.totalBytes) : null),
    [apiBaseUrl, take, activeTrack],
  );

  if (!take) return null;

  const peaks = activeTrack === 'mix' && take.mixPeaks.length > 0 ? take.mixPeaks : take.wetPeaks;
  const safeDur = Math.max(0.5, take.durationSec);
  const hasTrimChange = trimStart > 0.05 || trimEnd < safeDur - 0.05;

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) {
      showAppToast({ tone: 'info', message: 'Audio playback requires the local recording stream.' });
      return;
    }
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      if (el.currentTime < trimStart || el.currentTime >= trimEnd - 0.05) {
        el.currentTime = trimStart;
      }
      void el.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    }
  };

  const handleSeek = (targetSec: number) => {
    const clamped = Math.max(0, Math.min(safeDur, targetSec));
    setPlayheadSec(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  const handleSaveTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === take.title) return;
    try {
      const updated = await updateMobileRecording({ id: take.id, title: trimmed });
      onTakeUpdated?.(updated);
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    }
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
      audioRef.current?.load();
      onTakeUpdated?.(updated);
      showAppToast({ tone: 'success', message: `Trimmed to ${formatTakeDuration(updated.durationSec)}` });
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
      showAppToast({ tone: 'success', message: `Exported ${res.fileName} to Files` });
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
      showAppToast({ tone: 'success', message: 'Synced to computer' });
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
      onTakeDeleted?.(take.id);
      onClose();
      showAppToast({ tone: 'info', message: 'Recording deleted' });
    } catch (err) {
      showAppToast({ tone: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const metaLine = [
    take.source === 'song_take' ? take.songTitle : take.rigName,
    `${Math.round(take.sampleRate / 1000)} kHz 24-bit WAV`,
    formatTakeDuration(take.durationSec),
    formatRecordingSize(take.totalBytes),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <MobileActionSheet open={open} onClose={onClose} title="Take Review & Export">
      <div className={styles.stack}>
        <div className={styles.titleRow}>
          <input
            type="text"
            className={styles.titleInput}
            aria-label="Take title"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void handleSaveTitle()}
          />
          <button
            type="button"
            className={`${styles.starBtn} ${take.starred ? styles.starBtnActive : ''}`}
            aria-label={take.starred ? 'Unstar take' : 'Star take'}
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
          <div className={styles.trackSwitch} role="tablist" aria-label="Audition track">
            {availableTracks.map((track) => {
              const selected = activeTrack === track;
              return (
                <button
                  key={track}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`${styles.trackTab} ${selected ? styles.trackTabActive : ''}`}
                  onClick={() => {
                    audioRef.current?.pause();
                    setIsPlaying(false);
                    setActiveTrack(track);
                  }}
                >
                  {TRACK_LABELS[track]}
                </button>
              );
            })}
          </div>
        )}

        <div className={styles.playerCard}>
          <button
            type="button"
            className={styles.playBtn}
            aria-label={isPlaying ? 'Pause take' : 'Play take'}
            onClick={handleTogglePlay}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {isPlaying ? 'pause' : 'play_arrow'}
            </span>
          </button>

          <div className={styles.waveBox}>
            <div className={styles.waveBars}>
              {(peaks.length > 0 ? peaks : Array.from({ length: 48 }, () => 0.35)).map((p, idx, arr) => {
                const posRatio = idx / Math.max(1, arr.length - 1);
                const t = posRatio * safeDur;
                const inTrim = t >= trimStart && t <= trimEnd;
                const passed = t <= playheadSec;
                return (
                  <span
                    key={idx}
                    className={`${styles.bar} ${passed ? styles.barPlayed : ''} ${!inTrim ? styles.barDim : ''}`}
                    style={{ height: `${Math.max(14, Math.min(100, Math.round(p * 100)))}%` }}
                  />
                );
              })}
            </div>
            <div className={`${styles.timeRow} mono-tabular`}>
              <span>{formatTakeDuration(playheadSec)}</span>
              <span>{formatTakeDuration(safeDur)}</span>
            </div>
          </div>

          {audioUrl && (
            <audio
              ref={audioRef}
              src={audioUrl}
              preload="metadata"
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setPlayheadSec(t);
                if (t >= trimEnd) {
                  e.currentTarget.pause();
                  setIsPlaying(false);
                }
              }}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
            />
          )}
        </div>

        <div className={styles.trimCard}>
          <div className={styles.trimHead}>
            <span className={styles.trimLabel}>Non-Destructive Trim</span>
            <span className={`${styles.trimRange} mono-tabular`}>
              {formatTakeDuration(trimStart)} – {formatTakeDuration(trimEnd)}
            </span>
          </div>
          <div className={styles.trimSliders}>
            <label className={styles.trimSliderRow}>
              <span>In</span>
              <input
                type="range"
                min={0}
                max={Math.max(0, safeDur - 0.5)}
                step={0.1}
                value={trimStart}
                onChange={(e) => {
                  const next = clampTrimRange(Number(e.target.value), trimEnd, safeDur);
                  setTrimStart(next.startSec);
                }}
              />
            </label>
            <label className={styles.trimSliderRow}>
              <span>Out</span>
              <input
                type="range"
                min={0.5}
                max={safeDur}
                step={0.1}
                value={trimEnd}
                onChange={(e) => {
                  const next = clampTrimRange(trimStart, Number(e.target.value), safeDur);
                  setTrimEnd(next.endSec);
                }}
              />
            </label>
          </div>
          {hasTrimChange && (
            <button
              type="button"
              className={styles.applyTrimBtn}
              disabled={busyAction !== null}
              onClick={() => void handleApplyTrim()}
            >
              {busyAction === 'trim' ? 'Trimming WAV…' : 'Apply Trim'}
            </button>
          )}
        </div>

        {take.markers.length > 0 && (
          <div className={styles.markersRow}>
            {take.markers.map((marker) => (
              <button
                key={marker.id}
                type="button"
                className={styles.markerPill}
                onClick={() => handleSeek(marker.timeSec)}
              >
                ⚑ {marker.label} · {formatTakeDuration(marker.timeSec)}
              </button>
            ))}
          </div>
        )}

        <div className={styles.actionsGrid}>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={busyAction !== null}
            onClick={() => void handleExport()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              ios_share
            </span>
            <span>{busyAction === 'export' ? 'Exporting…' : 'Export WAV'}</span>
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
                ? `Syncing ${syncProgress?.percent ?? 0}%`
                : take.syncedToDesktop
                  ? 'On Computer'
                  : 'Sync Computer'}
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
            <span>{confirmDelete ? 'Confirm Delete' : 'Delete'}</span>
          </button>
        </div>
      </div>
    </MobileActionSheet>
  );
}

import { useEffect, useRef, useState } from 'react';
import {
  formatLiveRecTimer,
  shouldConfirmDiscard,
} from '../../recordings/mobileRecordingMath';
import type { RigRecordingLiveStatus } from '../../recordings/mobileRecordingTypes';
import styles from './MobileRecordingDock.module.css';

interface MobileRecordingBannerProps {
  readonly isCountIn: boolean;
  readonly countInBeat: number;
  readonly liveStatus: RigRecordingLiveStatus;
  readonly fadersLocked: boolean;
  readonly onToggleFadersLocked: () => void;
  readonly markerCount: number;
}

/**
 * Replaces the quick-mix preset strip during live mobile recording with a crimson REC timer,
 * dual GTR/MIX headroom meters, and a 1-tap fader-lock safety pill.
 */
export function MobileRecordingBanner({
  isCountIn,
  countInBeat,
  liveStatus,
  fadersLocked,
  onToggleFadersLocked,
  markerCount,
}: MobileRecordingBannerProps) {
  const gtrPct = Math.round(Math.min(1, Math.max(0, liveStatus.wetPeak)) * 100);
  const dryPct = Math.round(Math.min(1, Math.max(0, liveStatus.dryPeak)) * 100);

  return (
    <div className={styles.banner} role="status" aria-live="polite">
      <div className={styles.recPill}>
        <span className={styles.pulseDot} aria-hidden="true" />
        <span className={`${styles.recTime} mono-tabular`}>
          {isCountIn ? `COUNT-IN ${countInBeat}` : `REC ${formatLiveRecTimer(liveStatus.elapsedSec)}`}
        </span>
      </div>

      <div className={styles.metersCol} role="group" aria-label="Guitar and mix headroom meters">
        <div className={styles.miniMeter}>
          <span className={styles.miniLabel}>GTR</span>
          <div className={styles.miniTrack}>
            <div
              className={`${styles.miniFill} ${liveStatus.clipped ? styles.miniClip : ''}`}
              style={{ width: `${Math.max(4, gtrPct)}%` }}
            />
          </div>
        </div>
        <div className={styles.miniMeter}>
          <span className={styles.miniLabel}>IN</span>
          <div className={styles.miniTrack}>
            <div className={styles.miniFill} style={{ width: `${Math.max(4, dryPct)}%` }} />
          </div>
        </div>
      </div>

      {markerCount > 0 && (
        <span className={`${styles.markerBadge} mono-tabular`}>
          <span aria-hidden="true">⚑ {markerCount}</span>
          <span className="sr-only">{markerCount} riff markers</span>
        </span>
      )}

      <button
        type="button"
        className={`${styles.lockBtn} ${fadersLocked ? styles.lockBtnActive : ''}`}
        aria-pressed={fadersLocked}
        onClick={onToggleFadersLocked}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {fadersLocked ? 'lock' : 'lock_open'}
        </span>
        <span className={styles.lockLabel}>{fadersLocked ? 'Locked' : 'Unlock'}</span>
      </button>
    </div>
  );
}

interface MobileRecordingDockProps {
  readonly elapsedSec: number;
  readonly isStopping: boolean;
  readonly onMarkRiff: () => void;
  readonly onDiscard: () => void;
  readonly onStopAndSave: () => void;
  readonly onRetry: () => void;
}

/**
 * Accident-proof live recording transport dock:
 * Portrait: `[Discard] [■ Stop & Save] [↺ Retry]` + `⚑ Mark Riff`.
 * Landscape (`852×393`): vertical console dock matching `MobileStemMixer.module.css`.
 */
export function MobileRecordingDock({
  elapsedSec,
  isStopping,
  onMarkRiff,
  onDiscard,
  onStopAndSave,
  onRetry,
}: MobileRecordingDockProps) {
  const [armDiscardConfirm, setArmDiscardConfirm] = useState(false);
  const discardTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (discardTimerRef.current !== null) {
        window.clearTimeout(discardTimerRef.current);
        discardTimerRef.current = null;
      }
    };
  }, []);

  const handleDiscardClick = () => {
    if (shouldConfirmDiscard(elapsedSec) && !armDiscardConfirm) {
      setArmDiscardConfirm(true);
      if (discardTimerRef.current !== null) {
        window.clearTimeout(discardTimerRef.current);
      }
      discardTimerRef.current = window.setTimeout(() => {
        discardTimerRef.current = null;
        setArmDiscardConfirm(false);
      }, 3200);
      return;
    }
    if (discardTimerRef.current !== null) {
      window.clearTimeout(discardTimerRef.current);
      discardTimerRef.current = null;
    }
    setArmDiscardConfirm(false);
    onDiscard();
  };

  return (
    <div className={styles.dock} role="region" aria-label="Live recording controls">
      <button
        type="button"
        className={`${styles.sideBtn} ${armDiscardConfirm ? styles.sideBtnDangerArmed : ''}`}
        disabled={isStopping}
        onClick={handleDiscardClick}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {armDiscardConfirm ? 'delete_forever' : 'close'}
        </span>
        <span>{armDiscardConfirm ? 'Confirm?' : 'Discard'}</span>
        <span className="sr-only">{armDiscardConfirm ? ' Discard take' : ' take'}</span>
      </button>

      <div className={styles.centerCluster}>
        <button
          type="button"
          className={styles.markBtn}
          disabled={isStopping}
          onClick={onMarkRiff}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            flag
          </span>
          <span className={styles.markLabel}>Mark</span>
          <span className="sr-only"> riff timestamp</span>
        </button>

        <button
          type="button"
          className={styles.stopSaveBtn}
          disabled={isStopping}
          onClick={onStopAndSave}
        >
          <span className={styles.stopSquare} aria-hidden="true" />
          <span className={styles.stopText}>{isStopping ? 'Saving…' : 'Stop'}</span>
          <span className="sr-only">{isStopping ? ' recording' : ' and save recording'}</span>
        </button>
      </div>

      <button
        type="button"
        className={styles.sideBtn}
        disabled={isStopping}
        onClick={onRetry}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          replay
        </span>
        <span>Retry</span>
        <span className="sr-only"> take from start</span>
      </button>
    </div>
  );
}

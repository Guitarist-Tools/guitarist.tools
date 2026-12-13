import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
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
  const { t } = useI18n();
  const gtrPct = Math.round(Math.min(1, Math.max(0, liveStatus.wetPeak)) * 100);
  const dryPct = Math.round(Math.min(1, Math.max(0, liveStatus.dryPeak)) * 100);

  return (
    <div className={styles.banner} role="status" aria-live="polite">
      <div className={styles.recPill}>
        <span className={styles.pulseDot} aria-hidden="true" />
        <span className={`${styles.recTime} mono-tabular`}>
          {isCountIn
            ? t('recordings.countInBeat', { beat: countInBeat })
            : t('recordings.recPrefix', { time: formatLiveRecTimer(liveStatus.elapsedSec) })}
        </span>
      </div>

      <div className={styles.metersCol} role="group" aria-label={t('recordings.headroomMetersAria')}>
        <div className={styles.miniMeter}>
          <span className={styles.miniLabel}>{t('recordings.guitarMeterTag')}</span>
          <div className={styles.miniTrack}>
            <div
              className={`${styles.miniFill} ${liveStatus.clipped ? styles.miniClip : ''}`}
              style={{ width: `${Math.max(4, gtrPct)}%` }}
            />
          </div>
        </div>
        <div className={styles.miniMeter}>
          <span className={styles.miniLabel}>{t('recordings.inputMeterTag')}</span>
          <div className={styles.miniTrack}>
            <div className={styles.miniFill} style={{ width: `${Math.max(4, dryPct)}%` }} />
          </div>
        </div>
      </div>

      {markerCount > 0 && (
        <span className={`${styles.markerBadge} mono-tabular`}>
          <span aria-hidden="true">⚑ {markerCount}</span>
          <span className="sr-only">{t('recordings.riffMarkersSr', { count: markerCount })}</span>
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
        <span className={styles.lockLabel}>
          {fadersLocked ? t('recordings.locked') : t('recordings.unlock')}
        </span>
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
  const { t } = useI18n();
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
    <div className={styles.dock} role="region" aria-label={t('recordings.liveControlsAria')}>
      <button
        type="button"
        className={`${styles.sideBtn} ${armDiscardConfirm ? styles.sideBtnDangerArmed : ''}`}
        disabled={isStopping}
        onClick={handleDiscardClick}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {armDiscardConfirm ? 'delete_forever' : 'close'}
        </span>
        <span>
          {armDiscardConfirm ? t('recordings.confirmQuestion') : t('recordings.discard')}
        </span>
        <span className="sr-only">
          {armDiscardConfirm ? t('recordings.confirmDiscardSr') : t('recordings.discardTakeSr')}
        </span>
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
          <span className={styles.markLabel}>{t('recordings.mark')}</span>
          <span className="sr-only">{t('recordings.markTimestampSr')}</span>
        </button>

        <button
          type="button"
          className={styles.stopSaveBtn}
          disabled={isStopping}
          onClick={onStopAndSave}
        >
          <span className={styles.stopSquare} aria-hidden="true" />
          <span className={styles.stopText}>
            {isStopping ? t('recordings.saving') : t('recordings.stopShort')}
          </span>
          <span className="sr-only">
            {isStopping ? t('recordings.savingSr') : t('recordings.stopAndSaveSr')}
          </span>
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
        <span>{t('common.retry')}</span>
        <span className="sr-only">{t('recordings.retryTakeSr')}</span>
      </button>
    </div>
  );
}

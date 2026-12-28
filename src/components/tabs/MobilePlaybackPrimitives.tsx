import { memo, useId, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './MobilePlaybackPrimitives.module.css';

const DEFAULT_SPEED_PRESETS = [50, 75, 90, 100] as const;

export interface MobileTransportBarProps {
  readonly toolbarLabel: string;
  readonly toolbarControlsId?: string;
  readonly running: boolean;
  readonly canStop: boolean;
  readonly looping: boolean;
  readonly loopDisabled?: boolean;
  readonly controlsOpen: boolean;
  readonly controlsDrawerId?: string;
  readonly controlsBtnRef?: RefObject<HTMLButtonElement | null>;
  readonly loopButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly leadingExtra?: ReactNode;
  readonly trailingExtra?: ReactNode;
  readonly onPlayPause: () => void;
  readonly onStop: () => void;
  readonly onToggleLoop: () => void;
  readonly onToggleControls: () => void;
}

/**
 * Shared reader-first mobile single-row transport bar used by both the Tabs screen
 * (MobileTabToolbar) and Exercises / Tab Reader (StudyToolbar) in portrait mode:
 * Play/Pause, Stop, optional Go-to-Start, Loop, optional status badge, and Controls/Hide.
 */
export const MobileTransportBar = memo(function MobileTransportBar({
  toolbarLabel,
  toolbarControlsId,
  running,
  canStop,
  looping,
  loopDisabled = false,
  controlsOpen,
  controlsDrawerId,
  controlsBtnRef,
  loopButtonRef,
  leadingExtra,
  trailingExtra,
  onPlayPause,
  onStop,
  onToggleLoop,
  onToggleControls,
}: MobileTransportBarProps) {
  const { t } = useI18n();
  const playText = t(running ? 'common.pause' : 'common.play');
  const controlsText = controlsOpen ? t('tabStrip.hideBtn') : t('tabStrip.controlsBtn');

  return (
    <div
      role="toolbar"
      aria-label={toolbarLabel}
      aria-controls={toolbarControlsId}
      className={styles.mobileEssentialRow}
    >
      <button
        type="button"
        className={`${styles.tbBtn} ${styles.tbBtnPrimary} ${styles.mobilePlayBtn}`}
        aria-label={playText}
        onClick={onPlayPause}
      >
        <span className={`material-symbols-outlined ${styles.mobileIconFill}`} aria-hidden="true">
          {running ? 'pause' : 'play_arrow'}
        </span>
        <span className={styles.playLabel}>{playText}</span>
      </button>

      <button
        type="button"
        className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
        aria-disabled={!canStop}
        aria-label={t('common.stop')}
        onClick={() => {
          if (canStop) onStop();
        }}
      >
        <span className={`material-symbols-outlined ${styles.mobileIconFill}`} aria-hidden="true">
          stop
        </span>
      </button>

      {leadingExtra}

      <button
        ref={loopButtonRef}
        type="button"
        className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
        aria-pressed={looping}
        aria-disabled={loopDisabled || undefined}
        aria-label={t('common.loop')}
        title={t(looping ? 'songs.loopOn' : 'common.loop')}
        onClick={() => {
          if (!loopDisabled) onToggleLoop();
        }}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          repeat
        </span>
      </button>

      {trailingExtra}

      <button
        ref={controlsBtnRef}
        type="button"
        className={`${styles.tbBtn} ${styles.mobileExpandBtn} ${controlsOpen ? styles.tbBtnActive : ''}`}
        aria-expanded={controlsOpen}
        aria-controls={controlsOpen ? controlsDrawerId : undefined}
        aria-label={controlsText}
        onClick={onToggleControls}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {controlsOpen ? 'expand_less' : 'tune'}
        </span>
        <span className={styles.controlsLabel}>{controlsText}</span>
      </button>
    </div>
  );
});

export interface MobileSpeedCardProps {
  readonly speedPct: number;
  readonly presets?: readonly number[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly disabled?: boolean;
  readonly sliderId?: string;
  readonly sliderAriaLabel?: string;
  readonly sliderAriaValueText?: string;
  readonly secondaryReadout?: ReactNode;
  readonly onChangeSpeedPct: (pct: number, dragging?: boolean) => void;
  readonly onCommitSpeed?: () => void;
  readonly onResetSpeed?: () => void;
}

/**
 * Shared mobile playback Speed card with preset buttons (50% / 75% / 90% / 100%)
 * and full-width touch-friendly range slider, reused by Tabs and Exercises.
 */
export const MobileSpeedCard = memo(function MobileSpeedCard({
  speedPct,
  presets = DEFAULT_SPEED_PRESETS,
  min = 25,
  max = 150,
  step = 5,
  disabled = false,
  sliderId: providedSliderId,
  sliderAriaLabel,
  sliderAriaValueText,
  secondaryReadout,
  onChangeSpeedPct,
  onCommitSpeed,
  onResetSpeed,
}: MobileSpeedCardProps) {
  const { t } = useI18n();
  const fallbackId = useId();
  const sliderId = providedSliderId ?? fallbackId;
  const isModified = speedPct !== 100;

  return (
    <div className={styles.subCard}>
      <div className={styles.panelRow}>
        <div className={styles.panelLabel}>
          <label htmlFor={sliderId}>{t('common.speed')}</label>
          {onResetSpeed ? (
            <button
              type="button"
              className={`${styles.valueChip} ${styles.valueChipInteractive} mono-tabular`}
              data-modified={isModified ? 'true' : undefined}
              disabled={disabled}
              aria-disabled={!isModified || disabled || undefined}
              aria-label={`${t('common.speed')} ${speedPct}%, ${t('songs.clickResetSpeedTitle')}`}
              title={t('songs.clickResetSpeedTitle')}
              onClick={() => {
                if (isModified && !disabled) onResetSpeed();
              }}
            >
              {speedPct}%
            </button>
          ) : (
            <span className={`${styles.valueChip} mono-tabular`}>{speedPct}%</span>
          )}
          {secondaryReadout}
        </div>

        <div className={styles.speedPresetGrid} role="group" aria-label={t('transcription.speedPresets')}>
          {presets.map((pct) => (
            <button
              key={pct}
              type="button"
              className={`${styles.tbBtn} ${styles.speedPill}`}
              aria-pressed={speedPct === pct}
              disabled={disabled}
              onClick={() => onChangeSpeedPct(pct)}
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>

      <input
        id={sliderId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={speedPct}
        disabled={disabled}
        aria-label={sliderAriaLabel}
        aria-valuetext={sliderAriaValueText}
        className={styles.fullSlider}
        style={
          {
            '--attr-min': min,
            '--attr-max': max,
            '--control-value': speedPct,
          } as CSSProperties
        }
        onChange={(e) => onChangeSpeedPct(e.currentTarget.valueAsNumber, e.currentTarget.matches(':active'))}
        onPointerUp={onCommitSpeed}
        onPointerCancel={onCommitSpeed}
      />
    </div>
  );
});

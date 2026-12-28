import { memo, useCallback, useId, type CSSProperties, type ReactNode } from 'react';
import type { Fraction } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { MobileSpeedCard } from '../tabs/MobilePlaybackPrimitives';
import { StudyTempoReadout } from './StudyTempo';
import styles from './StudyToolbar.module.css';

const STUDY_SPEED_PRESETS = [50, 75, 90, 100] as const;
const STUDY_MIN_SPEED_PCT = 25;
const STUDY_MAX_SPEED_PCT = 150;

export interface StudySpeedConfig {
  readonly speed: number;
  readonly effectiveTempo: number;
  readonly beat: Fraction;
  readonly disabled: boolean;
  readonly onChange: (speedPct: number, dragging?: boolean) => void;
  readonly onCommit?: () => void;
}

function sliderProgressStyle(speed: number): CSSProperties {
  return {
    '--attr-min': STUDY_MIN_SPEED_PCT,
    '--attr-max': STUDY_MAX_SPEED_PCT,
    '--control-value': speed,
  } as CSSProperties;
}

/**
 * Desktop speed slider, resettable percentage readout, quick presets, and
 * passive live effective BPM readout for tab exercises and the tab reader.
 */
export const DesktopStudySpeedControl = memo(function DesktopStudySpeedControl({
  speed,
  effectiveTempo,
  beat,
  disabled,
  onChange,
  onCommit,
}: StudySpeedConfig) {
  const { t } = useI18n();
  const sliderId = useId();
  const roundedBpm = Math.round(effectiveTempo);
  const isModified = speed !== 100;

  return (
    <div className={styles.speedGroup}>
      <label htmlFor={sliderId} className={styles.speedLabel}>
        {t('common.speed')}
      </label>
      <input
        id={sliderId}
        type="range"
        min={STUDY_MIN_SPEED_PCT}
        max={STUDY_MAX_SPEED_PCT}
        step={5}
        value={speed}
        disabled={disabled}
        aria-valuetext={`${t('songs.speedValueText', { pct: speed })} · ${roundedBpm} BPM`}
        title={`${roundedBpm} BPM`}
        className={styles.speedRange}
        style={sliderProgressStyle(speed)}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber, e.currentTarget.matches(':active'))}
        onPointerUp={onCommit}
      />
      <button
        type="button"
        className={`${styles.speedReadout} ${isModified ? styles.speedReadoutModified : ''} mono-tabular`}
        disabled={disabled}
        aria-label={`${speed}% - ${t('songs.clickResetSpeedTitle')}`}
        title={t('songs.clickResetSpeedTitle')}
        onClick={() => onChange(100)}
      >
        {speed}%
      </button>
      <div className={styles.speedPresets} role="group" aria-label={t('transcription.speedPresets')}>
        {STUDY_SPEED_PRESETS.map((pct) => (
          <button
            key={pct}
            type="button"
            className={styles.speedPill}
            aria-pressed={speed === pct}
            disabled={disabled}
            onClick={() => onChange(pct)}
          >
            {pct}%
          </button>
        ))}
      </div>
      <StudyTempoReadout beat={beat} bpm={effectiveTempo} className={styles.speedBpmReadout} />
    </div>
  );
});

/**
 * Landscape-phone drawer speed slider, live BPM readout, and presets.
 */
export const MobileDrawerSpeedControl = memo(function MobileDrawerSpeedControl({
  speed,
  effectiveTempo,
  beat,
  disabled,
  onChange,
  onCommit,
  trailingAction,
  showBpmReadout = true,
}: StudySpeedConfig & { readonly trailingAction?: ReactNode; readonly showBpmReadout?: boolean }) {
  const { t } = useI18n();
  const sliderId = useId();
  const roundedBpm = Math.round(effectiveTempo);
  const isModified = speed !== 100;

  return (
    <>
      <div className={styles.mobileSliderRow}>
        <label htmlFor={sliderId} className={styles.speedLabel}>
          {t('common.speed')}
        </label>
        <input
          id={sliderId}
          type="range"
          min={STUDY_MIN_SPEED_PCT}
          max={STUDY_MAX_SPEED_PCT}
          step={5}
          value={speed}
          disabled={disabled}
          aria-valuetext={`${t('songs.speedValueText', { pct: speed })} · ${roundedBpm} BPM`}
          title={`${roundedBpm} BPM`}
          className={styles.speedRange}
          style={sliderProgressStyle(speed)}
          onChange={(e) => onChange(e.currentTarget.valueAsNumber, e.currentTarget.matches(':active'))}
          onPointerUp={onCommit}
        />
        <button
          type="button"
          className={`${styles.speedReadout} ${isModified ? styles.speedReadoutModified : ''} mono-tabular`}
          disabled={disabled}
          aria-label={`${t('common.speed')} ${speed}%, ${t('songs.clickResetSpeedTitle')}`}
          title={t('songs.clickResetSpeedTitle')}
          onClick={() => onChange(100)}
        >
          {speed}%
        </button>
        {showBpmReadout && (
          <StudyTempoReadout beat={beat} bpm={effectiveTempo} className={styles.speedBpmReadout} />
        )}
      </div>

      <div className={styles.mobileDrawerRow}>
        <div className={styles.speedPresets} role="group" aria-label={t('transcription.speedPresets')}>
          {STUDY_SPEED_PRESETS.map((pct) => (
            <button
              key={pct}
              type="button"
              className={styles.speedPill}
              aria-pressed={speed === pct}
              disabled={disabled}
              onClick={() => onChange(pct)}
            >
              {pct}%
            </button>
          ))}
        </div>
        {trailingAction}
      </div>
    </>
  );
});

/**
 * Portrait-phone speed card with quick presets, slider, and live BPM readout.
 */
export const MobileStudySpeedControl = memo(function MobileStudySpeedControl({
  speed,
  effectiveTempo,
  beat,
  disabled,
  onChange,
  onCommit,
}: StudySpeedConfig) {
  const { t } = useI18n();
  const handleResetSpeed = useCallback(() => onChange(100), [onChange]);

  return (
    <MobileSpeedCard
      speedPct={speed}
      min={STUDY_MIN_SPEED_PCT}
      max={STUDY_MAX_SPEED_PCT}
      step={5}
      disabled={disabled}
      sliderAriaValueText={`${t('songs.speedValueText', { pct: speed })} · ${Math.round(effectiveTempo)} BPM`}
      secondaryReadout={
        <StudyTempoReadout beat={beat} bpm={effectiveTempo} className={styles.mobileSpeedBpmReadout} />
      }
      onChangeSpeedPct={onChange}
      onCommitSpeed={onCommit}
      onResetSpeed={handleResetSpeed}
    />
  );
});

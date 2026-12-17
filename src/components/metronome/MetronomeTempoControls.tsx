import { memo, type ReactNode } from 'react';
import { METRONOME_BPM_RANGE, type StudioTempoNote } from '../../domain/studioMetronome';
import { useI18n } from '../../i18n/useI18n';
import styles from './MetronomeDeck.module.css';

const TEMPO_MARKS = {
  quarter: { symbol: '♩', label: 'metronome.quarter' },
  eighth: { symbol: '♪', label: 'metronome.eighth' },
  'dotted-quarter': { symbol: '♩.', label: 'metronome.dottedQuarter' },
} as const;

interface MetronomeTempoControlsProps {
  bpm: number;
  bpmLabel: string;
  isStudio: boolean;
  tempoNote: StudioTempoNote;
  onBpmChange: (bpm: number) => void;
  bounds?: { min: number; max: number };
  disabled?: boolean;
  readout?: ReactNode;
}

/** BPM readout with ±1/±5 nudges and Studio ±10% / ÷2 / ×2 multipliers. */
export const MetronomeTempoControls = memo(function MetronomeTempoControls({
  bpm,
  bpmLabel,
  isStudio,
  tempoNote,
  onBpmChange,
  bounds = METRONOME_BPM_RANGE,
  disabled,
  readout,
}: MetronomeTempoControlsProps) {
  const { t } = useI18n();
  const { min: minBpm, max: maxBpm } = bounds;
  const nudgeBpm = (delta: number) => {
    onBpmChange(Math.max(minBpm, Math.min(maxBpm, bpm + delta)));
  };
  const tenPercentSlower = (bpm * 9) / 10;
  const tenPercentFaster = (bpm * 11) / 10;

  return (
    <div className={isStudio ? styles.studioBpmRow : styles.bpmRow}>
      <div className={styles.nudgeGroup}>
        {isStudio && (
          <button
            type="button"
            className={styles.nudgeBtn}
            aria-label={`−10% · ${t('metronome.decreaseTempoPercent')}`}
            disabled={disabled || tenPercentSlower < minBpm}
            onClick={() => onBpmChange(Math.round(tenPercentSlower))}
          >
            −10%
          </button>
        )}
        <button type="button" disabled={disabled} className={styles.nudgeBtn} onClick={() => nudgeBpm(-5)} aria-label={t('rhythm.slower', { bpm: 5 })}>
          −5
        </button>
        <button type="button" disabled={disabled} className={styles.nudgeBtn} onClick={() => nudgeBpm(-1)} aria-label={t('rhythm.slower', { bpm: 1 })}>
          −1
        </button>
      </div>

      <div className={isStudio ? styles.tempoMultipliers : undefined}>
        {isStudio && (
          <button
            type="button"
            className={styles.nudgeBtn}
            aria-label={`÷2 · ${t('metronome.halveTempo')}`}
            disabled={disabled || bpm / 2 < minBpm}
            onClick={() => onBpmChange(Math.round(bpm / 2))}
          >
            ÷2
          </button>
        )}
        {readout ?? <div className={styles.bpmDisplay}>
          <span className={`${styles.bpmNumber} mono-tabular`}>{bpmLabel}</span>
          <span className={styles.bpmUnit} data-tempo-note={isStudio ? tempoNote : undefined}>
            {isStudio && (
              <>
                <span aria-hidden="true">{TEMPO_MARKS[tempoNote].symbol} </span>
                <span className="sr-only">{t(TEMPO_MARKS[tempoNote].label)} </span>
              </>
            )}
            BPM
          </span>
        </div>}
        {isStudio && (
          <button
            type="button"
            className={styles.nudgeBtn}
            aria-label={`×2 · ${t('metronome.doubleTempo')}`}
            disabled={disabled || bpm * 2 > maxBpm}
            onClick={() => onBpmChange(bpm * 2)}
          >
            ×2
          </button>
        )}
      </div>

      <div className={styles.nudgeGroup}>
        <button type="button" disabled={disabled} className={styles.nudgeBtn} onClick={() => nudgeBpm(1)} aria-label={t('rhythm.faster', { bpm: 1 })}>
          +1
        </button>
        <button type="button" disabled={disabled} className={styles.nudgeBtn} onClick={() => nudgeBpm(5)} aria-label={t('rhythm.faster', { bpm: 5 })}>
          +5
        </button>
        {isStudio && (
          <button
            type="button"
            className={styles.nudgeBtn}
            aria-label={`+10% · ${t('metronome.increaseTempoPercent')}`}
            disabled={disabled || tenPercentFaster > maxBpm}
            onClick={() => onBpmChange(Math.round(tenPercentFaster))}
          >
            +10%
          </button>
        )}
      </div>
    </div>
  );
});

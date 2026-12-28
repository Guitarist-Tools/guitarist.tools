import { memo, type ReactNode } from 'react';
import { METRONOME_BPM_RANGE, type StudioTempoNote } from '../../domain/studioMetronome';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/practiceContext';
import styles from './MetronomeDeck.module.css';

const TEMPO_MARKS = {
  quarter: { symbol: '♩', label: 'metronome.quarter' },
  eighth: { symbol: '♪', label: 'metronome.eighth' },
  'dotted-quarter': { symbol: '♩.', label: 'metronome.dottedQuarter' },
} as const;

interface MetronomeTempoControlsProps {
  bpm: number;
  tempoNote?: StudioTempoNote;
  onBpmChange: (bpm: number) => void;
  bounds?: { min: number; max: number };
  disabled?: boolean;
  readout?: ReactNode;
  hideReadout?: boolean;
}

/** The nudge and multipliers always adjust base BPM, independently of playback speed. */
export const MetronomeTempoControls = memo(function MetronomeTempoControls({
  bpm, tempoNote, onBpmChange, bounds = METRONOME_BPM_RANGE, disabled, readout, hideReadout = false,
}: MetronomeTempoControlsProps) {
  const { t, locale } = useI18n();
  const { unit, value } = usePractice().data.exercisePrefs.tools.tempoNudge;
  const { min, max } = bounds;
  const percent = unit === 'percent';
  const nudge = (direction: -1 | 1) => {
    const label = (direction < 0 ? '−' : '+') + value + (percent ? '%' : '');
    const name = percent
      ? label + ' · ' + t(direction < 0 ? 'metronome.decreaseTempoPercent' : 'metronome.increaseTempoPercent', { percent: value })
      : t(direction < 0 ? 'rhythm.slower' : 'rhythm.faster', { bpm: value });
    const target = percent
      ? bpm * (100 + direction * value) / 100
      : Math.max(min, Math.min(max, bpm + direction * value));
    // A small percentage at a slow tempo must still move the control by one BPM.
    const rounded = Math.round(target);
    const next = percent && rounded === bpm ? bpm + direction : rounded;
    return (
      <button type="button" className={styles.nudgeBtn} aria-label={name}
        disabled={disabled || next === bpm || target < min || target > max}
        onClick={() => onBpmChange(next)}>
        {label}
      </button>
    );
  };

  return (
    <div className={styles.tempoStrip} role="group" aria-label={t('drill.metronomeTempoAria')}>
      {!hideReadout && (readout ?? (
        <div className={styles.bpmDisplay}>
          {tempoNote && <span data-tempo-note={tempoNote}>
            <span aria-hidden="true">{TEMPO_MARKS[tempoNote].symbol} = </span>
            <span className="sr-only">{t(TEMPO_MARKS[tempoNote].label)} </span>
          </span>}
          <span className={`${styles.bpmNumber} mono-tabular`}>{bpm.toLocaleString(locale)}</span>
          {' '}BPM
        </div>
      ))}
      <div className={styles.tempoActions}>
        <div className={styles.nudgeGroup}>
          {nudge(-1)}
          {nudge(1)}
        </div>
        <div className={styles.nudgeGroup}>
          <button type="button" className={styles.nudgeBtn} aria-label={`÷2 · ${t('metronome.halveTempo')}`}
            disabled={disabled || bpm / 2 < min} onClick={() => onBpmChange(Math.round(bpm / 2))}>
            ÷2
          </button>
          <button type="button" className={styles.nudgeBtn} aria-label={`×2 · ${t('metronome.doubleTempo')}`}
            disabled={disabled || bpm * 2 > max} onClick={() => onBpmChange(bpm * 2)}>
            ×2
          </button>
        </div>
      </div>
    </div>
  );
});

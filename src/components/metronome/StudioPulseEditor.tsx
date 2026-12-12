import { useMemo, type ReactNode } from 'react';
import {
  STUDIO_ACCENT_INTERVALS,
  STUDIO_METERS,
  STUDIO_NOTES,
  studioTempoNote,
  withStudioAccent,
  withStudioPulseState,
  type StudioPulse,
  type StudioMetronomePattern,
  type StudioNote,
  type StudioPulseState,
} from '../../domain/studioMetronome';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import styles from './StudioPulseEditor.module.css';

const NOTE_LABELS: Record<StudioNote, TranslationKey> = {
  half: 'metronome.half',
  'dotted-quarter': 'metronome.dottedQuarter',
  quarter: 'metronome.quarter',
  'dotted-eighth': 'metronome.dottedEighth',
  eighth: 'metronome.eighth',
  'dotted-sixteenth': 'metronome.dottedSixteenth',
  'eighth-triplet': 'metronome.triplet',
  sixteenth: 'metronome.sixteenth',
  'sixteenth-triplet': 'metronome.sixteenthTriplet',
};

const STATE_LABELS: Record<StudioPulseState, TranslationKey> = {
  normal: 'metronome.normal',
  accent: 'metronome.accent',
  off: 'common.off',
};
const NEXT_STATE: Record<StudioPulseState, StudioPulseState> = {
  normal: 'accent',
  accent: 'off',
  off: 'normal',
};

interface StudioPulseEditorProps {
  pattern: StudioMetronomePattern;
  pulses: readonly StudioPulse[];
  activeTick?: number;
  meta?: ReactNode;
  onChange: (pattern: StudioMetronomePattern) => void;
}

export function StudioPulseEditor({ pattern, pulses, activeTick, meta, onChange }: StudioPulseEditorProps) {
  const { t } = useI18n();
  const activeBeat = pulses.find(pulse => pulse.tick === activeTick)?.beatIndex;
  const groups = useMemo(() => {
    const byBeat: number[][] = [];
    for (const [index, pulse] of pulses.entries()) {
      (byBeat[pulse.beatIndex] ??= []).push(index);
    }
    return byBeat;
  }, [pulses]);

  return (
    <div className={styles.editor}>
      <div className={styles.pulseRow}>
        <div role="group" aria-label={t('metronome.pulsePattern')} className={styles.grid}>
          {groups.map((indices, beat) => (
            <div key={beat} data-pulse-group="" className={styles.group}>
              {indices.map((index) => {
                const { tick, main, state } = pulses[index]!;
                const label = t('metronome.pulseLabel', { n: index + 1, state: t(STATE_LABELS[state]) });
                return (
                  <button
                    key={tick}
                    type="button"
                    className={styles.pulse}
                    data-tick={tick}
                    data-main={main}
                    data-state={state}
                    data-current={tick === activeTick}
                    data-lit={state !== 'off' && (tick === activeTick || (main && beat === activeBeat))}
                    aria-label={label}
                    aria-current={tick === activeTick ? 'step' : undefined}
                    title={label}
                    onClick={() => onChange(withStudioPulseState(pattern, tick, NEXT_STATE[state]))}
                  >
                    <span className={styles.dot} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {meta}
      </div>

      <div className={styles.settings}>
        <label>
          {t('metronome.meter')}
          <select value={pattern.meter} onChange={(event) => {
            const meter = STUDIO_METERS.find((item) => item === event.target.value);
            if (!meter) return;
            const note = pattern.note === studioTempoNote(pattern.meter) ? studioTempoNote(meter) : pattern.note;
            onChange({ ...pattern, meter, note, overrides: {} });
          }}>
            {STUDIO_METERS.map((meter) => <option key={meter}>{meter}</option>)}
          </select>
        </label>
        <label>
          {t('metronome.noteValue')}
          <select value={pattern.note} onChange={(event) => {
            const note = STUDIO_NOTES.find((item) => item === event.target.value);
            if (note) onChange({ ...pattern, note, overrides: {} });
          }}>
            {STUDIO_NOTES.map((note) => <option key={note} value={note}>{t(NOTE_LABELS[note])}</option>)}
          </select>
        </label>
        <label>
          {t('metronome.accentPattern')}
          <select value={pattern.accent} onChange={(event) => {
            const raw = event.target.value;
            const accent = raw === 'bar' || raw === 'none' ? raw : STUDIO_ACCENT_INTERVALS.find((n) => String(n) === raw);
            if (accent !== undefined) onChange(withStudioAccent(pattern, accent));
          }}>
            <option value="bar">{t('metronome.barAccent')}</option>
            <option value="none">{t('metronome.noAccent')}</option>
            {STUDIO_ACCENT_INTERVALS.map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t('metronome.everyBeat') : t('metronome.everyBeats', { count: n })}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

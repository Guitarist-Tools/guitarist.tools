import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  STUDIO_ACCENT_INTERVALS,
  STUDIO_METERS,
  STUDIO_NOTES,
  studioMeter,
  studioTempoNote,
  withStudioAccent,
  withStudioPulseState,
  type StudioAccent,
  type StudioPulse,
  type StudioMetronomePattern,
  type StudioNote,
  type StudioPulseState,
} from '../../domain/studioMetronome';
import { allPulsesNormal, groupPulseEdits, type GroupEntry } from '../../domain/metronomeGroups';
import type { Meter } from '../../domain/studyTypes';
import { AccentGroups } from './AccentGroups';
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

export const StudioPulseEditor = memo(function StudioPulseEditor({ pattern, pulses, activeTick, meta, onChange }: StudioPulseEditorProps) {
  const { t } = useI18n();
  return <PulseControls
    pulses={pulses} activeTick={activeTick} meta={meta}
    grouping={{ ...studioMeter(pattern), beats: Number.parseInt(pattern.meter, 10), overrides: pattern.overrides,
      onApply: entry => {
        const next = Array.isArray(entry) ? { ...pattern, groups: entry } : pattern;
        onChange({ ...next, overrides: groupPulseEdits(entry, next, studioMeter(next)) });
      } }}
    onPulse={(tick, state) => onChange(withStudioPulseState(pattern, tick, state))}
    note={pattern.note}
    onNote={note => { if (note !== 'beat') onChange({ ...pattern, note, overrides: {} }); }}
    accent={pattern.accent}
    onAccent={accent => onChange(withStudioAccent(pattern, accent))}
    settings={<label className={styles.field}>
      <span>{t('metronome.meter')}</span>
      <select value={pattern.meter} onChange={(event) => {
        const meter = STUDIO_METERS.find((item) => item === event.target.value);
        if (!meter) return;
        const note = pattern.note === studioTempoNote(pattern.meter) ? studioTempoNote(meter) : pattern.note;
        onChange({ meter, note, accent: pattern.accent, overrides: {} });
      }}>
        {STUDIO_METERS.map((meter) => <option key={meter}>{meter}</option>)}
      </select>
    </label>}
  />;
});

interface PulseControlsProps extends Pick<StudioPulseEditorProps, 'pulses' | 'activeTick' | 'meta'> {
  note: StudioNote | 'beat';
  accent: StudioAccent | 'group';
  onNote: (note: StudioNote | 'beat') => void;
  onAccent: (accent: StudioAccent) => void;
  onPulse: (tick: number, state: StudioPulseState) => void;
  settings: ReactNode;
  trailingSettings?: ReactNode;
  actions?: ReactNode;
  grouping?: {
    beats: number;
    unit: number;
    groups: readonly number[];
    overrides: StudioMetronomePattern['overrides'];
    onApply: (entry: GroupEntry, meter: Meter) => void;
  };
  followMeter?: boolean;
  compact?: boolean;
  disabled?: boolean;
}

/** Controlled pulse display. Both Studio and exercise playback provide the audio clock. */
export const PulseControls = memo(function PulseControls({ pulses, activeTick, meta, note, accent, onNote, onAccent,
  onPulse, settings, trailingSettings, actions, grouping, followMeter, compact, disabled }: PulseControlsProps) {
  const { t } = useI18n();
  const grid = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');
  useLayoutEffect(() => {
    const row = grid.current;
    if (!compact || !row || activeTick === undefined || row.scrollWidth <= row.clientWidth) return;
    const selected = row.querySelector<HTMLButtonElement>('[data-current="true"]');
    if (!selected) return;
    const viewport = row.getBoundingClientRect();
    const active = selected.getBoundingClientRect();
    if (active.left < viewport.left || active.right > viewport.right) row.scrollLeft += active.left - viewport.left;
  }, [activeTick, compact]);
  // Saved exercises and tabs can use either 'group' or 1 for the same preset.
  const accentValue = accent === 'group' ? 1 : accent;
  const allNormal = grouping && accent !== 'none' && allPulsesNormal(pulses, grouping.overrides);
  const activeBeat = pulses.find(pulse => pulse.tick === activeTick)?.beatIndex;
  const groups = useMemo(() => {
    const byBeat: number[][] = [];
    for (const [index, pulse] of pulses.entries()) {
      (byBeat[pulse.beatIndex] ??= []).push(index);
    }
    return byBeat;
  }, [pulses]);

  return (
    <div
      className={styles.editor}
      data-follow-meter={followMeter && !compact || undefined}
      data-has-sound={Boolean(trailingSettings) || undefined}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</span>
      <div className={styles.pulseRow}>
        <div ref={grid} data-compact={compact || undefined} role="group" aria-label={t('metronome.pulsePattern')} className={styles.grid}>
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
                    disabled={disabled}
                    onClick={() => {
                      const nextState = NEXT_STATE[state];
                      setAnnouncement(t('metronome.pulseLabel', { n: index + 1, state: t(STATE_LABELS[nextState]) }));
                      onPulse(tick, nextState);
                    }}
                  >
                    <span className={styles.dot} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {meta && (
          <div className={styles.pulseTrailing}>
            {meta}
          </div>
        )}
      </div>

      {!compact && <div className={styles.settings}>
        {settings}
        <label className={styles.field}>
          <span>{t('metronome.noteValue')}</span>
          <select value={note} disabled={disabled} onChange={(event) => {
            const value = event.target.value;
            const item = value === 'beat' ? 'beat' : STUDIO_NOTES.find(n => n === value);
            if (item) onNote(item);
          }}>
            {followMeter && <option value="beat">{t('study.meterPulse')}</option>}
            {STUDIO_NOTES.map((n) => <option key={n} value={n}>{t(NOTE_LABELS[n])}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('metronome.accentPattern')}</span>
          <select value={allNormal ? 'custom' : accentValue} disabled={disabled} onChange={(event) => {
            const raw = event.target.value;
            const item = raw === 'bar' || raw === 'none' ? raw
              : STUDIO_ACCENT_INTERVALS.find((n) => String(n) === raw);
            if (item !== undefined) onAccent(item);
          }}>
            {allNormal && <option disabled value="custom">{t('settings.tuning.custom')} · {t('metronome.noAccent')}</option>}
            <option value="bar">{t('metronome.barAccent')}</option>
            <option value="none">{t('metronome.noAccent')}</option>
            {STUDIO_ACCENT_INTERVALS.map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t('metronome.everyGroup') : t('metronome.everyGroups', { count: n })}
              </option>
            ))}
          </select>
        </label>
        {grouping && <AccentGroups
          beats={grouping.beats} unit={grouping.unit} groups={grouping.groups}
          onApply={grouping.onApply} disabled={disabled} />}
        {trailingSettings}
      </div>}
      {actions && <div className={styles.actionsRow}>{actions}</div>}
    </div>
  );
});

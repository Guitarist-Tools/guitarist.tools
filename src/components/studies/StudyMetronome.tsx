import { memo, useMemo, useState, type ReactNode } from 'react';
import type { Meter, MetronomeMaterial, Study } from '../../domain/studyTypes';
import { clickMeter } from '../../domain/metronomeGroups';
import { studyPulses } from '../../domain/studyTimeline';
import { meterKey, studyTickStride, withStudyAccent, withStudyGroups, withStudyPulseState, writtenMeters } from '../../domain/studyMetronome';
import { useI18n } from '../../i18n/useI18n';
import { MetronomeSoundPicker } from '../metronome/MetronomeControls';
import { PulseControls } from '../metronome/StudioPulseEditor';
import deck from '../metronome/MetronomeDeck.module.css';
import { StudyRampControls } from './StudyRampControls';

interface Props {
  value: MetronomeMaterial;
  meter: Meter;
  study?: Study;
  onChange: (next: MetronomeMaterial) => void;
  elapsedTicks?: number;
  elapsedGroups?: number;
  activeTick?: number;
  disabled?: boolean;
  hideSound?: boolean;
  expanded?: boolean;
  children?: ReactNode;
}

export const StudyMetronome = memo(function StudyMetronome({ value, meter, study, elapsedTicks, elapsedGroups, activeTick, expanded, onChange, disabled, hideSound, children }: Props) {
  const tickStride = useMemo(() => studyTickStride(study, meter), [study, meter]);
  const pulses = useMemo(() => studyPulses(value, meter, elapsedTicks, elapsedGroups, tickStride),
    [value, meter, elapsedTicks, elapsedGroups, tickStride]);
  return <div className={deck.studioDeck}>
    <PulseControls actions={children} pulses={pulses} activeTick={activeTick} compact={!expanded} disabled={disabled} followMeter
      accent={value.accent} onAccent={accent => onChange(withStudyAccent(value, meter, accent, study))}
      note={value.note} onNote={note => onChange({ ...value, note, overrides: {} })}
      onPulse={(tick, state) => onChange(withStudyPulseState(value, meter, tick, state, study))}
      grouping={{ ...clickMeter(meter, value.groupsByMeter), overrides: value.overrides[meterKey(meter)] ?? {},
        onApply: (entry, target) => onChange(withStudyGroups(value, target, entry, study)) }}
      settings={null}
      trailingSettings={!hideSound && (
        <MetronomeSoundPicker value={value.sound} accentSound={value.accentSound} disabled={disabled}
          onChange={(sound, accentSound) => onChange({ ...value, sound, accentSound })} />
      )} />
  </div>;
});

/** Editing a pulse never changes the score's time signature. */
export function StudyMetronomeEditor({ study, value, onChange }: Pick<Props, 'value' | 'onChange'> & { study: Study }) {
  const { t } = useI18n();
  const [key, setKey] = useState('');
  const meters = useMemo(() => writtenMeters(study), [study]);
  const meter = (meters.get(key) ?? meters.values().next().value)?.[0];
  if (!meter) return null;
  return <>
    {meters.size > 1 && <label>{t('metronome.meter')}
      <select value={meterKey(meter)} onChange={event => setKey(event.target.value)}>
        {[...meters.keys()].map(signature => <option key={signature}>{signature}</option>)}
      </select>
    </label>}
    <StudyMetronome study={study} value={value} meter={meter} onChange={onChange} expanded />
    <StudyRampControls bpm={value.ramp?.startBpm ?? study.bpm} ramp={value.ramp}
      onChange={ramp => onChange({ ...value, ramp })} />
  </>;
}

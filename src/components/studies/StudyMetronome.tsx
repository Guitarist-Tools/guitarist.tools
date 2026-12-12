import { useMemo, useState } from 'react';
import type { Meter, MetronomeMaterial, Study } from '../../domain/studyTypes';
import { studyMeterAt, studyPulses } from '../../domain/studyTimeline';
import { validMeter } from '../../domain/studyValidation';
import type { StudioPulseState } from '../../domain/studioMetronome';
import { useI18n } from '../../i18n/useI18n';
import { PulseControls } from '../metronome/StudioPulseEditor';
import deck from '../metronome/MetronomeDeck.module.css';

interface Props {
  value: MetronomeMaterial;
  meter: Meter;
  onChange: (next: MetronomeMaterial) => void;
  elapsedTicks?: number;
  elapsedGroups?: number;
  activeTick?: number;
  disabled?: boolean;
  expanded?: boolean;
}

const sounds = { woodblock: 'metronome.wood', synth: 'metronome.click', cowbell: 'metronome.bell' } as const;
const meterKey = (meter: Meter) => meter.beats + '/' + meter.unit;

export function StudyMetronome({ value, meter, elapsedTicks, elapsedGroups, activeTick, expanded, onChange, disabled }: Props) {
  const { t } = useI18n();
  const pulses = useMemo(() => studyPulses(value, meter, elapsedTicks, elapsedGroups),
    [value, meter, elapsedTicks, elapsedGroups]);
  const changePulse = (tick: number, state: StudioPulseState) => {
    const key = meterKey(meter);
    const overrides = { ...value.overrides, [key]: { ...value.overrides[key], [tick]: state } };
    onChange({ ...value, overrides });
  };
  return <div className={deck.studioDeck}>
    <PulseControls pulses={pulses} activeTick={activeTick} compact={!expanded} disabled={disabled} followMeter
      accent={value.accent} onAccent={accent => onChange({ ...value, accent })}
      note={value.note} onNote={note => onChange({ ...value, note, overrides: {} })}
      onPulse={changePulse}
      settings={<label>
        {t('metronome.sound')}
        <select value={value.sound} disabled={disabled} onChange={event => {
          const sound = event.target.value;
          if (sound === 'woodblock' || sound === 'synth' || sound === 'cowbell') onChange({ ...value, sound });
        }}>
          {Object.entries(sounds).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select>
      </label>} />
  </div>;
}

/** Editing a pulse never changes the score's time signature. */
export function StudyMetronomeEditor({ study, value, onChange }: Pick<Props, 'value' | 'onChange'> & { study: Study }) {
  const { t } = useI18n();
  const [key, setKey] = useState('');
  const meters = new Map<string, Meter>();
  const count = study.tab?.bars.length ?? study.meters.length;
  for (let index = 0; index < count; index++) {
    const meter = studyMeterAt(study, index);
    if (validMeter(meter) && !meters.has(meterKey(meter))) meters.set(meterKey(meter), meter);
  }
  const meter = meters.get(key) ?? meters.values().next().value;
  if (!meter) return null;
  return <>
    {meters.size > 1 && <label>{t('metronome.pulsePattern')}
      <select value={meterKey(meter)} onChange={event => setKey(event.target.value)}>
        {[...meters.keys()].map(signature => <option key={signature}>{signature}</option>)}
      </select>
    </label>}
    <StudyMetronome value={value} meter={meter} onChange={onChange} expanded />
  </>;
}

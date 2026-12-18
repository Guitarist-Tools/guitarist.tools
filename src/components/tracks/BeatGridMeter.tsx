import { useState } from 'react';
import { TAB_BEAT_TYPES } from '../../domain/tabModel';
import { useI18n } from '../../i18n/useI18n';
import { defaultGroups, parseGroups, patternFor } from '../../tracks/beatGridEdits';
import type { BeatMarker, GridMeter } from '../../tracks/types';
import { PulseControls } from '../metronome/StudioPulseEditor';
import { Button } from '../ui/Primitives';
import styles from './BeatGridEditor.module.css';

interface Props {
  time: number;
  beat?: BeatMarker;
  meter?: GridMeter;
  suggestion?: GridMeter | null;
  change: (meter?: GridMeter) => void;
  active?: number;
  compact?: boolean;
  rebuilding?: boolean;
}

function Grouping({ meter, onChange }: { meter: GridMeter; onChange: (meter: GridMeter) => void }) {
  const { t } = useI18n();
  const [input, setInput] = useState(meter.groups.join('+'));
  const groups = parseGroups(input, meter.beats);
  return (
    <label>
      {t('study.group')}
      <input className={styles.grouping} value={input} aria-invalid={!groups}
        onChange={e => {
          const raw = e.target.value;
          setInput(raw);
          const next = parseGroups(raw, meter.beats);
          if (next) onChange({ ...meter, groups: next, accents: patternFor(next) });
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { e.preventDefault(); setInput(meter.groups.join('+')); }
        }}
        onBlur={() => setInput(meter.groups.join('+'))}
      />
      {!groups && <small role="alert">{t('study.groupError', { beats: meter.beats })}</small>}
    </label>
  );
}

export function BeatGridMeter({ time, beat, meter, suggestion, change, active, compact, rebuilding }: Props) {
  const { t } = useI18n();
  const numerator = Math.max(1, Math.min(32, beat?.unmeasured ? 4 : beat?.beats_per_bar ?? 4));
  const unit = beat?.beat_unit ?? 4;
  const groups = defaultGroups(numerator, unit);
  const value: GridMeter = meter ?? suggestion ?? {
    one_bar: !!rebuilding,
    time, beats: numerator, unit, groups, accents: patternFor(groups), pulse: 'unit', clicks: 'all',
  };
  function signature(beats: number, unit: number) {
    const groups = defaultGroups(beats, unit);
    change({ ...value, spans: [], beats, unit, groups, accents: patternFor(groups) });
  }
  let index = 0;
  const pulses = value.groups.flatMap((size, beatIndex) =>
    Array.from({ length: size }, (_, i) => {
      const tick = index++;
      return { tick, beatIndex, main: i === 0, state: value.accents[tick]! };
    }));
  const here = meter?.time === time;
  return (
    <div className={styles.meter}>
      <div className={styles.row}>
        <strong>{t('metronome.meter')}</strong>
        {!compact && !value.one_bar && <span className={styles.fine}>{t('songs.gridUntil')}</span>}
        <Button size="sm" className={styles.end} icon={here ? 'close' : 'add'}
          onClick={() => change(here ? undefined : value)}>
          {t(here ? 'songs.gridClear' : 'songs.gridSet')}
        </Button>
      </div>
      <div className={styles.fields}>
        <div className={styles.signature}>
          <select aria-label={t('metronome.meter')} value={value.beats}
            onChange={e => signature(Number(e.target.value), value.unit)}>
            {Array.from({ length: 32 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
          </select>
          <span>/</span>
          <select aria-label={t('metronome.noteValue')} value={value.unit}
            onChange={e => signature(value.beats, Number(e.target.value))}>
            {TAB_BEAT_TYPES.map(unit => <option key={unit}>{unit}</option>)}
          </select>
        </div>
        <label className={styles.checkbox}>
          <input type="checkbox" checked={!!value.one_bar}
            onChange={e => change({ ...value, spans: [], one_bar: e.target.checked })} />
          {t('songs.gridOneBar')}
        </label>
        {!compact && <>
          <Grouping key={[time, value.beats, value.unit, value.groups.join('+')].join('/')}
            meter={value} onChange={change} />
          <label>
            {t('songs.gridPulse')}
            <select value={value.spans?.length ? 'fitted' : value.pulse}
              onChange={e => change({ ...value, spans: [], pulse: e.target.value === 'unit' ? 'unit' : 'group' })}>
              {!!value.spans?.length && <option value="fitted">{value.spans.join(' + ')}</option>}
              <option value="unit">{t('songs.gridUnit')}</option>
              <option value="group">{t('songs.gridGroup')}</option>
            </select>
          </label>
          <label>
            {t('songs.clickShort')}
            <select value={value.clicks}
              onChange={e => change({ ...value, clicks: e.target.value === 'all' ? 'all' : 'groups' })}>
              <option value="all">{t('songs.gridAll')}</option>
              <option value="groups">{t('songs.groupStarts')}</option>
            </select>
          </label>
        </>}
      </div>
      {!compact && <PulseControls compact pulses={pulses} activeTick={active} note="beat" accent="group"
        settings={null} onNote={() => {}} onAccent={() => {}}
        onPulse={(tick, state) => change({ ...value, accents: value.accents.map((a, i) => i === tick ? state : a) })}
        meta={<span className={styles.fine}>{value.groups.join(' + ')}</span>}
      />}
    </div>
  );
}

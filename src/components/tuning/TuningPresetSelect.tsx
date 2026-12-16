import type { InstrumentFamily } from '../../domain/modes/types';
import {
  formatMidiNoteName,
  formatTuningNotesLowToHigh,
  getTuningConfigByPresetId,
  getTuningPresetsForInstrument,
  inferTuningInstrument,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  sameTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { useSavedTunings } from '../../state/practiceContext';

interface TuningPresetSelectProps {
  value: GuitarTuningConfig;
  onChange: (next: GuitarTuningConfig) => void;
  onCustom: () => void;
  ariaLabel: string;
  className?: string;
  instrument?: InstrumentFamily;
  lockInstrument?: boolean;
  editing?: boolean;
  compact?: boolean;
}

/** A saved preset carries its own string count. Existing tabs keep a snapshot of the pitches. */
export function TuningPresetSelect({
  value, onChange, onCustom, ariaLabel, className, instrument = inferTuningInstrument(value),
  lockInstrument = false, editing = false, compact = false,
}: TuningPresetSelectProps) {
  const { t } = useI18n();
  const saved = useSavedTunings()?.filter(entry =>
    !lockInstrument || inferTuningInstrument(entry.tuning) === instrument,
  ) ?? [];
  const current = saved.find(entry => sameTuning(entry.tuning, value));
  const selected = editing ? 'custom' : current ? 'saved:' + current.id : value.presetId;
  const presets = (family: InstrumentFamily) =>
    getTuningPresetsForInstrument(family, value.stringCount).map(preset => {
      const notes = formatTuningNotesLowToHigh({ ...preset, presetId: preset.id });
      return <option key={preset.id} value={preset.id}>
        {compact ? preset.name + ' (' + notes + ')' : preset.name + ' — ' + notes}
      </option>;
    });
  const families: InstrumentFamily[] = instrument === 'bass' ? ['bass', 'guitar'] : ['guitar', 'bass'];

  return (
    <select
      className={className}
      aria-label={ariaLabel}
      value={selected}
      onChange={event => {
        const id = event.target.value;
        if (id === 'custom') return onCustom();
        const snapshot = saved.find(entry => 'saved:' + entry.id === id)?.tuning;
        const next = snapshot ?? getTuningConfigByPresetId(id);
        if (next) onChange(next);
      }}
    >
      {saved.length > 0 && (
        <optgroup label={t('settings.tuning.saved')}>
          {saved.map(({ id, name, tuning }) => (
            <option key={id} value={'saved:' + id}>
              {name} · {t('settings.tuning.strings', { count: tuning.stringCount })}
              {!lockInstrument && inferTuningInstrument(tuning) === 'bass' && ' · ' + t('settings.workspace.bass')}
            </option>
          ))}
        </optgroup>
      )}
      {value.stringCount === 6 && !lockInstrument ? families.map(family => (
        <optgroup key={family} label={t(family === 'bass' ? 'tabTuning.bass6' : 'tabTuning.guitar6')}>
          {presets(family)}
        </optgroup>
      )) : presets(lockInstrument ? instrument : inferTuningInstrument(value))}
      <option value="custom">
        {selected !== 'custom' ? t('settings.tuning.custom') : compact
          ? t('tabTuning.customNotes', { notes: formatTuningNotesLowToHigh(value) })
          : t('settings.tuning.custom') + ' — ' + formatTuningNotesLowToHigh(value)}
      </option>
    </select>
  );
}

const pitches = Array.from({ length: MAX_OPEN_STRING_MIDI - MIN_OPEN_STRING_MIDI + 1 }, (_, index) => {
  const midi = index + MIN_OPEN_STRING_MIDI;
  const note = formatMidiNoteName(midi);
  const flat = note.includes('#') ? formatMidiNoteName(midi + 1).replace(/(\d+)$/, 'b$1') : undefined;
  return <option key={midi} value={midi}>{flat ? note + '/' + flat : note}</option>;
});

export function StringPitchSelect({ stringIndex, midi, onChange, className }: {
  stringIndex: number;
  midi: number;
  onChange: (pitch: number) => void;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <select className={className} aria-label={t('settings.tuning.pitch', { string: stringIndex + 1 })}
      value={midi} onChange={event => onChange(Number(event.target.value))}>
      {pitches}
    </select>
  );
}

import {
  changeTuningStringCount,
  formatTuningNotesLowToHigh,
  formatTuningShortName,
  getDefaultTuningForInstrument,
  getTuningConfigByPresetId,
  getTuningPresetsForInstrument,
  getTuningStringsLowToHigh,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  sameTuning,
  setTuningStringMidi,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from './GuitarTuningCard.module.css';

type StringCountKey = '4' | '5' | '6' | '7' | '8';

/** Global Instrument Setup card in Settings for 4/5/6-string bass or 6/7/8-string guitar tuning. */
export function GuitarTuningCard() {
  const { t } = useI18n();
  const { data, setGuitarTuning } = usePractice();
  const { instrument } = useWorkspaceMode();
  return (
    <Card className={styles.card}>
      <TuningControls
        tuning={data.guitarTuning}
        onChange={setGuitarTuning}
        defaultTuning={getDefaultTuningForInstrument(instrument.id)}
        resetLabel={t('settings.tuning.resetDefault')}
        description={t('settings.tuning.sub')}
      />
    </Card>
  );
}

interface TuningControlsProps {
  tuning: GuitarTuningConfig;
  onChange: (next: GuitarTuningConfig) => void;
  defaultTuning: GuitarTuningConfig;
  resetLabel: string;
  description: string;
}

export function TuningControls({ tuning, onChange, defaultTuning, resetLabel, description }: TuningControlsProps) {
  const { t } = useI18n();
  const { instrument } = useWorkspaceMode();
  const activeInstrument = instrument.id;
  const presets = getTuningPresetsForInstrument(activeInstrument, tuning.stringCount);
  const stringsLowToHigh = getTuningStringsLowToHigh(tuning);
  const stringCountOptions: readonly { value: StringCountKey; label: string }[] =
    instrument.allowedStringCounts.map((count) => ({
      value: String(count) as StringCountKey,
      label: t('settings.tuning.strings', { count }),
    }));
  const titleText =
    activeInstrument === 'bass' ? t('settings.tuning.titleBass') : t('settings.tuning.title');

  const handleStringCountChange = (nextKey: StringCountKey) => {
    const nextCount = Number(nextKey) as GuitarStringCount;
    onChange(changeTuningStringCount(tuning, nextCount, activeInstrument));
  };

  const handlePresetChange = (presetId: string) => {
    const presetConfig = getTuningConfigByPresetId(presetId);
    if (presetConfig) onChange(presetConfig);
  };

  return (
    <>
      <div className={styles.headerRow}>
        <div>
          <h3 className={styles.title}>{titleText}</h3>
          <p className={styles.subtitle}>{description}</p>
        </div>

        <SegmentedControl<StringCountKey>
          ariaLabel={titleText}
          value={String(tuning.stringCount) as StringCountKey}
          onChange={handleStringCountChange}
          options={stringCountOptions}
        />
      </div>

      <div className={styles.controlsRow}>
        <label className={styles.presetField}>
          <span>{t('settings.tuning.preset')}</span>
          <select
            value={tuning.presetId}
            onChange={(e) => handlePresetChange(e.target.value)}
            aria-label={t('settings.tuning.preset')}
          >
            {presets.map((preset) => {
              const notes = formatTuningNotesLowToHigh({
                stringCount: preset.stringCount,
                presetId: preset.id,
                midiNotes: preset.midiNotes,
              });
              return (
                <option key={preset.id} value={preset.id}>
                  {preset.name} — {notes}
                </option>
              );
            })}
            {tuning.presetId === 'custom' && (
              <option value="custom">
                {t('settings.tuning.custom')} — {formatTuningNotesLowToHigh(tuning)}
              </option>
            )}
          </select>
        </label>

        <div className={styles.summaryPill}>
          <span>{t('common.active').trim()}:</span>
          <strong className="mono-tabular">
            {formatTuningShortName(tuning)} ({formatTuningNotesLowToHigh(tuning)})
          </strong>
        </div>

        <Button
          variant="ghost"
          size="sm"
          icon="restart_alt"
          disabled={sameTuning(tuning, defaultTuning)}
          title={resetLabel}
          onClick={() => onChange(defaultTuning)}
        >
          {resetLabel}
        </Button>
      </div>

      <div
        className={styles.stringsGrid}
        role="group"
        aria-label={t('settings.tuning.adjust')}
      >
        {stringsLowToHigh.map((str) => (
          <div key={`${tuning.stringCount}-${str.stringIndex}`} className={styles.stringTile}>
            <span className={styles.stringOrd}>{str.stringIndex + 1}</span>
            <span className={`${styles.stringNote} mono-tabular`}>{str.label}</span>
            <div className={styles.stepper}>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi <= MIN_OPEN_STRING_MIDI}
                aria-label={t('settings.tuning.down', { string: str.stringIndex + 1 })}
                onClick={() => onChange(setTuningStringMidi(tuning, str.stringIndex, str.midi - 1))}
              >
                −
              </button>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi >= MAX_OPEN_STRING_MIDI}
                aria-label={t('settings.tuning.up', { string: str.stringIndex + 1 })}
                onClick={() => onChange(setTuningStringMidi(tuning, str.stringIndex, str.midi + 1))}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

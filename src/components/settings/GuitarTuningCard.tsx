import type { CSSProperties } from 'react';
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
  setTuningStringMidi,
  type GuitarStringCount,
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
  const mode = useWorkspaceMode();
  const activeInstrument = mode.instrument.id;
  const tuning = data.guitarTuning;
  const presets = getTuningPresetsForInstrument(activeInstrument, tuning.stringCount);
  const defaultTuning = getDefaultTuningForInstrument(activeInstrument);
  const stringsLowToHigh = getTuningStringsLowToHigh(tuning);
  const stringCountOptions: readonly { value: StringCountKey; label: string }[] =
    mode.instrument.allowedStringCounts.map((count) => ({
      value: String(count) as StringCountKey,
      label: t('settings.tuning.strings', { count }),
    }));
  const isDefault =
    tuning.stringCount === defaultTuning.stringCount &&
    tuning.presetId === defaultTuning.presetId;

  const titleText =
    activeInstrument === 'bass' ? t('settings.tuning.titleBass') : t('settings.tuning.title');
  const subtitleText =
    activeInstrument === 'bass' ? t('settings.tuning.subBass') : t('settings.tuning.sub');

  const handleStringCountChange = (nextKey: StringCountKey) => {
    const nextCount = Number(nextKey) as GuitarStringCount;
    setGuitarTuning(changeTuningStringCount(tuning, nextCount, activeInstrument));
  };

  const handlePresetChange = (presetId: string) => {
    const presetConfig = getTuningConfigByPresetId(presetId);
    if (presetConfig) setGuitarTuning(presetConfig);
  };

  return (
    <Card className={styles.card}>
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.title}>{titleText}</h2>
          <p className={styles.subtitle}>{subtitleText}</p>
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
          <span>{t('common.active')}:</span>
          <strong className="mono-tabular">
            {formatTuningShortName(tuning)} ({formatTuningNotesLowToHigh(tuning)})
          </strong>
        </div>

        <Button
          variant="ghost"
          size="sm"
          icon="restart_alt"
          disabled={isDefault}
          title={t('settings.tuning.resetDefault')}
          onClick={() => setGuitarTuning(defaultTuning)}
        >
          {t('settings.tuning.resetDefault')}
        </Button>
      </div>

      <div
        className={styles.stringsGrid}
        style={{ '--string-count': tuning.stringCount } as CSSProperties}
        role="group"
        aria-label="Per-string open pitch adjustments"
      >
        {stringsLowToHigh.map((str) => (
          <div key={`${tuning.stringCount}-${str.stringIndex}`} className={styles.stringTile}>
            <span className={styles.stringOrd}>{str.name}</span>
            <span className={`${styles.stringNote} mono-tabular`}>{str.label}</span>
            <div className={styles.stepper}>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi <= MIN_OPEN_STRING_MIDI}
                aria-label={`Tune ${str.name} string down half step`}
                onClick={() => setGuitarTuning(setTuningStringMidi(tuning, str.stringIndex, str.midi - 1))}
              >
                −
              </button>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi >= MAX_OPEN_STRING_MIDI}
                aria-label={`Tune ${str.name} string up half step`}
                onClick={() => setGuitarTuning(setTuningStringMidi(tuning, str.stringIndex, str.midi + 1))}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

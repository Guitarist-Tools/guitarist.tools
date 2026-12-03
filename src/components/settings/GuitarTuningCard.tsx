import type { CSSProperties } from 'react';
import {
  changeTuningStringCount,
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningNotesLowToHigh,
  formatTuningShortName,
  getTuningConfigByPresetId,
  getTuningPresetsForStringCount,
  getTuningStringsLowToHigh,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  setTuningStringMidi,
  type GuitarStringCount,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from './GuitarTuningCard.module.css';

type StringCountKey = '6' | '7' | '8';

/** Global Guitar Setup card in Settings for 6/7/8-string count, preset tuning, and per-string fine tuning. */
export function GuitarTuningCard() {
  const { t } = useI18n();
  const { data, setGuitarTuning } = usePractice();
  const tuning = data.guitarTuning;
  const presets = getTuningPresetsForStringCount(tuning.stringCount);
  const stringsLowToHigh = getTuningStringsLowToHigh(tuning);
  const stringCountOptions: readonly { value: StringCountKey; label: string }[] = [
    { value: '6', label: t('settings.tuning.strings', { count: 6 }) },
    { value: '7', label: t('settings.tuning.strings', { count: 7 }) },
    { value: '8', label: t('settings.tuning.strings', { count: 8 }) },
  ];
  const isDefault =
    tuning.stringCount === DEFAULT_GUITAR_TUNING_CONFIG.stringCount &&
    tuning.presetId === DEFAULT_GUITAR_TUNING_CONFIG.presetId;

  const handleStringCountChange = (nextKey: StringCountKey) => {
    const nextCount = Number(nextKey) as GuitarStringCount;
    setGuitarTuning(changeTuningStringCount(tuning, nextCount));
  };

  const handlePresetChange = (presetId: string) => {
    const presetConfig = getTuningConfigByPresetId(presetId);
    if (presetConfig) setGuitarTuning(presetConfig);
  };

  return (
    <Card className={styles.card}>
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.title}>{t('settings.tuning.title')}</h2>
          <p className={styles.subtitle}>{t('settings.tuning.sub')}</p>
        </div>

        <SegmentedControl<StringCountKey>
          ariaLabel={t('settings.tuning.title')}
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
          onClick={() => setGuitarTuning(DEFAULT_GUITAR_TUNING_CONFIG)}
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

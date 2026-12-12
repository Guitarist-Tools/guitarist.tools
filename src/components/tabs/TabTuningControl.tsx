import { useId, useRef } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import type { InstrumentFamily } from '../../domain/modes/types';
import {
  changeTuningStringCount,
  formatTuningNotesLowToHigh,
  getTuningConfigByPresetId,
  getTuningPresetsForInstrument,
  getTuningStringsLowToHigh,
  inferTuningInstrument,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  setTuningStringMidi,
  type GuitarStringCount,
  type GuitarTuningConfig,
  type GuitarTuningPreset,
} from '../../domain/tuning';
import styles from './TabTuningControl.module.css';

export interface TabTuningControlProps {
  value: GuitarTuningConfig;
  onChange: (next: GuitarTuningConfig) => void;
  showLabel?: boolean;
  tuningLabel?: string;
  /** Optional hint to order 6-string Guitar vs Bass presets; defaults to inferring from `value`. */
  instrument?: InstrumentFamily;
  /** When true, restricts string counts and 6-string presets to `instrument`. */
  lockInstrument?: boolean;
}

function renderPresetOption(preset: GuitarTuningPreset) {
  const notes = formatTuningNotesLowToHigh({
    stringCount: preset.stringCount,
    presetId: preset.id,
    midiNotes: preset.midiNotes,
    instrument: preset.instrument,
  });
  return (
    <option key={preset.id} value={preset.id}>
      {preset.name} ({notes})
    </option>
  );
}

/**
 * Compact inline 4/5/6/7/8-string & tuning selector for tab editors, players, and upload modals,
 * with a native Popover for optional per-string custom tuning.
 */
export function TabTuningControl({
  value,
  onChange,
  showLabel = false,
  tuningLabel = 'Tab tuning',
  instrument,
  lockInstrument = false,
}: TabTuningControlProps) {
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isOpen = usePopoverDisclosure({ popoverRef, triggerRef, kind: 'dialog' });
  const activeInstrument = instrument ?? inferTuningInstrument(value);
  const stringsLowToHigh = getTuningStringsLowToHigh(value);

  const isSixString = value.stringCount === 6;
  const guitarSixPresets = isSixString ? getTuningPresetsForInstrument('guitar', 6) : [];
  const bassSixPresets = isSixString ? getTuningPresetsForInstrument('bass', 6) : [];
  const singleGroupPresets = isSixString
    ? []
    : getTuningPresetsForInstrument(
        value.stringCount === 4 || value.stringCount === 5 ? 'bass' : 'guitar',
        value.stringCount,
      );

  const togglePopover = () => {
    const el = popoverRef.current as
      | (HTMLDivElement & { togglePopover?: () => void })
      | null;
    el?.togglePopover?.();
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.selectPair}>
        <label className={styles.inlineSelect}>
          {showLabel && <span>Strings</span>}
          <select
            value={value.stringCount}
            onChange={(e) => {
              const count = Number(e.target.value) as GuitarStringCount;
              const targetInstrument: InstrumentFamily =
                count === 4 || count === 5
                  ? 'bass'
                  : count === 7 || count === 8
                    ? 'guitar'
                    : activeInstrument;
              onChange(changeTuningStringCount(value, count, targetInstrument));
            }}
            aria-label="String count"
          >
            {(!lockInstrument || activeInstrument === 'bass') && <option value={4}>4-Str</option>}
            {(!lockInstrument || activeInstrument === 'bass') && <option value={5}>5-Str</option>}
            <option value={6}>6-Str</option>
            {(!lockInstrument || activeInstrument === 'guitar') && <option value={7}>7-Str</option>}
            {(!lockInstrument || activeInstrument === 'guitar') && <option value={8}>8-Str</option>}
          </select>
        </label>

        <label className={styles.inlineSelect}>
          {showLabel && <span>Tuning</span>}
          <select
            className={styles.presetSelect}
            value={value.presetId}
            onChange={(e) => {
              const preset = getTuningConfigByPresetId(e.target.value);
              if (preset) onChange(preset);
            }}
            aria-label={tuningLabel}
          >
            {isSixString ? (
              lockInstrument ? (
                (activeInstrument === 'bass' ? bassSixPresets : guitarSixPresets).map(renderPresetOption)
              ) : activeInstrument === 'bass' ? (
                <>
                  <optgroup label="6-String Bass">
                    {bassSixPresets.map(renderPresetOption)}
                  </optgroup>
                  <optgroup label="6-String Guitar">
                    {guitarSixPresets.map(renderPresetOption)}
                  </optgroup>
                </>
              ) : (
                <>
                  <optgroup label="6-String Guitar">
                    {guitarSixPresets.map(renderPresetOption)}
                  </optgroup>
                  <optgroup label="6-String Bass">
                    {bassSixPresets.map(renderPresetOption)}
                  </optgroup>
                </>
              )
            ) : (
              singleGroupPresets.map(renderPresetOption)
            )}
            {value.presetId === 'custom' && (
              <option value="custom">Custom ({formatTuningNotesLowToHigh(value)})</option>
            )}
          </select>
        </label>

        <button
          ref={triggerRef}
          type="button"
          className={`${styles.customBtn} ${value.presetId === 'custom' ? styles.customBtnActive : ''}`}
          aria-haspopup="dialog"
          aria-controls={popoverId}
          aria-expanded={isOpen}
          onClick={togglePopover}
          title="Fine-tune individual strings"
          aria-label="Customize individual string pitches"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            tune
          </span>
        </button>
      </div>

      <div
        ref={popoverRef}
        id={popoverId}
        role={isOpen ? 'dialog' : undefined}
        aria-label={isOpen ? `Custom Per-String Tuning (${value.stringCount}-String)` : undefined}
        popover="auto"
        className={styles.popover}
      >
        <div className={styles.popoverHead}>
          <div>
            <div className={styles.popoverTitle}>Custom Per-String Tuning ({value.stringCount}-String)</div>
            <div className={`${styles.popoverNotes} mono-tabular`}>{formatTuningNotesLowToHigh(value)}</div>
          </div>
          <button type="button" className={styles.customBtn} onClick={togglePopover}>
            Done
          </button>
        </div>

        <div className={styles.stringsRow}>
          {stringsLowToHigh.map((str) => (
            <div key={`${value.stringCount}-${str.stringIndex}`} className={styles.stringBox}>
              <span className={styles.stringOrd}>{str.name}</span>
              <span className={`${styles.stringPitch} mono-tabular`}>{str.label}</span>
              <div className={styles.stepper}>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={str.midi <= MIN_OPEN_STRING_MIDI}
                  aria-label={`Tune ${str.name} string down`}
                  onClick={() => onChange(setTuningStringMidi(value, str.stringIndex, str.midi - 1))}
                >
                  −
                </button>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={str.midi >= MAX_OPEN_STRING_MIDI}
                  aria-label={`Tune ${str.name} string up`}
                  onClick={() => onChange(setTuningStringMidi(value, str.stringIndex, str.midi + 1))}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

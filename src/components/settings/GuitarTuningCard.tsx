import { useRef, useState } from 'react';
import { MAX_SAVED_TUNING_NAME_LENGTH, savedTuningNameTaken } from '../../domain/savedTunings';
import { createUid } from '../../domain/tabBuilder';
import {
  changeTuningStringCount,
  formatTuningNotesLowToHigh,
  formatTuningShortName,
  getDefaultTuningForInstrument,
  getTuningStringsLowToHigh,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  normalizeGuitarTuning,
  sameTuning,
  setTuningStringMidi,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { StringPitchSelect, TuningPresetSelect } from '../tuning/TuningPresetSelect';
import { Button, Card, ModalDialog, SegmentedControl } from '../ui/Primitives';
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
        key={instrument.id}
        managePresets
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
  managePresets?: boolean;
}

interface TuningDraft {
  id?: string;
  name: string;
  tuning: GuitarTuningConfig;
}

export function TuningControls({
  tuning: active, onChange, defaultTuning, resetLabel, description, managePresets = false,
}: TuningControlsProps) {
  const { t } = useI18n();
  const { data, setSavedTunings } = usePractice();
  const { instrument } = useWorkspaceMode();
  const activeInstrument = instrument.id;
  const saved = data.savedTunings ?? [];
  const current = saved.find(entry => sameTuning(entry.tuning, active));
  const [draft, setDraft] = useState<TuningDraft>();
  const [deleting, setDeleting] = useState(false);
  const pitches = useRef<HTMLDivElement>(null);
  const tuning = draft?.tuning ?? active;
  const name = draft?.name.trim() ?? '';
  const duplicate = saved.find(entry => entry.id !== draft?.id && sameTuning(entry.tuning, tuning));
  const error = !name ? undefined
    : savedTuningNameTaken(saved, name, tuning, draft?.id) ? t('settings.tuning.nameTaken')
    : duplicate ? t('settings.tuning.samePitches', { name: duplicate.name })
    : undefined;
  const stringsLowToHigh = getTuningStringsLowToHigh(tuning);
  const stringCountOptions: readonly { value: StringCountKey; label: string }[] =
    instrument.allowedStringCounts.map((count) => ({
      value: String(count) as StringCountKey,
      label: t('settings.tuning.strings', { count }),
    }));
  const titleText =
    activeInstrument === 'bass' ? t('settings.tuning.titleBass') : t('settings.tuning.title');

  const handleStringCountChange = (nextKey: StringCountKey) => {
    const count = Number(nextKey) as GuitarStringCount;
    const next = changeTuningStringCount(tuning, count, activeInstrument);
    if (!draft) return onChange(next);
    // A shorter custom set keeps the lowest strings, e.g. F standard without the high Eb.
    let midiNotes = tuning.midiNotes.slice(-count);
    if (count > tuning.stringCount) {
      // Recover high strings removed earlier in this draft before adding new low ones.
      const missing = active.stringCount - tuning.stringCount;
      const high = missing > 0 ? active.midiNotes.slice(Math.max(0, active.stringCount - count), missing) : [];
      midiNotes = [...high, ...tuning.midiNotes, ...next.midiNotes.slice(high.length + tuning.stringCount)];
    }
    setDraft({ ...draft, tuning: normalizeGuitarTuning({ ...next, midiNotes, instrument: activeInstrument }) });
  };

  const changePitch = (index: number, midi: number) => {
    const next = setTuningStringMidi(tuning, index, midi);
    if (draft) setDraft({ ...draft, tuning: next });
    else onChange(next);
  };

  const customize = () => {
    if (managePresets) setDraft({ name: '', tuning });
    else pitches.current?.querySelector('select')?.focus();
  };

  const save = () => {
    if (!draft || !name || error) return;
    const entry = { id: draft.id ?? createUid('tuning'), name, tuning };
    setSavedTunings(draft.id
      ? saved.map(item => item.id === draft.id ? entry : item)
      : [...saved, entry]);
    onChange(tuning);
    setDraft(undefined);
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
          <TuningPresetSelect
            value={tuning}
            ariaLabel={t('settings.tuning.preset')}
            onChange={next => {
              setDraft(undefined);
              onChange(next);
            }}
            onCustom={customize}
            editing={Boolean(draft)}
            instrument={activeInstrument}
            lockInstrument
          />
        </label>

        {!draft && (
          <>
            <div className={styles.summaryPill}>
              <span>{t('common.active').trim()}:</span>
              <strong className="mono-tabular">
                {current?.name ?? formatTuningShortName(tuning)} ({formatTuningNotesLowToHigh(tuning)})
              </strong>
            </div>
            {managePresets && (current || tuning.presetId === 'custom') && (
              <Button size="sm" icon={current ? 'edit' : 'save'} onClick={() => setDraft(current ?? { name: '', tuning })}>
                {current ? t('common.edit') : t('settings.tuning.save')}
              </Button>
            )}
            <Button variant="ghost" size="sm" icon="restart_alt"
              disabled={sameTuning(tuning, defaultTuning)} title={resetLabel} onClick={() => onChange(defaultTuning)}>
              {resetLabel}
            </Button>
          </>
        )}
        {draft && (
          <label className={styles.presetField}>
            <span>{t('settings.tuning.name')}</span>
            <input type="text" maxLength={MAX_SAVED_TUNING_NAME_LENGTH} value={draft.name}
              aria-invalid={!!error} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          </label>
        )}
      </div>

      <div
        ref={pitches}
        className={styles.stringsGrid}
        role="group"
        aria-label={t('settings.tuning.adjust')}
      >
        {stringsLowToHigh.map((str) => (
          <div key={`${tuning.stringCount}-${str.stringIndex}`} className={styles.stringTile}>
            <span className={styles.stringOrd}>{str.stringIndex + 1}</span>
            <StringPitchSelect
              className={`${styles.stringNote} mono-tabular`}
              stringIndex={str.stringIndex}
              midi={str.midi}
              onChange={pitch => changePitch(str.stringIndex, pitch)}
            />
            <div className={styles.stepper}>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi <= MIN_OPEN_STRING_MIDI}
                aria-label={t('settings.tuning.down', { string: str.stringIndex + 1 })}
                onClick={() => changePitch(str.stringIndex, str.midi - 1)}
              >
                −
              </button>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi >= MAX_OPEN_STRING_MIDI}
                aria-label={t('settings.tuning.up', { string: str.stringIndex + 1 })}
                onClick={() => changePitch(str.stringIndex, str.midi + 1)}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>
      {draft && (
        <>
          {error && <p className={styles.subtitle} role="alert">{error}</p>}
          <div className={styles.actions}>
            {draft.id && (
              <Button variant="ghost" icon="delete" onClick={() => setDeleting(true)}>
                {t('common.delete')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setDraft(undefined)}>{t('common.cancel')}</Button>
            <Button variant="primary" icon="save" onClick={save} disabled={!name || !!error}>
              {draft.id ? t('settings.tuning.update') : t('settings.tuning.saveApply')}
            </Button>
          </div>
          {deleting && (
            <ModalDialog open title={t('settings.tuning.remove', { name: current?.name ?? name })}
              onClose={() => setDeleting(false)}
              footer={<>
                <Button onClick={() => setDeleting(false)}>{t('common.cancel')}</Button>
                <Button variant="danger" onClick={() => {
                  setSavedTunings(saved.filter(entry => entry.id !== draft.id));
                  setDeleting(false);
                  setDraft(undefined);
                }}>{t('common.delete')}</Button>
              </>}>
              <p>{t('settings.tuning.keepPitches')}</p>
            </ModalDialog>
          )}
        </>
      )}
    </>
  );
}

import { useId, useRef, useState } from 'react';
import {
  MAX_SAVED_TUNING_NAME_LENGTH,
  resizeDraftTuning,
  savedTuningNameTaken,
  type SavedTuning,
} from '../../domain/savedTunings';
import { createUid } from '../../domain/tabBuilder';
import {
  changeTuningStringCount,
  formatTuningShortName,
  getDefaultTuningForInstrument,
  sameTuning,
  setTuningStringMidi,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { useSavedTunings } from '../../state/practiceContext';
import { usePractice, usePracticeActions } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { TuningPresetSelect } from '../tuning/TuningPresetSelect';
import { Card, SegmentedControl } from '../ui/Primitives';
import {
  TuningActiveSummary,
  TuningDraftActions,
  TuningPitchGrid,
} from './GuitarTuningSubcomponents';
import styles from './GuitarTuningCard.module.css';

type StringCountKey = '4' | '5' | '6' | '7' | '8';

interface TuningControlsProps {
  tuning: GuitarTuningConfig;
  onChange: (next: GuitarTuningConfig) => void;
  defaultTuning: GuitarTuningConfig;
  resetLabel: string;
  description: string;
  managePresets?: boolean;
}

interface TuningDraft {
  readonly id?: string;
  readonly name: string;
  readonly tuning: GuitarTuningConfig;
  readonly trimmedHighPitches: readonly number[];
}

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

function getDraftError(
  name: string,
  tuning: GuitarTuningConfig,
  saved: readonly SavedTuning[],
  draftId: string | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string | undefined {
  if (!name) return undefined;
  if (savedTuningNameTaken(saved, name, tuning, draftId)) {
    return t('settings.tuning.nameTaken');
  }
  if (tuning.presetId !== 'custom') {
    return t('settings.tuning.samePitches', { name: formatTuningShortName(tuning) });
  }
  const duplicate = saved.find(entry => entry.id !== draftId && sameTuning(entry.tuning, tuning));
  return duplicate ? t('settings.tuning.samePitches', { name: duplicate.name }) : undefined;
}

/** Interactive instrument string-count, preset, saved-tuning draft, and per-string pitch editor. */
export function TuningControls({
  tuning: active, onChange, defaultTuning, resetLabel, description, managePresets = false,
}: TuningControlsProps) {
  const { t } = useI18n();
  const saved = useSavedTunings() ?? [];
  const { setSavedTunings } = usePracticeActions();
  const { instrument } = useWorkspaceMode();
  const activeInstrument = instrument.id;
  const current = saved.find(entry => sameTuning(entry.tuning, active));
  const [draft, setDraft] = useState<TuningDraft>();
  const pitchesRef = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const tuning = draft?.tuning ?? active;
  const name = draft?.name.trim() ?? '';
  const error = getDraftError(name, tuning, saved, draft?.id, t);
  const stringCountOptions: readonly { value: StringCountKey; label: string }[] =
    instrument.allowedStringCounts.map((count) => ({
      value: String(count) as StringCountKey,
      label: t('settings.tuning.strings', { count }),
    }));
  const titleText =
    activeInstrument === 'bass' ? t('settings.tuning.titleBass') : t('settings.tuning.title');

  const handleStringCountChange = (nextKey: StringCountKey) => {
    const count = Number(nextKey) as GuitarStringCount;
    if (!draft) return onChange(changeTuningStringCount(tuning, count, activeInstrument));
    const resized = resizeDraftTuning(tuning, draft.trimmedHighPitches, count, activeInstrument);
    setDraft({ ...draft, ...resized });
  };

  const changePitch = (index: number, midi: number) => {
    const next = setTuningStringMidi(tuning, index, midi);
    if (draft) setDraft({ ...draft, tuning: next });
    else onChange(next);
  };

  const customize = () => {
    if (managePresets) {
      setDraft({ name: '', tuning, trimmedHighPitches: [] });
      return;
    }
    if (!window.matchMedia?.('(pointer: coarse)').matches) {
      pitchesRef.current?.querySelector('select')?.focus();
    }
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
          <TuningActiveSummary
            tuning={tuning}
            saved={saved}
            current={current}
            defaultTuning={defaultTuning}
            resetLabel={resetLabel}
            managePresets={managePresets}
            onEdit={() => setDraft(current
              ? { ...current, trimmedHighPitches: [] }
              : { name: '', tuning, trimmedHighPitches: [] })}
            onReset={() => onChange(defaultTuning)}
          />
        )}
        {draft && (
          <label className={styles.presetField}>
            <span>{t('settings.tuning.name')}</span>
            <input
              type="text"
              maxLength={MAX_SAVED_TUNING_NAME_LENGTH}
              value={draft.name}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              onChange={event => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
        )}
      </div>

      <TuningPitchGrid gridRef={pitchesRef} tuning={tuning} onChangePitch={changePitch} />

      {draft && (
        <TuningDraftActions
          draftId={draft.id}
          name={name}
          currentName={current?.name}
          error={error}
          errorId={errorId}
          onConfirmDelete={() => {
            setSavedTunings(saved.filter(entry => entry.id !== draft.id));
            setDraft(undefined);
          }}
          onCancel={() => setDraft(undefined)}
          onSave={save}
        />
      )}
    </>
  );
}

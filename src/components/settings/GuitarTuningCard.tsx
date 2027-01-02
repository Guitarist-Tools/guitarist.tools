import { useId, useRef, useState } from 'react';
import {
  HAND_SPAN_LOW_MAX,
  HAND_SPAN_LOW_MIN,
  HAND_SPAN_MID_MAX,
  HAND_SPAN_MID_MIN,
  HAND_SPAN_PRESETS,
  handSpanPresetId,
  handSpanSummary,
  type HandSpanPresetId,
} from '../../domain/handSpan';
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
      <HandSpanSection />
    </Card>
  );
}

const LOW_FRET_OPTIONS = Array.from(
  { length: HAND_SPAN_LOW_MAX - HAND_SPAN_LOW_MIN + 1 },
  (_, i) => HAND_SPAN_LOW_MIN + i,
);

const MID_FRET_OPTIONS = Array.from(
  { length: HAND_SPAN_MID_MAX - HAND_SPAN_MID_MIN + 1 },
  (_, i) => HAND_SPAN_MID_MIN + i,
);

function HandSpanSection() {
  const { t } = useI18n();
  const { data, setHandSpan } = usePractice();
  const { effectiveFretCount } = useWorkspaceMode();
  const handSpan = data.handSpan;
  const preset = handSpanPresetId(handSpan);
  const summary = handSpanSummary(handSpan, effectiveFretCount);

  const handlePresetChange = (value: HandSpanPresetId) => {
    if (value === 'default') {
      setHandSpan(undefined);
    } else if (value !== 'custom') {
      setHandSpan(HAND_SPAN_PRESETS[value]);
    }
  };

  const handleLowChange = (lowMaxFret: number) => {
    if (!handSpan) return;
    const midMaxFret = Math.max(handSpan.midMaxFret, lowMaxFret + 6);
    setHandSpan({ lowMaxFret, midMaxFret });
  };

  const handleMidChange = (midMaxFret: number) => {
    if (!handSpan) return;
    setHandSpan({ lowMaxFret: handSpan.lowMaxFret, midMaxFret });
  };

  return (
    <div className={styles.handSpanSection}>
      <div className={styles.handSpanHeader}>
        <div>
          <h4 className={styles.handSpanTitle}>{t('settings.handSpan.title')}</h4>
          <p className={styles.subtitle}>{t('settings.handSpan.sub')}</p>
        </div>
        <div className={styles.summaryPill}>
          <span>{t('settings.handSpan.reachLabel')}:</span>
          <strong className="mono-tabular">{summary}</strong>
        </div>
      </div>

      <div className={styles.handSpanGrid}>
        <label className={styles.presetField}>
          <span>{t('settings.handSpan.preset')}</span>
          <select
            value={preset}
            aria-label={t('settings.handSpan.preset')}
            onChange={(event) => handlePresetChange(event.target.value as HandSpanPresetId)}
          >
            <option value="default">{t('settings.handSpan.presetDefault')}</option>
            <option value="standard">{t('settings.handSpan.presetStandard')}</option>
            <option value="wide">{t('settings.handSpan.presetWide')}</option>
            <option value="extended">{t('settings.handSpan.presetExtended')}</option>
            <option value="custom" disabled={preset !== 'custom'}>
              {t('settings.handSpan.presetCustom')}
            </option>
          </select>
        </label>

        {handSpan && (
          <>
            <label className={styles.presetField}>
              <span>{t('settings.handSpan.lowAnchor')}</span>
              <select
                value={handSpan.lowMaxFret}
                aria-label={t('settings.handSpan.lowAnchor')}
                onChange={(event) => handleLowChange(Number(event.target.value))}
              >
                {LOW_FRET_OPTIONS.map((fret) => (
                  <option key={fret} value={fret}>
                    {t('settings.handSpan.fretOption', { fret, span: fret })}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.presetField}>
              <span>{t('settings.handSpan.midAnchor')}</span>
              <select
                value={handSpan.midMaxFret}
                aria-label={t('settings.handSpan.midAnchor')}
                onChange={(event) => handleMidChange(Number(event.target.value))}
              >
                {MID_FRET_OPTIONS.filter((fret) => fret - 7 >= handSpan.lowMaxFret - 1).map((fret) => (
                  <option key={fret} value={fret}>
                    {t('settings.handSpan.fretOption', { fret, span: fret - 6 })}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
    </div>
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

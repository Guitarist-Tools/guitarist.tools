import { useState, type RefObject } from 'react';
import type { SavedTuning } from '../../domain/savedTunings';
import {
  formatTuningSummary,
  getTuningStringsLowToHigh,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  sameTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { StringPitchSelect } from '../tuning/TuningPresetSelect';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './GuitarTuningCard.module.css';

export interface TuningPitchGridProps {
  readonly gridRef: RefObject<HTMLDivElement | null>;
  readonly tuning: GuitarTuningConfig;
  readonly onChangePitch: (stringIndex: number, midi: number) => void;
}

/** Interactive per-string pitch selector and semitone stepper grid. */
export function TuningPitchGrid({ gridRef, tuning, onChangePitch }: TuningPitchGridProps) {
  const { t } = useI18n();
  const stringsLowToHigh = getTuningStringsLowToHigh(tuning);
  return (
    <div
      ref={gridRef}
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
            onChange={pitch => onChangePitch(str.stringIndex, pitch)}
          />
          <div className={styles.stepper}>
            <button
              type="button"
              className={styles.stepBtn}
              disabled={str.midi <= MIN_OPEN_STRING_MIDI}
              aria-label={t('settings.tuning.down', { string: str.stringIndex + 1 })}
              onClick={() => onChangePitch(str.stringIndex, str.midi - 1)}
            >
              −
            </button>
            <button
              type="button"
              className={styles.stepBtn}
              disabled={str.midi >= MAX_OPEN_STRING_MIDI}
              aria-label={t('settings.tuning.up', { string: str.stringIndex + 1 })}
              onClick={() => onChangePitch(str.stringIndex, str.midi + 1)}
            >
              +
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export interface TuningActiveSummaryProps {
  readonly tuning: GuitarTuningConfig;
  readonly saved: readonly SavedTuning[];
  readonly current: SavedTuning | undefined;
  readonly defaultTuning: GuitarTuningConfig;
  readonly resetLabel: string;
  readonly managePresets: boolean;
  readonly onEdit: () => void;
  readonly onReset: () => void;
}

/** Displays the active tuning summary pill alongside Edit/Save and Reset controls. */
export function TuningActiveSummary({
  tuning, saved, current, defaultTuning, resetLabel, managePresets, onEdit, onReset,
}: TuningActiveSummaryProps) {
  const { t } = useI18n();
  return (
    <>
      <div className={styles.summaryPill}>
        <span>{t('common.active').trim()}:</span>
        <strong className="mono-tabular">{formatTuningSummary(tuning, saved)}</strong>
      </div>
      {managePresets && (current || tuning.presetId === 'custom') && (
        <Button size="sm" icon={current ? 'edit' : 'save'} onClick={onEdit}>
          {current ? t('common.edit') : t('settings.tuning.save')}
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        icon="restart_alt"
        disabled={sameTuning(tuning, defaultTuning)}
        title={resetLabel}
        onClick={onReset}
      >
        {resetLabel}
      </Button>
    </>
  );
}

export interface TuningDraftActionsProps {
  readonly draftId: string | undefined;
  readonly name: string;
  readonly currentName: string | undefined;
  readonly error: string | undefined;
  readonly errorId: string;
  readonly onConfirmDelete: () => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}

/** Validation alert, save/cancel/delete buttons, and delete confirmation dialog for a custom tuning draft. */
export function TuningDraftActions({
  draftId, name, currentName, error, errorId, onConfirmDelete, onCancel, onSave,
}: TuningDraftActionsProps) {
  const { t } = useI18n();
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      {error && (
        <p id={errorId} className={styles.errorText} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        {draftId && (
          <Button variant="ghost" icon="delete" onClick={() => setDeleting(true)}>
            {t('common.delete')}
          </Button>
        )}
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button variant="primary" icon="save" onClick={onSave} disabled={!name || Boolean(error)}>
          {draftId ? t('settings.tuning.update') : t('settings.tuning.saveApply')}
        </Button>
      </div>
      {deleting && (
        <ModalDialog
          open
          title={t('settings.tuning.remove', { name: currentName ?? name })}
          onClose={() => setDeleting(false)}
          footer={(
            <>
              <Button onClick={() => setDeleting(false)}>{t('common.cancel')}</Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDeleting(false);
                  onConfirmDelete();
                }}
              >
                {t('common.delete')}
              </Button>
            </>
          )}
        >
          <p>{t('settings.tuning.keepPitches')}</p>
        </ModalDialog>
      )}
    </>
  );
}

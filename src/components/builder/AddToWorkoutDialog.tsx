import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Study } from '../../domain/studyTypes';
import { WIDGET_META_MAP } from '../../domain/routineWidgets';
import type { ExerciseDefinition } from '../../domain/exerciseLibrary';
import { createBlankRoutine, createLinkedBlock, createStudyBlock, getLinkedDefaults } from '../../domain/linkedWorkouts';
import { filterWorkoutsByInstrument } from '../../domain/todayWorkout';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './BlockEditorModal.module.css';

export interface AddToWorkoutItem {
  readonly definition?: ExerciseDefinition;
  readonly study?: Study;
}

type AddToWorkoutDialogProps = { readonly onClose: () => void } & (
  | { readonly definition: ExerciseDefinition; readonly study?: never; readonly items?: never }
  | { readonly study: Study; readonly definition?: never; readonly items?: never }
  | { readonly items: readonly AddToWorkoutItem[]; readonly definition?: never; readonly study?: never }
);

export function AddToWorkoutDialog({ definition, study, items, onClose }: AddToWorkoutDialogProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data, upsertCustomWorkout } = usePractice();
  const { instrument, profile } = useWorkspaceMode();
  const workouts = filterWorkoutsByInstrument(data.customWorkouts, instrument.id, profile.id);
  const [workoutId, setWorkoutId] = useState(() =>
    workouts.find((w) => w.id === data.activeTodayWorkoutId)?.id ?? workouts[0]?.id ?? '',
  );
  const list: readonly AddToWorkoutItem[] = items ?? [{ definition, study }];
  const isBatch = Boolean(items && items.length > 1);
  const single = list[0]!;
  const title = isBatch
    ? t('exercises.library.selectedCount', { count: list.length })
    : (single.study ?? single.definition)!.title;
  const singleId = !isBatch ? (single.study?.id ?? single.definition?.id) : undefined;
  const [name, setName] = useState(isBatch ? t('builder.newRoutineName') : title);
  const [overrideTempo, setOverrideTempo] = useState(false);
  const followsStudy = Boolean(single.study) && !overrideTempo;
  const defaults = single.study
    ? { ...WIDGET_META_MAP.study, defaultBpm: single.study.bpm }
    : single.definition
      ? getLinkedDefaults(single.definition)
      : WIDGET_META_MAP.study;
  const formId = useId();
  const selected = workouts.find((w) => w.id === workoutId);
  const canAdd = list.length > 0 && (workoutId ? Boolean(selected) : Boolean(name.trim()));

  return (
    <ModalDialog
      open
      title={t('builder.addToWorkout')}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form={formId} icon="add" disabled={!canAdd}>
            {t('ui.add')}
          </Button>
        </>
      }
    >
      <form
        className={styles.addForm}
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canAdd) return;
          const fields = new FormData(event.currentTarget);
          const workout = selected ?? createBlankRoutine(instrument.id, name.trim());
          const now = new Date().toISOString();
          const blocksToAdd = list.map((item) => {
            const timing = isBatch
              ? undefined
              : {
                  defaultBpm: item.study && !overrideTempo ? item.study.bpm : Number(fields.get('tempo')),
                  durationMin: Number(fields.get('duration')),
                };
            const block = item.study
              ? createStudyBlock(item.study, { ...timing, useBlockTempo: overrideTempo })
              : createLinkedBlock(item.definition!, timing);
            return { ...block, updatedAt: now };
          });
          upsertCustomWorkout({ ...workout, blocks: [...workout.blocks, ...blocksToAdd] });
          showAppToast({
            tone: 'success',
            message: isBatch
              ? t('builder.addedMultiple', { count: blocksToAdd.length, name: workout.name })
              : t('builder.addedToWorkout', { name: workout.name }),
            action: {
              label: t('builder.openInBuilder'),
              onClick: () => { void navigate(`/workouts?id=${encodeURIComponent(workout.id)}`); },
            },
          });
          onClose();
        }}
      >
        <strong>{title}</strong>
        <label className={styles.field}>
          <span>{t('today.savedRoutines')}</span>
          <select autoFocus value={workoutId} onChange={(e) => setWorkoutId(e.target.value)}>
            {workouts.map((w) => {
              const count = singleId
                ? w.blocks.filter((b) => (b.libraryExerciseId ?? b.exerciseId) === singleId).length
                : 0;
              return (
                <option key={w.id} value={w.id}>
                  {w.name}{count > 0 ? ` (${t('builder.inRoutine')})` : ''}
                </option>
              );
            })}
            <option value="">{t('builder.newRoutine')}</option>
          </select>
        </label>
        {!workoutId && (
          <label className={styles.field}>
            <span>{t('builder.routineName')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
        )}
        {!isBatch && (
          <div className={styles.gridTwo}>
            <label className={styles.field}>
              <span>{t('builder.duration')}</span>
              <input name="duration" type="number" min={1} max={90} defaultValue={defaults.defaultDurationMin} required />
            </label>
            <label className={styles.field}>
              <span>{t('builder.tempo')}</span>
              <input
                key={followsStudy ? 'exercise' : 'custom'}
                name="tempo"
                type="number"
                min={single.study ? 20 : 30}
                max={single.study ? 400 : 300}
                defaultValue={defaults.defaultBpm}
                disabled={followsStudy}
                required={!followsStudy}
              />
            </label>
          </div>
        )}
        {!isBatch && single.study && (
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={overrideTempo} onChange={(event) => setOverrideTempo(event.target.checked)} />
            <span>{t('builder.overrideExerciseTempo')}</span>
          </label>
        )}
        <p className={styles.sectionSub}>
          {t(list.some(item => item.study) ? 'builder.linkedStudyHint' : 'builder.linkedHint')}
        </p>
      </form>
    </ModalDialog>
  );
}

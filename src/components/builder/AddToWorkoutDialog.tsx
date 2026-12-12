import type { Study } from '../../domain/studyTypes';
import { WIDGET_META_MAP } from '../../domain/routineWidgets';
import { useId, useState } from 'react';
import type { ExerciseDefinition } from '../../domain/exerciseLibrary';
import { createBlankRoutine, createLinkedBlock, createStudyBlock, getLinkedDefaults } from '../../domain/linkedWorkouts';
import { filterWorkoutsByInstrument } from '../../domain/todayWorkout';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './BlockEditorModal.module.css';

type AddToWorkoutDialogProps = { readonly onClose: () => void } & (
  | { readonly definition: ExerciseDefinition; readonly study?: never }
  | { readonly study: Study; readonly definition?: never }
);

export function AddToWorkoutDialog({ definition, study, onClose }: AddToWorkoutDialogProps) {
  const { t } = useI18n();
  const { data, upsertCustomWorkout } = usePractice();
  const { instrument, profile } = useWorkspaceMode();
  const workouts = filterWorkoutsByInstrument(data.customWorkouts, instrument.id, profile.id);
  const [workoutId, setWorkoutId] = useState(() =>
    workouts.find((w) => w.id === data.activeTodayWorkoutId)?.id ?? workouts[0]?.id ?? '',
  );
  const title = (study ?? definition).title;
  const [name, setName] = useState(title);
  const defaults = study ? { ...WIDGET_META_MAP.study, defaultBpm: study.bpm } : getLinkedDefaults(definition);
  const formId = useId();
  const selected = workouts.find((w) => w.id === workoutId);
  const canAdd = workoutId ? Boolean(selected) : Boolean(name.trim());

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
          const timing = {
            defaultBpm: Number(fields.get('tempo')),
            durationMin: Number(fields.get('duration')),
          };
          const block = study ? createStudyBlock(study, timing) : createLinkedBlock(definition, timing);
          const next = { ...block, updatedAt: new Date().toISOString() };
          upsertCustomWorkout({ ...workout, blocks: [...workout.blocks, next] });
          showAppToast({ tone: 'success', message: t('builder.addedToWorkout', { name: workout.name }) });
          onClose();
        }}
      >
        <strong>{title}</strong>
        <label className={styles.field}>
          <span>{t('today.savedRoutines')}</span>
          <select autoFocus value={workoutId} onChange={(e) => setWorkoutId(e.target.value)}>
            {workouts.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            <option value="">{t('builder.newRoutine')}</option>
          </select>
        </label>
        {!workoutId && (
          <label className={styles.field}>
            <span>{t('builder.routineName')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
        )}
        <div className={styles.gridTwo}>
          <label className={styles.field}>
            <span>{t('builder.duration')}</span>
            <input name="duration" type="number" min={1} max={90} defaultValue={defaults.defaultDurationMin} required />
          </label>
          <label className={styles.field}>
            <span>{t('builder.tempo')}</span>
            <input name="tempo" type="number" min={study ? 20 : 30} max={study ? 400 : 300} defaultValue={defaults.defaultBpm} required />
          </label>
        </div>
        <p className={styles.sectionSub}>{t('builder.linkedHint')}</p>
      </form>
    </ModalDialog>
  );
}

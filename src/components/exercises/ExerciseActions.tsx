import { useNavigate } from 'react-router-dom';
import { deleteStudy, type Study } from '../../domain/studies';
import { useId, useRef, useState } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import { updateExerciseSettings, type ExerciseDefinition } from '../../domain/exerciseLibrary';
import { parseRhythmPatternParam } from '../../domain/exercisesCatalog';
import { RHYTHM_PATTERNS } from '../../domain/rhythm';
import { useI18n } from '../../i18n/useI18n';
import { useHasExerciseNote, usePractice } from '../../state/store';
import { AddToWorkoutDialog } from '../builder/AddToWorkoutDialog';
import { Button, ModalDialog } from '../ui/Primitives';
import { WidgetConfigFields } from '../builder/WidgetConfigFields';
import { libraryWidget } from '../../domain/workoutSnapshots';
import { indexOrganization } from '../../domain/exerciseOrganization';
import { AssignExercise } from './ExerciseOrganization';
import { ExerciseFields } from './ExerciseFields';
import { AdvancedHeatmapFields } from './AdvancedHeatmap';
import styles from './ExerciseActions.module.css';

function DeleteNotesNotice({ exerciseId }: { exerciseId: string }) {
  const { t } = useI18n();
  const hasNote = useHasExerciseNote(exerciseId);
  return hasNote ? <p>{t('study.deleteNotes')}</p> : null;
}

type Action = 'edit' | 'duplicate' | 'add' | 'reset' | 'delete' | 'folder' | 'tag';

export function ExerciseActions({ definition: legacy, study, hidden, onToggleVisibility }: {
  definition?: ExerciseDefinition;
  study?: Study;
  hidden: boolean;
  onToggleVisibility: () => void;
}) {
  const navigate = useNavigate();
  const definition = study ?? legacy!;
  const { data, saveStudies, removeExerciseDefinition } = usePractice();
  const { t } = useI18n();
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const isOpen = usePopoverDisclosure({ popoverRef: menu, triggerRef: trigger, kind: 'menu' });
  const [action, setAction] = useState<Action | null>(null);
  const personal = definition.id.startsWith('custom-');
  const hasOverride = study ? !!data.studies?.find(row => row.id === study.id)?.value : data.exerciseLibrary.some((entry) => entry.id === definition.id && entry.definition);
  const label = `${t('today.moreActions')} · ${definition.title}`;
  const [failed, setFailed] = useState(false);
  const close = () => { setFailed(false); setAction(null); };
  const select = (value: Action | 'visibility') => {
    menu.current?.hidePopover();
    if (study && (value === 'edit' || value === 'duplicate')) {
      void navigate('/exercises?' + value + '=' + study.id);
    } else if (value === 'visibility') {
      onToggleVisibility();
    } else {
      // Refocus the trigger synchronously before opening ModalDialog so the modal
      // captures it as `previousFocusRef` rather than `document.body`.
      trigger.current?.focus({ preventScroll: true });
      setAction(value);
    }
  };
  const option = (value: Action | 'visibility', icon: string, text: string) => (
    <Button icon={icon} variant="ghost" onClick={() => select(value)}>
      {text}
    </Button>
  );

  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        icon="more_horiz"
        popoverTarget={menuId}
        aria-haspopup="dialog"
        aria-controls={menuId}
        aria-expanded={isOpen}
        aria-label={label}
      />
      <div
        id={menuId}
        ref={menu}
        popover="auto"
        role={isOpen ? 'dialog' : undefined}
        aria-label={isOpen ? label : undefined}
        className={styles.menu}
      >
        {option('edit', 'edit', t('common.edit'))}
        {option('duplicate', 'content_copy', t('exercises.library.duplicate'))}
        {option('add', 'playlist_add', t('builder.addToWorkout'))}
        {option('folder', 'drive_file_move', t('ui.moveTo'))}
        {option('tag', 'label', t('organize.tags'))}
        {option('visibility', hidden ? 'visibility' : 'visibility_off', t(hidden ? 'common.show' : 'common.hide'))}
        {personal
          ? option('delete', 'delete', t('common.delete'))
          : hasOverride && option('reset', 'restart_alt', t('common.reset'))}
      </div>
      {(action === 'folder' || action === 'tag') && (
        <AssignExercise id={definition.id} title={definition.title} kind={action} close={close} />
      )}
      {legacy && (action === 'edit' || action === 'duplicate') && (
        <ExerciseEditor source={legacy} duplicate={action === 'duplicate'} onClose={close} />
      )}
      {action === 'add' && (study ? <AddToWorkoutDialog study={study} onClose={close} />
        : <AddToWorkoutDialog definition={legacy!} onClose={close} />)}
      {(action === 'delete' || action === 'reset') && (
        <ModalDialog
          open
          title={personal ? t('ui.deleteItem', { name: definition.title }) : definition.title}
          onClose={close}
          footer={
            <>
              <Button onClick={close}>{t('common.cancel')}</Button>
              <Button
                variant={personal ? 'danger' : 'primary'}
                onClick={async () => {
                  const purge = personal ? ({ action: 'purge', id: definition.id } as const) : undefined;
                  if (study && !await saveStudies([deleteStudy(study.id, data.studies)], purge)) {
                    setFailed(true);
                    return;
                  }
                  if (!study) removeExerciseDefinition(definition.id);
                  close();
                }}
              >
                {t(personal ? 'common.delete' : 'common.reset')}
              </Button>
            </>
          }
        >
          {failed && <p role="alert">{t('study.saveFailed')}</p>}
          <p>{t(personal ? 'exercises.library.keep' : 'exercises.library.reset')}</p>
          {personal && <DeleteNotesNotice exerciseId={definition.id} />}
        </ModalDialog>
      )}
    </>
  );
}

function ExerciseEditor({ source, duplicate, onClose }: {
  source: ExerciseDefinition;
  duplicate: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { data, saveExerciseDefinition, organize } = usePractice();
  const formId = useId();
  const [draft, setDraft] = useState<ExerciseDefinition>(() => duplicate ? {
    ...source,
    title: t('exercises.library.copy', { title: source.title }).slice(0, 100),
    id: 'custom-' + (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-')),
  } : source);

  return (
    <ModalDialog
      open
      title={t(duplicate ? 'exercises.library.duplicate' : 'common.edit')}
      onClose={onClose}
      size={['gallop-sync', 'call-response', 'open-chords', 'barre-chords', 'strumming', 'classic-heatmap', 'caged-shapes'].includes(draft.trainer) ? 'md' : 'xl'}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form={formId} disabled={!draft.title.trim()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.title.trim()) return;
          saveExerciseDefinition({ ...draft, title: draft.title.trim(), cues: draft.cues.trim() });
          if (duplicate) {
            const sourceTags = indexOrganization(data.exerciseOrganization).tagsOf(source.id).map((tag) => tag.id);
            if (sourceTags.length > 0) {
              organize({ action: 'assign', id: draft.id, add: sourceTags });
            }
          }
          onClose();
        }}
      >
        <label className={styles.field}>
          {t('builder.exerciseTitle')}
          <input
            required
            maxLength={100}
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </label>
        {draft.trainer === 'gallop-sync' ? (
          <label className={styles.field}>
            {t('rhythm.pattern')}
            <select
              value={draft.settings.patternId}
              onChange={(e) => setDraft({ ...draft, settings: { patternId: parseRhythmPatternParam(e.target.value) } })}
            >
              {RHYTHM_PATTERNS.map(({ id }) => <option key={id} value={id}>{t(`builder.rhythm.${id}`)}</option>)}
            </select>
          </label>
        ) : draft.trainer === 'scale-heatmap' || draft.trainer === 'heatmap-bass' ? (
          <AdvancedHeatmapFields value={draft.settings} onChange={(settings) => setDraft({ ...draft, settings })} />
        ) : draft.trainer === 'bending' || draft.trainer === 'legato' ? (
          <WidgetConfigFields
            legend={draft.title}
            widget={libraryWidget(draft)}
            extractedSongs={[]}
            onChange={(settings) => setDraft(updateExerciseSettings(draft, settings))}
          />
        ) : <ExerciseFields definition={draft} onChange={setDraft} />}
        <label className={styles.field}>
          {t('study.description')}
          <textarea
            rows={3}
            maxLength={1000}
            value={draft.cues}
            onChange={(e) => setDraft({ ...draft, cues: e.target.value })}
          />
        </label>
      </form>
    </ModalDialog>
  );
}

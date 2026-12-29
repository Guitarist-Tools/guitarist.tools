import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import {
  exerciseWasDeleted,
  MAX_EXERCISE_NOTE_LENGTH,
  sanitizeExerciseNoteInput,
} from '../../domain/exerciseNotes';
import { useI18n } from '../../i18n/useI18n';
import { useExerciseNote, usePractice, usePracticeActions } from '../../state/store';
import { Button } from '../ui/Primitives';
import styles from './ExerciseNotes.module.css';

// Only disclosure preferences stay on this device. The text lives in practice data.
function useDisclosure(key: string, initial: boolean) {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? initial : saved === 'true';
    } catch {
      return initial;
    }
  });
  const rafIdRef = useRef<number | null>(null);
  const cancelPendingScroll = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);
  useEffect(() => cancelPendingScroll, [cancelPendingScroll]);

  function toggle({ currentTarget }: MouseEvent<HTMLButtonElement>) {
    const next = !open;
    setOpen(next);
    cancelPendingScroll();
    // Expanding the landscape header releases it from its sticky position.
    const header = next && currentTarget.closest('header');
    if (header) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        if (header.getBoundingClientRect().top < 0) {
          header.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
      });
    }
    try {
      if (next === initial) localStorage.removeItem(key);
      else localStorage.setItem(key, String(next));
    } catch {
      // Disclosures still work when browser storage is disabled.
    }
  }
  return { 'aria-expanded': open, onClick: toggle, icon: open ? 'expand_more' : 'chevron_right' };
}

interface Props {
  exerciseId: string;
  description: string;
  inline?: boolean;
  value?: string;
  onChange?: (next: string) => void;
}

function ExerciseNotesPanel({ exerciseId, description, inline, value: controlledValue, onChange }: Props) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { setExerciseNote } = usePracticeActions();
  const storedValue = useExerciseNote(exerciseId);
  const value = onChange ? (controlledValue ?? '') : storedValue;
  const descriptionId = useId();
  const notesId = useId();
  const reference = useDisclosure('gt:description:' + exerciseId, true);
  const notes = useDisclosure('gt:notes:' + exerciseId, false);
  const hasDescription = !!description.trim();
  const editable = onChange ? true : !exerciseWasDeleted(data, exerciseId);
  if (!editable && !hasDescription) return null;
  const content = <>
    <div className={styles.buttons} data-exercise-notes-buttons="true">
      {hasDescription && <Button variant="ghost" size="sm" aria-controls={descriptionId} {...reference}>
        {t('study.description')}
      </Button>}
      {editable && <Button variant="ghost" size="sm" aria-controls={notesId} {...notes}>
        {t('study.notes')}
      </Button>}
    </div>
    {hasDescription && <div id={descriptionId} hidden={!reference['aria-expanded']} className={styles.description} data-exercise-notes-panel="true" data-selectable="true">
      {description}
    </div>}
    {editable && <div id={notesId} hidden={!notes['aria-expanded']} className={styles.notes} data-exercise-notes-panel="true">
      <textarea rows={3} maxLength={MAX_EXERCISE_NOTE_LENGTH} aria-label={t('study.notes')}
        placeholder={t('study.notesHint')} value={value}
        onChange={event => {
          const next = sanitizeExerciseNoteInput(event.currentTarget.value);
          if (onChange) onChange(next);
          else setExerciseNote(exerciseId, next);
        }} />
    </div>}
  </>;
  return inline ? content : <div className={styles.panel}>{content}</div>;
}

export function ExerciseNotes(props: Props) {
  return <ExerciseNotesPanel key={props.exerciseId} {...props} />;
}

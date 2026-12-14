import { useId, useState, type MouseEvent } from 'react';
import { exerciseWasDeleted, MAX_EXERCISE_NOTE_LENGTH } from '../../domain/exerciseNotes';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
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
  function toggle({ currentTarget }: MouseEvent<HTMLButtonElement>) {
    const next = !open;
    setOpen(next);
    // Expanding the landscape header releases it from its sticky position.
    const header = next && currentTarget.closest('header');
    if (header) requestAnimationFrame(() => {
      if (header.getBoundingClientRect().top < 0) header.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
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
}

export function ExerciseNotes({ exerciseId, description, inline }: Props) {
  const { t } = useI18n();
  const { data, setExerciseNote } = usePractice();
  const descriptionId = useId();
  const notesId = useId();
  const reference = useDisclosure('gt:description:' + exerciseId, true);
  const notes = useDisclosure('gt:notes:' + exerciseId, false);
  const value = data.exerciseNotes.find(entry => entry.id === exerciseId)?.value ?? '';
  const hasDescription = !!description.trim();
  const editable = !exerciseWasDeleted(data, exerciseId);
  if (!editable && !hasDescription) return null;
  const content = <>
    <div className={styles.buttons}>
      {hasDescription && <Button variant="ghost" size="sm" aria-controls={descriptionId} {...reference}>
        {t('study.description')}
      </Button>}
      {editable && <Button variant="ghost" size="sm" aria-controls={notesId} {...notes}>
        {t('study.notes')}
      </Button>}
    </div>
    {hasDescription && <div id={descriptionId} hidden={!reference['aria-expanded']} className={styles.description} data-selectable="true">
      {description}
    </div>}
    {editable && <div id={notesId} hidden={!notes['aria-expanded']} className={styles.notes}>
      <textarea rows={3} maxLength={MAX_EXERCISE_NOTE_LENGTH} aria-label={t('study.notes')}
        placeholder={t('study.notesHint')} value={value}
        onChange={event => setExerciseNote(exerciseId, event.currentTarget.value)} />
    </div>}
  </>;
  return inline ? content : <div className={styles.panel}>{content}</div>;
}

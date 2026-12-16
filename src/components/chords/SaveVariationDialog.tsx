import type { ChordSequence } from '../../domain/chordSequence';
import { newChordId } from '../../domain/chordSequenceDraft';
import { useI18n } from '../../i18n/useI18n';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './SequenceVoicings.module.css';

interface SaveVariationDialogProps {
  copy: ChordSequence;
  onChangeName: (name: string) => void;
  onSave: (sequence: ChordSequence) => void;
  onClose: () => void;
}

function shouldAutoFocusTextInput(): boolean {
  return typeof window !== 'undefined' && !window.matchMedia?.('(pointer: coarse)').matches;
}

/** Modal dialog for saving a voice-leading variation as a new sequence in the library. */
export function SaveVariationDialog({ copy, onChangeName, onSave, onClose }: SaveVariationDialogProps) {
  const { t } = useI18n();
  const trimmedName = copy.name.trim();

  return <ModalDialog open title={t('voicing.saveAsNew')} onClose={onClose}>
    <form className={styles.actions} onSubmit={event => {
      event.preventDefault();
      if (!trimmedName) return;
      onSave({ ...copy, id: newChordId(), name: trimmedName });
      showAppToast({ tone: 'success', message: t('tabs.saved', { name: trimmedName }) });
      onClose();
    }}>
      <input
        type="text"
        maxLength={120}
        autoFocus={shouldAutoFocusTextInput()}
        required
        aria-label={t('chords.sequence')}
        value={copy.name}
        onChange={e => onChangeName(e.target.value)}
      />
      <Button type="submit" disabled={!trimmedName} variant="primary">{t('common.save')}</Button>
    </form>
  </ModalDialog>;
}

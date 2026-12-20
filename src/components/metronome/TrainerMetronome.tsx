import { memo, useId, useMemo, useRef, useState } from 'react';
import { trainerMeter } from '../../audio/trainerPulse';
import { makeMetronome, type Meter, type MetronomeMaterial } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { usePractice } from '../../state/store';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { StudyMetronome } from '../studies/StudyMetronome';
import { Button } from '../ui/Primitives';
import { MetronomeIcon } from './MetronomeControls';
import styles from './MetronomeDeck.module.css';

interface Props {
  beats: number | Meter;
  tick?: number;
  bar?: number;
  pattern?: MetronomeMaterial;
  onChange: (pattern: MetronomeMaterial) => void;
  onClear?: () => void;
  disabled?: boolean;
  hideSound?: boolean;
  initialNote?: MetronomeMaterial['note'];
}

export const TrainerMetronome = memo(function TrainerMetronome({
  beats,
  tick,
  bar = 0,
  pattern,
  onChange,
  onClear,
  disabled,
  hideSound,
  initialNote = 'beat',
}: Props) {
  const { t } = useI18n();
  const { instrument } = useWorkspaceMode();
  const { data } = usePractice();
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [wasActive, setWasActive] = useState(Boolean(pattern));
  // Collapse the panel automatically if the parent clears an active custom pattern
  // (for example, choosing a classic subdivision radio in Gallop Sync).
  if (wasActive && !pattern) {
    setWasActive(false);
    if (expanded) setExpanded(false);
  } else if (!wasActive && pattern) {
    setWasActive(true);
  }

  const previewPattern = useMemo<MetronomeMaterial>(() => ({
    ...makeMetronome(instrument.id, t('tools.metronome'), data.metronomeSound),
    note: initialNote,
    accent: typeof beats === 'number' ? 'bar' : 'group',
  }), [beats, data.metronomeSound, initialNote, instrument.id, t]);

  const activeValue = pattern ?? previewPattern;
  const visible = expanded;

  return <div className={styles.disclosureStack}>
    <div className={styles.disclosureActions}>
      <Button
        ref={toggleRef}
        size="sm"
        variant="ghost"
        disabled={disabled && !pattern}
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        onClick={event => {
          releasePointerFocus(event);
          setExpanded(!visible);
        }}
      >
        <MetronomeIcon />
        {t('tools.metronome')}
      </Button>
      {pattern && onClear && (
        <Button
          size="sm"
          icon="close"
          variant="ghost"
          disabled={disabled}
          aria-label={`${t('settings.models.remove')} · ${t('tools.metronome')}`}
          title={t('common.reset')}
          onClick={() => {
            onClear();
            setExpanded(false);
            toggleRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
    {visible && (
      <div id={panelId}>
        <StudyMetronome
          value={activeValue}
          expanded
          hideSound={hideSound}
          disabled={disabled}
          activeTick={pattern ? tick : undefined}
          {...trainerMeter(beats, bar, activeValue)}
          onChange={onChange}
        />
      </div>
    )}
  </div>;
});

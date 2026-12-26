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
  const previewPattern = useMemo<MetronomeMaterial>(() => ({
    ...makeMetronome(instrument.id, t('tools.metronome'), data.metronomeSound, data.metronomeAccentSound),
    note: initialNote,
    accent: typeof beats === 'number' ? 'bar' : 'group',
  }), [beats, data.metronomeSound, data.metronomeAccentSound, initialNote, instrument.id, t]);

  const activeValue = pattern ?? previewPattern;

  return <div className={styles.disclosureStack}>
    <div className={styles.disclosureActions}>
      <Button
        ref={toggleRef}
        size="sm"
        variant={expanded ? 'secondary' : 'ghost'}
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        onClick={event => {
          releasePointerFocus(event);
          setExpanded(!expanded);
        }}
      >
        <MetronomeIcon />
        {t('tools.metronome')}
        <span className="material-symbols-outlined" aria-hidden="true">{expanded ? 'expand_less' : 'expand_more'}</span>
      </Button>
      {expanded && pattern && onClear && (
        <Button
          size="sm"
          icon="restart_alt"
          variant="ghost"
          disabled={disabled}
          aria-label={`${t('common.reset')} · ${t('tools.metronome')}`}
          onClick={() => {
            onClear();
            toggleRef.current?.focus({ preventScroll: true });
          }}
        >{t('common.reset')}</Button>
      )}
    </div>
    {expanded && (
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

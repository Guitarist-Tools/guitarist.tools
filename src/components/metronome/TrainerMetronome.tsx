import { useState } from 'react';
import { trainerMeter } from '../../audio/trainerPulse';
import { makeMetronome, type Meter, type MetronomeMaterial } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { usePractice } from '../../state/store';
import { StudyMetronome } from '../studies/StudyMetronome';
import { Button } from '../ui/Primitives';

interface Props {
  beats: number | Meter;
  tick?: number;
  bar?: number;
  pattern?: MetronomeMaterial;
  onChange: (pattern: MetronomeMaterial) => void;
  disabled?: boolean;
  initialNote?: MetronomeMaterial['note'];
}

export function TrainerMetronome({ beats, tick, bar = 0, pattern, onChange, disabled, initialNote = 'beat' }: Props) {
  const { t } = useI18n();
  const { instrument } = useWorkspaceMode();
  const { data } = usePractice();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded && !!pattern;
  return <div>
    <Button size="sm" icon="tune" variant="ghost" disabled={disabled && !pattern} aria-expanded={visible} onClick={() => {
      if (!pattern) onChange({ ...makeMetronome(instrument.id, t('tools.metronome'),
        data.metronomeSound), note: initialNote, accent: typeof beats === 'number' ? 'bar' : 'group' });
      setExpanded(!visible);
    }}>{t('study.practiceMetronome')}</Button>
    {visible && <StudyMetronome value={pattern} expanded disabled={disabled} activeTick={tick}
      {...trainerMeter(beats, bar)} onChange={onChange} />}
  </div>;
}

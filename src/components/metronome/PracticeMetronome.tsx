import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { stopAllWebMetronomes } from '../../audio/metronome';
import { METRONOME_BPM_RANGE } from '../../domain/studioMetronome';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/practiceContext';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { Button } from '../ui/Primitives';
import { MetronomeIcon } from './MetronomeControls';
import { MetronomeDeck, type RegisterMetronomeTransport } from './MetronomeDeck';
import deckStyles from './MetronomeDeck.module.css';
import styles from '../../pages/ExercisesPage.module.css';

interface Props {
  initialBpm?: number;
  onPlayingChange?: (playing: boolean) => void;
  onRegisterTransport?: RegisterMetronomeTransport;
  children: (beginPreview: () => AbortSignal, previewBpm?: number) => ReactNode;
}

function createPreviewController() {
  let active: AbortController | undefined;
  const stop = () => {
    active?.abort();
    active = undefined;
  };
  const start = () => {
    stop();
    active = new AbortController();
    return active.signal;
  };
  return { start, stop };
}

/** Only for drills without a transport. A reference preview and the click take turns. */
export function PracticeMetronome({ initialBpm, onPlayingChange, onRegisterTransport, children }: Props) {
  const { t } = useI18n();
  const { data } = usePractice();
  const panelId = useId();
  const { tools } = data.exercisePrefs;
  const [expanded, setExpanded] = useState(false);
  const [bpm, setBpm] = useState(() => Math.max(METRONOME_BPM_RANGE.min,
    Math.min(METRONOME_BPM_RANGE.max, initialBpm ?? tools.metronomeBpm)));
  const [pattern, setPattern] = useState(tools.metronomePattern);
  const [subdivision, setSubdivision] = useState(data.metronomeSubdivision);
  const [sound, setSound] = useState(() => ({ soundType: data.metronomeSound, accentSound: data.metronomeAccentSound }));
  const [preview] = useState(createPreviewController);
  useEffect(() => preview.stop, [preview]);
  const beginPreview = useCallback(() => {
    if (expanded) stopAllWebMetronomes();
    return preview.start();
  }, [expanded, preview]);

  return <div className={styles.cagedStack}>
    <div className={deckStyles.disclosureStack}>
      <div className={deckStyles.disclosureActions}>
        <Button size="sm" variant={expanded ? 'secondary' : 'ghost'} aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          onClick={event => {
            if (!expanded) releasePointerFocus(event);
            setExpanded(!expanded);
          }}>
          <MetronomeIcon />
          {t('tools.metronome')}
          <span className="material-symbols-outlined" aria-hidden="true">{expanded ? 'expand_less' : 'expand_more'}</span>
        </Button>
      </div>
      {expanded && <div id={panelId}>
        <MetronomeDeck
          bpm={bpm} onBpmChange={setBpm}
          studioPattern={pattern} onStudioPatternChange={setPattern}
          subdivision={subdivision} onSubdivisionChange={setSubdivision}
          {...sound} onSoundChange={(soundType, accentSound) => setSound({ soundType, accentSound })}
          onBeforeStart={preview.stop}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      </div>}
    </div>
    {children(beginPreview, expanded ? bpm : initialBpm)}
  </div>;
}

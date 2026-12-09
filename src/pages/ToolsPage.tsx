import { Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ToolsTabId } from '../domain/exercisePrefs';
import { parseToolParam } from '../domain/toolsNav';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { SegmentedControl } from '../components/ui/Primitives';
import { FretboardExplorer } from '../components/fretboard/FretboardExplorer';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { ChromaticTuner } from '../components/tuner/ChromaticTuner';
import styles from './ToolsPage.module.css';

export default function ToolsPage() {
  const { t } = useI18n();
  const { data, setMetronomeSound, setMetronomeSubdivision, updateExercisePrefs } = usePractice();
  const mode = useWorkspaceMode();
  const [searchParams, setSearchParams] = useSearchParams();
  const tools = data.exercisePrefs.tools;

  const activeTool: ToolsTabId = parseToolParam(searchParams.get('tool')) ?? tools.activeTool;
  const bpm = tools.metronomeBpm;
  const beatsPerBar = tools.metronomeBeatsPerBar;
  const subdivision = data.metronomeSubdivision;

  const fretboardTabLabel = mode.profile.enableExtendedScaleFamilies
    ? t('tools.scaleExplorer')
    : mode.state.instrument === 'bass'
      ? t('tools.bassPatterns')
      : t('tools.cagedFretboard');

  const handleToolChange = (nextTool: ToolsTabId) => {
    updateExercisePrefs('tools', { activeTool: nextTool });
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tool', nextTool);
        return next;
      },
      { replace: true },
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('tools.kicker')}</span>
          <h1 className={styles.title}>{t('tools.title')}</h1>
        </div>

        <SegmentedControl<ToolsTabId>
          ariaLabel={t('tools.title')}
          value={activeTool}
          onChange={handleToolChange}
          options={[
            { value: 'fretboard', label: fretboardTabLabel },
            { value: 'metronome', label: t('tools.metronome') },
            { value: 'tuner', label: t('tools.tuner') },
          ]}
        />
      </header>

      <Suspense fallback={<div aria-busy="true">{t('common.loading')}</div>}>
        {activeTool === 'fretboard' && <FretboardExplorer />}

        {activeTool === 'metronome' && (
          <div className={styles.centeredTool}>
            <MetronomeDeck
              bpm={bpm}
              subdivision={subdivision}
              beatsPerBar={beatsPerBar}
              soundType={data.metronomeSound}
              onBpmChange={(nextBpm) => updateExercisePrefs('tools', { metronomeBpm: nextBpm })}
              onSubdivisionChange={setMetronomeSubdivision}
              onSoundChange={setMetronomeSound}
              onBeatsPerBarChange={(nextBeats) =>
                updateExercisePrefs('tools', { metronomeBeatsPerBar: nextBeats })
              }
            />
          </div>
        )}

        {activeTool === 'tuner' && (
          <div className={styles.centeredTool}>
            <ChromaticTuner />
          </div>
        )}
      </Suspense>
    </div>
  );
}

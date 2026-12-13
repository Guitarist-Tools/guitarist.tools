import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { BassDrillPanel } from '../bass/BassDrillPanel';
import { BendingDrill } from '../bending/BendingDrill';
import { OpenChordProgressionsDrill } from '../chords/OpenChordProgressionsDrill';
import { StrummingPatternsDrill } from '../chords/StrummingPatternsDrill';
import { CagedStepper, type CagedDrillMode } from '../fretboard/CagedStepper';
import { LegatoDrill } from '../legato/LegatoDrill';
import { CagedMetronomeDeck } from '../metronome/MetronomeDeck';
import { PracticeMetronome } from '../metronome/PracticeMetronome';
import { NativeCoreAudioSync } from '../rhythm/NativeCoreAudioSync';
import { CallResponseDrill } from '../rhythm/CallResponseDrill';
import { RhythmSyncMonitor } from '../rhythm/RhythmSyncMonitor';
import { AdvancedHeatmap } from './AdvancedHeatmap';
import { EXERCISE_MAP } from '../../data/exercises';
import type { ExerciseDefinition } from '../../domain/exerciseLibrary';
import type { ExercisePreferences } from '../../domain/exercisePrefs';
import type { RhythmPatternId } from '../../domain/rhythm';
import type { Subdivision } from '../../domain/types';
import type { WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { PracticeContext, usePractice, type PracticeContextValue } from '../../state/practiceContext';
import { Card } from '../ui/Primitives';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { GuideTones } from './GuideTones';
import { RhythmicDisplacement } from './RhythmicDisplacement';
import styles from '../../pages/ExercisesPage.module.css';

interface CagedExercisePanelProps {
  readonly drillMode: CagedDrillMode;
  readonly initialBpm?: number;
  readonly workoutContext?: WorkoutContext;
  readonly id: string;
  readonly title: string;
}

function CagedExercisePanel({ drillMode, initialBpm, workoutContext, id, title }: CagedExercisePanelProps) {
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    rememberExerciseSubdivision,
    setMetronomeSound,
  } = usePractice();
  const { t } = useI18n();
  const cagedWarmup = EXERCISE_MAP.get('warmup-caged-eminor');
  const defaultBpm = cagedWarmup?.defaultBpm ?? 210;
  const exerciseId = id.startsWith('custom-')
    ? `exercise:${drillMode === 'heatmap' ? 'scale-heatmap' : 'caged-shapes'}:${id}`
    : 'warmup-caged-eminor';
  const savedCaged = data.exercisePrefs.caged;

  const [bpm, setBpm] = useState<number>(() => initialBpm ?? data.lastBpmByExercise[exerciseId] ?? defaultBpm);
  const [subdivision, setSubdivision] = useState<Subdivision>(
    () =>
      data.lastSubdivisionByExercise[exerciseId] ??
      data.metronomeSubdivision ??
      cagedWarmup?.subdivision ??
      1,
  );

  const mergedCagedConfig = cagedWarmup?.caged
    ? {
        ...cagedWarmup.caged,
        keyIndex: savedCaged.keyIndex,
        scaleType: savedCaged.scaleType,
        showPentatonic: savedCaged.showPentatonic,
        showChord: savedCaged.showChord,
        showBluesNote: savedCaged.showBluesNote,
      }
    : null;

  return (
    <div className={styles.cagedStack}>
      <MobileDisclosure
        label={t('tools.metronome')}
        summaryHint={`${bpm} BPM`}
        icon="speed"
      >
        <CagedMetronomeDeck
          bpm={bpm}
          subdivision={subdivision}
          soundType={data.metronomeSound}
          onBpmChange={(next) => {
            setBpm(next);
            rememberExerciseBpm(exerciseId, next);
          }}
          onSubdivisionChange={(next) => {
            setSubdivision(next);
            rememberExerciseSubdivision(exerciseId, next);
          }}
          onSoundChange={setMetronomeSound}
          onLogBpm={(loggedBpm, sub) => logBpm(exerciseId, loggedBpm, sub, id.startsWith('custom-') ? title : undefined)}
          graduationBpm={cagedWarmup?.graduationBpm}
        />
      </MobileDisclosure>
      {mergedCagedConfig && (
        <Card>
          <CagedStepper
            key={drillMode}
            config={mergedCagedConfig}
            initialDrillMode={drillMode}
            hideModeSwitch
            bpm={bpm}
            workoutContext={workoutContext}
            autoListen
          />
        </Card>
      )}
    </div>
  );
}

interface TrainerProps {
  definition: ExerciseDefinition;
  pattern?: RhythmPatternId;
  bpm?: number;
  workoutContext?: WorkoutContext;
}

/** Seed legacy trainers without overwriting another exercise's saved preferences. */
function initialPrefs({ definition, bpm }: TrainerProps): Partial<ExercisePreferences> | undefined {
  const { trainer, settings } = definition;
  switch (trainer) {
    case 'call-response': return { callResponse: { ...settings, bpm: bpm ?? settings.bpm } };
    case 'open-chords': return { openChords: { ...settings, bpm: bpm ?? settings.bpm } };
    case 'barre-chords': return { barreChords: { ...settings, bpm: bpm ?? settings.bpm } };
    case 'strumming': return { strumming: { ...settings, bpm: bpm ?? settings.bpm } };
    case 'caged-shapes':
    case 'classic-heatmap': return { caged: settings };
    case 'bending': return { bending: settings };
    case 'legato': return { legato: settings };
    default: return undefined;
  }
}

function PracticeSettings({ seed, children }: { seed: Partial<ExercisePreferences>; children: ReactNode }) {
  const practice = usePractice();
  const [prefs, setPrefs] = useState(seed);
  const updateExercisePrefs = useCallback<PracticeContextValue['updateExercisePrefs']>(
    (key, patch) => setPrefs((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } })),
    [],
  );
  const value = useMemo(() => ({
    ...practice,
    data: { ...practice.data, exercisePrefs: { ...practice.data.exercisePrefs, ...prefs } },
    updateExercisePrefs,
  }), [practice, prefs, updateExercisePrefs]);
  return <PracticeContext.Provider value={value}>{children}</PracticeContext.Provider>;
}

export function ExerciseTrainer(props: TrainerProps) {
  const { data } = usePractice();
  const { definition, workoutContext, bpm, pattern } = props;
  const { trainer, settings } = definition;
  const customized = workoutContext || bpm !== undefined ||
    data.exerciseLibrary.some((record) => record.id === definition.id);
  const panel = () => {
    switch (trainer) {
      case 'gallop-sync': {
        const initialPatternId = pattern ?? (customized ? settings.patternId : undefined);
        const Monitor = getRuntimeCapabilities().isDesktopApp ? NativeCoreAudioSync : RhythmSyncMonitor;
        return <Monitor initialPatternId={initialPatternId} initialBpm={bpm} workoutContext={workoutContext} />;
      }
      case 'scale-heatmap':
      case 'heatmap-bass':
        return <AdvancedHeatmap settings={settings} bpm={bpm} workoutContext={workoutContext} />;
      case 'guide-tones':
        return <GuideTones settings={settings} bpm={bpm} workoutContext={workoutContext} />;
      case 'rhythmic-displacement':
        return <RhythmicDisplacement settings={settings} bpm={bpm} workoutContext={workoutContext} />;
      case 'call-response':
        return <CallResponseDrill workoutContext={workoutContext} />;
      case 'open-chords':
      case 'barre-chords':
        return <OpenChordProgressionsDrill mode={trainer === 'open-chords' ? 'open' : 'barre'} workoutContext={workoutContext} />;
      case 'strumming':
        return <StrummingPatternsDrill workoutContext={workoutContext} />;
      case 'bending':
        return <PracticeMetronome initialBpm={bpm} enableSpaceShortcut={!workoutContext}>
          {beginPreview => <BendingDrill beginPreview={beginPreview} workoutContext={workoutContext} />}
        </PracticeMetronome>;
      case 'legato':
        return <PracticeMetronome initialBpm={bpm} enableSpaceShortcut={!workoutContext}>
          {(beginPreview, previewBpm) => <LegatoDrill beginPreview={beginPreview}
            previewBpm={previewBpm} workoutContext={workoutContext} />}
        </PracticeMetronome>;
      case 'caged-shapes':
      case 'classic-heatmap':
        return <CagedExercisePanel drillMode={trainer === 'caged-shapes' ? 'shapes' : 'heatmap'}
          initialBpm={bpm} workoutContext={workoutContext} id={definition.id} title={definition.title} />;
      default: {
        const modes = {
          'bass-patterns': 'patterns', 'bass-arpeggios': 'arpeggios', 'bass-3nps': '3nps',
          'bass-horizontal': 'horizontal', 'bass-berklee': 'berklee',
        } as const;
        return <PracticeMetronome initialBpm={bpm} enableSpaceShortcut={!workoutContext}>
          {(beginPreview, previewBpm) => <BassDrillPanel mode={modes[trainer]} settings={settings}
            beginPreview={beginPreview} bpm={previewBpm} workoutContext={workoutContext} />}
        </PracticeMetronome>;
      }
    }
  };

  const seed = customized ? initialPrefs(props) : undefined;
  return seed ? <PracticeSettings seed={seed}>{panel()}</PracticeSettings> : panel();
}

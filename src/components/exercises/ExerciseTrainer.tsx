import { Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import type { CagedDrillMode } from '../fretboard/CagedStepper';
import { CagedMetronomeDeck, type RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { MetronomeIcon } from '../metronome/MetronomeControls';
import { PracticeMetronome } from '../metronome/PracticeMetronome';
import { EXERCISE_MAP } from '../../data/exercises';
import type { ExerciseDefinition } from '../../domain/exerciseLibrary';
import type { ExercisePreferences } from '../../domain/exercisePrefs';
import type { RhythmPatternId } from '../../domain/rhythm';
import type { Subdivision } from '../../domain/types';
import type { WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { PracticeContext, usePractice, type PracticeContextValue } from '../../state/practiceContext';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { Card } from '../ui/Primitives';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import styles from '../../pages/ExercisesPage.module.css';

const BassDrillPanel = lazyWithRetry(
  () => import('../bass/BassDrillPanel').then((m) => ({ default: m.BassDrillPanel })),
  'trainer-bass-drill',
);
const BendingDrill = lazyWithRetry(
  () => import('../bending/BendingDrill').then((m) => ({ default: m.BendingDrill })),
  'trainer-bending',
);
const OpenChordProgressionsDrill = lazyWithRetry(
  () =>
    import('../chords/OpenChordProgressionsDrill').then((m) => ({
      default: m.OpenChordProgressionsDrill,
    })),
  'trainer-open-chords',
);
const StrummingPatternsDrill = lazyWithRetry(
  () =>
    import('../chords/StrummingPatternsDrill').then((m) => ({
      default: m.StrummingPatternsDrill,
    })),
  'trainer-strumming',
);
const CagedStepper = lazyWithRetry(
  () => import('../fretboard/CagedStepper').then((m) => ({ default: m.CagedStepper })),
  'trainer-caged',
);
const LegatoDrill = lazyWithRetry(
  () => import('../legato/LegatoDrill').then((m) => ({ default: m.LegatoDrill })),
  'trainer-legato',
);
const NativeCoreAudioSync = lazyWithRetry(
  () => import('../rhythm/NativeCoreAudioSync').then((m) => ({ default: m.NativeCoreAudioSync })),
  'trainer-native-core-audio-sync',
);
const CallResponseDrill = lazyWithRetry(
  () => import('../rhythm/CallResponseDrill').then((m) => ({ default: m.CallResponseDrill })),
  'trainer-call-response',
);
const RhythmSyncMonitor = lazyWithRetry(
  () => import('../rhythm/RhythmSyncMonitor').then((m) => ({ default: m.RhythmSyncMonitor })),
  'trainer-rhythm-sync-monitor',
);
const AdvancedHeatmap = lazyWithRetry(
  () => import('./AdvancedHeatmap').then((m) => ({ default: m.AdvancedHeatmap })),
  'trainer-advanced-heatmap',
);
const GuideTones = lazyWithRetry(
  () => import('./GuideTones').then((m) => ({ default: m.GuideTones })),
  'trainer-guide-tones',
);
const RhythmicDisplacement = lazyWithRetry(
  () => import('./RhythmicDisplacement').then((m) => ({ default: m.RhythmicDisplacement })),
  'trainer-rhythmic-displacement',
);

interface CagedExercisePanelProps {
  readonly drillMode: CagedDrillMode;
  readonly initialBpm?: number;
  readonly workoutContext?: WorkoutContext;
  readonly id: string;
  readonly title: string;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}

function CagedExercisePanel({
  drillMode,
  initialBpm,
  workoutContext,
  id,
  title,
  onPlayingChange,
  onRegisterTransport,
}: CagedExercisePanelProps) {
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
        icon={<MetronomeIcon />}
      >
        <CagedMetronomeDeck
          bpm={bpm}
          subdivision={subdivision}
          soundType={data.metronomeSound}
          accentSound={data.metronomeAccentSound}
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
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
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
  onPlayingChange?: (playing: boolean) => void;
  onRegisterTransport?: RegisterMetronomeTransport;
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
  const { t } = useI18n();
  const { definition, workoutContext, bpm, pattern, onPlayingChange, onRegisterTransport } = props;
  const { trainer, settings } = definition;
  const customized = workoutContext || bpm !== undefined ||
    data.exerciseLibrary.some((record) => record.id === definition.id);
  const panel = () => {
    switch (trainer) {
      case 'gallop-sync': {
        const initialPatternId = pattern ?? (customized ? settings.patternId : undefined);
        const Monitor = getRuntimeCapabilities().isDesktopApp ? NativeCoreAudioSync : RhythmSyncMonitor;
        return (
          <Monitor
            initialPatternId={initialPatternId}
            initialBpm={bpm}
            workoutContext={workoutContext}
            onPlayingChange={onPlayingChange}
            onRegisterTransport={onRegisterTransport}
          />
        );
      }
      case 'scale-heatmap':
      case 'heatmap-bass':
        return (
          <AdvancedHeatmap
            settings={settings}
            bpm={bpm}
            workoutContext={workoutContext}
            onPlayingChange={onPlayingChange}
            onRegisterTransport={onRegisterTransport}
          />
        );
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
        return <PracticeMetronome initialBpm={bpm} onPlayingChange={onPlayingChange} onRegisterTransport={onRegisterTransport}>
          {beginPreview => <BendingDrill beginPreview={beginPreview} workoutContext={workoutContext} />}
        </PracticeMetronome>;
      case 'legato':
        return <PracticeMetronome initialBpm={bpm} onPlayingChange={onPlayingChange} onRegisterTransport={onRegisterTransport}>
          {(beginPreview, previewBpm) => <LegatoDrill beginPreview={beginPreview}
            previewBpm={previewBpm} workoutContext={workoutContext} />}
        </PracticeMetronome>;
      case 'caged-shapes':
      case 'classic-heatmap':
        return <CagedExercisePanel drillMode={trainer === 'caged-shapes' ? 'shapes' : 'heatmap'}
          initialBpm={bpm} workoutContext={workoutContext} id={definition.id} title={definition.title}
          onPlayingChange={onPlayingChange} onRegisterTransport={onRegisterTransport} />;
      default: {
        const modes = {
          'bass-patterns': 'patterns', 'bass-arpeggios': 'arpeggios', 'bass-3nps': '3nps',
          'bass-horizontal': 'horizontal', 'bass-berklee': 'berklee',
        } as const;
        return <PracticeMetronome initialBpm={bpm} onPlayingChange={onPlayingChange} onRegisterTransport={onRegisterTransport}>
          {(beginPreview, previewBpm) => <BassDrillPanel mode={modes[trainer]} settings={settings}
            beginPreview={beginPreview} bpm={previewBpm} workoutContext={workoutContext} />}
        </PracticeMetronome>;
      }
    }
  };

  const seed = customized ? initialPrefs(props) : undefined;
  const content = (
    <Suspense fallback={<div role="status" aria-busy="true">{t('common.loading')}</div>}>
      {panel()}
    </Suspense>
  );
  return seed ? <PracticeSettings seed={seed}>{content}</PracticeSettings> : content;
}

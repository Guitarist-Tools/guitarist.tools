import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { formatBendStringFilterKey } from '../../domain/bending';
import { getExerciseStats } from '../../domain/progress';
import {
  getHeatmapSettings,
  resolveBlockWidget,
  widgetToCagedConfig,
  type CagedWidgetConfig,
  type ExerciseWidgetConfig,
  type TabWidgetConfig,
} from '../../domain/routineWidgets';
import { tabFromDocument, tabReaderStudy } from '../../domain/studyTab';
import { resolveWorkoutStudy, studyTempoMode } from '../../domain/studyWorkouts';
import { getDocumentTracks } from '../../domain/tabTracks';
import type { Subdivision, WorkoutBlock } from '../../domain/types';
import { ExerciseIdentity, type ExerciseActivityIdentity, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { BendingDrill } from '../bending/BendingDrill';
import { ExerciseNotes } from '../exercises/ExerciseNotes';
import { ExerciseTrainer } from '../exercises/ExerciseTrainer';
import { AdvancedHeatmap } from '../exercises/AdvancedHeatmap';
import { CagedStepper } from '../fretboard/CagedStepper';
import { LegatoDrill } from '../legato/LegatoDrill';
import { CagedMetronomeDeck, type RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { PracticeMetronome } from '../metronome/PracticeMetronome';
import { NativeCoreAudioSync } from '../rhythm/NativeCoreAudioSync';
import { RhythmSyncMonitor } from '../rhythm/RhythmSyncMonitor';
import { StudyPlayer, type StudyPlayerControls } from '../studies/StudyPlayer';
import { Card } from '../ui/Primitives';
import { SessionBpmTrendCard } from './SessionBpmTrendCard';
import { filterBoilerplateSessionBlock, sessionBlockText } from './sessionBlockText';
import { SessionSongWidget } from './SessionSongWidget';
import { SessionStudies } from './sessionStudies';

interface SessionWidgetHostProps {
  readonly block: WorkoutBlock;
  readonly workoutContext?: WorkoutContext;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}

function CagedSessionWidget({
  block,
  widget,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: {
  readonly block: WorkoutBlock;
  readonly widget: CagedWidgetConfig;
  readonly workoutContext?: WorkoutContext;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}) {
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    rememberExerciseSubdivision,
    setMetronomeSound,
  } = usePractice();
  const [bpm, setBpm] = useState<number>(
    () => block.useBlockTempo ? block.defaultBpm : data.lastBpmByExercise[block.exerciseId] ?? block.defaultBpm,
  );
  const [subdivision, setSubdivision] = useState<Subdivision>(
    () => data.lastSubdivisionByExercise[block.exerciseId] ?? data.metronomeSubdivision ?? block.subdivision,
  );
  const stats = useMemo(
    () => getExerciseStats(block.exerciseId, data.bpmLogs),
    [block.exerciseId, data.bpmLogs],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      <CagedMetronomeDeck
        bpm={bpm}
        subdivision={subdivision}
        beatsPerBar={block.beatsPerBar}
        soundType={data.metronomeSound}
        accentSound={data.metronomeAccentSound}
        onBpmChange={(next) => {
          setBpm(next);
          rememberExerciseBpm(block.exerciseId, next);
        }}
        onSubdivisionChange={(next) => {
          setSubdivision(next);
          rememberExerciseSubdivision(block.exerciseId, next);
        }}
        onSoundChange={setMetronomeSound}
        onLogBpm={(loggedBpm, sub) => logBpm(block.exerciseId, loggedBpm, sub)}
        onPlayingChange={onPlayingChange}
        onRegisterTransport={onRegisterTransport}
        personalBestBpm={stats.bestBpm}
        graduationBpm={block.graduationBpm}
      />
      <SessionBpmTrendCard stats={stats} targetBpm={block.graduationBpm} />
      <Card>
        <CagedStepper
          key={`${block.id}-${widget.drillMode ?? 'shapes'}-${widget.keyIndex ?? 4}-${widget.scaleType ?? 'minor-pentatonic'}`}
          config={widgetToCagedConfig(widget, block.caged)}
          initialDrillMode={widget.drillMode ?? 'shapes'}
          bpm={bpm}
          autoListen
          workoutContext={workoutContext}
        />
      </Card>
    </div>
  );
}

/** Detached copies keep their own history after deletion from the library. */
function snapshotIdentity(block: WorkoutBlock): ExerciseActivityIdentity | undefined {
  const widget = block.widget;
  if (!widget) return;
  if (widget.type === 'exercise') return { ...widget.definition, title: block.title };
  const id = block.libraryExerciseId ?? block.exerciseId;
  if (!block.libraryExerciseId && !id?.startsWith('custom-')) return;
  const title = block.title;
  switch (widget.type) {
    case 'gallop': return { id, title, trainer: 'gallop-sync' };
    case 'scale-heatmap': return { id, title, trainer: id === 'heatmap-bass' ? id : 'scale-heatmap' };
    case 'legato':
    case 'bending': return { id, title, trainer: widget.type };
  }
}

export const SessionWidgetHost = memo(function SessionWidgetHost({
  block,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: SessionWidgetHostProps) {
  const identity = useMemo(() => snapshotIdentity(block), [block]);
  return (
    <ExerciseIdentity.Provider value={identity}>
      <SessionTrainer
        block={block}
        workoutContext={workoutContext}
        onPlayingChange={onPlayingChange}
        onRegisterTransport={onRegisterTransport}
      />
    </ExerciseIdentity.Provider>
  );
});

function StudySessionWidget({
  block,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: SessionWidgetHostProps) {
  const { data } = usePractice();
  const { t } = useI18n();
  const session = useContext(SessionStudies);
  // The running player keeps its original revision and clock even after a save.
  const [savedOnEntry] = useState(() => block.libraryExerciseId ? session?.saved[block.libraryExerciseId] : undefined);
  const pinned = useMemo(() => block.widget?.type === 'study'
    ? resolveWorkoutStudy(block.widget, data.studies ?? [], t) : undefined, [block.widget, data.studies, t]);
  const study = savedOnEntry ?? pinned;
  const controlsRef = useRef<StudyPlayerControls>(null);
  const runningRef = useRef(false);
  const onPlayingChangeRef = useRef(onPlayingChange);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);

  const handleRunningChange = useCallback((next: boolean) => {
    runningRef.current = next;
    onPlayingChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => {
      if (next) {
        if (!runningRef.current) controlsRef.current?.play();
      } else if (runningRef.current) {
        controlsRef.current?.pause();
      }
    });
    return () => onRegisterTransport(null);
  }, [onRegisterTransport]);

  // A synced workout can arrive before its score.
  if (!study) return <>
    {block.libraryExerciseId && <ExerciseNotes key={block.libraryExerciseId} exerciseId={block.libraryExerciseId}
      description={sessionBlockText(block).description} />}
    <Card>{t(data.studies ? 'exercises.library.none' : 'common.loading')}</Card>
  </>;
  const linked = block.libraryExerciseId === study.id;
  const customTempo = !linked || studyTempoMode(block, pinned ?? study) === 'custom';
  return (
    <StudyPlayer
      controlsRef={controlsRef}
      study={study}
      bpm={customTempo ? block.defaultBpm : undefined}
      onExerciseSaved={linked ? session?.remember : undefined}
      workoutContext={workoutContext}
      showNotes={linked}
      onRunningChange={handleRunningChange}
    />
  );
}

function TabSessionWidget({
  block,
  widget,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: {
  readonly block: WorkoutBlock;
  readonly widget: TabWidgetConfig;
  readonly workoutContext?: WorkoutContext;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}) {
  const { t } = useI18n();
  const { library, isLoaded } = useTabLibrary();
  const doc = useMemo(
    () => library.tabs.find((item) => item.id === widget.tabId),
    [library.tabs, widget.tabId],
  );
  const tracks = useMemo(() => (doc ? getDocumentTracks(doc) : []), [doc]);
  const [selectedTrackId, setSelectedTrackId] = useState<string | undefined>(widget.trackId);
  const effectiveTrackId = selectedTrackId ?? widget.trackId ?? doc?.activeTrackId;
  const track = useMemo(
    () => tracks.find((item) => item.id === effectiveTrackId) ?? tracks[0],
    [effectiveTrackId, tracks],
  );
  const filteredCues = useMemo(
    () => filterBoilerplateSessionBlock(block, t('builder.defaultCue')).cues.join('\n'),
    [block, t],
  );
  const study = useMemo(() => {
    if (!doc || !track || !track.bars.length) return undefined;
    const base = tabReaderStudy(tabFromDocument(doc, track));
    return { ...base, id: `tab:${doc.id}:${track.id}`, cues: filteredCues };
  }, [doc, filteredCues, track]);

  const controlsRef = useRef<StudyPlayerControls>(null);
  const runningRef = useRef(false);
  const onPlayingChangeRef = useRef(onPlayingChange);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);

  const handleRunningChange = useCallback((next: boolean) => {
    runningRef.current = next;
    onPlayingChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => {
      if (next) {
        if (!runningRef.current) controlsRef.current?.play();
      } else if (runningRef.current) {
        controlsRef.current?.pause();
      }
    });
    return () => onRegisterTransport(null);
  }, [onRegisterTransport]);

  if (!doc) {
    return <Card>{t(isLoaded ? 'builder.tabNotFound' : 'common.loading')}</Card>;
  }
  if (!track || !study) {
    return <Card>{t('studyTab.noTrack')}</Card>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      {tracks.length > 1 && (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)', alignSelf: 'flex-start' }}>
          <span>{t('ui.trackPart')}</span>
          <select
            aria-label={t('ui.trackPart')}
            value={track.id}
            onChange={(e) => setSelectedTrackId(e.target.value)}
          >
            {tracks.map((part) => (
              <option key={part.id} value={part.id}>{part.name}</option>
            ))}
          </select>
        </label>
      )}
      <StudyPlayer
        key={study.id}
        controlsRef={controlsRef}
        study={study}
        bpm={block.useBlockTempo ? block.defaultBpm : undefined}
        tabPracticeId={doc.id}
        tabPracticeTrackId={track.id}
        useBlockTempo={block.useBlockTempo}
        activitySource="tab"
        showNotes
        workoutContext={workoutContext}
        onRunningChange={handleRunningChange}
      />
    </div>
  );
}

function SessionTrainer({ block, workoutContext, onPlayingChange, onRegisterTransport }: SessionWidgetHostProps) {
  const widget: ExerciseWidgetConfig = resolveBlockWidget(block);
  const { isDesktopApp } = getRuntimeCapabilities();

  switch (widget.type) {
    case 'study':
      return (
        <StudySessionWidget
          block={block}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );
    case 'exercise':
      return (
        <ExerciseTrainer
          key={block.id}
          definition={widget.definition}
          bpm={block.defaultBpm}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );

    case 'gallop':
      return isDesktopApp ? (
        <NativeCoreAudioSync
          key={`${block.id}-${widget.patternId}-${widget.bpm ?? block.defaultBpm}`}
          initialPatternId={widget.patternId}
          initialBpm={widget.bpm ?? block.defaultBpm}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      ) : (
        <RhythmSyncMonitor
          key={`${block.id}-${widget.patternId}-${widget.bpm ?? block.defaultBpm}`}
          initialPatternId={widget.patternId}
          initialBpm={widget.bpm ?? block.defaultBpm}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );

    case 'bending':
      return (
        <PracticeMetronome initialBpm={block.defaultBpm} onPlayingChange={onPlayingChange} onRegisterTransport={onRegisterTransport}
          key={[
            block.id,
            widget.mode ?? 'regular',
            widget.intervalId ?? 'full',
            formatBendStringFilterKey(widget.stringFilter ?? 'all'),
            widget.precision ?? 'standard',
            widget.autoAdvance === undefined ? 'saved' : String(widget.autoAdvance),
            widget.orderMode ?? 'random',
            widget.startMidi ?? 'any',
            widget.endMidi ?? 'any',
            widget.curveShape ?? 'bend-release',
            widget.curveDurationMs ?? 3000,
          ].join('-')}>
          {beginPreview => <BendingDrill
            beginPreview={beginPreview}
            initialMode={widget.mode}
            initialIntervalId={widget.intervalId}
            initialStringFilter={widget.stringFilter}
            initialPrecision={widget.precision}
            initialAutoAdvance={widget.autoAdvance}
            initialOrderMode={widget.orderMode}
            initialStartMidi={widget.startMidi}
            initialEndMidi={widget.endMidi}
            initialCurveShape={widget.curveShape}
            initialCurveDurationMs={widget.curveDurationMs}
            persistToPrefs={false}
            workoutContext={workoutContext}
          />}
        </PracticeMetronome>
      );

    case 'legato':
      return (
        <PracticeMetronome initialBpm={block.defaultBpm} onPlayingChange={onPlayingChange} onRegisterTransport={onRegisterTransport}
          key={`${block.id}-${widget.drillId ?? 'hammer-climb'}-${widget.baseFret ?? 7}`}>
          {(beginPreview, previewBpm) => <LegatoDrill
            beginPreview={beginPreview}
            initialDrillId={widget.drillId}
            initialBaseFret={widget.baseFret}
            initialStringIndex={widget.stringIndex}
            previewBpm={previewBpm}
            workoutContext={workoutContext}
          />}
        </PracticeMetronome>
      );

    case 'caged':
      return (
        <CagedSessionWidget
          key={block.id}
          block={block}
          widget={widget}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );

    case 'scale-heatmap':
      return (
        <AdvancedHeatmap
          key={block.id}
          settings={getHeatmapSettings(widget)}
          bpm={block.defaultBpm}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );

    case 'tab':
      return (
        <TabSessionWidget
          key={`${block.id}-${widget.tabId}-${widget.trackId ?? ''}`}
          block={block}
          widget={widget}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );

    case 'song':
      return (
        <SessionSongWidget
          key={block.id}
          widget={widget}
          useBlockTempo={block.useBlockTempo}
          workoutContext={workoutContext}
          onPlayingChange={onPlayingChange}
          onRegisterTransport={onRegisterTransport}
        />
      );

    case 'timer':
      return null;
  }
}

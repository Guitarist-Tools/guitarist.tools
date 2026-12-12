import { memo, useMemo, useState } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { formatBendStringFilterKey } from '../../domain/bending';
import { getExerciseStats } from '../../domain/progress';
import {
  resolveBlockWidget,
  widgetToCagedConfig,
  type CagedWidgetConfig,
  type ExerciseWidgetConfig,
} from '../../domain/routineWidgets';
import {
  normalizeHarmonicSelection,
  resolveHarmonicCollection,
} from '../../domain/scaleCatalog';
import type { Subdivision, WorkoutBlock } from '../../domain/types';
import type { WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { usePractice } from '../../state/store';
import { BendingDrill } from '../bending/BendingDrill';
import { CagedStepper } from '../fretboard/CagedStepper';
import { LegatoDrill } from '../legato/LegatoDrill';
import { MetronomeDeck } from '../metronome/MetronomeDeck';
import { NativeCoreAudioSync } from '../rhythm/NativeCoreAudioSync';
import { RhythmSyncMonitor } from '../rhythm/RhythmSyncMonitor';
import { Card } from '../ui/Primitives';
import { SessionBpmTrendCard } from './SessionBpmTrendCard';
import { SessionSongWidget } from './SessionSongWidget';

interface SessionWidgetHostProps {
  readonly block: WorkoutBlock;
  readonly workoutContext?: WorkoutContext;
}

function CagedSessionWidget({
  block,
  widget,
  workoutContext,
}: {
  readonly block: WorkoutBlock;
  readonly widget: CagedWidgetConfig;
  readonly workoutContext?: WorkoutContext;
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
      <MetronomeDeck
        bpm={bpm}
        subdivision={subdivision}
        beatsPerBar={block.beatsPerBar}
        soundType={data.metronomeSound}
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

/**
 * Single reusable widget renderer for `SessionPage`.
 * Delegates directly to the app's canonical widget components with zero duplication.
 */
export const SessionWidgetHost = memo(function SessionWidgetHost({ block, workoutContext }: SessionWidgetHostProps) {
  const widget: ExerciseWidgetConfig = resolveBlockWidget(block);
  const { isDesktopApp } = getRuntimeCapabilities();

  switch (widget.type) {
    case 'gallop':
      return isDesktopApp ? (
        <NativeCoreAudioSync
          key={`${block.id}-${widget.patternId}-${widget.bpm ?? block.defaultBpm}`}
          initialPatternId={widget.patternId}
          initialBpm={widget.bpm ?? block.defaultBpm}
          workoutContext={workoutContext}
        />
      ) : (
        <RhythmSyncMonitor
          key={`${block.id}-${widget.patternId}-${widget.bpm ?? block.defaultBpm}`}
          initialPatternId={widget.patternId}
          initialBpm={widget.bpm ?? block.defaultBpm}
          workoutContext={workoutContext}
        />
      );

    case 'bending':
      return (
        <BendingDrill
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
          ].join('-')}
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
        />
      );

    case 'legato':
      return (
        <LegatoDrill
          key={`${block.id}-${widget.drillId ?? 'hammer-climb'}-${widget.baseFret ?? 7}`}
          initialDrillId={widget.drillId}
          initialBaseFret={widget.baseFret}
          initialStringIndex={widget.stringIndex}
          previewBpm={block.defaultBpm}
          workoutContext={workoutContext}
        />
      );

    case 'caged':
      return <CagedSessionWidget key={block.id} block={block} widget={widget} workoutContext={workoutContext} />;

    case 'scale-heatmap': {
      const derivedKey = widget.harmonic
        ? resolveHarmonicCollection(normalizeHarmonicSelection(widget.harmonic)).rootPc
        : (widget.keyIndex ?? 4);
      return (
        <CagedSessionWidget
          key={block.id}
          block={block}
          widget={{
            type: 'caged',
            drillMode: 'heatmap',
            keyIndex: derivedKey,
            scaleType: widget.scaleType ?? 'minor-pentatonic',
          }}
          workoutContext={workoutContext}
        />
      );
    }

    case 'song':
      return <SessionSongWidget key={block.id} widget={widget} workoutContext={workoutContext} />;

    case 'timer':
      return null;
  }
});

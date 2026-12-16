import { materialHeader, type Study, type TabMaterial } from './studies';
import { newBlankStudy } from './studyModules';
import { ticks, type StudyTimeline } from './studyTimeline';
import { MAX_STUDY_EVENTS } from './studyValidation';
import { createEmptyBar } from './tabBars';
import { getEffectiveBpmAtBar, TAB_BEAT_TYPES, type TabBar } from './tabModel';
import type { GuitarTuningConfig } from './tuning';

export interface ChordTabScore {
  tab: TabMaterial;
  missing: string[];
  positions: { bar: number; step: number }[];
}

interface ProjectionContext {
  study: Study;
  timeline: StudyTimeline;
  tuning: GuitarTuningConfig;
  missing: Set<string>;
  positions: ChordTabScore['positions'];
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

function resolveProjectedBarBpm(study: Study, index: number, sourceIndex: number): number | undefined {
  const sourceBarBpm = study.tab?.bars[sourceIndex]?.bpm;
  if (sourceBarBpm !== undefined) return sourceBarBpm;
  if (!study.tab || index !== 0 || sourceIndex <= 0) return undefined;
  const effectiveBpm = getEffectiveBpmAtBar(study.tab.bars, study.tab.bpm, sourceIndex);
  return effectiveBpm !== study.tab.bpm ? effectiveBpm : undefined;
}

interface BarChange {
  tick: number;
  occurrence: number;
  tied?: boolean;
}

function collectBarChanges(
  timeline: StudyTimeline,
  index: number,
  priorHeld: number | undefined,
): { changes: BarChange[]; stride: number } {
  const source = timeline.bars[index]!;
  const changes: BarChange[] = [];
  const end = timeline.bars[index + 1]?.firstFrame ?? timeline.frames.length;
  // Chord changes originate at integer score ticks. Undo the seconds conversion
  // before choosing the grid so triplets and other tuplets retain exact offsets.
  let stride = ticks([1, Math.max(16, source.meter.unit)]);
  for (let f = source.firstFrame; f < end; f++) {
    const frame = timeline.frames[f]!;
    if (frame.occurrence === undefined) continue;
    const tick = Math.round((frame.at - source.at) / source.rate);
    changes.push({ tick, occurrence: frame.occurrence });
    stride = gcd(stride, tick);
  }
  if (priorHeld !== undefined && changes[0]?.tick !== 0) {
    changes.unshift({ tick: 0, occurrence: priorHeld, tied: true });
  }
  return { changes, stride };
}

function projectBar(
  ctx: ProjectionContext,
  index: number,
  priorHeld: number | undefined,
): { bar: TabBar; held: number | undefined; events: number } | undefined {
  const { study, timeline, tuning, missing, positions } = ctx;
  const source = timeline.bars[index]!;
  const { beats, unit } = source.meter;
  const beatType = TAB_BEAT_TYPES.find(value => value === unit);
  if (!beatType) return;
  const span = ticks([beats, unit]);
  const { changes, stride } = collectBarChanges(timeline, index, priorHeld);
  const steps = span / stride;
  if (steps > 4096) return;
  const bpm = resolveProjectedBarBpm(study, index, source.index);
  const bar = createEmptyBar(index, beats, steps, { beatType, bpm });
  bar.barNumber = study.tab?.bars[source.index]?.barNumber ?? source.index + 1;
  let held = priorHeld;
  for (const [i, { tick, occurrence, tied }] of changes.entries()) {
    held = occurrence;
    const { chord } = timeline.occurrences[occurrence]!;
    const step = tick / stride;
    const column = bar.columns[step]!;
    if (!tied) {
      positions[occurrence] = { bar: index, step };
      column.chordName = chord.symbol;
      column.chordSpec = chord.chord;
    }
    if (!chord.frets) {
      missing.add(chord.symbol);
      continue;
    }
    const durationSteps = ((changes[i + 1]?.tick ?? span) - tick) / stride;
    column.notes = chord.frets.flatMap((fret, stringIndex) => fret === null ? [] : [{
      stringIndex, fret, midiNote: tuning.midiNotes[stringIndex]! + fret, durationSteps,
      ...(tied ? { tied } : {}),
    }]);
  }
  return { bar, held, events: steps + beats };
}

/** Project the resolved harmony of one pass. Rhythm, melody and authored TAB
 * keep their own tracks. Never feed these display columns to the transport. */
export function projectChordTab(study: Study, timeline: StudyTimeline): ChordTabScore | undefined {
  const harmony = study.harmony;
  if (!harmony || !timeline.occurrences.length) return;
  const { tuning } = harmony.sequence;
  const title = harmony.title.trim() || harmony.sequence.name.trim() || study.title;
  const tab: TabMaterial = {
    kind: 'tab', version: 1, instrument: study.instrument, id: harmony.id, revision: harmony.revision,
    title, tuning, capo: 0, bpm: study.tab?.bpm ?? study.bpm, bars: [],
  };
  const missing = new Set<string>();
  const positions: ChordTabScore['positions'] = [];
  const ctx: ProjectionContext = { study, timeline, tuning, missing, positions };
  let held: number | undefined;
  let events = 0;
  for (let index = 0; index < timeline.bars.length; index++) {
    const projected = projectBar(ctx, index, held);
    if (!projected) return;
    events += projected.events;
    if (events > MAX_STUDY_EVENTS) return;
    held = projected.held;
    tab.bars.push(projected.bar);
  }
  return { tab, missing: [...missing], positions };
}

/** Freeze only this pass. Resolved notes and labels already include the key change. */
export function copyChordTabExercise(
  study: Study, timeline: StudyTimeline, score: ChordTabScore, tempo = study.bpm,
): Study | undefined {
  if (score.missing.length) return;
  const bpm = Math.max(20, Math.min(400, Math.round(Number.isFinite(tempo) ? tempo : study.bpm)));
  const tab: TabMaterial = {
    ...structuredClone(score.tab),
    ...materialHeader(score.tab.instrument, score.tab.title),
    ...(!study.tab ? { bpm } : {}),
  };
  const title = (study.title.trim() || tab.title).slice(0, 100);
  return {
    ...newBlankStudy(tab.instrument), title, tab, views: ['tab'],
    tuning: tab.tuning, strings: tab.tuning.midiNotes.map((_, i) => i + 1),
    meters: structuredClone(timeline.bars.map(bar => bar.meter)),
    bpm, beat: [...study.beat],
    click: study.click, countIn: study.countIn, loop: study.loop,
  };
}

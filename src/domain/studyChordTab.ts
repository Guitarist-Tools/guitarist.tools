import { materialHeader, type Study, type TabMaterial } from './studies';
import { newBlankStudy } from './studyModules';
import { ticks, type StudyTimeline } from './studyTimeline';
import { MAX_STUDY_EVENTS } from './studyValidation';
import { createEmptyBar } from './tabBars';
import { getEffectiveBpmAtBar, TAB_BEAT_TYPES } from './tabModel';

export interface ChordTabScore {
  tab: TabMaterial;
  missing: string[];
  positions: { bar: number; step: number }[];
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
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
  let held: number | undefined;
  let events = 0;
  for (const [index, source] of timeline.bars.entries()) {
    const { beats, unit } = source.meter;
    const beatType = TAB_BEAT_TYPES.find(value => value === unit);
    if (!beatType) return;
    const span = ticks([beats, unit]);
    const changes: { tick: number; occurrence: number; tied?: boolean }[] = [];
    const end = timeline.bars[index + 1]?.firstFrame ?? timeline.frames.length;
    // Chord changes originate at integer score ticks. Undo the seconds conversion
    // before choosing the grid so triplets and other tuplets retain exact offsets.
    let stride = ticks([1, Math.max(16, unit)]);
    for (let f = source.firstFrame; f < end; f++) {
      const frame = timeline.frames[f]!;
      if (frame.occurrence === undefined) continue;
      const tick = Math.round((frame.at - source.at) / source.rate);
      changes.push({ tick, occurrence: frame.occurrence });
      stride = gcd(stride, tick);
    }
    if (held !== undefined && changes[0]?.tick !== 0) {
      changes.unshift({ tick: 0, occurrence: held, tied: true });
    }
    const steps = span / stride;
    events += steps + beats;
    if (steps > 4096 || events > MAX_STUDY_EVENTS) return;
    const bpm = study.tab && index === 0 && source.index > 0
      ? getEffectiveBpmAtBar(study.tab.bars, study.tab.bpm, source.index)
      : study.tab?.bars[source.index]?.bpm;
    const bar = createEmptyBar(index, beats, steps, { beatType, bpm });
    bar.barNumber = source.index + 1;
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
    tab.bars.push(bar);
  }
  return { tab, missing: [...missing], positions };
}

/** Freeze only this pass. Resolved notes and labels already include the key change. */
export function copyChordTabExercise(
  study: Study, timeline: StudyTimeline, score: ChordTabScore, tempo = study.bpm,
): Study | undefined {
  if (score.missing.length) return;
  const tab = { ...structuredClone(score.tab), ...materialHeader(score.tab.instrument, score.tab.title) };
  const title = (study.title.trim() || tab.title).slice(0, 100);
  return {
    ...newBlankStudy(tab.instrument), title, tab, views: ['tab'],
    tuning: tab.tuning, strings: tab.tuning.midiNotes.map((_, i) => i + 1),
    meters: structuredClone(timeline.bars.map(bar => bar.meter)),
    bpm: Math.max(20, Math.min(400, Math.round(tempo))), beat: [...study.beat],
    click: study.click, countIn: study.countIn, loop: study.loop,
  };
}

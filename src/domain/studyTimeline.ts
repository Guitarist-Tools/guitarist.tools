import { clickMeter } from './metronomeGroups';
import type { TabColumn } from './tabModel';
import { DEFAULT_ADVANCED_HEATMAP, resolveAdvancedHeatmap } from './advancedHeatmap';
import { fallbackChordPitches, formatChordSymbol, getChordIntervalLabel, voicedIntervals, type ChordSpec } from './chordCatalog';
import { shapeOffsets, transposeChordSpec } from './chordTranspose';
import { build3NpsPositionCells, isCellInPositionMask } from './fretboardModel';
import { studyRampProgress } from './studyTempoRamp';
import { WHOLE, type Fraction, type Meter, type MetronomeMaterial, type Pulse, type Study } from './studyTypes';
import { meterTickStride, pulsesForMeter, STUDIO_TICKS_PER_WHOLE } from './studioMetronome';

// TAB columns are evenly spaced fractions of their own bar, never rounded to this grid.
export const ticks = ([n,d]: Fraction) => WHOLE * n / d;
const mod = (v: number, n: number) => ((v % n) + n) % n;
const total = (values: number[]) => values.reduce((a,b) => a+b, 0);

export interface StudyFrame {
  at: number;
  bar: number;
  beat?: number;
  click?: 1 | 2;
  metronomeTick?: number;
  change?: number;
  occurrence?: number;
  pulse?: number;
  attack?: Pulse;
  duration?: number;
  pitches?: number[];
  column?: number;
  stepSeconds?: number;
}

export function studyKey(s: Study, pass: number) {
  const round = Math.floor(pass / (s.echo ? 2 : 1));
  const turn = Math.floor(round / s.repeats);
  return { offset: s.transpose + mod(turn * s.rotation, 12), round,
    position: s.advancePosition ? turn : 0, response: s.echo && pass % 2 === 1 };
}

/** Prefer a single octave shift for the entire passage. When the original
 * spans the whole neck, fit each grip or note on its original strings. */
function transposeTab(tab: Study['tab'], offset: number) {
  if (!offset || !tab) return tab;
  let low = Infinity, high = -Infinity;
  for (const bar of tab.bars) for (const col of bar.columns) for (const note of col.notes) {
    low = Math.min(low, note.fret, note.trillFret ?? note.fret);
    high = Math.max(high, note.fret, note.trillFret ?? note.fret);
  }
  const last = Math.max(24 - tab.capo, high);
  const shifts = shapeOffsets(offset, last);
  const common = shifts.find(n => low + n >= 0 && high + n <= last);
  function chordLabel({ chordSpec, chordName }: TabColumn) {
    if (!chordSpec) return {};
    const shifted = transposeChordSpec(chordSpec, offset);
    // A custom text label stays verbatim, even when its source grip moves.
    return chordName === formatChordSymbol(chordSpec)
      ? { chordSpec: shifted, chordName: formatChordSymbol(shifted) } : { chordSpec: shifted };
  }
  return { ...tab, bars: tab.bars.map(bar => ({ ...bar, columns: bar.columns.map(col => ({
    ...col,
    ...chordLabel(col),
    notes: col.notes.map(note => {
      const shift = common ?? shifts.find(n => note.fret + n >= 0 && note.fret + n <= last &&
        (note.trillFret === undefined || (note.trillFret + n >= 0 && note.trillFret + n <= last)))
        ?? shifts.find(n => note.fret + n >= 0 && note.fret + n <= last)!;
      return { ...note, fret: note.fret + shift, midiNote: note.midiNote + shift,
        ...(note.trillFret === undefined ? {} : { trillFret: note.trillFret + shift }) };
    }),
  })) })) };
}

export function studyChords(s: Study, offset: number, sequence = s.harmony?.sequence) {
  const shifts = shapeOffsets(offset, 24);
  const chords = sequence?.chords ?? [];
  const fits = (grip: readonly (number | null)[] | null, n: number) =>
    !grip || grip.every(f => f === null || (f + n >= 0 && f + n <= 24));
  const common = shifts.find(n => chords.every(c => fits(c.frets, n)));
  return chords.map(({ spec, frets: grip }) => {
    const chord = transposeChordSpec(spec, offset);
    const slide = common ?? shifts.find(n => fits(grip, n));
    const frets = !offset ? grip : slide === undefined ? null : grip?.map(f => f === null ? null : f + slide);
    const voices = frets?.flatMap((fret, i) =>
      fret === null ? [] : [sequence!.tuning.midiNotes[i]! + fret]);
    const intervals = voicedIntervals(chord);
    const pitches = voices ?? fallbackChordPitches(chord);
    return { chord, pitches, symbol: formatChordSymbol(chord), intervals, frets };
  });
}

export function selectedTones(s: Study, chord: ChordSpec) {
  return voicedIntervals(chord).filter(n => {
    const label = getChordIntervalLabel(n, chord.quality) ?? '1';
    return !s.tones.length || s.tones.includes(Number(label.replace(/\D/g, '') || '1'));
  }).map(n => (n + chord.rootPc) % 12);
}

export function studyScale(s: Study, offset: number, position: number) {
  const settings = s.scale?.settings ?? DEFAULT_ADVANCED_HEATMAP;
  const { collection, mask } = resolveAdvancedHeatmap({
    ...settings, parentRootPc: mod(settings.parentRootPc + offset, 12),
    symmetricRootPc: mod((settings.symmetricRootPc ?? settings.symmetricCollection) + offset, 12),
    positionIndex: settings.positionIndex + position,
  }, s.tuning.stringCount, 24);
  const cells = mask.kind === '3nps' ? build3NpsPositionCells(collection, mask.positionIndex, s.tuning, 24) : undefined;
  const allowed = (string: number, fret: number) => s.strings.includes(string + 1)
    && fret >= s.frets[0] && fret <= s.frets[1]
    && isCellInPositionMask(string, fret, collection, mask, s.tuning, 24, cells);
  const available = new Set<number>();
  s.tuning.midiNotes.forEach((open, i) => {
    for (let f = s.frets[0]; f <= s.frets[1]; f++) if (allowed(i, f)) available.add(open + f);
  });
  return { collection, allowed, available: [...available].sort((a,b) => a-b) };
}

export function melodyPitch(s: Study, index: number, offset: number, scale: ReturnType<typeof studyScale>) {
  const melody = s.melody;
  if (!melody) return;
  const { mode, values } = melody;
  const n = values[index % values.length]!;
  if (mode === 'notes') return n + offset;
  const { collection, available } = scale;
  const intervals = collection.intervals;
  const degree = n - 1 + (mode === 'generate' ? Math.floor(index / values.length) : 0);
  const root = available.find(p => p % 12 === collection.rootPc) ?? (s.instrument === 'bass' ? 36 : 48) + collection.rootPc;
  const pitch = mode === 'intervals' ? root + n
    : root + intervals[mod(degree, intervals.length)]! + 12 * Math.floor(degree / intervals.length);
  return available.filter(p => p % 12 === mod(pitch,12))
    .sort((a,b) => Math.abs(a-pitch) - Math.abs(b-pitch))[0];
}

function meterLength(m: Meter) { return ticks([m.beats, m.unit]); }

export interface StudyRange { from: number; to: number }

export interface StudyOccurrence {
  index: number;
  bar: number;
  iteration: number;
  chord: ReturnType<typeof studyChords>[number];
  variation?: number;
}

export function studyMeterAt(study: Study, index: number): Meter {
  const meter = study.meters[index % study.meters.length]!;
  const bar = study.tab?.bars[index];
  if (!bar) return meter;
  const beats = bar.beats ?? 4, unit = bar.beatType ?? 4;
  return meter.beats === beats && meter.unit === unit ? meter : { beats, unit, groups: [beats] };
}

const studyTicksPerPulseTick = WHOLE / STUDIO_TICKS_PER_WHOLE;

interface StudyBar {
  meter: Meter;
  index: number;
  start: number;
  at: number;
  rate: number;
  elapsedTicks: number;
  elapsedGroups: number;
  firstFrame: number;
}

/** Compile one pass. Independent cycles carry their phase across the next downbeat. */
export function resolveStudy(s: Study, pass = 0, range?: StudyRange, random = Math.random) {
  const { offset, position, round, response } = studyKey(s, pass);
  const chords = studyChords(s, offset);
  const scale = studyScale(s, offset, position);
  const secondsPerTick = 60 / (s.bpm * ticks(s.beat));
  const ramp = s.metronome?.ramp;
  const harmony = s.harmony?.durations.map(ticks) ?? [];
  const steps = s.rhythm?.steps ?? [];
  const rhythm = steps.map(step => ticks(step.duration));
  const firstBar = range?.from ?? 0;
  const bars: StudyBar[] = [];
  let length = 0, duration = 0, elapsedGroups = 0;
  function addBar(meter: Meter, index: number, rate = secondsPerTick) {
    bars.push({ meter, index, start: length, at: 0, rate, firstFrame: 0,
      elapsedTicks: length / studyTicksPerPulseTick, elapsedGroups });
    elapsedGroups += meter.groups.length;
    length += meterLength(meter);
  }
  if (s.tab) {
    let sourceTempo = s.tab.bpm;
    s.tab.bars.forEach((bar, i) => {
      sourceTempo = bar.bpm ?? sourceTempo;
      if (i < firstBar || i > (range?.to ?? Infinity)) return;
      addBar(studyMeterAt(s, i), i, secondsPerTick * s.tab!.bpm / sourceTempo);
    });
  } else {
    const required = Math.max(total(harmony), total(rhythm), total(s.meters.map(meterLength)));
    while (length < required) addBar(s.meters[bars.length % s.meters.length]!, bars.length);
  }
  const events = new Map<number, StudyFrame>();
  function at(t: number, bar: typeof bars[number]) {
    const existing = events.get(t);
    if (existing) return existing;
    const frame: StudyFrame = { bar: bar.index, at: bar.at + (t - bar.start) * bar.rate };
    events.set(t, frame);
    return frame;
  }
  // The passage length is now known. Scale the written bar clock, including
  // any TAB tempo changes and the player's speed, before placing any events.
  for (const [i, bar] of bars.entries()) {
    if (ramp) bar.rate *= ramp.startBpm / studyRampProgress(ramp, pass, i, bars.length).bpm;
    bar.at = duration;
    duration += meterLength(bar.meter) * bar.rate;
    bar.elapsedTicks += pass * length / studyTicksPerPulseTick;
    bar.elapsedGroups += pass * elapsedGroups;
    const { meter, start, index } = bar;
    let next = 0, group = 0;
    for (let i = 0; i < meter.beats; i++) {
      const frame = at(start + ticks([i, meter.unit]), bar);
      frame.beat = i;
      frame.click = i === next ? 2 : 1;
      if (i === next) next += meter.groups[group++]!;
    }
    const tab = s.tab?.bars[index];
    tab?.columns.forEach((_, i) => {
      const frame = at(start + meterLength(meter) * i / tab.stepsPerBar, bar);
      frame.column = i;
      frame.stepSeconds = meterLength(meter) * bar.rate / tab.stepsPerBar;
    });
  }
  // Split a held note at tempo changes, including ties across a loop boundary.
  function sustainSeconds(frame: StudyFrame, span: number, fallback = secondsPerTick) {
    if (!ramp) return span * fallback;
    let i = frame.bar - firstBar;
    const first = bars[i]!;
    let offset = Math.round((frame.at - first.at) / first.rate);
    let seconds = 0, turn = pass;
    while (span > 0) {
      const bar = bars[i]!;
      const portion = Math.min(span, meterLength(bar.meter) - offset);
      let rate = bar.rate;
      if (turn !== pass) {
        rate *= studyRampProgress(ramp, pass, i, bars.length).bpm / studyRampProgress(ramp, turn, i, bars.length).bpm;
      }
      seconds += portion * rate;
      span -= portion;
      offset = 0;
      if (++i === bars.length) {
        if (s.echo || (!s.loop && turn + 1 >= s.repeats)) break;
        turn++;
        i = 0;
      }
    }
    return seconds;
  }
  function cycle(durations: number[], phase: number, emit: (frame: StudyFrame, i: number, iteration: number) => void) {
    if (!durations.length) return;
    const period = total(durations);
    let boundary = -mod(phase, period), i = 0, bar = 0;
    let iteration = Math.floor(phase / period);
    while (boundary < length) {
      const end = boundary + durations[i]!;
      if (end > 0 && (boundary >= 0 || durations === harmony)) {
        while (bar + 1 < bars.length && bars[bar + 1]!.start <= boundary) bar++;
        emit(at(Math.max(0, boundary), bars[bar]!), i, iteration);
      }
      boundary = end;
      if (++i === durations.length) { i = 0; iteration++; }
    }
  }
  const occurrences: StudyOccurrence[] = [];
  cycle(harmony, round * length, (frame, index, iteration) => {
    frame.change = index;
    frame.occurrence = occurrences.length;
    occurrences.push({ index, iteration, bar: frame.bar, chord: chords[index]! });
  });
  const shift = steps.length ? total(rhythm.slice(0, mod(s.displacement, steps.length))) : 0;
  const attacks = steps.filter(step => step.action === 'play').length;
  const sequence = new Map<StudyFrame, number>();
  let ordinal = 0;
  if (steps.length) {
    const counts = steps.map(step => { const n = ordinal; if (step.action === 'play') ordinal++; return n; });
    cycle(rhythm, round * length - shift, (frame, i, iteration) => {
      frame.pulse = i;
      const step = steps[i]!;
      if (step.action !== 'play') return;
      frame.attack = step;
      sequence.set(frame, mod(iteration * attacks + counts[i]!, s.melody?.mode === 'generate'
        ? s.melody.values.length * scale.collection.intervals.length : s.melody?.values.length ?? 1));
      let sustain = rhythm[i]!;
      for (let j = 1; j < steps.length && steps[(i+j) % steps.length]?.action === 'tie'; j++)
        sustain += rhythm[(i+j) % steps.length]!;
      frame.duration = sustainSeconds(frame, sustain, bars[frame.bar - firstBar]!.rate);
    });
  } else if (s.melody) {
    const eighth = ticks([1,8]);
    cycle([eighth], round * length, (frame, _, i) => {
      frame.attack = { action: 'play', duration: [1,8] };
      frame.duration = sustainSeconds(frame, eighth);
      sequence.set(frame, i);
    });
  }
  const frames = [...events.values()].sort((a,b) => a.at - b.at);
  let current = chords[0];
  for (const [i, frame] of frames.entries()) {
    if (frame.beat === 0) bars[frame.bar - firstBar]!.firstFrame = i;
    if (frame.change !== undefined) {
      current = chords[frame.change];
      if (!steps.length || s.melody) {
        frame.pitches = current!.pitches;
        frame.duration ??= sustainSeconds(frame, harmony[frame.change]!);
      }
    }
    if (!frame.attack) continue;
    if (s.melody) {
      const n = s.random ? Math.floor(random() * s.melody.values.length) : sequence.get(frame)!;
      const pitch = melodyPitch(s, n, offset, scale);
      if (pitch !== undefined) frame.pitches = [...(frame.pitches ?? []), pitch];
    } else if (current) frame.pitches = current.pitches;
  }
  const written = s.tab ? s.tab.bars.map((_, i) => studyMeterAt(s, i)) : s.meters;
  const tickStride = meterTickStride(written);
  return { pass, duration, frames, offset, position, response, chords, occurrences, scale, bars, tickStride, tab: transposeTab(s.tab, offset) };
}
export type StudyTimeline = ReturnType<typeof resolveStudy>;

// A live click edit can change the number of groups in earlier bars. Recount once
// per pass without recompiling the score or regenerating randomized notes.
const groupedBars = new WeakMap<StudyTimeline, {
  groups: MetronomeMaterial['groupsByMeter']; bars: StudyBar[];
}>();

export function clickBars(timeline: StudyTimeline, pattern?: MetronomeMaterial): StudyBar[] {
  const groups = pattern?.groupsByMeter;
  if (!groups) return timeline.bars;
  const cached = groupedBars.get(timeline);
  if (cached?.groups === groups) return cached.bars;
  let total = 0;
  const bars = timeline.bars.map(bar => {
    const meter = clickMeter(bar.meter, groups);
    const elapsedGroups = total;
    total += meter.groups.length;
    return { ...bar, meter, elapsedGroups };
  });
  if (timeline.pass) for (const bar of bars) bar.elapsedGroups += timeline.pass * total;
  groupedBars.set(timeline, { groups, bars });
  return bars;
}

export function studyPulses(
  pattern: MetronomeMaterial,
  meter: Meter,
  elapsedTicks = 0,
  elapsedGroups = 0,
  tickStride?: number,
) {
  const overrides = pattern.overrides[meter.beats + '/' + meter.unit] ?? {};
  return pulsesForMeter({ ...pattern, overrides }, clickMeter(meter, pattern.groupsByMeter), elapsedTicks, elapsedGroups, tickStride);
}

/** Keep the extra pulse grid bounded to one bar. A live edit never regenerates
 * random melodies, repositions a chord change, or adds a second beat click. */
export function studyBarFrames(timeline: StudyTimeline, index: number, pattern?: MetronomeMaterial): StudyFrame[] {
  const bar = clickBars(timeline, pattern)[index]!;
  const frames = timeline.frames.slice(bar.firstFrame, timeline.bars[index + 1]?.firstFrame);
  if (!pattern) return frames;
  const pulses = studyPulses(pattern, bar.meter, bar.elapsedTicks, bar.elapsedGroups, timeline.tickStride);
  const result: StudyFrame[] = [];
  let i = 0;
  for (const pulse of pulses) {
    const at = bar.at + pulse.tick * studyTicksPerPulseTick * bar.rate;
    while (i < frames.length && frames[i]!.at < at) result.push(frames[i++]!);
    const frame = frames[i]?.at === at ? frames[i++]! : { at, bar: bar.index };
    result.push({ ...frame, metronomeTick: pulse.tick,
      click: pulse.state === 'off' ? undefined : pulse.state === 'accent' ? 2 : 1 });
  }
  return result.concat(frames.slice(i));
}

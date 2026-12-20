import { validBeatGroups } from './beatGroups';
import type { Subdivision } from './types';

export const METRONOME_BPM_RANGE = { min: 30, max: 300 } as const;
export const STUDIO_TICKS_PER_QUARTER = 24;
export const STUDIO_TICKS_PER_WHOLE = STUDIO_TICKS_PER_QUARTER * 4;
export const STUDIO_METERS = ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '3/8', '6/8', '7/8', '9/8', '12/8'] as const;
export type StudioMeter = (typeof STUDIO_METERS)[number];

export const STUDIO_NOTES = [
  'half', 'dotted-quarter', 'quarter', 'dotted-eighth', 'eighth',
  'dotted-sixteenth', 'eighth-triplet', 'sixteenth', 'sixteenth-triplet',
] as const;
export type StudioNote = (typeof STUDIO_NOTES)[number];
export const STUDIO_NOTE_TICKS: Readonly<Record<StudioNote, number>> = {
  half: 48, 'dotted-quarter': 36, quarter: 24, 'dotted-eighth': 18, eighth: 12,
  'dotted-sixteenth': 9, 'eighth-triplet': 8, sixteenth: 6, 'sixteenth-triplet': 4,
};

export const STUDIO_ACCENT_INTERVALS = [1, 2, 3, 4, 5, 6] as const;
export type StudioAccent = 'bar' | 'none' | (typeof STUDIO_ACCENT_INTERVALS)[number];
export type StudioPulseState = 'off' | 'normal' | 'accent';
/** 'on' forces a click between fixed notes while its emphasis follows the accent cycle. */
export type PulseOverride = StudioPulseState | 'on';
export interface StudioMetronomePattern {
  readonly meter: StudioMeter;
  readonly groups?: readonly number[];
  readonly note: StudioNote;
  readonly accent: StudioAccent;
  readonly overrides: Readonly<Record<number, PulseOverride>>;
}
export interface StudioPulse {
  readonly tick: number;
  readonly main: boolean;
  readonly beatIndex: number;
  readonly state: StudioPulseState;
}

export const DEFAULT_STUDIO_METRONOME_PATTERN: StudioMetronomePattern = {
  meter: '4/4', note: 'quarter', accent: 'bar', overrides: {},
};

// Group sizes in units of the written denominator.
const BEAT_GROUPS: Readonly<Record<StudioMeter, readonly number[]>> = {
  '2/4': [1, 1], '3/4': [1, 1, 1], '4/4': [1, 1, 1, 1], '5/4': [1, 1, 1, 1, 1],
  '6/4': [1, 1, 1, 1, 1, 1], '7/4': [1, 1, 1, 1, 1, 1, 1],
  '3/8': [1, 1, 1], '6/8': [3, 3], '7/8': [2, 2, 3], '9/8': [3, 3, 3], '12/8': [3, 3, 3, 3],
};

/** Use Studio's accents when a score supplies only a time signature. */
export function defaultBeatGroups(beats: number, unit: number): number[] {
  const key = beats + '/' + unit;
  const meter = STUDIO_METERS.find(value => value === key);
  return meter ? [...BEAT_GROUPS[meter]] : Array.from({ length: beats }, () => 1);
}

export function studioBarTicks(meter: StudioMeter): number {
  const unit = meter.endsWith('/8') ? 12 : STUDIO_TICKS_PER_QUARTER;
  return Number.parseInt(meter, 10) * unit;
}

export type StudioTempoNote = 'quarter' | 'eighth' | 'dotted-quarter';

export function studioTempoNote(meter: StudioMeter): StudioTempoNote {
  if (meter === '6/8' || meter === '9/8' || meter === '12/8') return 'dotted-quarter';
  return meter.endsWith('/8') ? 'eighth' : 'quarter';
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

function defaultPulseState(
  noteTicks: number, accent: StudioAccent | 'group', tick: number, main: boolean,
  elapsedTicks: number, groupIndex: number, forceOn: boolean,
): StudioPulseState {
  if (!forceOn && (elapsedTicks + tick) % noteTicks !== 0) return 'off';
  const emphasized = accent === 'bar' ? tick === 0 : accent === 'group' ? main
    : typeof accent === 'number' && main && groupIndex % accent === 0;
  return emphasized ? 'accent' : 'normal';
}

interface PulseMeter { unit: number; groups: readonly number[] }
interface PulseSettings { note: StudioNote | 'beat'; accent: StudioAccent | 'group' }

export function studioMeter({ meter, groups }: StudioMetronomePattern): PulseMeter {
  return { unit: meter.endsWith('/8') ? 8 : 4, groups: groups ?? BEAT_GROUPS[meter] };
}

/** Greatest common divisor of all written bar tick lengths in a set of meters. */
export function meterTickStride(meters: readonly PulseMeter[]): number {
  let stride = 0;
  for (const { unit, groups } of meters) {
    const ticks = groups.reduce((sum, n) => sum + n, 0) * STUDIO_TICKS_PER_WHOLE / unit;
    stride = greatestCommonDivisor(stride, ticks);
  }
  return stride;
}

/** A dot is shared by every occurrence of its meter. Account for any bar starting a loop. */
export function pulseDefaults({ note, accent }: PulseSettings, meters: readonly PulseMeter[]) {
  const tickStride = meterTickStride(meters);
  let groupStride = 0;
  for (const { groups } of meters) {
    groupStride = greatestCommonDivisor(groupStride, groups.length);
  }
  return (meter: PulseMeter, tick: number) => {
    const unit = STUDIO_TICKS_PER_WHOLE / meter.unit;
    const spacing = note === 'beat' ? unit : STUDIO_NOTE_TICKS[note];
    const stride = note === 'beat' ? unit : tickStride;
    const alwaysOn = stride % spacing === 0 && tick % spacing === 0;
    const alwaysOff = tick % greatestCommonDivisor(stride, spacing) !== 0;
    let start = 0;
    const group = meter.groups.findIndex(size => {
      const main = tick === start;
      start += size * unit;
      return main;
    });
    const alwaysAccent = accent === 'bar' ? tick === 0 : accent === 'group' ? group >= 0
      : typeof accent === 'number' && group >= 0 && groupStride % accent === 0 && group % accent === 0;
    const varies = typeof accent === 'number' && group >= 0 && !alwaysAccent
      && group % greatestCommonDivisor(groupStride, accent) === 0;
    const stableState = alwaysOff ? 'off' : !alwaysOn || varies ? undefined : alwaysAccent ? 'accent' : 'normal';
    return { alwaysOn, alwaysAccent, varies, stableState };
  };
}

/** Show a stable row, including every position a continuous note value can reach across bars. */
export function studioPulses(pattern: StudioMetronomePattern, barIndex = 0): StudioPulse[] {
  const signature = studioMeter(pattern);
  return pulsesForMeter(pattern, signature, studioBarTicks(pattern.meter) * barIndex, signature.groups.length * barIndex);
}

/** Pulse positions are local to the bar. Fixed notes and accent intervals cross barlines. */
export function pulsesForMeter(
  pattern: PulseSettings & Pick<StudioMetronomePattern, 'overrides'>,
  meter: PulseMeter,
  elapsedTicks = 0, elapsedGroups = 0, tickStride?: number,
): StudioPulse[] {
  const { note, accent, overrides } = pattern;
  const unit = STUDIO_TICKS_PER_WHOLE / meter.unit;
  const groups = meter.groups;
  const barTicks = groups.reduce((sum, group) => sum + group * unit, 0);
  const noteTicks = note === 'beat' ? unit : STUDIO_NOTE_TICKS[note];
  const phase = note === 'beat' ? 0 : elapsedTicks;
  const stride = note === 'beat' ? unit : (tickStride && tickStride > 0 ? tickStride : barTicks);
  const grid = greatestCommonDivisor(stride, noteTicks);
  const pulses: StudioPulse[] = [];
  let tick = 0;
  for (const [beatIndex, group] of groups.entries()) {
    const end = tick + group * unit;
    const beatStart = tick;
    for (; tick < end; tick++) {
      if (tick % unit !== 0 && tick % grid !== 0 && overrides[tick] === undefined) continue;
      const main = tick === beatStart;
      const edit = overrides[tick];
      const state = edit === 'on' || edit === undefined
        ? defaultPulseState(noteTicks, accent, tick, main, phase, elapsedGroups + beatIndex, edit === 'on')
        : edit;
      pulses.push({ tick, main, beatIndex, state });
    }
  }
  return pulses;
}

/** Average click density over one complete note cycle, including hand-edited pulses. */
export function studioNotesPerBeat(pattern: StudioMetronomePattern): number {
  const barTicks = studioBarTicks(pattern.meter);
  const noteTicks = STUDIO_NOTE_TICKS[pattern.note];
  const bars = noteTicks / greatestCommonDivisor(barTicks, noteTicks);
  let clicks = 0;
  for (let bar = 0; bar < bars; bar++) {
    clicks += studioPulses(pattern, bar).filter((pulse) => pulse.state !== 'off').length;
  }
  return clicks * STUDIO_NOTE_TICKS[studioTempoNote(pattern.meter)] / (bars * barTicks);
}

const LEGACY_NOTES: Readonly<Record<Subdivision, StudioNote>> = {
  1: 'quarter', 2: 'eighth', 3: 'eighth-triplet', 4: 'sixteenth',
};
const LEGACY_SUBDIVISIONS = [1, 2, 3, 4] as const;

/** Update a single pulse override, dropping redundant overrides that match the unedited pattern across all bars. */
export function withStudioPulseState(
  pattern: StudioMetronomePattern,
  tick: number,
  nextState: StudioPulseState,
): StudioMetronomePattern {
  const pulse = studioPulses(pattern).find((item) => item.tick === tick);
  if (!pulse) return pattern;
  const meter = studioMeter(pattern);
  const { stableState } = pulseDefaults(pattern, [meter])(meter, tick);
  const overrides = { ...pattern.overrides };
  if (stableState === nextState) delete overrides[tick];
  else overrides[tick] = nextState;
  return { ...pattern, overrides };
}

/** Change emphasis without undoing the player's edits to which pulses sound. */
export function withStudioAccent(pattern: StudioMetronomePattern, accent: StudioAccent): StudioMetronomePattern {
  const meter = studioMeter(pattern);
  const defaults = pulseDefaults({ note: pattern.note, accent }, [meter]);
  const overrides: Record<number, PulseOverride> = {};
  for (const { tick } of studioPulses(pattern)) {
    const state = pattern.overrides[tick];
    if (state === undefined) continue;
    const { alwaysOn, alwaysAccent, varies } = defaults(meter, tick);
    if (state === 'off') overrides[tick] = 'off';
    else if (!alwaysOn) overrides[tick] = pattern.groups && varies ? 'on' : alwaysAccent ? 'accent' : 'normal';
  }
  return { ...pattern, accent, overrides };
}

export function studioNoteForSubdivision(subdivision: Subdivision): StudioNote {
  return LEGACY_NOTES[subdivision];
}

export function subdivisionForStudioNote(note: StudioNote): Subdivision | undefined {
  return LEGACY_SUBDIVISIONS.find((subdivision) => LEGACY_NOTES[subdivision] === note);
}

export function normalizeStudioPattern(
  raw: unknown, legacyBeats = 4, legacySubdivision = 1,
): StudioMetronomePattern {
  const input = raw && typeof raw === 'object' ? raw as Partial<StudioMetronomePattern> : {};
  const oldBeats = Number.isFinite(legacyBeats) ? Math.max(2, Math.min(7, Math.round(legacyBeats))) : 4;
  const fallbackMeter = STUDIO_METERS.find((meter) => meter === `${oldBeats}/4`) ?? '4/4';
  const meter = STUDIO_METERS.find((option) => option === input.meter) ?? fallbackMeter;
  const fallbackSub = LEGACY_SUBDIVISIONS.find((sub) => sub === legacySubdivision) ?? 1;
  const note = STUDIO_NOTES.find((option) => option === input.note) ?? studioNoteForSubdivision(fallbackSub);
  const accent = input.accent === 'none' ? 'none'
    : STUDIO_ACCENT_INTERVALS.find((interval) => interval === input.accent) ?? 'bar';
  const overrides: Record<number, PulseOverride> = {};
  const pattern: StudioMetronomePattern = {
    meter, note, accent, overrides,
    ...(validBeatGroups(input.groups, Number.parseInt(meter, 10)) ? { groups: [...input.groups] } : {}),
  };
  if (input.overrides && typeof input.overrides === 'object' && !Array.isArray(input.overrides)) {
    for (const { tick } of studioPulses(pattern)) {
      const value = input.overrides[tick];
      if (value === 'normal' || value === 'off' || value === 'accent' || value === 'on') overrides[tick] = value;
    }
  }
  return pattern;
}

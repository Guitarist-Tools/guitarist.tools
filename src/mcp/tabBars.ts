import { parseChordSpec } from '../domain/chordSequence';
import type { ChordSpec } from '../domain/chordVoicings';
import { createEmptyBar } from '../domain/tabBars';
import { MAX_TAB_ANNOTATION_LENGTH, TAB_BEAT_TYPES, type TabBar, type TabColumn, type TabNote } from '../domain/tabModel';
import type { GuitarTuningConfig } from '../domain/tuning';
import { assertArgumentKeys, boundedInteger, McpToolError, optionalInteger, objectField } from './arguments';

export const MAX_TAB_BARS = 1024;
export const MAX_TAB_STEPS_PER_BAR = 4096;
export const MAX_TAB_COLUMNS = 250_000;

const CHORD_LAYER_KEYS = ['rootPc', 'quality'] as const;
const CHORD_SPEC_KEYS = ['rootPc', 'quality', 'inversion', 'spacing', 'rootless', 'bassPc', 'lower'] as const;

const flag = (v: unknown) => typeof v === 'boolean';
const text = (max: number) => (v: unknown) => typeof v === 'string' && v.length <= max;
const integer = (min: number, max: number) => (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const oneOf = (...choices: (string | number)[]) => (v: unknown) => choices.some(choice => choice === v);

const barOptions = {
  repeatStart: flag, repeatEnd: integer(2, 99), volta: integer(1, 99), anacrusis: flag, freeTime: flag,
  doubleBarline: flag, fermata: flag, section: text(120), keySignature: text(32), bpm: integer(1, 999),
  tripletFeel: oneOf('none', '8th', '16th'), tempoRamp: oneOf('rit', 'accel'),
  roadmap: oneOf('segno', 'coda', 'to-coda', 'ds-al-coda', 'dc-al-coda', 'ds-al-fine', 'dc-al-fine', 'fine'),
};
const columnOptions = {
  isPalmMuted: flag, dynamic: oneOf('ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'),
  pickStroke: oneOf('down', 'up'), brush: oneOf('brush-down', 'brush-up', 'arpeggio-down', 'arpeggio-up', 'rasgueado'),
  chordName: text(64),
  annotation: text(MAX_TAB_ANNOTATION_LENGTH), lyric: text(256), hairpin: oneOf('cresc', 'decresc'),
};
const noteOptions = {
  tuplet: oneOf(3, 5, 6, 7),
  voice: oneOf(1, 2),
  bendSemitones: (v: unknown) => typeof v === 'number' && v >= 0 && v <= 24,
  dotted: flag, doubleDotted: flag, dead: flag, ghost: flag, accent: flag, heavyAccent: flag,
  staccato: flag, tapped: flag, grace: flag, letRing: flag, tied: flag,
  harmonic: oneOf('natural', 'pinch', 'artificial', 'tapped', 'semi'), technique: oneOf('h', 'p', 'b', 's', 'v', 'pm'),
  slideKind: oneOf('shift', 'legato', 'in-below', 'in-above', 'out-down', 'out-up'), vibratoKind: oneOf('standard', 'wide'),
  bendStyle: oneOf('bend', 'bend-release', 'pre-bend', 'pre-bend-release', 'hold'), whammy: oneOf('dive', 'dip', 'pre-dive', 'flutter'),
  tremoloPick: oneOf('1/8', '1/16', '1/32'), trillFret: integer(0, 24), fade: oneOf('in', 'out', 'swell'), finger: oneOf('1', '2', '3', '4', 'T'),
};

// Preserve native notation on read/edit round trips. Never forward unknown fields to the editor.
function fields(raw: unknown, path: string, keys: string[], rules: Record<string, (v: unknown) => boolean>) {
  const input = objectField(raw, path);
  assertArgumentKeys(input, [...keys, ...Object.keys(rules)]);
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const valid = rules[key];
    if (valid && !valid(value)) throw new McpToolError(`Invalid ${path}.${key}.`);
    sanitized[key] = value;
  }
  return sanitized;
}

function parseValidatedChordSpec(raw: unknown, path: string): ChordSpec {
  const input = objectField(raw, path);
  assertArgumentKeys(input, CHORD_SPEC_KEYS);
  if (input.lower !== undefined) {
    assertArgumentKeys(objectField(input.lower, `${path}.lower`), CHORD_LAYER_KEYS);
  }
  const spec = parseChordSpec(input);
  if (!spec) throw new McpToolError(`Invalid ${path}.`);
  return spec;
}

function noteAt(raw: unknown, path: string, tuning: GuitarTuningConfig, remaining: number): TabNote {
  const note = fields(raw, path, ['stringIndex', 'fret', 'midiNote', 'durationSteps'], noteOptions);
  const stringIndex = boundedInteger(note.stringIndex, path + '.stringIndex', 0, tuning.stringCount - 1);
  const fret = boundedInteger(note.fret, path + '.fret', 0, 24);
  if (note.durationSteps !== undefined) boundedInteger(note.durationSteps, path + '.durationSteps', 1, remaining);
  return { ...note, stringIndex, fret, midiNote: tuning.midiNotes[stringIndex]! + fret };
}

function parseColumn(
  value: unknown,
  key: string,
  step: number,
  grid: TabBar,
  tuning: GuitarTuningConfig,
  ends: number[],
): TabColumn {
  const { chordSpec: rawChordSpec, ...col } = fields(
    value,
    key,
    ['barIndex', 'stepInBar', 'id', 'notes', 'restDurationSteps', 'chordSpec'],
    columnOptions,
  );
  const chordSpec = rawChordSpec === undefined
    ? undefined
    : parseValidatedChordSpec(rawChordSpec, `${key}.chordSpec`);
  const rawNotes = col.notes === undefined ? [] : col.notes;
  if (!Array.isArray(rawNotes) || rawNotes.length > tuning.stringCount) {
    throw new McpToolError(`Invalid ${key}.notes.`);
  }
  const remaining = grid.stepsPerBar - step;
  const notes = rawNotes.map((n, j) => noteAt(n, `${key}.notes[${j}]`, tuning, remaining));
  const rest = optionalInteger(col.restDurationSteps, 'restDurationSteps');
  if (rest !== undefined) {
    boundedInteger(rest, `${key}.restDurationSteps`, 1, remaining);
    if (notes.length || ends.some(end => end > step)) throw new McpToolError(`Overlapping rest at ${key}.`);
    ends.fill(step + rest);
  }
  for (const note of notes) {
    if (ends[note.stringIndex]! > step) throw new McpToolError(`Overlapping note at ${key}.`);
    ends[note.stringIndex] = step + (note.durationSteps ?? 1);
  }
  return {
    ...col,
    ...grid.columns[step]!,
    ...(chordSpec ? { chordSpec } : {}),
    notes,
    isPalmMuted: col.isPalmMuted === true || notes.some(n => n.technique === 'pm'),
  };
}

export function parseTabBars(input: unknown, tuning: GuitarTuningConfig, offset = 0): TabBar[] {
  if (!Array.isArray(input) || !input.length) throw new McpToolError('Supply a nonempty bars array.');
  if (input.length > MAX_TAB_BARS) {
    throw new McpToolError(`Tabs support at most ${MAX_TAB_BARS} bars.`);
  }
  let totalColumns = 0;
  return input.map((raw, i) => {
    const path = `bars[${i}]`;
    const bar = fields(raw, path, ['index', 'barNumber', 'beats', 'beatType', 'stepsPerBar', 'columns'], barOptions);
    if (!Array.isArray(bar.columns) || !bar.columns.length || bar.columns.length > MAX_TAB_STEPS_PER_BAR
      || (bar.stepsPerBar !== undefined && bar.stepsPerBar !== bar.columns.length)) {
      throw new McpToolError(`${path} needs one column per grid step (1–${MAX_TAB_STEPS_PER_BAR}).`);
    }
    totalColumns += bar.columns.length;
    if (totalColumns > MAX_TAB_COLUMNS) {
      throw new McpToolError(`Tabs support at most ${MAX_TAB_COLUMNS} total steps across all bars.`);
    }
    const beats = boundedInteger(optionalInteger(bar.beats, 'beats') ?? 4, `${path}.beats`, 1, 128);
    const beatType = TAB_BEAT_TYPES.find(unit => unit === (bar.beatType === undefined ? 4 : bar.beatType));
    if (!beatType) throw new McpToolError(`Invalid ${path}.beatType.`);
    const grid = createEmptyBar(offset + i, beats, bar.columns.length, { beatType });
    const barNumber = boundedInteger(optionalInteger(bar.barNumber, 'barNumber') ?? offset + i + 1, 'barNumber', 0);
    const ends = Array<number>(tuning.stringCount).fill(0);
    const columns = bar.columns.map((value, step) =>
      parseColumn(value, `${path}.columns[${step}]`, step, grid, tuning, ends));
    return { ...bar, ...grid, barNumber, columns };
  });
}

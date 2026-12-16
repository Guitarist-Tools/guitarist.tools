import { parseChordSpec } from '../domain/chordSequence';
import { createEmptyBar } from '../domain/tabBars';
import { MAX_TAB_ANNOTATION_LENGTH, TAB_BEAT_TYPES, type TabBar, type TabColumn, type TabNote } from '../domain/tabModel';
import type { GuitarTuningConfig } from '../domain/tuning';
import { assertArgumentKeys, boundedInteger, McpToolError, optionalInteger, objectField } from './arguments';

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
  chordName: text(64), chordSpec: (value: unknown) => !!parseChordSpec(value),
  annotation: text(MAX_TAB_ANNOTATION_LENGTH), lyric: text(256), hairpin: oneOf('cresc', 'decresc'),
};
const noteOptions = {
  tuplet: oneOf(3, 5, 6, 7),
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
  for (const [key, value] of Object.entries(input)) {
    const valid = rules[key];
    if (valid && !valid(value)) throw new McpToolError(`Invalid ${path}.${key}.`);
  }
  return input;
}

function noteAt(raw: unknown, path: string, tuning: GuitarTuningConfig, remaining: number): TabNote {
  const note = fields(raw, path, ['stringIndex', 'fret', 'midiNote', 'durationSteps'], noteOptions);
  const stringIndex = boundedInteger(note.stringIndex, path + '.stringIndex', 0, tuning.stringCount - 1);
  const fret = boundedInteger(note.fret, path + '.fret', 0, 24);
  if (note.durationSteps !== undefined) boundedInteger(note.durationSteps, path + '.durationSteps', 1, remaining);
  return { ...note, stringIndex, fret, midiNote: tuning.midiNotes[stringIndex]! + fret };
}

export function parseTabBars(input: unknown, tuning: GuitarTuningConfig, offset = 0): TabBar[] {
  if (!Array.isArray(input) || !input.length) throw new McpToolError('Supply a nonempty bars array.');
  return input.map((raw, i) => {
    const path = `bars[${i}]`;
    const bar = fields(raw, path, ['index', 'barNumber', 'beats', 'beatType', 'stepsPerBar', 'columns'], barOptions);
    if (!Array.isArray(bar.columns) || !bar.columns.length || bar.columns.length > 4096 ||
        (bar.stepsPerBar !== undefined && bar.stepsPerBar !== bar.columns.length)) {
      throw new McpToolError(`${path} needs one column per grid step (1–4096).`);
    }
    const beats = boundedInteger(optionalInteger(bar.beats, 'beats') ?? 4, path + '.beats', 1, 128);
    const beatType = TAB_BEAT_TYPES.find(unit => unit === (bar.beatType === undefined ? 4 : bar.beatType));
    if (!beatType) throw new McpToolError(`Invalid ${path}.beatType.`);
    const grid = createEmptyBar(offset + i, beats, bar.columns.length, { beatType });
    const barNumber = boundedInteger(optionalInteger(bar.barNumber, 'barNumber') ?? offset + i + 1, 'barNumber', 0);
    const ends = Array<number>(tuning.stringCount).fill(0);
    const columns = bar.columns.map((value, step): TabColumn => {
      const key = path + '.columns[' + step + ']';
      const col = fields(value, key, ['barIndex', 'stepInBar', 'id', 'notes', 'restDurationSteps'], columnOptions);
      const rawNotes = col.notes === undefined ? [] : col.notes;
      if (!Array.isArray(rawNotes) || rawNotes.length > tuning.stringCount) throw new McpToolError(`Invalid ${key}.notes.`);
      const remaining = grid.stepsPerBar - step;
      const notes = rawNotes.map((n, j) => noteAt(n, key + '.notes[' + j + ']', tuning, remaining));
      const rest = optionalInteger(col.restDurationSteps, 'restDurationSteps');
      if (rest !== undefined) {
        boundedInteger(rest, key + '.restDurationSteps', 1, remaining);
        if (notes.length || ends.some(end => end > step)) throw new McpToolError(`Overlapping rest at ${key}.`);
        ends.fill(step + rest);
      }
      for (const note of notes) {
        if (ends[note.stringIndex]! > step) throw new McpToolError(`Overlapping note at ${key}.`);
        ends[note.stringIndex] = step + (note.durationSteps ?? 1);
      }
      return { ...col, ...grid.columns[step]!, notes, isPalmMuted: col.isPalmMuted === true || notes.some(n => n.technique === 'pm') };
    });
    return { ...bar, ...grid, barNumber, columns };
  });
}

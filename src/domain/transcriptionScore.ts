import type { TuneObject } from 'abcjs';
import { formatPitchClassName } from './scaleCatalog';
import type { TabMaterial } from './studyTypes';
import { KEY_SIGNATURES } from './tabGp8Ops';
import type { TabBar, TabNote } from './tabModel';

export interface ScoreEvent {
  bar: number;
  step: number;
  notes: TabNote[];
  units: number;
  tuplet?: string;
}

// ABC's default length is set to the shortest glyph the engraver supports.
const WHOLE = 128;
const VALUES = [1, 2, 4, 8, 16, 32, 64, 128]
  .flatMap(n => [n, n * 1.5, n * 1.75]).filter(Number.isInteger).reverse();

// Saved tabs may reach the reader before validation. A zero-length event
// would keep the engraving loop on the same step indefinitely.
function durationSteps(value = 1) {
  return Number.isInteger(value) && value > 0 ? value : 1;
}

/** Keep simultaneous voices together. Split sustained notes only when the chord changes
 * or a duration needs several tied glyphs. Authored adjacent rests stay distinct. */
export function measureEvents(bar: TabBar): ScoreEvent[] {
  const result: ScoreEvent[] = [];
  const length = WHOLE * (bar.beats ?? 4) / (bar.beatType ?? 4);
  if (!Number.isSafeInteger(bar.stepsPerBar) || bar.stepsPerBar < 1 ||
    !Number.isFinite(length) || length <= 0 || length > WHOLE * 128) return result;
  const unitsPerStep = length / bar.stepsPerBar;
  const group = [1, 3, 5, 7].find(n => Number.isInteger(n * length / bar.stepsPerBar)) ?? 1;
  const normal = group === 3 ? 2 : 4;
  const held = new Map<number, { note: TabNote; until: number }>();
  const changes: number[] = [];
  const columns = new Map(bar.columns.map(col => [col.stepInBar, col]));
  for (const col of bar.columns) {
    if (col.notes.length || col.restDurationSteps) changes.push(col.stepInBar);
  }
  changes.push(bar.stepsPerBar);
  let change = 0;
  let marked: { division: number; first: number; attacks: number } | undefined;
  for (let step = 0; step < bar.stepsPerBar;) {
    while (changes[change]! <= step) change++;
    for (const [string, active] of held) if (active.until <= step) held.delete(string);
    const col = columns.get(step);
    for (const note of col?.notes ?? []) held.set(note.stringIndex, { note, until: step + durationSteps(note.durationSteps) });
    const voices = [...held.values()];
    const byMidi = new Map<number, { note: TabNote; until: number }>();
    for (const voice of voices) {
      const existing = byMidi.get(voice.note.midiNote);
      if (
        !existing ||
        (existing.note.dead && !voice.note.dead) ||
        (Boolean(existing.note.dead) === Boolean(voice.note.dead) && voice.until > existing.until)
      ) {
        byMidi.set(voice.note.midiNote, voice);
      }
    }
    const notes = [...byMidi.values()]
      .map(({ note }) => note)
      .sort((a, b) => a.midiNote - b.midiNote);
    let end = Math.min(changes[change]!, ...voices.map(v => v.until));
    if (col?.restDurationSteps) end = Math.min(end, step + durationSteps(col.restDurationSteps));
    // A complete beat on a triplet grid is still a quarter, not three tied eighths.
    if (step % group !== 0) end = Math.min(end, step + group - step % group);
    else if (end - step >= group) end -= end % group;
    const inTuplet = step % group !== 0 || end % group !== 0;
    const scale = unitsPerStep * (inTuplet ? group / normal : 1);
    const fullRest = !notes.length && step === 0 && end === bar.stepsPerBar;
    let remaining = Math.max(1, Math.round((end - step) * scale));
    const first = result.length;
    let at = step;
    while (remaining > 0) {
      const units = fullRest ? length : VALUES.find(value => value <= remaining)!;
      result.push({ bar: bar.index, step: at, notes, units });
      remaining -= units;
      at += units / scale;
    }
    if (inTuplet && end % group === 0) {
      let start = first;
      while (start > 0 && result[start]!.step > end - group) start--;
      result[start]!.tuplet = `(${group}:${normal}:${result.length - start}`;
    }
    // Editor brackets group attacks without moving them on the TAB grid.
    // Use a 1:1 time multiplier unless the grid already supplies a tuplet.
    if (inTuplet) marked = undefined;
    else if (col?.notes.length) {
      const division = col.notes.find(note => note.tuplet)?.tuplet;
      if (!division || ![3, 5, 6, 7].includes(division)) marked = undefined;
      else {
        // ABCJS accepts a single digit for the glyph count, including intervening rests.
        if (marked?.division !== division || marked.attacks === division || first - marked.first >= 9) {
          marked = { division, first, attacks: 0 };
        }
        marked.attacks++;
        result[marked.first]!.tuplet = `(${division}:${division}:${first - marked.first + 1}`;
      }
    }
    step = end;
  }
  return result;
}

export function pitchWriter(key: typeof KEY_SIGNATURES[number], capo: number) {
  const flats = key.id.includes('b') || key.id === 'F';
  const spell = (midi: number) => formatPitchClassName(midi, flats ? 'flats' : 'sharps');
  const keySigns = new Map(key.pcs.map(pc => [spell(pc)[0], spell(pc).slice(1)]));
  const accidentals = new Map<string, string>();
  return (note: TabNote, chord?: readonly TabNote[]) => {
    // Both clefs sound an octave below the written pitch.
    const midi = note.midiNote + capo + 12;
    const octave = Math.floor(midi / 12) - 1;
    const name = spell(midi);
    // Dead notes are unpitched percussive strokes: keep their staff position
    // without printing accidentals or mutating the bar's accidental memory.
    if (note.dead) {
      const letter = name[0]!;
      const pitch = letter + (octave < 4 ? ','.repeat(4 - octave) : "'".repeat(octave - 4));
      return { letter, octave, accidental: '', abc: '!style=x!' + pitch };
    }
    // A chromatic neighbor and its natural need distinct staff positions.
    // Keep the key's spelling unless the chord would put both heads on one line.
    const collision =
      name.length > 1 && chord?.some(n => !n.dead && n.midiNote === note.midiNote + (flats ? 1 : -1));
    const [letter, sign = ''] = collision ? formatPitchClassName(midi, flats ? 'sharps' : 'flats') : name;
    const pitch = letter + (octave < 4 ? ','.repeat(4 - octave) : "'".repeat(octave - 4));
    const previous = accidentals.get(pitch) ?? keySigns.get(letter) ?? '';
    accidentals.set(pitch, sign);
    const accidental = sign === previous ? '' : sign === '♯' ? '^' : sign === '♭' ? '_' : '=';
    return { letter: letter!, octave, accidental, abc: accidental + pitch };
  };
}

/** Keep full-measure rests undotted through meter changes. ABC chord ties are
 * positional, so match strings explicitly when voices join or leave a chord. */
function shapeScore(tune: TuneObject, events: ScoreEvent[]) {
  const glyphs = tune.lines.flatMap(line => line.staff?.[0]?.voices?.[0]?.filter(v => v.el_type === 'note') ?? []);
  events.forEach((event, i) => {
    const glyph = glyphs[i];
    const next = events[i + 1];
    if (glyph?.rest && event.step === 0 && next?.bar !== event.bar) {
      glyph.duration = event.units / WHOLE;
      Object.assign(glyph.rest, { type: 'whole' });
    }
    event.notes.forEach((note, j) => {
      const k = next?.notes.findIndex(n => n === note ||
        (n.tied && n.midiNote === note.midiNote && n.stringIndex === note.stringIndex));
      if (k === undefined || k < 0) return;
      const from = glyph?.pitches?.[j];
      const to = glyphs[i + 1]?.pitches?.[k];
      if (from && to) {
        from.startTie = {};
        to.endTie = true;
      }
    });
  });
  return tune;
}

/** Generate only musical tokens. Never interpolate imported titles or annotations as ABC. */
export function transcriptionScore({ bars, instrument, capo }: Pick<TabMaterial, 'bars' | 'instrument' | 'capo'>) {
  let key = KEY_SIGNATURES[0]!;
  let meter = '';
  const events: ScoreEvent[] = [];
  let abc = '';
  for (const bar of bars) {
    const beats = bar.beats ?? 4;
    const unit = bar.beatType ?? 4;
    const nextMeter = `${beats}/${unit}`;
    const nextKey = KEY_SIGNATURES.find(k => k.id === bar.keySignature) ?? key;
    if (!abc) {
      const clef = instrument === 'bass' ? 'bass-8' : 'treble-8';
      abc = `X:1\n%%barnumbers 1\nM:${nextMeter}\nL:1/${WHOLE}\nK:${nextKey.id} clef=${clef}\n`;
    } else {
      if (meter !== nextMeter) abc += `[M:${nextMeter}]`;
      if (key !== nextKey) abc += `[K:${nextKey.id}]`;
    }
    key = nextKey;
    meter = nextMeter;
    const pitch = pitchWriter(key, capo);
    const groupSize = unit < 8 || beats <= 3 ? 1 : beats % 3 === 0 ? 3 : 2;
    let group = -1;
    for (const event of measureEvents(bar)) {
      const bucket = Math.min(Math.floor(event.step / bar.stepsPerBar * beats / groupSize),
        Math.floor(beats / groupSize) - 1);
      if (bucket !== group) abc += ' ';
      group = bucket;
      const notes = event.notes.map(note => pitch(note, event.notes).abc);
      if (event.tuplet) abc += event.tuplet;
      if (bar.columns[event.step]?.notes.some(n => n.accent || n.heavyAccent)) abc += '!accent!';
      // ABC has no single 5/8 rest. Use the whole-rest symbol and restore
      // its exact performed duration after parsing.
      const fullRest = !notes.length && event.units === beats * WHOLE / unit;
      abc += (notes.length > 1 ? '[' + notes.join('') + ']' : notes[0] ?? 'z') + (fullRest ? WHOLE : event.units);
      events.push(event);
    }
    abc += '|';
  }
  return { abc: abc + ']', events, afterParsing: (tune: TuneObject) => shapeScore(tune, events) };
}

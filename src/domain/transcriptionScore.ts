import type { TuneObject } from 'abcjs';
import { formatChordMember, formatChordRoot, type ChordSpec } from './chordCatalog';
import { parseChordNameToSpec, writtenChordSpellings } from './chordName';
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
  beamBreakBefore?: boolean;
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

export interface VoiceScoreEvents {
  voice: 1 | 2;
  events: ScoreEvent[];
}

export interface PartitionedBarVoices {
  voice1: TabBar;
  voice2: TabBar;
}

interface NoteInterval {
  step: number;
  end: number;
  note: TabNote;
}

function collectNoteIntervals(bar: TabBar): NoteInterval[] {
  const maxStep = Number.isSafeInteger(bar.stepsPerBar) && bar.stepsPerBar > 0 ? bar.stepsPerBar : 1;
  const intervals: NoteInterval[] = [];
  for (const col of bar.columns) {
    if (col.stepInBar < 0 || col.stepInBar >= maxStep) continue;
    for (const note of col.notes) {
      const end = Math.min(maxStep, col.stepInBar + durationSteps(note.durationSteps));
      intervals.push({ step: col.stepInBar, end, note });
    }
  }
  return intervals;
}

function intervalsOverlapDistinct(a: NoteInterval, b: NoteInterval): boolean {
  return a.step < b.end && b.step < a.end && (a.step !== b.step || a.end !== b.end);
}

function noteOutranks(a: NoteInterval, b: NoteInterval): boolean {
  if (a.note.midiNote !== b.note.midiNote) return a.note.midiNote > b.note.midiNote;
  const durA = a.end - a.step;
  const durB = b.end - b.step;
  if (durA !== durB) return durA < durB;
  return a.note.stringIndex < b.note.stringIndex;
}

function intervalsHaveIndependentVoices(intervals: readonly NoteInterval[]): boolean {
  if (intervals.length === 0) return false;
  if (intervals.some(it => it.note.voice === 1 || it.note.voice === 2)) return true;
  for (let i = 0; i < intervals.length; i++) {
    const a = intervals[i]!;
    for (let j = i + 1; j < intervals.length; j++) {
      if (intervalsOverlapDistinct(a, intervals[j]!)) return true;
    }
  }
  return false;
}

/**
 * Returns true when a measure explicitly assigns voice tags or contains overlapping
 * notes with distinct `(startStep, endStep)` intervals that benefit from 2-voice engraving.
 */
export function hasIndependentVoices(bar: TabBar): boolean {
  if (!Number.isSafeInteger(bar.stepsPerBar) || bar.stepsPerBar < 1) return false;
  return intervalsHaveIndependentVoices(collectNoteIntervals(bar));
}

/**
 * Partitions a polyphonic measure into independent Voice 1 (upper/melody) and
 * Voice 2 (lower/harmony or walking bass) `TabBar` slices.
 * Returns `null` for 1-voice measures so existing single-voice tabs remain unchanged.
 */
export function partitionBarVoices(bar: TabBar): PartitionedBarVoices | null {
  if (!Number.isSafeInteger(bar.stepsPerBar) || bar.stepsPerBar < 1) return null;
  const intervals = collectNoteIntervals(bar);
  if (!intervalsHaveIndependentVoices(intervals)) return null;

  const hasExplicit1 = intervals.some(it => it.note.voice === 1);
  const hasExplicit2 = intervals.some(it => it.note.voice === 2);
  const voiceByNote = new Map<TabNote, 1 | 2>();

  if (hasExplicit2) {
    for (const it of intervals) {
      voiceByNote.set(it.note, it.note.voice === 2 ? 2 : 1);
    }
  } else {
    for (const it of intervals) {
      if (it.note.voice === 1) {
        voiceByNote.set(it.note, 1);
        continue;
      }
      let above = 0;
      let below = 0;
      for (const other of intervals) {
        if (other === it || !intervalsOverlapDistinct(it, other)) continue;
        if (hasExplicit1 && other.note.voice === 1) {
          above++;
        } else if (noteOutranks(other, it)) {
          above++;
        } else {
          below++;
        }
      }
      if (above === 0 && below === 0) {
        voiceByNote.set(it.note, 1);
      } else {
        voiceByNote.set(it.note, above >= below ? 2 : 1);
      }
    }

    // Resolve accidental same-voice overlaps (e.g. a moving line crossing from above to below
    // a held note) by shifting the shorter/later note into the other voice if that voice is clear.
    const candidates = intervals
      .filter(it => it.note.voice === undefined)
      .sort((a, b) => (a.end - a.step) - (b.end - b.step) || b.step - a.step);
    for (const it of candidates) {
      const current = voiceByNote.get(it.note)!;
      const other: 1 | 2 = current === 1 ? 2 : 1;
      const conflictsCurrent = intervals.some(
        o => o !== it && voiceByNote.get(o.note) === current && intervalsOverlapDistinct(it, o),
      );
      if (!conflictsCurrent) continue;
      const conflictsOther = intervals.some(
        o => o !== it && voiceByNote.get(o.note) === other && intervalsOverlapDistinct(it, o),
      );
      if (!conflictsOther) {
        voiceByNote.set(it.note, other);
      }
    }
  }

  let v1Count = 0;
  let v2Count = 0;
  const voice1Cols = bar.columns.map(col => {
    const notes = col.notes.filter(note => voiceByNote.get(note) === 1);
    v1Count += notes.length;
    return { ...col, notes };
  });
  const voice2Cols = bar.columns.map(col => {
    const notes = col.notes.filter(note => voiceByNote.get(note) === 2);
    v2Count += notes.length;
    return { ...col, notes, restDurationSteps: undefined };
  });

  if (v1Count === 0 || v2Count === 0) return null;

  return {
    voice1: { ...bar, columns: voice1Cols },
    voice2: { ...bar, columns: voice2Cols },
  };
}

/**
 * Slices a polyphonic bar's two voices independently so held harmony notes are
 * never fractured by a moving melody (and vice versa). Alignment rests in the
 * secondary voice are suppressed because TAB columns already anchor X positions.
 * Returns `null` for 1-voice measures so callers preserve the exact 1-voice path.
 */
export function measureVoiceEvents(bar: TabBar): VoiceScoreEvents[] | null {
  const partitioned = partitionBarVoices(bar);
  if (!partitioned) return null;
  const v1Events = measureEvents(partitioned.voice1);
  const rawV2 = measureEvents(partitioned.voice2);
  // Remap tuplet spans before dropping suppressed Voice 2 rests, and mark beam
  // breaks so notes separated by a rest are never beamed together.
  const tupletStarts = new Map<ScoreEvent, string>();
  for (let i = 0; i < rawV2.length; i++) {
    const tag = rawV2[i]!.tuplet;
    if (!tag) continue;
    const parts = tag.slice(1).split(':').map(Number);
    const groupNum = parts[0];
    const normalNum = parts[1];
    const spanCount = parts[2];
    if (!groupNum || !normalNum || !spanCount) continue;
    const surviving = rawV2.slice(i, i + spanCount).filter(ev => ev.notes.length > 0);
    if (surviving.length >= 2) {
      tupletStarts.set(surviving[0]!, `(${groupNum}:${normalNum}:${surviving.length}`);
    }
  }
  const v2Events: ScoreEvent[] = [];
  let sawRest = false;
  for (const event of rawV2) {
    if (event.notes.length === 0) {
      sawRest = true;
      continue;
    }
    const remappedTuplet = tupletStarts.get(event);
    const nextEvent: ScoreEvent = {
      bar: event.bar,
      step: event.step,
      notes: event.notes,
      units: event.units,
      ...(remappedTuplet ? { tuplet: remappedTuplet } : {}),
      ...(sawRest && v2Events.length > 0 ? { beamBreakBefore: true } : {}),
    };
    v2Events.push(nextEvent);
    sawRest = false;
  }
  if (v1Events.length === 0 || v2Events.length === 0) return null;
  return [
    { voice: 1, events: v1Events },
    { voice: 2, events: v2Events },
  ];
}

/** Spell at the attack so a held note keeps its staff position across a change of harmony. */
function chordNoteNames(
  bar: TabBar,
  capo: number,
  prevTiedSpellings?: ReadonlyMap<number, string>,
) {
  const names = new Map<TabNote, string>();
  let harmony: ChordSpec | null = null;
  let root = '';
  let lowerRoot: string | undefined;
  let bass: string | undefined;
  for (const col of bar.columns) {
    if (col.chordSpec || col.chordName) {
      harmony = col.chordSpec ?? parseChordNameToSpec(col.chordName!);
      if (harmony) {
        const sp = writtenChordSpellings(col.chordName ?? '', harmony);
        root = sp.root ?? formatChordRoot(harmony.rootPc);
        lowerRoot = sp.lowerRoot;
        bass = sp.bass;
      }
    }
    const isStepZero = col.stepInBar === 0;
    for (const note of col.notes) {
      if (note.dead) continue;
      if (isStepZero && note.tied && prevTiedSpellings?.has(note.midiNote)) {
        names.set(note, prevTiedSpellings.get(note.midiNote)!);
        continue;
      }
      if (!harmony) continue;
      const midi = note.midiNote + capo;
      const member = formatChordMember(midi, harmony, root, lowerRoot, bass);
      if (member) names.set(note, member);
      else {
        // Anticipations and passing notes follow an explicit flat or sharp root, lower root, or bass.
        const signedRef =
          root.length > 1
            ? root
            : lowerRoot && lowerRoot.length > 1
              ? lowerRoot
              : bass && bass.length > 1
                ? bass
                : '';
        if (signedRef) {
          names.set(note, formatPitchClassName(midi, signedRef[1] === '♭' ? 'flats' : 'sharps'));
        }
      }
    }
  }
  return names;
}

export function pitchWriter(
  key: typeof KEY_SIGNATURES[number],
  capo: number,
  bar: TabBar,
  prevTiedSpellings?: ReadonlyMap<number, string>,
) {
  const flats = key.id.includes('b') || key.id === 'F';
  const spell = (midi: number) => formatPitchClassName(midi, flats ? 'flats' : 'sharps');
  const keySigns = new Map(key.pcs.map(pc => [spell(pc)[0], spell(pc).slice(1)]));
  const accidentals = new Map<string, string>();
  const names = chordNoteNames(bar, capo, prevTiedSpellings);
  return (note: TabNote, chord?: readonly TabNote[]) => {
    // Both clefs sound an octave below the written pitch.
    const midi = note.midiNote + capo + 12;
    const name = names.get(note) ?? spell(midi);
    // Keep a natural and its altered neighbor on separate lines. For a split
    // ninth (D♭ and D♯), respell the lower note so the melody keeps its name.
    const flat = name[1] === '♭';
    const collision = !note.dead && name.length > 1 && chord?.some(other => {
      if (other.dead || other.midiNote === note.midiNote) return false;
      const distance = other.midiNote - note.midiNote;
      if (distance !== (flat ? 1 : -1) && !(flat && distance === 2)) return false;
      const neighbor = names.get(other) ?? spell(other.midiNote + capo);
      return neighbor[0] === name[0];
    });
    const [letter, sign = ''] = collision ? formatPitchClassName(midi, flat ? 'sharps' : 'flats') : name;
    // B♯ and C♭ use the written octave of their natural letter.
    const natural = midi - (sign === '♯' ? 1 : sign === '♭' ? -1 : 0);
    const octave = Math.floor(natural / 12) - 1;
    const pitch = letter + (octave < 4 ? ','.repeat(4 - octave) : "'".repeat(octave - 4));
    // Dead notes are unpitched percussive strokes: keep their staff position
    // without printing accidentals or mutating the bar's accidental memory.
    if (note.dead) {
      return { letter: letter!, octave, accidental: '', abc: '!style=x!' + pitch, name: letter! };
    }
    const previous = accidentals.get(pitch) ?? keySigns.get(letter) ?? '';
    accidentals.set(pitch, sign);
    const accidental = sign === previous ? '' : sign === '♯' ? '^' : sign === '♭' ? '_' : '=';
    return { letter: letter!, octave, accidental, abc: accidental + pitch, name: letter! + sign };
  };
}

/** Capture written pitch-class names of a bar's final sounding notes for cross-barline tied continuations. */
export function finalBarSoundingSpellings(
  bar: TabBar,
  key: typeof KEY_SIGNATURES[number],
  capo: number,
): ReadonlyMap<number, string> | undefined {
  const voiceStreams = measureVoiceEvents(bar);
  const lastNotes = new Set<TabNote>();
  const chronological: { step: number; voice: number; event: ScoreEvent }[] = [];
  if (voiceStreams) {
    for (const stream of voiceStreams) {
      const last = stream.events.at(-1);
      if (last) {
        for (const n of last.notes) {
          if (!n.dead) lastNotes.add(n);
        }
      }
      for (const event of stream.events) {
        chronological.push({ step: event.step, voice: stream.voice, event });
      }
    }
    chronological.sort((a, b) => a.step - b.step || a.voice - b.voice);
  } else {
    const events = measureEvents(bar);
    const last = events.at(-1);
    if (!last || last.notes.length === 0) return undefined;
    for (const n of last.notes) {
      if (!n.dead) lastNotes.add(n);
    }
    for (const event of events) {
      chronological.push({ step: event.step, voice: 0, event });
    }
  }
  if (lastNotes.size === 0) return undefined;

  const barKey = KEY_SIGNATURES.find(k => k.id === bar.keySignature) ?? key;
  const pw = pitchWriter(barKey, capo, bar);
  const notesByStep = new Map<number, TabNote[]>();
  for (const entry of chronological) {
    if (entry.event.notes.length === 0) continue;
    const list = notesByStep.get(entry.event.step);
    if (list) list.push(...entry.event.notes);
    else notesByStep.set(entry.event.step, [...entry.event.notes]);
  }
  const spellings = new Map<number, string>();
  for (const entry of chronological) {
    const chordContext = notesByStep.get(entry.event.step) ?? entry.event.notes;
    for (const note of entry.event.notes) {
      const written = pw(note, chordContext);
      if (lastNotes.has(note)) spellings.set(note.midiNote, written.name);
    }
  }
  return spellings.size > 0 ? spellings : undefined;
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
  let prevTiedSpellings: ReadonlyMap<number, string> | undefined;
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
    const pitch = pitchWriter(key, capo, bar, prevTiedSpellings);
    const groupSize = unit < 8 || beats <= 3 ? 1 : beats % 3 === 0 ? 3 : 2;
    let group = -1;
    const barEvents = measureEvents(bar);
    const lastEvent = barEvents.at(-1);
    const nextTiedSpellings = new Map<number, string>();
    for (const event of barEvents) {
      const bucket = Math.min(Math.floor(event.step / bar.stepsPerBar * beats / groupSize),
        Math.floor(beats / groupSize) - 1);
      if (bucket !== group) abc += ' ';
      group = bucket;
      const notes = event.notes.map(note => {
        const written = pitch(note, event.notes);
        if (event === lastEvent && !note.dead) nextTiedSpellings.set(note.midiNote, written.name);
        return written.abc;
      });
      if (event.tuplet) abc += event.tuplet;
      if (bar.columns[event.step]?.notes.some(n => n.accent || n.heavyAccent)) abc += '!accent!';
      // ABC has no single 5/8 rest. Use the whole-rest symbol and restore
      // its exact performed duration after parsing.
      const fullRest = !notes.length && event.units === beats * WHOLE / unit;
      abc += (notes.length > 1 ? '[' + notes.join('') + ']' : notes[0] ?? 'z') + (fullRest ? WHOLE : event.units);
      events.push(event);
    }
    prevTiedSpellings = nextTiedSpellings.size > 0 ? nextTiedSpellings : undefined;
    abc += '|';
  }
  return { abc: abc + ']', events, afterParsing: (tune: TuneObject) => shapeScore(tune, events) };
}

import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setFretAtCursor, toggleTieAtCursor, updateMeasureMeta } from './tabBuilder';
import { toggleDoubleDottedNotes } from './tabGp8Ops';
import {
  advanceCursorSteps,
  buildPlaybackBarOrder,
  copyStepsToClipboard,
  cycleBarVolta,
  findBestTabPositionForMidi,
  pasteClipboardAtCursor,
  setBendStyleAtCursor,
  shiftNoteStringKeepPitch,
  toggleAccent,
  toggleBarRepeat,
  toggleDeadNoteAtCursor,
  toggleDottedNotes,
  toggleGhostNote,
  toggleHarmonic,
  toggleLetRing,
  toggleTripletNotes,
  transposeNotes,
} from './tabAuthoringOps';

describe('tabAuthoringOps (Guitar Pro authoring parity)', () => {
  it('adds a bass note to the half-note accompaniment under a dotted melody', () => {
    const cursor = { barIndex: 0, stepInBar: 0, stringIndex: 0 };
    let bars = setFretAtCursor(createBlankTabDocument().bars, cursor, 4, '1/4');
    bars = toggleDottedNotes(bars, cursor, null);
    bars = setFretAtCursor(bars, { ...cursor, stringIndex: 1 }, 4, '1/2');
    bars = setFretAtCursor(bars, { ...cursor, stringIndex: 2 }, 4, '1/2');

    bars[0]!.columns[0]!.notes[2]!.voice = 2;
    const bass = { ...cursor, stringIndex: 3 };
    bars = setFretAtCursor(bars, bass, 2, { fallback: '1/8' });
    expect(bars[0]!.columns[0]!.notes.map(n => n.durationSteps)).toEqual([6, 8, 8, 8]);
    expect(bars[0]!.columns[0]!.notes[3]!.dotted).toBeUndefined();
    expect(bars[0]!.columns[0]!.notes[3]!.voice).toBe(2);

    bars = setFretAtCursor(bars, cursor, 5, { fallback: '1/8' });
    expect(bars[0]!.columns[0]!.notes[0]).toMatchObject({ fret: 5, durationSteps: 6, dotted: true });
    bars = setFretAtCursor(bars, { ...bass, stepInBar: 8 }, 3, { fallback: '1/8' });
    expect(bars[0]!.columns[8]!.notes[0]!.durationSteps).toBe(2);
  });

  it('inherits exact rhythm without copying ties or articulation onto new strings', () => {
    const cursor = { barIndex: 0, stepInBar: 0, stringIndex: 0 };
    let bars = setFretAtCursor(createBlankTabDocument().bars, cursor, 7, '1/4');
    bars = toggleDoubleDottedNotes(bars, cursor, null);
    bars = toggleTripletNotes(bars, cursor, null);
    bars = toggleTieAtCursor(bars, cursor);
    bars = toggleAccent(bars, cursor, null);
    bars = setFretAtCursor(bars, { ...cursor, stringIndex: 1 }, 5);
    bars = toggleDeadNoteAtCursor(bars, { ...cursor, stringIndex: 2 }, '1/8');
    for (const note of bars[0]!.columns[0]!.notes.slice(1)) {
      expect(note).toMatchObject({ durationSteps: 7, doubleDotted: true, tuplet: 3 });
      expect(note.tied).toBeUndefined();
      expect(note.accent).toBeUndefined();
    }
  });

  it('toggles dotted notes, triplets, dead notes, harmonics, bend styles, and bar repeats', () => {
    const doc = createBlankTabDocument('GP Ops', null, 120);
    const cur = { barIndex: 0, stepInBar: 0, stringIndex: 2 };
    let bars = setFretAtCursor(doc.bars, cur, 12, '1/8'); // 2 steps on 16-step bar

    // Dotted 8th -> 3 steps
    bars = toggleDottedNotes(bars, cur, null);
    expect(bars[0]!.columns[0]!.notes[0]!.dotted).toBe(true);
    expect(bars[0]!.columns[0]!.notes[0]!.durationSteps).toBe(3);

    // Triplet toggle
    bars = toggleTripletNotes(bars, cur, null);
    expect(bars[0]!.columns[0]!.notes[0]!.tuplet).toBe(3);

    // Natural harmonic & bend-release style
    bars = toggleHarmonic(bars, cur, null, 'natural');
    expect(bars[0]!.columns[0]!.notes[0]!.harmonic).toBe('natural');
    bars = setBendStyleAtCursor(bars, cur, 'bend-release');
    expect(bars[0]!.columns[0]!.notes[0]!.bendStyle).toBe('bend-release');

    // Dead note on empty step
    const deadCur = { barIndex: 0, stepInBar: 4, stringIndex: 5 };
    bars = toggleDeadNoteAtCursor(bars, deadCur, '1/16');
    expect(bars[0]!.columns[4]!.notes[0]!.dead).toBe(true);

    // Repeat start & end count cycle (2 -> 4 -> off)
    bars = toggleBarRepeat(bars, 0, 'start');
    bars = toggleBarRepeat(bars, 1, 'end');
    expect(bars[0]!.repeatStart).toBe(true);
    expect(bars[1]!.repeatEnd).toBe(2);
    bars = toggleBarRepeat(bars, 1, 'end');
    expect(bars[1]!.repeatEnd).toBe(4);
  });

  it('copies & pastes sequential note ranges, transposes, and shifts strings preserving exact MIDI pitch', () => {
    const doc = createBlankTabDocument('Riff Copy', null, 140);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 7, '1/8'); // A-7 = E3 (52)
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 4 }, 9, '1/8');

    const clip = copyStepsToClipboard(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, {
      startBar: 0,
      startStep: 0,
      endBar: 0,
      endStep: 3,
    });
    expect(clip?.steps).toHaveLength(2);

    bars = pasteClipboardAtCursor(bars, { barIndex: 0, stepInBar: 8, stringIndex: 4 }, clip!);
    expect(bars[0]!.columns[8]!.notes[0]!.fret).toBe(7);
    expect(bars[0]!.columns[10]!.notes[0]!.fret).toBe(9);

    // Transpose pasted motif +2 semitones
    bars = transposeNotes(
      bars,
      { barIndex: 0, stepInBar: 8, stringIndex: 4 },
      { startBar: 0, startStep: 8, endBar: 0, endStep: 10 },
      2,
    );
    expect(bars[0]!.columns[8]!.notes[0]!.fret).toBe(9);
    expect(bars[0]!.columns[10]!.notes[0]!.fret).toBe(11);

    // Shift A-7 (MIDI 52) up one string to D string -> D-2 (MIDI 52)
    const shifted = shiftNoteStringKeepPitch(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, -1);
    expect(shifted.moved).toBe(true);
    expect(shifted.cursor.stringIndex).toBe(3);
    expect(shifted.bars[0]!.columns[0]!.notes[0]!.fret).toBe(2);
    expect(shifted.bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(52);
  });

  it('advances cursor across bar boundaries and maps detected guitar MIDI to ergonomic fret positions', () => {
    const doc = createBlankTabDocument('Nav', null, 120);
    const next = advanceCursorSteps(doc.bars, { barIndex: 0, stepInBar: 14, stringIndex: 2 }, 4);
    expect(next).toEqual({ barIndex: 1, stepInBar: 2, stringIndex: 2 });

    // MIDI 64 (E4) near B string (index 1, open 59) -> fret 5 on B or fret 0 on high e
    const pos = findBestTabPositionForMidi(64, 1);
    expect(pos).toEqual({ stringIndex: 1, fret: 5 });
  });

  it('toggles ghost notes, let ring, accents, voltas, and compound time signatures', () => {
    const doc = createBlankTabDocument('GP Extended', null, 120);
    const cur = { barIndex: 0, stepInBar: 0, stringIndex: 3 };
    let bars = setFretAtCursor(doc.bars, cur, 5, '1/8');

    // Ghost note
    bars = toggleGhostNote(bars, cur, null);
    expect(bars[0]!.columns[0]!.notes[0]!.ghost).toBe(true);
    bars = toggleGhostNote(bars, cur, null);
    expect(bars[0]!.columns[0]!.notes[0]!.ghost).toBeUndefined();

    // Let ring & accent
    bars = toggleLetRing(bars, cur, null);
    expect(bars[0]!.columns[0]!.notes[0]!.letRing).toBe(true);
    bars = toggleAccent(bars, cur, null);
    expect(bars[0]!.columns[0]!.notes[0]!.accent).toBe(true);

    // Volta cycle: undefined -> 1 -> 2 -> undefined
    bars = cycleBarVolta(bars, 2);
    expect(bars[2]!.volta).toBe(1);
    bars = cycleBarVolta(bars, 2);
    expect(bars[2]!.volta).toBe(2);
    bars = cycleBarVolta(bars, 2);
    expect(bars[2]!.volta).toBeUndefined();

    // Compound time signatures (6/8 -> 12 16th steps, 12/8 -> 24 16th steps)
    bars = updateMeasureMeta(bars, 0, { beats: 6, beatType: 8 });
    expect(bars[0]!.beats).toBe(6);
    expect(bars[0]!.beatType).toBe(8);
    expect(bars[0]!.columns).toHaveLength(12);

    bars = updateMeasureMeta(bars, 1, { beats: 12, beatType: 8 });
    expect(bars[1]!.beats).toBe(12);
    expect(bars[1]!.beatType).toBe(8);
    expect(bars[1]!.columns).toHaveLength(24);
  });

  it('expands playback bar order for repeats and 1st/2nd ending voltas', () => {
    const doc = createBlankTabDocument('Repeats', null, 120);
    // Simple repeat on bars 1..2 (2x): 0, 1, 2, 1, 2, 3
    let simpleBars = toggleBarRepeat(doc.bars, 1, 'start');
    simpleBars = toggleBarRepeat(simpleBars, 2, 'end');
    expect(buildPlaybackBarOrder(simpleBars)).toEqual([0, 1, 2, 1, 2, 3]);

    // 1st/2nd ending volta: bar 1 = |:, bar 2 = 1. :| (2x), bar 3 = 2.
    // Expected playback: 0 -> 1 -> 2 (pass 1) -> 1 -> 3 (pass 2, skips 1st ending)
    let voltaBars = toggleBarRepeat(doc.bars, 1, 'start');
    voltaBars = toggleBarRepeat(voltaBars, 2, 'end');
    voltaBars = cycleBarVolta(voltaBars, 2); // volta 1
    voltaBars = cycleBarVolta(voltaBars, 3); // volta 1
    voltaBars = cycleBarVolta(voltaBars, 3); // volta 2
    expect(buildPlaybackBarOrder(voltaBars)).toEqual([0, 1, 2, 1, 3]);

    // Subsequent repeatEnd without a new repeatStart must anchor at the 2nd ending, not the old block
    const extended = [
      ...voltaBars,
      { ...voltaBars[3]!, index: 4, barNumber: 5, volta: undefined, repeatEnd: 2 },
    ];
    expect(buildPlaybackBarOrder(extended)).toEqual([0, 1, 2, 1, 3, 4, 3, 4]);
  });
});

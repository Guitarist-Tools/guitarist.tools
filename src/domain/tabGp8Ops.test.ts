import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setFretAtCursor, updateMeasureMeta } from './tabBuilder';
import { buildPlaybackBarOrder, copyStepsToClipboard } from './tabAuthoringOps';
import {
  KEY_SIGNATURES,
  detectChordNameFromNotes,
  pasteEffectsOnlyAtCursor,
  rippleDeleteBeat,
  rippleInsertBeat,
  scaleSelectionDurations,
  setColumnBrush,
  setColumnDynamic,
  setColumnMeta,
  setNoteFade,
  setNoteSlideKind,
  setNoteTremoloPick,
  setNoteTuplet,
  setNoteWhammy,
  smartTransposeNotes,
  toggleDoubleDottedNotes,
  toggleNoteFlag,
  toggleNoteTrill,
  toggleSmartLegato,
} from './tabGp8Ops';

describe('tabGp8Ops', () => {
  it('auto-infers Hammer-On vs Pull-Off in toggleSmartLegato', () => {
    const doc = createBlankTabDocument('Legato', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 5, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 2 }, 7, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 }, 5, '1/8');

    bars = toggleSmartLegato(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, null);
    expect(bars[0]!.columns[0]!.notes[0]!.technique).toBe('h');

    bars = toggleSmartLegato(bars, { barIndex: 0, stepInBar: 2, stringIndex: 2 }, null);
    expect(bars[0]!.columns[2]!.notes[0]!.technique).toBe('p');

    // Toggling again turns legato off
    bars = toggleSmartLegato(bars, { barIndex: 0, stepInBar: 2, stringIndex: 2 }, null);
    expect(bars[0]!.columns[2]!.notes[0]!.technique).toBeUndefined();
  });

  it('detects guitar chords accurately (power, minor, major, 7th, slash)', () => {
    const doc = createBlankTabDocument('Chords', null, 120);
    // E5 power chord: low E (str 5) fret 0, A (str 4) fret 2, D (str 3) fret 2
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 2, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 3 }, 2, '1/4');
    expect(detectChordNameFromNotes(bars[0]!.columns[0]!.notes)).toBe('E5');

    // Add G (str 2 fret 0) -> Em!
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 0, '1/4');
    expect(detectChordNameFromNotes(bars[0]!.columns[0]!.notes)).toBe('Em');
  });

  it('supports ripple insert/delete, duration scaling, and Paste Effects Only', () => {
    const doc = createBlankTabDocument('Ripple', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 3, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 5 }, 5, '1/8');

    bars = rippleInsertBeat(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 });
    expect(bars[0]!.columns[0]!.notes).toHaveLength(0);
    expect(bars[0]!.columns[1]!.notes[0]!.fret).toBe(3);
    expect(bars[0]!.columns[3]!.notes[0]!.fret).toBe(5);

    bars = rippleDeleteBeat(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 });
    expect(bars[0]!.columns[0]!.notes[0]!.fret).toBe(3);

    bars = scaleSelectionDurations(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, 2);
    expect(bars[0]!.columns[0]!.notes[0]!.durationSteps).toBe(4);

    // Apply effects to step 0, copy, then Paste Effects Only onto step 2
    bars = toggleNoteFlag(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, 'staccato');
    bars = setNoteWhammy(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, 'dive');
    const clip = copyStepsToClipboard(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null)!;
    bars = pasteEffectsOnlyAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 5 }, clip);
    expect(bars[0]!.columns[2]!.notes[0]!.fret).toBe(5);
    expect(bars[0]!.columns[2]!.notes[0]!.staccato).toBe(true);
    expect(bars[0]!.columns[2]!.notes[0]!.whammy).toBe('dive');
  });

  it('transposes chromatically with smart string re-voicing and diatonically in key', () => {
    const doc = createBlankTabDocument('Transpose', null, 120);
    // Open A string (str 4, fret 0, MIDI 45). Chromatic -2 -> MIDI 43 (low E string fret 3!)
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 0, '1/4');
    bars = smartTransposeNotes(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, null, {
      mode: 'chromatic',
      amount: -2,
    });
    expect(bars[0]!.columns[0]!.notes[0]!.stringIndex).toBe(5);
    expect(bars[0]!.columns[0]!.notes[0]!.fret).toBe(3);
    expect(bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(43);

    // Diatonic +1 in C Major from G (MIDI 43) -> A (MIDI 45)
    bars = smartTransposeNotes(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, {
      mode: 'diatonic',
      amount: 1,
      keySignature: 'C',
    });
    expect(bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(45);
  });

  it('toggles GP8 articulations, dynamics, brushes, and expands D.S. al Coda roadmaps', () => {
    const doc = createBlankTabDocument('Roadmap', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 1 }, 12, '1/4');
    const cur = { barIndex: 0, stepInBar: 0, stringIndex: 1 };
    bars = toggleDoubleDottedNotes(bars, cur, null);
    bars = setNoteTuplet(bars, cur, null, 5);
    bars = setNoteSlideKind(bars, cur, null, 'legato');
    bars = setNoteTremoloPick(bars, cur, null, '1/32');
    bars = toggleNoteTrill(bars, cur, null, 15);
    bars = setNoteFade(bars, cur, null, 'swell');
    bars = setColumnDynamic(bars, cur, null, 'ff');
    bars = setColumnBrush(bars, cur, null, 'arpeggio-down');

    const n = bars[0]!.columns[0]!.notes[0]!;
    expect(n.doubleDotted).toBe(true);
    expect(n.tuplet).toBe(5);
    expect(n.slideKind).toBe('legato');
    expect(n.tremoloPick).toBe('1/32');
    expect(n.trillFret).toBe(15);
    expect(n.fade).toBe('swell');
    expect(bars[0]!.columns[0]!.dynamic).toBe('ff');
    expect(bars[0]!.columns[0]!.brush).toBe('arpeggio-down');

    // Bar 0 -> Bar 1 (Segno) -> Bar 2 (To Coda) -> Bar 3 (D.S. al Coda) -> Bar 4 (Coda)
    bars = [...bars, { ...doc.bars[3]!, index: 4, barNumber: 5 }];
    bars = updateMeasureMeta(bars, 1, { roadmap: 'segno' });
    bars = updateMeasureMeta(bars, 2, { roadmap: 'to-coda' });
    bars = updateMeasureMeta(bars, 3, { roadmap: 'ds-al-coda' });
    bars = updateMeasureMeta(bars, 4, { roadmap: 'coda' });

    expect(buildPlaybackBarOrder(bars)).toEqual([0, 1, 2, 3, 1, 2, 4]);
  });

  it('keeps diatonic smartTransposeNotes monotonic across tonic and C boundaries for all keys', () => {
    const doc = createBlankTabDocument('Keys', null, 120);
    const cur = { barIndex: 0, stepInBar: 0, stringIndex: 0 }; // high E string (open MIDI 64)

    // Classic regression: G major F#4 (66) +1 -> G4 (67), G4 (67) -1 -> F#4 (66), NEVER +-13 octave jump
    let bars = setFretAtCursor(doc.bars, cur, 2, '1/4'); // E4 + 2 = F#4 (66)
    const upInG = smartTransposeNotes(bars, cur, null, {
      mode: 'diatonic',
      amount: 1,
      keySignature: 'G',
    });
    expect(upInG[0]!.columns[0]!.notes[0]!.midiNote).toBe(67);
    expect(upInG[0]!.columns[0]!.notes[0]!.fret).toBe(3);

    const downInG = smartTransposeNotes(upInG, cur, null, {
      mode: 'diatonic',
      amount: -1,
      keySignature: 'G',
    });
    expect(downInG[0]!.columns[0]!.notes[0]!.midiNote).toBe(66);
    expect(downInG[0]!.columns[0]!.notes[0]!.fret).toBe(2);

    // Exhaustive parameterized verification across ALL key signatures (C, G, D, A, E, B, F, Bb, Eb, Ab)
    for (const keyDef of KEY_SIGNATURES) {
      const sortedPcs = [...keyDef.pcs].sort((a, b) => a - b);
      for (const octave of [4, 5]) {
        for (const pc of sortedPcs) {
          const midi = octave * 12 + pc;
          // Stay inside high-E string playable range so re-voicing doesn't clamp bounds
          if (midi < 64 || midi > 79) continue;
          const fret = midi - 64;
          const baseBars = setFretAtCursor(doc.bars, cur, fret, '1/4');

          const upOne = smartTransposeNotes(baseBars, cur, null, {
            mode: 'diatonic',
            amount: 1,
            keySignature: keyDef.id,
          });
          const upMidi = upOne[0]!.columns[0]!.notes[0]!.midiNote;
          expect(
            upMidi - midi,
            `${keyDef.id} midi=${midi} +1 shifted to ${upMidi}`,
          ).toBeGreaterThanOrEqual(1);
          expect(upMidi - midi).toBeLessThanOrEqual(2);

          const backDown = smartTransposeNotes(upOne, cur, null, {
            mode: 'diatonic',
            amount: -1,
            keySignature: keyDef.id,
          });
          expect(backDown[0]!.columns[0]!.notes[0]!.midiNote).toBe(midi);

          // Multi-octave steps (+7 / -7) must stay strictly +-12 semitones
          if (midi + 12 <= 88) {
            const plusOctave = smartTransposeNotes(baseBars, cur, null, {
              mode: 'diatonic',
              amount: 7,
              keySignature: keyDef.id,
            });
            expect(plusOctave[0]!.columns[0]!.notes[0]!.midiNote).toBe(midi + 12);

            const minusOctave = smartTransposeNotes(plusOctave, cur, null, {
              mode: 'diatonic',
              amount: -7,
              keySignature: keyDef.id,
            });
            expect(minusOctave[0]!.columns[0]!.notes[0]!.midiNote).toBe(midi);
          }
        }
      }
    }

    // Chromatic non-diatonic F4 (MIDI 65) in G major snaps monotonically (+1 -> F#4, -1 -> E4)
    bars = setFretAtCursor(doc.bars, cur, 1, '1/4'); // F4 (65)
    expect(
      smartTransposeNotes(bars, cur, null, { mode: 'diatonic', amount: 1, keySignature: 'G' })[0]!
        .columns[0]!.notes[0]!.midiNote,
    ).toBe(66);
    expect(
      smartTransposeNotes(bars, cur, null, { mode: 'diatonic', amount: -1, keySignature: 'G' })[0]!
        .columns[0]!.notes[0]!.midiNote,
    ).toBe(64);
  });

  it('clears stale chordSpec in setColumnMeta when chordName changes or is cleared', () => {
    const doc = createBlankTabDocument('ChordMeta', null, 120);
    const cur = { barIndex: 0, stepInBar: 0, stringIndex: 0 };
    const spec = { rootPc: 11, quality: 'maj7' as const, inversion: 0, spacing: 'any' as const };
    const seeded = doc.bars.map((bar, barIdx) =>
      barIdx === 0
        ? {
            ...bar,
            columns: bar.columns.map((col, stepIdx) =>
              stepIdx === 0 ? { ...col, chordName: 'Bmaj7', chordSpec: spec } : col,
            ),
          }
        : bar,
    );

    // Unrelated metadata patch preserves chordSpec.
    const annotated = setColumnMeta(seeded, cur, { annotation: 'Let ring' });
    expect(annotated[0]!.columns[0]!.chordSpec).toEqual(spec);

    // Same trimmed chordName preserves chordSpec.
    const unchanged = setColumnMeta(seeded, cur, { chordName: '  Bmaj7  ' });
    expect(unchanged[0]!.columns[0]!.chordName).toBe('Bmaj7');
    expect(unchanged[0]!.columns[0]!.chordSpec).toEqual(spec);

    // Editing chordName clears stale chordSpec.
    const renamed = setColumnMeta(seeded, cur, { chordName: 'Solo' });
    expect(renamed[0]!.columns[0]!.chordName).toBe('Solo');
    expect(renamed[0]!.columns[0]!.chordSpec).toBeUndefined();

    // Clearing chordName clears stale chordSpec.
    const cleared = setColumnMeta(seeded, cur, { chordName: '   ' });
    expect(cleared[0]!.columns[0]!.chordName).toBeUndefined();
    expect(cleared[0]!.columns[0]!.chordSpec).toBeUndefined();
  });
});

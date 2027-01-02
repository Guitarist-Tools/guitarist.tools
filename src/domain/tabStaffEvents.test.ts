import { describe, expect, it } from 'vitest';
import { createEmptyBar } from './tabBuilder';
import { computeBarColumnGeometry, packBarsIntoFixedSystems } from './tabSheetLayout';
import { estimateSystemRowHeightPx } from './tabSheetVirtualization';
import { barStaffLeadPaddingPx, STAFF_STEP, type TabStaffOptions } from './tabStaffLayout';
import { barHasIncomingStaffTie, computeTupletLabelY, tabStaffEvents } from './tabStaffEvents';
import type { TabBar } from './tabModel';

const both: TabStaffOptions = { instrument: 'guitar', scoreView: 'both', capo: 0 };
function score(bars: TabBar[], options = both, width = 1140, zoom = 1) {
  return packBarsIntoFixedSystems(bars, width, zoom, undefined, options);
}

describe('staff rows aligned to TAB', () => {
  it('advances past invalid saved durations without changing the score', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.notes.push({ stringIndex: 1, fret: 0, midiNote: 59, durationSteps: 0 });
    bar.columns[1]!.restDurationSteps = -1;
    const staff = score([bar])[0]!.staff!;
    const grid = computeBarColumnGeometry(bar.columns, 200);
    expect(tabStaffEvents(bar, staff, grid).map(e => e.step)).toEqual([0, 1, 2]);
    expect(bar.columns[0]!.notes[0]!.durationSteps).toBe(0);
    expect(tabStaffEvents({ ...bar, beats: 0 }, staff, grid)).toEqual([]);
  });

  it('cancels key accidentals for the actual voicing regardless of string order', () => {
    const bar = { ...createEmptyBar(0, 4, 8), keySignature: 'F' };
    bar.columns[0]!.chordName = 'G7';
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 10, midiNote: 74, durationSteps: 8 },
      { stringIndex: 4, fret: 10, midiNote: 55, durationSteps: 8 },
      { stringIndex: 2, fret: 4, midiNote: 59, durationSteps: 8 },
    ];
    const staff = score([bar], both, 600, 1.5)[0]!.staff!;
    const grid = computeBarColumnGeometry(bar.columns, 300);
    const events = tabStaffEvents(bar, staff, grid);
    expect(events).toHaveLength(1);
    expect(events[0]!.x * staff.zoom).toBeCloseTo(grid.centers[0]!);
    expect(events[0]!.heads.map(h => [h.y / STAFF_STEP, h.accidental])).toEqual([[2, ''], [0, '='], [-9, '']]);
    expect(events[0]!.base).toBe(128);
  });

  it('spells the same frets differently as the chord changes, without altering the TAB', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.chordName = 'E♭M9';
    bar.columns[2]!.chordSpec = { rootPc: 11, quality: 'maj7', spacing: 'any', inversion: 0 };
    for (const step of [0, 2]) {
      bar.columns[step]!.notes = [
        { stringIndex: 3, fret: 1, midiNote: 51, durationSteps: 2 },
        { stringIndex: 2, fret: 3, midiNote: 58, durationSteps: 2 },
      ];
    }
    const before = structuredClone(bar);
    const events = tabStaffEvents(bar, score([bar])[0]!.staff!);
    expect(events.map(event => event.heads.map(h => [h.y / STAFF_STEP, h.accidental]))).toEqual([
      [[4, '_'], [0, '_']],
      [[5, '^'], [1, '^']],
    ]);
    expect(bar).toEqual(before);
  });

  it('uses the current harmony in both voices and on a tied anticipation', () => {
    const bar = createEmptyBar(0, 4, 8);
    const next = createEmptyBar(1, 4, 8);
    bar.columns[0]!.chordName = 'Bb7';
    bar.columns[0]!.notes = [
      { stringIndex: 4, fret: 1, midiNote: 46, durationSteps: 8, voice: 2 },
      { stringIndex: 2, fret: 1, midiNote: 56, durationSteps: 7, voice: 1 },
    ];
    const anticipation = { stringIndex: 1, fret: 4, midiNote: 63, durationSteps: 1 };
    bar.columns[7]!.notes = [anticipation];
    next.columns[0]!.chordName = 'Ebmaj7';
    next.columns[0]!.notes = [{ ...anticipation, durationSteps: 8, tied: true }];
    const staff = score([bar, next])[0]!.staff!;
    const events = tabStaffEvents(bar, staff);
    const target = tabStaffEvents(next, staff)[0]!.heads[0]!;
    expect(events.flatMap(e => e.heads.map(h => h.accidental))).toEqual(['_', '_', '_']);
    expect(events.find(e => e.step === 7)!.heads[0]!.y).toEqual(target.y);
    expect(target.accidental).toBe('_');

    // Anticipation tied from Bmaj13 (G#) into Fm9 keeps G# staff position while a fresh attack spells Ab.
    const bm = createEmptyBar(0, 4, 8);
    bm.columns[0]!.chordName = 'Bmaj13';
    bm.columns[7]!.notes = [{ stringIndex: 0, fret: 16, midiNote: 68, durationSteps: 1 }];
    const fm = createEmptyBar(1, 4, 8);
    fm.columns[0]!.chordName = 'Fm9';
    fm.columns[0]!.notes = [{ stringIndex: 0, fret: 16, midiNote: 68, durationSteps: 2, tied: true }];
    fm.columns[2]!.notes = [{ stringIndex: 0, fret: 16, midiNote: 68, durationSteps: 2 }];
    const fmStaff = score([bm, fm])[0]!.staff!;
    const fmEvents = tabStaffEvents(fm, fmStaff, undefined, bm);
    expect(fmEvents[0]!.heads[0]!.y / STAFF_STEP).toBe(-5); // G5
    expect(fmEvents[0]!.heads[0]!.accidental).toBe('^');
    expect(fmEvents[1]!.heads[0]!.y / STAFF_STEP).toBe(-6); // A5
    expect(fmEvents[1]!.heads[0]!.accidental).toBe('_');
  });

  it('separates chromatic neighbors within a chord and cancels a later accidental', () => {
    const bar = { ...createEmptyBar(0, 4, 4), keySignature: 'F' };
    bar.columns[0]!.notes = [{ stringIndex: 1, fret: 7, midiNote: 66 }, { stringIndex: 0, fret: 3, midiNote: 67 }];
    bar.columns[1]!.notes = [{ stringIndex: 1, fret: 6, midiNote: 65 }];
    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 200));
    expect(events[0]!.heads.map(h => [h.y / STAFF_STEP, h.accidental])).toEqual([[-4, '^'], [-5, '']]);
    expect(events[1]!.heads[0]!.accidental).toBe('=');
  });

  it('uses capo once, retains the sounding octave of the 12th-fret natural harmonic, and supports bass', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[2]!.notes.push({ stringIndex: 0, fret: 12, midiNote: 76, durationSteps: 4, harmonic: 'natural' });
    const at = (options: TabStaffOptions) => tabStaffEvents(bar, score([bar], options)[0]!.staff!,
      computeBarColumnGeometry(bar.columns, 340))[1]!;
    expect(at(both)).toMatchObject({ step: 2, base: 64, top: -10 * STAFF_STEP });
    expect(at({ ...both, capo: 1 }).top).toBe(-11 * STAFF_STEP);
    bar.columns[2]!.notes = [{ stringIndex: 3, fret: 0, midiNote: 28, durationSteps: 4 }];
    expect(at({ ...both, instrument: 'bass' }).top).toBe(6 * STAFF_STEP);
  });

  it('repeats the key on wraps but prints the meter only at the pickup and on changes', () => {
    const bars = [
      { ...createEmptyBar(0, 1, 2), anacrusis: true, keySignature: 'F' },
      createEmptyBar(1, 4, 8),
      { ...createEmptyBar(2, 7, 14), beatType: 8 as const, keySignature: 'Bb' },
      ...Array.from({ length: 8 }, (_, i) => ({ ...createEmptyBar(i + 3, 7, 14), beatType: 8 as const })),
    ];
    const systems = score(bars);
    expect(systems[0]!.bars).toHaveLength(2);
    expect(systems[0]!.barWidths[0]).toBeLessThan(systems[0]!.barWidths[1]!);
    expect(systems[0]!.staff).toMatchObject({ beats: 4, beatType: 4, key: { id: 'F' } });
    expect(systems.length).toBeGreaterThan(2);
    expect(systems.map(s => s.staff!.timeSignature).filter(Boolean)).toEqual(['4/4', '7/8']);
    const narrow = score([...bars, createEmptyBar(bars.length, 4, 8)], both, 210);
    expect(narrow[0]!.bars).toHaveLength(1);
    expect(narrow.map(s => s.staff!.timeSignature).filter(Boolean)).toEqual(['4/4', '7/8', '4/4']);
    for (const system of systems.slice(1)) {
      expect(system.staff).toMatchObject({ beats: 7, beatType: 8, key: { id: 'Bb' } });
    }
    expect(systems.flatMap(s => s.bars)).toEqual(bars);
    expect(score(bars, { ...both, scoreView: 'tab' })).toEqual(packBarsIntoFixedSystems(bars, 1140));
  });

  it('lays out rests without a column grid and accounts for notation in virtual rows', () => {
    const bar = { ...createEmptyBar(0, 3, 6), columns: [] };
    const sys = score([bar])[0]!;
    const events = tabStaffEvents(bar, sys.staff!, computeBarColumnGeometry([], 220));
    expect(events).toMatchObject([{ heads: [], x: 110, base: 128, dots: 0 }]);
    const tab = score([bar], { ...both, scoreView: 'tab' })[0]!;
    const staff = score([bar], { ...both, scoreView: 'staff' })[0]!;
    expect(estimateSystemRowHeightPx(sys, 6, 1) - estimateSystemRowHeightPx(tab, 6, 1)).toBe(sys.staff!.heightPx);
    expect(estimateSystemRowHeightPx(staff, 6, 1)).toBeLessThan(estimateSystemRowHeightPx(sys, 6, 1));
  });

  it('ignores dead notes for accidental memory and chromatic collision respelling', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.notes = [{ stringIndex: 2, fret: 1, midiNote: 56, dead: true }];
    bar.columns[1]!.notes = [{ stringIndex: 2, fret: 1, midiNote: 56 }];
    bar.columns[2]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55 }];
    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 200));
    expect(events[0]!.heads[0]!.accidental).toBe('');
    expect(events[1]!.heads[0]!.accidental).toBe('^');
    expect(events[2]!.heads[0]!.accidental).toBe('=');

    const bar2 = createEmptyBar(0, 4, 4);
    bar2.columns[0]!.notes = [{ stringIndex: 2, fret: 1, midiNote: 56, dead: true }];
    bar2.columns[1]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55 }];
    const events2 = tabStaffEvents(bar2, score([bar2])[0]!.staff!, computeBarColumnGeometry(bar2.columns, 200));
    expect(events2[0]!.heads[0]!.accidental).toBe('');
    expect(events2[1]!.heads[0]!.accidental).toBe('');
  });

  it('expands staff height to enclose tall stems, low leaps, and ascending tuplet digits', () => {
    const highChord = createEmptyBar(0, 4, 8);
    highChord.columns[0]!.notes = [
      { stringIndex: 5, fret: 5, midiNote: 45, durationSteps: 2, tuplet: 3 },
      { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 2, tuplet: 3 },
    ];
    highChord.columns[2]!.notes = [{ stringIndex: 0, fret: 12, midiNote: 76, durationSteps: 2, tuplet: 3 }];
    highChord.columns[4]!.notes = [{ stringIndex: 0, fret: 15, midiNote: 79, durationSteps: 2, tuplet: 3 }];
    const staff = score([highChord])[0]!.staff!;
    const events = tabStaffEvents(highChord, staff, computeBarColumnGeometry(highChord.columns, 240));
    const tupletY = computeTupletLabelY(events, 0, 3);
    expect(staff.centerY).toBeGreaterThanOrEqual(13 - tupletY);
    expect(tupletY).toBeLessThanOrEqual(events[2]!.top - 8);

    const leap = createEmptyBar(0, 4, 8);
    leap.columns[0]!.notes = [{ stringIndex: 0, fret: 15, midiNote: 79, durationSteps: 1 }];
    leap.columns[1]!.notes = [{ stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 1 }];
    const leapStaff = score([leap])[0]!.staff!;
    const leapEvents = tabStaffEvents(leap, leapStaff, computeBarColumnGeometry(leap.columns, 240));
    expect(leapEvents[0]!.stemUp).toBe(false);
    expect(leapStaff.heightPx - leapStaff.centerY).toBeGreaterThanOrEqual(8 + leapEvents[0]!.stemEnd - 1);
  });

  it('reserves inter-staff headroom only for TAB articulations in both mode and omits them in staff mode', () => {
    const bendBar = createEmptyBar(0, 4, 8);
    bendBar.columns[0]!.notes = [{ stringIndex: 1, fret: 14, midiNote: 73, durationSteps: 4, technique: 'b', bendSemitones: 2 }];
    const plainBar = createEmptyBar(0, 4, 8);
    plainBar.columns[0]!.notes = [{ stringIndex: 1, fret: 14, midiNote: 73, durationSteps: 4 }];

    const bothBend = score([bendBar], both)[0]!;
    const bothPlain = score([plainBar], both)[0]!;
    const staffBend = score([bendBar], { ...both, scoreView: 'staff' })[0]!;

    expect(bothBend.hasArticulations).toBe(false);
    expect(bothBend.hasTabArticulations).toBe(true);
    expect(staffBend.hasArticulations).toBe(false);
    expect(estimateSystemRowHeightPx(bothBend, 6, 1)).toBeGreaterThan(estimateSystemRowHeightPx(bothPlain, 6, 1));
  });

  it('adds leading clearance for step-0 accidentals and repeat starts and rejects orphaned staff ties', () => {
    const plain = createEmptyBar(0, 4, 8);
    plain.columns[0]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55, durationSteps: 2 }];
    const accidental = createEmptyBar(0, 4, 8);
    accidental.columns[0]!.notes = [{ stringIndex: 2, fret: 1, midiNote: 56, durationSteps: 2 }];
    const repeat = { ...createEmptyBar(0, 4, 8), repeatStart: true };
    repeat.columns[0]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55, durationSteps: 2 }];

    const plainStaff = score([plain])[0]!.staff!;
    expect(barStaffLeadPaddingPx(plain, plainStaff)).toBe(0);
    expect(barStaffLeadPaddingPx(accidental, plainStaff)).toBeGreaterThan(0);
    expect(barStaffLeadPaddingPx(repeat, plainStaff)).toBeGreaterThan(0);

    const tiedNote = { stringIndex: 2, fret: 0, midiNote: 55, durationSteps: 2, tied: true };
    expect(barHasIncomingStaffTie(null, tiedNote)).toBe(false);
    const restEnd = createEmptyBar(0, 4, 8);
    restEnd.columns[0]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55, durationSteps: 2 }];
    expect(barHasIncomingStaffTie(restEnd, tiedNote)).toBe(false);
    const sustained = createEmptyBar(0, 4, 8);
    sustained.columns[0]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55, durationSteps: 8 }];
    expect(barHasIncomingStaffTie(sustained, tiedNote)).toBe(true);
  });

  it('keeps voice and xOffset undefined on single-voice bars', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.notes = [
      { stringIndex: 3, fret: 2, midiNote: 52, durationSteps: 4 },
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 4 },
    ];
    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 240));
    expect(events).toHaveLength(2);
    expect(events[0]!.voice).toBeUndefined();
    expect(events[0]!.xOffset).toBeUndefined();
  });

  it('forces Voice 1 stems up, Voice 2 stems down, beams strictly within each voice, and shares accidental memory chronologically', () => {
    const bar = createEmptyBar(0, 4, 8);
    // Voice 1: two eighth notes on beat 1 (F#4, G4) so they beam together with stems UP
    // Voice 2: F4 natural held half note starting at step 2 -> should cancel F# with `=`!
    // Plus two Voice 2 eighth notes on beat 3 (E3, F3) beamed together with stems DOWN
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 2, midiNote: 66, durationSteps: 1, voice: 1 }, // F#4 (written F#5)
      { stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 2, voice: 2 }, // E2
    ];
    bar.columns[1]!.notes = [
      { stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 1, voice: 1 }, // G4
    ];
    bar.columns[2]!.notes = [
      { stringIndex: 0, fret: 1, midiNote: 65, durationSteps: 2, voice: 2 }, // F4 natural (cancels V1's F#)
      { stringIndex: 1, fret: 3, midiNote: 62, durationSteps: 2, voice: 1 }, // D4
    ];
    bar.columns[4]!.notes = [
      { stringIndex: 4, fret: 0, midiNote: 45, durationSteps: 1, voice: 2 }, // A2
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 4, voice: 1 }, // E4
    ];
    bar.columns[5]!.notes = [
      { stringIndex: 4, fret: 2, midiNote: 47, durationSteps: 1, voice: 2 }, // B2
    ];

    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 320));
    const v1 = events.filter(e => e.voice === 1);
    const v2 = events.filter(e => e.voice === 2);

    expect(v1.every(e => e.stemUp === true)).toBe(true);
    expect(v2.every(e => e.stemUp === false)).toBe(true);

    // Voice 1 eighth notes at steps 0 and 1 beam together
    expect(v1[0]!.beamRight).toBe(1);
    expect(v1[1]!.beamLeft).toBe(1);
    // Voice 1 step 2 quarter note does not beam with Voice 2 step 2
    expect(v1[2]!.beamLeft).toBe(0);
    expect(v1[2]!.beamRight).toBe(0);

    // Voice 2 eighth notes at steps 4 and 5 beam together
    const v2Step4 = v2.find(e => e.step === 4)!;
    const v2Step5 = v2.find(e => e.step === 5)!;
    expect(v2Step4.beamRight).toBe(1);
    expect(v2Step5.beamLeft).toBe(1);

    // Shared bar-level pitchWriter: V1 step 0 gets ^, V2 step 2 cancels with =
    expect(v1[0]!.heads[0]!.accidental).toBe('^');
    expect(v2.find(e => e.step === 2)!.heads[0]!.accidental).toBe('=');
  });

  it('offsets Voice 2 by +9.4 on same-step unisons and seconds, and leaves thirds un-offset', () => {
    const bar = createEmptyBar(0, 4, 8);
    // Step 0: unison E4/E4 -> collision -> xOffset 9.4
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 2, voice: 1 },
      { stringIndex: 1, fret: 5, midiNote: 64, durationSteps: 4, voice: 2 },
    ];
    // Step 4: 2nd (E4 / D4) -> collision -> xOffset 9.4
    bar.columns[4]!.notes = [
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 2, voice: 1 },
      { stringIndex: 1, fret: 3, midiNote: 62, durationSteps: 4, voice: 2 },
    ];
    // Step 6: 3rd (F4 / D4) -> no collision -> xOffset undefined
    bar.columns[6]!.notes = [
      { stringIndex: 0, fret: 1, midiNote: 65, durationSteps: 2, voice: 1 },
      { stringIndex: 1, fret: 3, midiNote: 62, durationSteps: 2, voice: 2 },
    ];

    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 320));
    const v2 = events.filter(e => e.voice === 2);
    expect(v2.find(e => e.step === 0)!.xOffset).toBe(9.4);
    expect(v2.find(e => e.step === 4)!.xOffset).toBe(9.4);
    expect(v2.find(e => e.step === 6)!.xOffset).toBeUndefined();
  });

  it('positions Voice 2 tuplet numerals below stemEnd + 11', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 8, voice: 1 },
      { stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 2, tuplet: 3, voice: 2 },
    ];
    bar.columns[2]!.notes = [{ stringIndex: 5, fret: 3, midiNote: 43, durationSteps: 2, tuplet: 3, voice: 2 }];
    bar.columns[4]!.notes = [{ stringIndex: 4, fret: 0, midiNote: 45, durationSteps: 2, tuplet: 3, voice: 2 }];

    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 320));
    const v2StartIdx = events.findIndex(e => e.voice === 2);
    const v2Events = events.slice(v2StartIdx, v2StartIdx + 3);
    const maxStemEnd = Math.max(...v2Events.map(e => e.stemEnd));
    const labelY = computeTupletLabelY(events, v2StartIdx, 3);
    expect(labelY).toBeGreaterThanOrEqual(maxStemEnd + 11);
  });

  it('breaks Voice 2 beams across suppressed rests and keeps tuplet counts bounded', () => {
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 16, voice: 1 },
      { stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 1, voice: 2 },
    ];
    // Step 1 is a Voice 2 rest; step 2 is another 16th in the same beat -> must NOT beam across rest.
    bar.columns[2]!.notes = [
      { stringIndex: 5, fret: 3, midiNote: 43, durationSteps: 1, voice: 2 },
    ];
    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 320));
    const v2 = events.filter(e => e.voice === 2);
    expect(v2).toHaveLength(2);
    expect(v2[0]!.beamRight).toBe(0);
    expect(v2[1]!.beamLeft).toBe(0);
    expect(v2[1]!.beamBreakBefore).toBe(true);
  });
});

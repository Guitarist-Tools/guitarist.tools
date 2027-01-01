import { describe, expect, it } from 'vitest';
import { createEmptyBar } from './tabBuilder';
import { KEY_SIGNATURES } from './tabGp8Ops';
import { barStaffLeadPaddingPx, layoutStaff, type TabStaffOptions } from './tabStaffLayout';
import { computeTupletLabelY, tabStaffEvents } from './tabStaffEvents';

const cMajor = KEY_SIGNATURES[0]!;
const baseOptions: TabStaffOptions = {
  scoreView: 'both',
  capo: 0,
  instrument: 'guitar',
};

describe('tabStaffLayout (2-voice clearance & vertical bounds)', () => {
  it('inspects both voices at step 0 for leading accidental padding', () => {
    // Plain bar: Voice 1 natural, no Voice 2
    const plain = createEmptyBar(0, 4, 8);
    plain.columns[0]!.notes = [{ stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 8 }];
    const staff = layoutStaff([plain], cMajor, baseOptions, 46, 1, plain);
    expect(barStaffLeadPaddingPx(plain, staff)).toBe(0);

    // Voice 1 natural at step 0, Voice 2 has an accidental (F#3 = 54) at step 0
    const v2Accidental = createEmptyBar(0, 4, 8);
    v2Accidental.columns[0]!.notes = [
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 4, voice: 1 },
      { stringIndex: 3, fret: 4, midiNote: 54, durationSteps: 8, voice: 2 }, // F#3
    ];
    v2Accidental.columns[4]!.notes = [{ stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 4, voice: 1 }];
    const singlePad = barStaffLeadPaddingPx(v2Accidental, staff);
    expect(singlePad).toBeGreaterThan(0);

    // Both Voice 1 and Voice 2 have accidentals within 6 staff steps -> lane 1 expands padding further
    const bothAcc = createEmptyBar(0, 4, 8);
    bothAcc.columns[0]!.notes = [
      { stringIndex: 0, fret: 2, midiNote: 66, durationSteps: 4, voice: 1 }, // F#4
      { stringIndex: 1, fret: 2, midiNote: 61, durationSteps: 8, voice: 2 }, // C#4 (within 6 steps of F#4)
    ];
    bothAcc.columns[4]!.notes = [{ stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 4, voice: 1 }];
    const dualPad = barStaffLeadPaddingPx(bothAcc, staff);
    expect(dualPad).toBeGreaterThan(singlePad);
  });

  it('expands staff height downward for Voice 2 tuplet numerals below stemEnd and upward for Voice 1 tuplets', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 12, midiNote: 76, durationSteps: 2, tuplet: 3, voice: 1 },
      { stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 2, tuplet: 3, voice: 2 },
    ];
    bar.columns[2]!.notes = [
      { stringIndex: 0, fret: 15, midiNote: 79, durationSteps: 2, tuplet: 3, voice: 1 },
      { stringIndex: 5, fret: 3, midiNote: 43, durationSteps: 2, tuplet: 3, voice: 2 },
    ];
    bar.columns[4]!.notes = [
      { stringIndex: 0, fret: 17, midiNote: 81, durationSteps: 2, tuplet: 3, voice: 1 },
      { stringIndex: 5, fret: 5, midiNote: 45, durationSteps: 2, tuplet: 3, voice: 2 },
    ];

    const staff = layoutStaff([bar], cMajor, baseOptions, 46, 1, bar);
    const events = tabStaffEvents(bar, staff);
    const v1Start = events.findIndex(e => e.voice === 1);
    const v2Start = events.findIndex(e => e.voice === 2);
    const v1TupletY = computeTupletLabelY(events, v1Start, 3);
    const v2TupletY = computeTupletLabelY(events, v2Start, 3);

    expect(v1TupletY).toBeLessThan(0);
    expect(v2TupletY).toBeGreaterThan(0);
    expect(staff.centerY).toBeGreaterThanOrEqual(13 - v1TupletY);
    expect(staff.heightPx - staff.centerY).toBeGreaterThanOrEqual(v2TupletY + 6);
  });

  it('keeps single-voice layoutStaff bounds identical without spurious extra height', () => {
    const plain = createEmptyBar(0, 4, 8);
    plain.columns[0]!.notes = [{ stringIndex: 2, fret: 0, midiNote: 55, durationSteps: 8 }];
    const staff = layoutStaff([plain], cMajor, baseOptions, 46, 1, plain);
    expect(staff.centerY).toBe(41);
    expect(staff.heightPx).toBe(82);
  });
});

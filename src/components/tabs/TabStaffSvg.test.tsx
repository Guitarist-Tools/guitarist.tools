import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createEmptyBar } from '../../domain/tabBuilder';
import { KEY_SIGNATURES } from '../../domain/tabGp8Ops';
import { computeBarColumnGeometry } from '../../domain/tabSheetLayout';
import { layoutStaff } from '../../domain/tabStaffLayout';
import TabStaffSvg from './TabStaffSvg';

const cMajor = KEY_SIGNATURES[0]!;

describe('TabStaffSvg (2-voice rendering)', () => {
  it('allocates distinct accidental lanes across voices sharing the same step', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 2, midiNote: 66, durationSteps: 4, voice: 1 }, // F#4
      { stringIndex: 1, fret: 2, midiNote: 61, durationSteps: 8, voice: 2 }, // C#4 (within 6 staff steps)
    ];
    bar.columns[4]!.notes = [{ stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 4, voice: 1 }];
    const staff = layoutStaff([bar], cMajor, { scoreView: 'both', capo: 0, instrument: 'guitar' }, 46, 1, bar);
    const geometry = computeBarColumnGeometry(bar.columns, 240);
    const html = renderToStaticMarkup(
      createElement(TabStaffSvg, { bar, staff, geometry, isLastBar: true }),
    );

    expect(html).toContain('data-staff-voice="1"');
    expect(html).toContain('data-staff-voice="2"');

    // Extract the translate(x y) positions of the two sharp accidentals at step 0.
    // The accidental glyphs use scale(0.87).
    const sharpMatches = [...html.matchAll(/translate\(([-\d.]+)\s+[-\d.]+\)\s+scale\(0\.87\)/g)].map(
      m => Number(m[1]),
    );
    expect(sharpMatches).toHaveLength(2);
    expect(Math.abs(sharpMatches[0]! - sharpMatches[1]!)).toBeCloseTo(7, 1);
  });

  it('places Voice 1 ties above (-1) and Voice 2 ties below (+1) and renders Voice 2 xOffset', () => {
    const bar = createEmptyBar(0, 4, 8);
    // Voice 1: unison E4 tied to next E4 -> tie arches ABOVE (negative Y relative to notehead)
    // Voice 2: unison E4 tied to next E4 -> tie arches BELOW (positive Y relative to notehead)
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 2, voice: 1 },
      { stringIndex: 1, fret: 5, midiNote: 64, durationSteps: 4, voice: 2 },
    ];
    bar.columns[2]!.notes = [
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 2, tied: true, voice: 1 },
    ];
    bar.columns[4]!.notes = [
      { stringIndex: 1, fret: 5, midiNote: 64, durationSteps: 4, tied: true, voice: 2 },
      { stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 4, voice: 1 },
    ];
    const staff = layoutStaff([bar], cMajor, { scoreView: 'both', capo: 0, instrument: 'guitar' }, 46, 1, bar);
    const geometry = computeBarColumnGeometry(bar.columns, 320);
    const html = renderToStaticMarkup(
      createElement(TabStaffSvg, { bar, staff, geometry, isLastBar: true }),
    );

    // Notehead y for written E5 on treble clef: (34 - (5*7 + 2)) * 3.875 = -3 * 3.875 = -11.625
    const noteY = -3 * 3.875;
    const tiePaths = [...html.matchAll(/d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Q/g)].map(
      m => ({
        x1: Number(m[1]),
        y1: Number(m[2]),
        archY: Number(m[4]),
      }),
    );
    expect(tiePaths).toHaveLength(2);
    // Voice 1 tie arches above (archY < y1 < noteY)
    expect(tiePaths[0]!.y1).toBeCloseTo(noteY - 3, 2);
    expect(tiePaths[0]!.archY).toBeLessThan(tiePaths[0]!.y1);
    // Voice 2 tie arches below (archY > y1 > noteY) and starts shifted right by xOffset (9.4)
    expect(tiePaths[1]!.y1).toBeCloseTo(noteY + 3, 2);
    expect(tiePaths[1]!.archY).toBeGreaterThan(tiePaths[1]!.y1);
    expect(tiePaths[1]!.x1 - tiePaths[0]!.x1).toBeCloseTo(9.4, 2);
  });
});

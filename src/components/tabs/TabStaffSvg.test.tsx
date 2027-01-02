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

  it('subdivides asymmetric cross-barline staff ties with matching join Y and tangent slope', () => {
    // Mirror Giant Steps bar 2 -> bar 3: short beat-4& pickup (step 7) tied into whole-note chord (step 0).
    const bar0 = createEmptyBar(0, 4, 8);
    bar0.columns[0]!.chordName = 'Gmaj7';
    bar0.columns[0]!.notes = [{ stringIndex: 2, fret: 4, midiNote: 59, durationSteps: 4 }];
    bar0.columns[4]!.chordName = 'Bb13';
    bar0.columns[4]!.notes = [{ stringIndex: 2, fret: 3, midiNote: 58, durationSteps: 3 }];
    bar0.columns[7]!.notes = [{ stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 1 }];

    const bar1 = createEmptyBar(1, 4, 8);
    bar1.columns[0]!.chordName = 'Ebmaj7';
    bar1.columns[0]!.notes = [
      { stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 8, tied: true },
      { stringIndex: 1, fret: 8, midiNote: 67, durationSteps: 8 },
      { stringIndex: 2, fret: 6, midiNote: 61, durationSteps: 8 },
    ];

    const staff = layoutStaff([bar0, bar1], cMajor, { scoreView: 'both', capo: 0, instrument: 'guitar' }, 46, 1, bar0);
    const w0 = 260;
    const w1 = 220;
    const g0 = computeBarColumnGeometry(bar0.columns, w0 - 8);
    const g1 = computeBarColumnGeometry(bar1.columns, w1 - 8);

    const html0 = renderToStaticMarkup(
      createElement(TabStaffSvg, {
        bar: bar0,
        staff,
        geometry: g0,
        nextBarFirstCol: bar1.columns[0],
        tieTargetBar: bar1,
        tieTargetWidthPx: w1,
      }),
    );
    const html1 = renderToStaticMarkup(
      createElement(TabStaffSvg, {
        bar: bar1,
        staff,
        geometry: g1,
        prevBar: bar0,
        tieSourceBar: bar0,
        tieSourceWidthPx: w0,
      }),
    );

    const outMatch = /d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) L([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Z"/.exec(html0);
    const inMatch = /d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Z"/.exec(html1);
    expect(outMatch).not.toBeNull();
    expect(inMatch).not.toBeNull();

    const outJoinX = Number(outMatch![5]);
    const outJoinY = Number(outMatch![6]);
    const outCtrlX = Number(outMatch![3]);
    const outCtrlY = Number(outMatch![4]);
    const outSlope = (outJoinY - outCtrlY) / (outJoinX - outCtrlX);

    // Incoming starts at joinX = barline - 0.25 with tangent-adjusted joinY.
    const inStartX = Number(inMatch![1]);
    const inStartY = Number(inMatch![2]);
    const inCtrlX = Number(inMatch![3]);
    const inCtrlY = Number(inMatch![4]);
    const inSlope = (inCtrlY - inStartY) / (inCtrlX - inStartX);

    expect(outSlope).toBeCloseTo(inSlope, 2);
    // Outgoing end matches incoming point extrapolated back by +0.25 along tangent.
    expect(inStartY + 0.25 * inSlope).toBeCloseTo(outJoinY, 2);
    // Because pickup is short (left < right), the curve is still rising (negative dy/dx in SVG) across the barline.
    expect(outSlope).toBeLessThan(0);
    expect(inCtrlY).toBeLessThan(outJoinY);
  });

  it('draws open horizontal-tangent half-arches on system-wrap ties', () => {
    const bar0 = createEmptyBar(0, 4, 8);
    bar0.columns[7]!.notes = [{ stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 1 }];
    const bar1 = createEmptyBar(1, 4, 8);
    bar1.columns[0]!.notes = [{ stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 8, tied: true }];
    const staff = layoutStaff([bar0, bar1], cMajor, { scoreView: 'both', capo: 0, instrument: 'guitar' }, 46, 1, bar0);

    const outHtml = renderToStaticMarkup(
      createElement(TabStaffSvg, {
        bar: bar0,
        staff,
        geometry: computeBarColumnGeometry(bar0.columns, 220),
        nextBarFirstCol: bar1.columns[0],
      }),
    );
    const inHtml = renderToStaticMarkup(
      createElement(TabStaffSvg, {
        bar: bar1,
        staff,
        geometry: computeBarColumnGeometry(bar1.columns, 220),
        prevBar: bar0,
      }),
    );

    const outWrap = /d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) L/.exec(outHtml);
    const inWrap = /d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) L/.exec(inHtml);
    expect(outWrap).not.toBeNull();
    expect(inWrap).not.toBeNull();
    // Horizontal tangent at margin: control Y equals margin endpoint Y.
    expect(Number(outWrap![4])).toBeCloseTo(Number(outWrap![6]), 3);
    expect(Number(inWrap![4])).toBeCloseTo(Number(inWrap![6]), 3);
  });

  it('keeps cross-barline tie curve direction identical for mixed 2-voice to 1-voice ties', () => {
    const bar0 = createEmptyBar(0, 4, 8);
    bar0.columns[0]!.notes = [{ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 4, voice: 1 }];
    bar0.columns[4]!.notes = [{ stringIndex: 4, fret: 2, midiNote: 47, durationSteps: 4, voice: 2 }];
    bar0.columns[7]!.notes = [{ stringIndex: 4, fret: 2, midiNote: 47, durationSteps: 1, voice: 2 }];

    const bar1 = createEmptyBar(1, 4, 8);
    bar1.columns[0]!.notes = [{ stringIndex: 4, fret: 2, midiNote: 47, durationSteps: 8, tied: true }];

    const staff = layoutStaff([bar0, bar1], cMajor, { scoreView: 'both', capo: 0, instrument: 'guitar' }, 46, 1, bar0);
    const w = 220;
    const html0 = renderToStaticMarkup(
      createElement(TabStaffSvg, {
        bar: bar0,
        staff,
        geometry: computeBarColumnGeometry(bar0.columns, w - 8),
        nextBarFirstCol: bar1.columns[0],
        tieTargetBar: bar1,
        tieTargetWidthPx: w,
      }),
    );
    const html1 = renderToStaticMarkup(
      createElement(TabStaffSvg, {
        bar: bar1,
        staff,
        geometry: computeBarColumnGeometry(bar1.columns, w - 8),
        prevBar: bar0,
        tieSourceBar: bar0,
        tieSourceWidthPx: w,
      }),
    );
    const outMatch = /d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) L/.exec(html0);
    const inMatch = /d="M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Q/.exec(html1);
    expect(outMatch).not.toBeNull();
    expect(inMatch).not.toBeNull();
    // Voice 2 curves downward (+1): arch control Y > edge Y on both sides.
    expect(Number(outMatch![4])).toBeGreaterThan(Number(outMatch![2]));
    expect(Number(inMatch![4])).toBeGreaterThan(Number(inMatch![6]));
  });
});

import type { TabBar } from './tabModel';
import { tabTimeSignatureLabel } from './tabBars';
import type { TabScoreView } from './tabScoreView';
import { KEY_SIGNATURES } from './tabGp8Ops';
import { computeTupletLabelY, tabStaffEvents } from './tabStaffEvents';
import { pitchWriter } from './transcriptionScore';

export interface TabStaffOptions {
  scoreView: TabScoreView;
  capo: number;
  instrument: 'guitar' | 'bass';
  /** Space for the editor's section control and bar badges. */
  pickupMinWidthPx?: number;
}

export interface TabStaffLayout extends TabStaffOptions {
  scoreView: 'staff' | 'both';
  heightPx: number;
  clefWidthPx: number;
  centerY: number;
  zoom: number;
  key: typeof KEY_SIGNATURES[number];
  beats: number;
  beatType: number;
  timeSignature?: string;
}

// The ABC glyphs use a staff space of 7.75 units. The middle line is written
// B4 on treble clef and D3 on bass clef. Both instruments sound an octave lower.
export const STAFF_STEP = 3.875;
export function staffPitchY(pitch: { letter: string; octave: number }, instrument: TabStaffOptions['instrument']) {
  const middle = instrument === 'bass' ? 3 * 7 + 1 : 4 * 7 + 6;
  return (middle - pitch.octave * 7 - 'CDEFGAB'.indexOf(pitch.letter)) * STAFF_STEP;
}

export function staffKey(bar: TabBar, previous = KEY_SIGNATURES[0]!) {
  return KEY_SIGNATURES.find(k => k.id === bar.keySignature) ?? previous;
}

export function signatureCount(key: TabStaffLayout['key']) {
  return key.pcs.filter(pc => !KEY_SIGNATURES[0]!.pcs.includes(pc)).length;
}

export function staffClefWidth(bars: readonly TabBar[], zoom: number) {
  let signs = 0;
  let digits = 1;
  for (const bar of bars) {
    if (bar.keySignature) signs = Math.max(signs, signatureCount(staffKey(bar)));
    digits = Math.max(digits, String(bar.beats ?? 4).length, String(bar.beatType ?? 4).length);
  }
  return Math.ceil((34 + 10 * signs + 12 * digits) * zoom);
}

/**
 * Extra leading clearance (in zoomed px) before step 0 so repeat-start dots and
 * step-0 accidentals never overlap the left barline, opening meter, or previous bar.
 */
export function barStaffLeadPaddingPx(
  bar: TabBar,
  staff: Pick<TabStaffLayout, 'key' | 'capo' | 'instrument' | 'zoom'>,
): number {
  const events = tabStaffEvents(bar, staff);
  const atZero = events.filter(e => e.step === 0 && e.heads.length > 0);
  let leftExtent = 0;
  if (atZero.length > 0) {
    const orderedHeads = atZero.flatMap(e => {
      const ordered = e.stemUp ? e.heads : [...e.heads].reverse();
      const wideLeft = !e.stemUp && !(e.xOffset ?? 0) &&
        ordered.some((h, i) => i > 0 && h.y - ordered[i - 1]!.y <= STAFF_STEP);
      return ordered.map(h => ({ y: h.y, accidental: h.accidental, base: e.base, wideLeft }));
    });
    const laneCandidates = atZero.length > 1
      ? [...orderedHeads].sort((a, b) => a.y - b.y)
      : orderedHeads;
    const signRows: number[] = [];
    let maxLane = -1;
    let maxBaseOffset = 0;
    let anyWideLeft = false;
    for (const h of laneCandidates) {
      if (h.wideLeft) anyWideLeft = true;
      if (!h.accidental) continue;
      let lane = 0;
      while (lane < signRows.length && Math.abs(h.y - signRows[lane]!) < 6 * STAFF_STEP) lane++;
      signRows[lane] = h.y;
      maxLane = Math.max(maxLane, lane);
      const baseOffset = h.wideLeft ? (h.base === 128 ? 24.5 : 19.4) : h.base === 128 ? 12 : 10;
      maxBaseOffset = Math.max(maxBaseOffset, baseOffset);
    }
    if (maxLane >= 0) {
      // Half accidental width (~4.2) + 2px breathing room left of the glyph.
      leftExtent = Math.max(leftExtent, maxBaseOffset + maxLane * 7 + 6.2);
    } else if (anyWideLeft) {
      leftExtent = Math.max(leftExtent, (atZero.some(e => e.base === 128) ? 22 : 15) + 2);
    }
  }
  if (bar.repeatStart) {
    // The outer edge of a repeat dot is 8.9 units inside the staff.
    leftExtent = Math.max(leftExtent + 10, 16);
  }
  if (leftExtent <= 10) return 0;
  return Math.ceil((leftExtent - 10) * staff.zoom);
}

/** Structural equality check so memoized measures skip re-rendering when a system's staff layout is unchanged. */
export function areStaffLayoutsEqual(a?: TabStaffLayout, b?: TabStaffLayout): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.scoreView === b.scoreView &&
    a.capo === b.capo &&
    a.instrument === b.instrument &&
    a.heightPx === b.heightPx &&
    a.clefWidthPx === b.clefWidthPx &&
    a.centerY === b.centerY &&
    a.zoom === b.zoom &&
    a.key.id === b.key.id &&
    a.beats === b.beats &&
    a.beatType === b.beatType &&
    a.timeSignature === b.timeSignature
  );
}

export function layoutStaff(bars: readonly TabBar[], key: TabStaffLayout['key'], options: TabStaffOptions,
  clefWidthPx: number, zoom: number, meter: TabBar, previousMeter?: TabBar): TabStaffLayout {
  // Share one baseline across the system, leaving room for ledger lines, stems, beams, and tuplets.
  let top = 41;
  let bottom = 41;
  const spell = pitchWriter(key, options.capo);
  const config = { key, capo: options.capo, instrument: options.instrument, zoom };
  for (const bar of bars) {
    for (const col of bar.columns) {
      for (const note of col.notes) {
        const y = staffPitchY(spell(note, col.notes), options.instrument);
        top = Math.max(top, 17 - y);
        bottom = Math.max(bottom, 17 + y);
      }
    }
    const events = tabStaffEvents(bar, config);
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!;
      if (event.heads.length > 0 && event.base < 128) {
        if (event.stemUp) {
          top = Math.max(top, 8 - event.stemEnd);
        } else {
          bottom = Math.max(bottom, 8 + event.stemEnd);
        }
      }
      if (event.tuplet) {
        const parts = event.tuplet.slice(1).split(':').map(Number);
        const count = parts[2];
        const lastInVoice = count ? events[i + count - 1] : undefined;
        if (count && lastInVoice && lastInVoice.voice === event.voice) {
          const tupletY = computeTupletLabelY(events, i, count);
          if (event.voice === 2) {
            bottom = Math.max(bottom, tupletY + 6);
          } else {
            top = Math.max(top, 13 - tupletY);
          }
        }
      }
    }
  }
  return {
    ...options, scoreView: options.scoreView === 'both' ? 'both' : 'staff',
    clefWidthPx, heightPx: Math.ceil((top + bottom) * zoom), centerY: top, zoom, key,
    beats: meter.beats ?? 4, beatType: meter.beatType ?? 4,
    timeSignature: tabTimeSignatureLabel(meter, previousMeter),
  };
}

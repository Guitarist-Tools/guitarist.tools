import type { TabBar } from './tabModel';
import { tabTimeSignatureLabel } from './tabBars';
import type { TabScoreView } from './tabScoreView';
import { KEY_SIGNATURES } from './tabGp8Ops';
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

export function layoutStaff(bars: readonly TabBar[], key: TabStaffLayout['key'], options: TabStaffOptions,
  clefWidthPx: number, zoom: number, meter: TabBar, previousMeter?: TabBar): TabStaffLayout {
  // Share one baseline across the system, leaving room for ledger lines and stems.
  let top = 41;
  let bottom = 41;
  const spell = pitchWriter(key, options.capo);
  for (const bar of bars) {
    for (const col of bar.columns) {
      for (const note of col.notes) {
        const y = staffPitchY(spell(note, col.notes), options.instrument);
        top = Math.max(top, 17 - y);
        bottom = Math.max(bottom, 17 + y);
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

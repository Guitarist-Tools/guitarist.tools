import { describe, expect, it } from 'vitest';
import {
  barsToAsciiTab,
  createStarterTabSongs,
  parseAsciiTabToBars,
  structuredBarsToTabBars,
} from './tabModel';
import { DEFAULT_BASS_TUNING_CONFIG, getTuningConfigByPresetId } from './tuning';

describe('tabModel ASCII parser and starter songs', () => {
  it('should parse multi-bar 6-string ASCII tabs including chords and two-digit frets', () => {
    const ascii = `e|----------------|--------12--15--|
B|----------------|----12----------|
G|--------5---7---|----------------|
D|--------5---7---|----------------|
A|----3---3---5---|----------------|
E|0-0-------------|----------------|`;

    const bars = parseAsciiTabToBars(ascii);
    expect(bars).toHaveLength(2);

    const bar1Notes = bars[0]!.columns.flatMap((c) => c.notes);
    expect(bar1Notes.some((n) => n.stringIndex === 5 && n.fret === 0 && n.midiNote === 40)).toBe(true);
    // Power chord C5 stacked on A-3, D-5, G-5 in the same column
    const hasStackedChord = bars[0]!.columns.some((c) => c.notes.length >= 3);
    expect(hasStackedChord).toBe(true);

    const bar2Notes = bars[1]!.columns.flatMap((c) => c.notes);
    expect(bar2Notes.some((n) => n.stringIndex === 0 && n.fret === 15 && n.midiNote === 79)).toBe(true);
  });

  it('should provide ready-to-play multi-track demo songs', () => {
    const demos = createStarterTabSongs();
    expect(demos.length).toBeGreaterThanOrEqual(2);
    expect(demos[0]!.tracks.length).toBe(2);
    expect(demos[0]!.tracks[0]!.bars.length).toBeGreaterThan(0);
  });

  it('should round-trip per-note palm mutes cleanly through ASCII tab without smearing onto unmuted notes', () => {
    const bars = structuredBarsToTabBars([
      {
        steps: 8,
        notes: [
          { s: 6, f: 0, t: 0, k: 'pm' },
          { s: 5, f: 7, t: 1 },
          { s: 6, f: 0, t: 2, k: 'pm' },
          { s: 5, f: 5, t: 3 },
          { s: 6, f: 0, t: 4, k: 'pm' },
          { s: 6, f: 7, t: 5 },
          { s: 6, f: 0, t: 6, k: 'pm' },
          { s: 6, f: 6, t: 7 },
        ],
      },
    ]);

    const ascii = barsToAsciiTab(bars);
    const reparsed = parseAsciiTabToBars(ascii);
    expect(reparsed).toHaveLength(1);
    const cols = reparsed[0]!.columns;
    expect(cols.map((c) => Boolean(c.isPalmMuted))).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(cols[0]!.notes[0]!.technique).toBe('pm');
    expect(cols[1]!.notes[0]!.technique).toBeUndefined();
    expect(cols[5]!.notes[0]!.technique).toBeUndefined();
  });

  it('should preserve tied notes like (7), exact note durations, and single-note P.M. in Seek And Destroy Bars 1-2', () => {
    const bars = structuredBarsToTabBars([
      {
        barNumber: 1,
        section: 'Intro 1',
        bpm: 140,
        steps: 16,
        notes: [
          { s: 5, f: 0, t: 0, d: 2, k: 'pm' },
          { s: 5, f: 0, t: 2, d: 2, k: 'pm' },
          { s: 3, f: 7, t: 4, d: 1, k: 'h' },
          { s: 3, f: 8, t: 5, d: 1, k: 'p' },
          { s: 3, f: 7, t: 6, d: 2 },
          { s: 3, f: 7, t: 8, d: 2, tie: true },
          { s: 5, f: 0, t: 10, d: 2, k: 'pm' },
          { s: 4, f: 7, t: 12, d: 1, k: 'h' },
          { s: 4, f: 8, t: 13, d: 1, k: 'p' },
          { s: 4, f: 7, t: 14, d: 2 },
        ],
      },
      {
        barNumber: 2,
        steps: 8,
        notes: [
          { s: 4, f: 7, t: 0, d: 1, tie: true },
          { s: 5, f: 0, t: 1, d: 1, k: 'pm' },
          { s: 5, f: 8, t: 2, d: 1, k: 'pm' },
          { s: 5, f: 7, t: 3, d: 1, k: 'pm' },
          { s: 4, f: 5, t: 4, d: 1 },
          { s: 5, f: 7, t: 5, d: 1, k: 'pm' },
          { s: 3, f: 5, t: 6, d: 1 },
          { s: 4, f: 7, t: 7, d: 1 },
        ],
      },
    ]);

    expect(bars).toHaveLength(2);
    expect(bars[0]!.columns[8]!.notes[0]!.tied).toBe(true);
    expect(bars[1]!.columns[0]!.notes[0]!.tied).toBe(true);
    expect(bars[1]!.columns[0]!.notes[0]!.durationSteps).toBe(1); // 8th note on 8-step bar
    expect(bars[1]!.columns[4]!.isPalmMuted).toBe(false); // D-5 unmuted
    expect(bars[1]!.columns[5]!.isPalmMuted).toBe(true); // A-7 single P.M.

    const ascii = barsToAsciiTab(bars);
    expect(ascii).toContain('(7)');
    const reparsed = parseAsciiTabToBars(ascii);
    expect(reparsed[1]!.columns[0]!.notes[0]!.tied).toBe(true);
    expect(reparsed[1]!.columns[0]!.notes[0]!.fret).toBe(7);
  });

  it('should parse and round-trip 4-string and 5-string bass ASCII tabs with accurate bass MIDI pitches', () => {
    const bass4Ascii = `G|--------5-------|
D|----5-----------|
A|3---------------|
E|------------0---|`;

    const bars4 = parseAsciiTabToBars(bass4Ascii, DEFAULT_BASS_TUNING_CONFIG);
    expect(bars4).toHaveLength(1);
    const notes4 = bars4[0]!.columns.flatMap((c) => c.notes);
    expect(notes4.some((n) => n.stringIndex === 0 && n.fret === 5 && n.midiNote === 48)).toBe(true); // G2 + 5 = C3
    expect(notes4.some((n) => n.stringIndex === 1 && n.fret === 5 && n.midiNote === 43)).toBe(true); // D2 + 5 = G2
    expect(notes4.some((n) => n.stringIndex === 2 && n.fret === 3 && n.midiNote === 36)).toBe(true); // A1 + 3 = C2
    expect(notes4.some((n) => n.stringIndex === 3 && n.fret === 0 && n.midiNote === 28)).toBe(true); // Open E1

    const bass5Tuning = getTuningConfigByPresetId('5-bass-standard')!;
    const bass5Bars = structuredBarsToTabBars(
      [
        {
          steps: 8,
          notes: [
            { s: 5, f: 0, t: 0 }, // Low B0 = MIDI 23
            { s: 4, f: 0, t: 2 }, // E1 = MIDI 28
            { s: 1, f: 7, t: 4 }, // G2 + 7 = D3 = MIDI 50
          ],
        },
      ],
      bass5Tuning,
    );
    const reparsed5 = parseAsciiTabToBars(barsToAsciiTab(bass5Bars, bass5Tuning), bass5Tuning);
    const notes5 = reparsed5[0]!.columns.flatMap((c) => c.notes);
    expect(notes5.map((n) => [n.stringIndex, n.fret, n.midiNote])).toEqual([
      [4, 0, 23],
      [3, 0, 28],
      [0, 7, 50],
    ]);
  });
});

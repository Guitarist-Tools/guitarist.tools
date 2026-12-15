import { describe, expect, it } from 'vitest';
import {
  createBlankTabDocument,
  createEmptyBar,
  setDurationAtCursor,
  setDurationForRange,
  setFretAtCursor,
  setRestAtCursor,
  updateMeasureMeta,
} from './tabBuilder';
import {
  copyStepsToClipboard,
  pasteClipboardAtCursor,
  toggleDeadNoteAtCursor,
  toggleDottedNotes,
} from './tabAuthoringOps';
import { toggleDoubleDottedNotes } from './tabGp8Ops';
import { exportTabDocumentToMusicXml } from './tabExporters';
import { rebarScore, selectionMeter, wouldMoveSections } from './tabMeter';
import { resolveWorkingTabDraft, updateActiveTrackBars } from './tabTracks';
import {
  arrangeBarsToTimeSignature,
  fixAllSafeIssues,
  validateTabBar,
  validateTabScore,
} from './tabValidation';
import type { TabBar } from './tabModel';

const two = { startBar: 0, endBar: 1 };
const waltz = { beats: 3, beatType: 4 } as const;
const note = (fret: number, durationSteps = 1, stringIndex = 0) =>
  ({ fret, durationSteps, stringIndex, midiNote: 64 + fret - 5 * stringIndex });

function quarters(index: number) {
  const bar = createEmptyBar(index, 4, 4);
  bar.columns.forEach((column, i) => column.notes.push(note(index * 4 + i + 1)));
  return bar;
}

function change(...args: Parameters<typeof rebarScore>) {
  const result = rebarScore(...args);
  if (!result.ok) throw Error(result.reason);
  return result.tracks;
}

function frets(bars: TabBar[]) {
  return bars.map(bar => bar.columns.flatMap(col => col.notes.map(n => n.fret)));
}

describe('rebarScore', () => {
  it('keeps eight quarters in order, filling the ninth beat with a rest', () => {
    const original = [quarters(0), quarters(1)];
    const [bars] = change([original], two, waltz);
    expect(frets(bars!)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8]]);
    expect(bars!.every(b => b.stepsPerBar === 3 && validateTabBar(b).usedFraction === 1)).toBe(true);
    expect(bars![2]!.columns[2]).toMatchObject({ id: 'b2-s2', restDurationSteps: 1 });
    expect(original).toEqual([quarters(0), quarters(1)]);
  });

  it('preserves voices, markings and silence while splitting sustained notes and decomposing explicit rests', () => {
    const bar = createEmptyBar(0);
    bar.columns[0]!.restDurationSteps = 10;
    Object.assign(bar.columns[10]!, {
      notes: [{ ...note(7, 6), accent: true, technique: 'v' }, note(4, 2, 2)],
      dynamic: 'mf',
      chordName: 'C',
      pickStroke: 'down',
    });
    const rest = createEmptyBar(1);
    rest.columns[0]!.restDurationSteps = 16;
    rest.columns[1]!.annotation = 'rit.';
    const [bars] = change([[bar, rest]], two, waltz);
    // 10-sixteenth explicit rest decomposes into standard half (8) + eighth (2) rests
    expect(bars![0]!.columns[0]!.restDurationSteps).toBe(8);
    expect(bars![0]!.columns[8]!.restDurationSteps).toBe(2);
    expect(bars![0]!.columns[10]).toMatchObject({
      dynamic: 'mf',
      chordName: 'C',
      pickStroke: 'down',
      notes: [{ ...note(7, 2), accent: true, technique: 'v' }, note(4, 2, 2)],
    });
    expect(bars![1]!.columns[0]!.notes).toEqual([{ ...note(7, 4), tied: true, technique: 'v' }]);
    expect(bars![1]!.columns[4]!.restDurationSteps).toBe(8);
    expect(bars![1]!.columns[5]!.annotation).toBe('rit.');
    expect(bars![2]!.columns[0]!.restDurationSteps).toBe(8);
    expect(bars!.every(b => validateTabBar(b).isValid)).toBe(true);
  });

  it('offers continuous 7/4 for a labeled run of eighths and preserves the original section behavior by default', () => {
    const original = Array.from({ length: 7 }, (_, i) => {
      const bar = createEmptyBar(i, 4, 8);
      bar.columns.forEach((col, j) => col.notes.push(note((8 * i + j) % 12)));
      return bar;
    });
    original[0]!.section = 'A';
    original[4]!.section = 'B';
    original[4]!.columns[0]!.annotation = 'palm mute';
    const range = { startBar: 0, endBar: 6 };
    const meter = { beats: 7, beatType: 4 } as const;
    expect(wouldMoveSections([original], range, meter)).toBe(true);
    const [preserved] = change([original], range, meter);
    expect(frets(preserved!).map(notes => notes.length)).toEqual([14, 14, 4, 14, 10]);
    expect(preserved![2]!.columns.map(c => c.restDurationSteps).filter(Boolean)).toEqual([8, 2]);
    expect(preserved![3]!.section).toBe('B');

    const [continuous] = change([original], range, { ...meter, sectionMode: 'continuous' });
    expect(continuous).toHaveLength(4);
    expect(continuous![0]!.section).toBe('A');
    expect(continuous![2]!.columns[4]!.annotation).toBe('B · palm mute');
    const columns = continuous!.flatMap(bar => bar.columns);
    expect(columns.every(col => !col.restDurationSteps)).toBe(true);
    expect(columns.map(col => col.notes)).toEqual(original.flatMap(bar => bar.columns.map(col => col.notes)));
    expect(original[4]!.columns[0]!.annotation).toBe('palm mute');
  });

  it('keeps aligned labels on downbeats, including after intervening pauses and section labels', () => {
    const bars = [0, 1, 2, 3, 4].map(quarters);
    bars[1]!.section = 'B';
    bars[1]!.columns[0]!.notes = [];
    bars[1]!.columns[0]!.restDurationSteps = 1;
    bars[2]!.section = 'C';
    bars[2]!.columns[0]!.notes = [];
    bars[3]!.section = 'D';
    bars[3]!.columns[0]!.annotation = 'soft';
    const [out] = change([bars], { startBar: 0, endBar: 4 }, { ...waltz, sectionMode: 'continuous' });
    expect(out![1]!.columns[1]).toMatchObject({ annotation: 'B', restDurationSteps: 1 });
    expect(out![2]!.columns[2]).toMatchObject({ annotation: 'C', restDurationSteps: 1 });
    expect(out![4]!.section).toBe('D');
    expect(out![4]!.columns[0]!.annotation).toBe('soft');
  });

  it('resets the section offset at structural marks on any part and checks the whole selection', () => {
    const lead = [0, 1, 2, 3, 4, 5].map(quarters);
    const bass = [0, 1, 2, 3, 4, 5].map(quarters);
    bass[0]!.repeatEnd = 2;
    lead[1]!.section = 'A';
    lead[4]!.section = 'B';
    lead[5]!.section = 'C';
    const range = { startBar: 0, endBar: 5 };
    expect(wouldMoveSections([lead, bass], { ...range, endBar: 4 }, waltz)).toBe(false);
    expect(wouldMoveSections([lead, bass], range, waltz)).toBe(true);
    const [out] = change([lead, bass], range, { ...waltz, sectionMode: 'continuous' });
    expect(out![2]!.section).toBe('A');
    expect(out![6]!.section).toBe('B');
    expect(out![7]!.columns[1]!.annotation).toBe('C');
    bass[5]!.bpm = 100;
    expect(wouldMoveSections([lead, bass], range, waltz)).toBe(false);
    const [fixed] = change([lead, bass], range, { ...waltz, sectionMode: 'continuous' });
    expect(fixed![8]!.section).toBe('C');
  });

  it('measures partial selections in the target beat unit and avoids repeating identical text', () => {
    const bars = [quarters(0), createEmptyBar(1, 6, 6, { beatType: 8 }), quarters(2)];
    bars[2]!.section = 'Solo';
    bars[2]!.columns[0]!.annotation = 'Solo';
    const range = { startBar: 1, endBar: 2 };
    expect(wouldMoveSections([bars], range, waltz)).toBe(false);
    const meter = { beats: 7, beatType: 8, sectionMode: 'continuous' } as const;
    expect(wouldMoveSections([bars], range, meter)).toBe(true);
    const [out] = change([bars], range, meter);
    expect(out![0]).toEqual(bars[0]);
    expect(out![1]!.columns[6]!.annotation).toBe('Solo');
  });

  it('rejects an oversized combined annotation without losing text', () => {
    const bars = [0, 1].map(quarters);
    bars[1]!.section = 'B';
    bars[1]!.columns[0]!.annotation = 'a'.repeat(120);
    expect(rebarScore([bars], two, { ...waltz, sectionMode: 'continuous' }))
      .toEqual({ ok: false, reason: 'tabs.meterAnnotationTooLong' });
    expect(bars[1]!.section).toBe('B');
    expect(bars[1]!.columns[0]!.annotation).toHaveLength(120);
  });

  it('ignores whitespace-only sections, deduplicates trimmed annotations, and guards invalid meters in wouldMoveSections', () => {
    const blankLabeled = [quarters(0), quarters(1)];
    blankLabeled[1]!.section = '   ';
    blankLabeled[1]!.columns[0]!.annotation = 'let ring';
    expect(wouldMoveSections([blankLabeled], two, waltz)).toBe(false);
    const [reflowed] = change([blankLabeled], two, { ...waltz, sectionMode: 'continuous' });
    expect(reflowed![1]!.columns[1]!.annotation).toBe('let ring');
    expect(reflowed![1]!.section).toBeUndefined();

    const paddedDuplicate = [quarters(0), quarters(1)];
    paddedDuplicate[1]!.section = '  Solo  ';
    paddedDuplicate[1]!.columns[0]!.annotation = 'Solo ';
    expect(wouldMoveSections([paddedDuplicate], two, waltz)).toBe(true);
    const [deduped] = change([paddedDuplicate], two, { ...waltz, sectionMode: 'continuous' });
    expect(deduped![1]!.columns[1]!.annotation).toBe('Solo');

    const withSection = [quarters(0), quarters(1)];
    withSection[1]!.section = 'Chorus';
    expect(wouldMoveSections([withSection], two, { beats: 0, beatType: 4 })).toBe(false);
    expect(wouldMoveSections([withSection], two, { beats: -3, beatType: 4 })).toBe(false);
    expect(wouldMoveSections([withSection], two, { beats: 3.5, beatType: 4 })).toBe(false);
    expect(wouldMoveSections([withSection], two, { beats: 3, beatType: 0 as never })).toBe(false);
    expect(wouldMoveSections([withSection], two, { beats: 3, beatType: 2.5 as never })).toBe(false);
  });

  it('uses exact subdivisions across unequal part lengths and mixed source meters', () => {
    const lead = createEmptyBar(0, 4, 12);
    lead.columns[1]!.notes = [note(1)];
    const bass = createEmptyBar(0, 4, 8);
    bass.columns[1]!.notes = [note(2)];
    const odd = createEmptyBar(1, 7, 7, { beatType: 8 });
    odd.columns[6]!.notes = [note(3)];
    expect(selectionMeter([bass, odd], two)).toBe('');
    const parts = change([[lead], [bass, odd]], two, { beats: 5, beatType: 8 });
    for (const bars of parts) {
      expect(bars).toHaveLength(3);
      expect(bars.every(b => b.stepsPerBar === 15 && b.beatType === 8)).toBe(true);
      expect(selectionMeter(bars, two)).toBe('5/8');
    }
    expect(parts[0]![0]!.columns[2]!.notes).toEqual([note(1, 2)]);
    expect(parts[1]![0]!.columns[3]!.notes).toEqual([note(2, 3)]);
    expect(parts[1]![2]!.columns[12]!.notes).toEqual([note(3, 3)]);
  });

  it('pads at tempo, section and repeat boundaries in either part and preserves the unselected bars', () => {
    const lead = [0, 1, 2, 3].map(quarters);
    const bass = [0, 1, 2, 3].map(quarters);
    Object.assign(bass[1]!, { repeatStart: true, repeatEnd: 3 });
    Object.assign(lead[2]!, { bpm: 95, section: 'Solo', doubleBarline: true });
    const parts = change([lead, bass], { startBar: 1, endBar: 2 }, waltz);
    for (const bars of parts) {
      expect(frets(bars)).toEqual([[1, 2, 3, 4], [5, 6, 7], [8], [9, 10, 11], [12], [13, 14, 15, 16]]);
      expect(bars[0]).toEqual(lead[0]);
      expect(bars[2]!.columns[1]!.restDurationSteps).toBe(2);
      expect(bars[5]).toMatchObject({ beats: 4, barNumber: 6 });
    }
    expect(parts[1]![1]!.repeatStart).toBe(true);
    expect(parts[1]![2]!.repeatEnd).toBe(3);
    expect(parts[0]![3]).toMatchObject({ bpm: 95, section: 'Solo' });
    expect(parts[0]![4]!.doubleBarline).toBe(true);
  });

  it('preserves blank sustain bars only when followed by a matching tied continuation and stops at an explicit rest', () => {
    const chord = createEmptyBar(0, 4, 4);
    chord.columns[0]!.notes = [note(5, 4), note(3, 2, 1)];
    const sustain = createEmptyBar(1, 4, 4);
    const release = createEmptyBar(2, 4, 4);
    release.columns[0]!.notes = [{ ...note(5, 4), tied: true }];

    const [bars] = change([[chord, sustain, release]], { startBar: 0, endBar: 2 }, waltz);
    expect(bars).toHaveLength(4);
    expect(bars![1]!.columns[0]!.notes).toEqual([{ ...note(5), tied: true }]);
    expect(bars![1]!.columns[1]!.notes).toEqual([{ ...note(5, 2), tied: true }]);
    expect(bars![2]!.columns[0]!.notes).toEqual([{ ...note(5, 2), tied: true }]);
    expect(bars![2]!.columns[2]!.notes).toEqual([{ ...note(5, 1), tied: true }]);
    expect(bars![3]!.columns[0]!.notes).toEqual([{ ...note(5, 3), tied: true, dotted: true }]);
    expect(sustain.columns[0]!.notes).toEqual([]);

    sustain.columns[0]!.restDurationSteps = 4;
    const [silent] = change([[chord, sustain]], two, waltz);
    expect(silent![1]!.columns[1]!.restDurationSteps).toBe(2);
    expect(silent![2]!.columns[0]!.notes).toEqual([]);
  });

  it('resolves held voices across a selection boundary without rewriting unselected bars', () => {
    const release = createEmptyBar(3, 4, 4);
    release.columns[0]!.notes = [{ ...note(4, 4), tied: true }];
    const held = [quarters(0), createEmptyBar(1, 4, 4), createEmptyBar(2, 4, 4), release];
    // Changing Bar 2..3 bridges the blank sustain bar into Bar 3's tied continuation
    const [bars] = change([held], { startBar: 2, endBar: 3 }, waltz);
    expect(bars!.slice(0, 2)).toEqual(held.slice(0, 2));
    expect(bars![2]!.columns[0]!.notes).toEqual([{ ...note(4, 3), tied: true, dotted: true }]);
    expect(validateTabScore(bars!).issues).toEqual([]);
    expect(fixAllSafeIssues(bars!)).toEqual(bars);

    const stopped = [...bars!];
    stopped[1] = createEmptyBar(1, 4, 4);
    stopped[1].columns[0]!.restDurationSteps = 4;
    expect(validateTabScore(stopped).issues.map(issue => issue.code)).toContain('dangling-tie');

    // Outgoing tie through a blank sustain bar into a tied bar rejects when boundary padding disconnects it
    expect(rebarScore([held], { startBar: 0, endBar: 0 }, waltz))
      .toEqual({ ok: false, reason: 'tabs.meterConflict' });
  });

  it('does not corrupt unwritten blank bars on a fresh 4-bar tab when changing Bar 1 or Ctrl+A to 3/4', () => {
    const doc = createBlankTabDocument('Fresh', null, 120);
    // Author a quarter note at step 12..16 (ending directly on Bar 1's barline)
    const authored = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 12, stringIndex: 0 }, 5, '1/4');

    // Changing only Bar 1 from 4/4 -> 3/4 succeeds cleanly without false meterConflict
    const [singleBarChanged] = change([authored], { startBar: 0, endBar: 0 }, waltz);
    expect(singleBarChanged).toHaveLength(5);
    expect(singleBarChanged![0]!.beats).toBe(3);
    expect(singleBarChanged![1]!.beats).toBe(3);
    expect(singleBarChanged![1]!.columns[0]!.notes[0]).toMatchObject({ fret: 5, durationSteps: 4 });
    // Bars 2-4 (now indices 2..4) stay clean blank 4/4 bars with zero phantom ties or rests
    for (const trailing of singleBarChanged!.slice(2)) {
      expect(trailing.beats).toBe(4);
      expect(trailing.columns.every(c => c.notes.length === 0 && !c.restDurationSteps)).toBe(true);
    }

    // Ctrl+A -> 3/4 leaves unwritten trailing bars completely clean (no phantom ties or rests)
    const [allChanged] = change([authored], { startBar: 0, endBar: 3 }, waltz);
    expect(allChanged!.every(b => b.beats === 3)).toBe(true);
    expect(allChanged!.flatMap(b => b.columns.flatMap(c => c.notes)).filter(n => n.tied)).toEqual([]);
    for (const trailing of allChanged!.slice(2)) {
      expect(trailing.columns.every(c => c.notes.length === 0 && !c.restDurationSteps)).toBe(true);
    }
  });

  it('validates outgoing barline ties using destination column index rather than stale source stepInBar', () => {
    // Valid barline tie whose source stepInBar (2) changes to destination colIdx (0) in 2/4 (grid=2)
    const bar0 = createEmptyBar(0, 4, 4);
    bar0.columns[0]!.notes = [note(5, 2)];
    bar0.columns[2]!.notes = [note(6, 2)];
    const bar1 = createEmptyBar(1, 4, 4);
    bar1.columns[0]!.notes = [note(6, 2)];
    bar1.columns[2]!.notes = [note(7, 2)];
    const bar2 = createEmptyBar(2, 4, 4);
    bar2.columns[0]!.notes = [{ ...note(7, 2), tied: true }];

    const [valid] = change([[bar0, bar1, bar2]], two, { beats: 2, beatType: 4 });
    expect(valid).toHaveLength(5);
    expect(valid![3]!.columns[0]!.stepInBar).toBe(0);
    expect(valid![3]!.columns[0]!.notes[0]).toMatchObject({ fret: 7, durationSteps: 2 });
    expect(validateTabScore(valid!).issues).toEqual([]);

    // Rejected non-barline note: source stepInBar=2 + dur=1 === 3 (grid), but dest colIdx=0 + dur=1 !== 3
    const nonBarline0 = createEmptyBar(0, 4, 4);
    nonBarline0.columns[0]!.notes = [note(5, 4)];
    const nonBarline1 = createEmptyBar(1, 4, 4);
    nonBarline1.columns[2]!.notes = [note(7, 1)];
    const nonBarline2 = createEmptyBar(2, 4, 4);
    nonBarline2.columns[0]!.notes = [{ ...note(7, 1), tied: true }];

    expect(rebarScore([[nonBarline0, nonBarline1, nonBarline2]], two, waltz))
      .toEqual({ ok: false, reason: 'tabs.meterConflict' });
  });

  it('clears stale duration flags and places entry/exit articulations cleanly when splitting across barlines', () => {
    // 1. Dotted + tuplet + accent + hammer-on split 2 + 4 across 3/4 barline into target fret 9
    const bar0 = createEmptyBar(0, 4, 16);
    bar0.columns[10]!.notes = [{
      ...note(7, 6),
      dotted: true,
      doubleDotted: true,
      tuplet: 3,
      accent: true,
      technique: 'h',
    }];
    const bar1 = createEmptyBar(1, 4, 16);
    bar1.columns[0]!.notes = [note(9, 4)];
    const [hpBars] = change([[bar0, bar1]], two, waltz);
    const attack = hpBars![0]!.columns[10]!.notes[0]!;
    const cont = hpBars![1]!.columns[0]!.notes[0]!;
    expect(attack).toMatchObject({ fret: 7, durationSteps: 2, accent: true });
    expect(attack.dotted).toBeUndefined();
    expect(attack.doubleDotted).toBeUndefined();
    expect(attack.tuplet).toBeUndefined();
    expect(attack.technique).toBeUndefined();
    expect(cont).toMatchObject({ fret: 7, durationSteps: 4, tied: true, technique: 'h' });
    expect(cont.dotted).toBeUndefined();
    expect(cont.doubleDotted).toBeUndefined();
    expect(cont.tuplet).toBeUndefined();
    expect(validateTabScore(hpBars!).issues).toEqual([]);

    const doc = { ...createBlankTabDocument(), bars: hpBars! };
    const xml = exportTabDocumentToMusicXml(doc);
    expect(xml).toContain('<hammer-on type="start">H</hammer-on>');
    expect(xml).not.toContain('<time-modification>');

    // 2. Exact dotted split (3 + 3 sixteenths) re-derives dotted: true and moves pull-off to final chunk
    const pBar0 = createEmptyBar(0, 4, 16);
    pBar0.columns[9]!.notes = [{ ...note(9, 6), dotted: true, technique: 'p' }];
    const pBar1 = createEmptyBar(1, 4, 16);
    pBar1.columns[0]!.notes = [note(7, 4)];
    const [poBars] = change([[pBar0, pBar1]], two, waltz);
    expect(poBars![0]!.columns[9]!.notes[0]).toMatchObject({ fret: 9, durationSteps: 3, dotted: true });
    expect(poBars![0]!.columns[9]!.notes[0]!.technique).toBeUndefined();
    expect(poBars![1]!.columns[0]!.notes[0]).toMatchObject({
      fret: 9,
      durationSteps: 3,
      tied: true,
      dotted: true,
      technique: 'p',
    });
    expect(validateTabScore(poBars!).issues).toEqual([]);

    // 3. Entry slide & pre-bend stay on attack; exit slide & release bend move to final chunk
    const artBar = createEmptyBar(0, 4, 16);
    artBar.columns[10]!.notes = [
      { ...note(5, 6, 0), technique: 's', slideKind: 'in-below', harmonic: 'natural' },
      { ...note(7, 6, 1), technique: 's', slideKind: 'out-down', ghost: true },
      { ...note(9, 6, 2), technique: 'b', bendStyle: 'pre-bend', bendSemitones: 2 },
      { ...note(11, 6, 3), technique: 'b', bendStyle: 'bend-release', bendSemitones: 2 },
    ];
    const [artBars] = change([[artBar]], { startBar: 0, endBar: 0 }, waltz);
    const atk = artBars![0]!.columns[10]!.notes;
    const fin = artBars![1]!.columns[0]!.notes;
    expect(atk.find(n => n.stringIndex === 0)).toMatchObject({ technique: 's', slideKind: 'in-below', harmonic: 'natural' });
    expect(fin.find(n => n.stringIndex === 0)!.slideKind).toBeUndefined();
    expect(atk.find(n => n.stringIndex === 1)).toMatchObject({ ghost: true });
    expect(atk.find(n => n.stringIndex === 1)!.slideKind).toBeUndefined();
    expect(fin.find(n => n.stringIndex === 1)).toMatchObject({ tied: true, technique: 's', slideKind: 'out-down' });
    expect(atk.find(n => n.stringIndex === 2)).toMatchObject({ technique: 'b', bendStyle: 'pre-bend', bendSemitones: 2 });
    expect(fin.find(n => n.stringIndex === 2)!.bendStyle).toBeUndefined();
    expect(atk.find(n => n.stringIndex === 3)).toMatchObject({ technique: 'b', bendStyle: 'bend', bendSemitones: 2 });
    expect(fin.find(n => n.stringIndex === 3)).toMatchObject({ tied: true, technique: 'b', bendStyle: 'bend-release', bendSemitones: 2 });
  });

  it('ignores out-of-bounds bar indices in selectionMeter for unequal track bar counts', () => {
    const shortWaltz = [createEmptyBar(0, 3, 12), createEmptyBar(1, 3, 12)];
    const longWaltz = [
      createEmptyBar(0, 3, 12),
      createEmptyBar(1, 3, 12),
      createEmptyBar(2, 3, 12),
      createEmptyBar(3, 3, 12),
    ];
    expect(selectionMeter(shortWaltz, { startBar: 0, endBar: 3 })).toBe('3/4');
    expect(selectionMeter(longWaltz, { startBar: 0, endBar: 3 })).toBe('3/4');
    expect(selectionMeter(shortWaltz, { startBar: 3, endBar: 3 })).toBe('');
  });

  it('requires matching downbeats across parts while allowing equivalent grids', () => {
    const lead = [createEmptyBar(0, 3, 3), quarters(1)];
    const bass = [createEmptyBar(0, 4, 4), quarters(1)];
    expect(rebarScore([lead, bass], two, waltz)).toEqual({ ok: false, reason: 'tabs.meterConflict' });
    bass[0] = createEmptyBar(0, 6, 6, { beatType: 8 });
    const parts = change([lead, bass], two, waltz);
    for (const bars of parts) expect(bars[1]!.columns[0]!.notes).toEqual([note(5, 2)]);
  });

  it('allows multi-track Bar Arranger repair when overlap stays within the bar, and refuses cross-bar shifts', () => {
    // In-bar overlap on Track 1 (col 0 dur 4 overlaps col 2 dur 2; col 12 dur 4 stays at 12)
    const lead = [createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)];
    lead[0]!.columns[0]!.notes = [note(5, 4)];
    lead[0]!.columns[2]!.notes = [note(7, 2)];
    lead[0]!.columns[12]!.notes = [note(9, 4)];
    lead[1]!.columns[0]!.notes = [note(12, 4)];

    const bass = [createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)];
    bass[0]!.columns[0]!.notes = [note(0, 4, 5)];
    bass[1]!.columns[0]!.notes = [note(2, 4, 5)];

    const [repairedLead, repairedBass] = change([lead, bass], two, { beats: 4, beatType: 4 }, true);
    expect(repairedLead![0]!.columns[4]!.notes[0]).toMatchObject({ fret: 7, durationSteps: 2 });
    expect(repairedLead![0]!.columns[12]!.notes[0]).toMatchObject({ fret: 9, durationSteps: 4 });
    // Bar 2 downbeats stay synchronized across both tracks
    expect(repairedLead![1]!.columns[0]!.notes[0]).toMatchObject({ fret: 12 });
    expect(repairedBass![1]!.columns[0]!.notes[0]).toMatchObject({ fret: 2 });

    // Cross-bar overlap that would push Bar 2's downbeat in Track 1 alone is still rejected
    const overlapping = [quarters(0), quarters(1)];
    overlapping[0]!.columns[0]!.notes[0]!.durationSteps = 2;
    const aligned = [quarters(0), quarters(1)];
    expect(rebarScore([overlapping, aligned], two, waltz, true))
      .toEqual({ ok: false, reason: 'tabs.meterConflict' });
  });

  it('skips auto-filling anacrusis, freeTime, and blank bars with explicit rests', () => {
    const pickup = createEmptyBar(0, 4, 16);
    pickup.anacrusis = true;
    pickup.columns[0]!.notes = [note(5, 4)];
    const free = createEmptyBar(1, 4, 16);
    free.freeTime = true;
    free.columns[0]!.notes = [note(7, 4)];
    const [bars] = change([[pickup, free]], two, waltz);
    expect(bars!.every(b => b.columns.every(c => !c.restDurationSteps))).toBe(true);
  });

  it('splits explicit rests cleanly across setFretAtCursor, setRestAtCursor, setDuration, dead notes, and paste', () => {
    const restBar = createEmptyBar(0, 3, 12);
    restBar.columns[0]!.restDurationSteps = 12;

    // setFretAtCursor splits surrounding rest without overlaps or overwriting note columns
    const withFret = setFretAtCursor([restBar], { barIndex: 0, stepInBar: 4, stringIndex: 0 }, 3, '1/4');
    expect(withFret[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0, 4], [8, 4]]);

    // setRestAtCursor splits surrounding explicit rest instead of silently refusing
    const splitRest = setRestAtCursor([restBar], { barIndex: 0, stepInBar: 4, stringIndex: 0 }, '1/8');
    expect(splitRest[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0, 4], [4, 2], [6, 2], [8, 4]]);

    // setDurationAtCursor extending a note into trailing rests clears/splits them
    const extended = setDurationAtCursor(withFret, { barIndex: 0, stepInBar: 4, stringIndex: 0 }, '1/2');
    expect(extended[0]!.columns[4]!.notes[0]!.durationSteps).toBe(8);
    expect(extended[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0, 4]]);
    expect(validateTabBar(extended[0]!).isValid).toBe(true);

    // setDurationForRange clears overlapping trailing rests
    const rangeExtended = setDurationForRange(
      withFret,
      { startBar: 0, startStep: 4, endBar: 0, endStep: 4 },
      '1/2',
    );
    expect(rangeExtended[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0, 4]]);

    // toggleDeadNoteAtCursor splits surrounding explicit rests
    const withDead = toggleDeadNoteAtCursor([restBar], { barIndex: 0, stepInBar: 4, stringIndex: 0 }, '1/4');
    expect(withDead[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0, 4], [8, 4]]);

    // pasteClipboardAtCursor splits surrounding explicit rests
    const clip = copyStepsToClipboard(withFret, { barIndex: 0, stepInBar: 4, stringIndex: 0 }, null);
    const pasted = pasteClipboardAtCursor([restBar], { barIndex: 0, stepInBar: 4, stringIndex: 0 }, clip!);
    expect(pasted[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0, 4], [8, 4]]);
  });

  it('aligns validateTabScore issue code with barline-overflow message on rest-bearing overflowing bars', () => {
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[0]!.restDurationSteps = 12;
    bar.columns[12]!.restDurationSteps = 8; // extends to step 20 (> 16)
    const report = validateTabScore([bar]);
    const issue = report.issues.find(i => i.code === 'barline-overflow' || i.code === 'bar-overfilled');
    expect(issue?.code).toBe('barline-overflow');
    expect(issue?.message).toContain('extends past the end');
  });

  it('arranges mixed bars using the same conversion without compacting internal gaps', () => {
    const bar = createEmptyBar(0, 3, 3);
    bar.columns[0]!.notes = [note(1)];
    const next = quarters(1);
    expect(arrangeBarsToTimeSignature([bar, next])).toEqual(change([[bar, next]], two, waltz)[0]);
    expect(frets(arrangeBarsToTimeSignature([bar, next]))).toEqual([[1], [5, 6, 7], [8]]);
  });

  it('refuses impossible grids, non-integer beats, conflicting attacks and ties disconnected by boundary padding', () => {
    const huge = [createEmptyBar(0, 4, 97), createEmptyBar(1, 4, 83)];
    expect(rebarScore([huge], two, waltz)).toEqual({ ok: false, reason: 'tabs.meterTooDense' });

    const fractionalBeats = [{ ...createEmptyBar(0, 4, 16), beats: 3.5 }];
    expect(rebarScore([fractionalBeats], { startBar: 0, endBar: 0 }, waltz))
      .toEqual({ ok: false, reason: 'tabs.meterTooDense' });

    const bars = [quarters(0), quarters(1)];
    bars[0]!.columns[2]!.notes[0]!.durationSteps = 2;
    expect(rebarScore([bars], two, waltz)).toEqual({ ok: false, reason: 'tabs.meterConflict' });
    bars[0] = quarters(0);
    bars[1]!.columns[0]!.notes = [{ ...note(4), tied: true }];
    expect(rebarScore([bars], { startBar: 0, endBar: 0 }, waltz)).toEqual({ ok: false, reason: 'tabs.meterConflict' });
    expect(bars[1]!.columns[0]!.notes[0]!.tied).toBe(true);
  });

  it('restores saved bars cleanly when draft state is discarded', () => {
    const saved = createBlankTabDocument('Saved', null, 120);
    const editedBars = setFretAtCursor(saved.bars, { barIndex: 0, stepInBar: 0, stringIndex: 0 }, 7, '1/4');
    const draftDoc = updateActiveTrackBars(saved, editedBars);
    const dirtyState = resolveWorkingTabDraft(saved, { tabId: saved.id, doc: draftDoc, dirty: true }, null);
    expect(dirtyState.isDirty).toBe(true);
    expect(dirtyState.workingTab!.bars[0]!.columns[0]!.notes[0]!.fret).toBe(7);

    const discarded = resolveWorkingTabDraft(saved, null, null);
    expect(discarded.isDirty).toBe(false);
    expect(discarded.workingTab!.bars[0]!.columns[0]!.notes).toEqual([]);
  });

  it('clears overlapping explicit rests when toggling dotted or double-dotted durations on', () => {
    // 3/4 bar with quarter note at step 0 (dur 4) followed by explicit half rest [4, 8]
    const bar = createEmptyBar(0, 3, 12);
    bar.columns[0]!.notes = [note(5, 4)];
    bar.columns[4]!.restDurationSteps = 8;

    // Dotted quarter extends to 6 steps -> splits trailing rest cleanly into [6, 2], [8, 4]
    const dotted = toggleDottedNotes([bar], { barIndex: 0, stepInBar: 0, stringIndex: 0 }, null);
    expect(dotted[0]!.columns[0]!.notes[0]).toMatchObject({ dotted: true, durationSteps: 6 });
    expect(dotted[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[6, 2], [8, 4]]);
    expect(validateTabBar(dotted[0]!).isValid).toBe(true);

    // Double-dotted quarter extends to 7 steps -> splits trailing rest cleanly into [7, 1], [8, 4]
    const dblDotted = toggleDoubleDottedNotes([bar], { barIndex: 0, stepInBar: 0, stringIndex: 0 }, null);
    expect(dblDotted[0]!.columns[0]!.notes[0]).toMatchObject({ doubleDotted: true, durationSteps: 7 });
    expect(dblDotted[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[7, 1], [8, 4]]);
    expect(validateTabBar(dblDotted[0]!).isValid).toBe(true);
  });

  it('reflows across consecutive bars sharing a multi-bar volta bracket and splits when volta changes', () => {
    const v1a = quarters(0);
    const v1b = quarters(1);
    const v2 = quarters(2);
    v1a.volta = 1;
    v1b.volta = 1;
    v2.volta = 2;

    const [bars] = change([[v1a, v1b, v2]], { startBar: 0, endBar: 2 }, waltz);
    // First ending (8 quarters across 2 bars) reflows continuously into 3 bars of 3/4, all volta: 1
    // Second ending (4 quarters) starts fresh at bar index 3 as 2 bars of 3/4, both volta: 2
    expect(bars).toHaveLength(5);
    expect(frets(bars!)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8], [9, 10, 11], [12]]);
    expect(bars!.slice(0, 3).every(b => b.volta === 1)).toBe(true);
    expect(bars!.slice(3).every(b => b.volta === 2)).toBe(true);
  });

  it('recomputes exact doubleDotted, carries sustained ornaments, moves fade-out, and anchors end metadata', () => {
    // 14-step note starting at step 5 in 4/4 -> split across 3/4 barline into 7 (doubleDotted!) + 7 (doubleDotted!)
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[5]!.notes = [{
      ...note(7, 14),
      technique: 'v',
      vibratoKind: 'wide',
      tremoloPick: '1/16',
      trillFret: 9,
      fade: 'out',
    }];
    const [split] = change([[bar]], { startBar: 0, endBar: 0 }, waltz);
    const attack = split![0]!.columns[5]!.notes[0]!;
    const finalChunk = split![1]!.columns[0]!.notes[0]!;
    expect(attack).toMatchObject({
      durationSteps: 7,
      doubleDotted: true,
      technique: 'v',
      vibratoKind: 'wide',
      tremoloPick: '1/16',
      trillFret: 9,
    });
    expect(attack.fade).toBeUndefined();
    expect(finalChunk).toMatchObject({
      durationSteps: 7,
      tied: true,
      doubleDotted: true,
      technique: 'v',
      vibratoKind: 'wide',
      tremoloPick: '1/16',
      trillFret: 9,
      fade: 'out',
    });

    // updateMeasureMeta splits 4/4 bar into 2 bars of 3/4 and puts end-anchored markers on result.endBar
    const full = createEmptyBar(0, 4, 16);
    full.columns[0]!.notes = [note(5, 16)];
    const updated = updateMeasureMeta([full], 0, {
      beats: 3,
      beatType: 4,
      section: 'Bridge',
      repeatEnd: 2,
      doubleBarline: true,
      fermata: true,
    });
    expect(updated).toHaveLength(2);
    expect(updated[0]!.section).toBe('Bridge');
    expect(updated[0]!.repeatEnd).toBeUndefined();
    expect(updated[0]!.doubleBarline).toBeUndefined();
    expect(updated[0]!.fermata).toBeUndefined();
    expect(updated[1]).toMatchObject({ repeatEnd: 2, doubleBarline: true, fermata: true });

    // Non-integer meter.beatType is rejected cleanly
    expect(rebarScore([[createEmptyBar(0)]], { startBar: 0, endBar: 0 }, { beats: 3, beatType: 2.5 as never }))
      .toEqual({ ok: false, reason: 'tabs.meterConflict' });
  });
});

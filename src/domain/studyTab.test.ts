import { describe, expect, it } from 'vitest';
import { newStudy, validateMaterial } from './studies';
import { resolveStudy } from './studyTimeline';
import { blankTab, tabFromDocument, visibleTabLibrary } from './studyTab';
import { createBlankTabDocument, createDefaultTabLibrary, createEmptyBar, updateMeasureMeta } from './tabBuilder';
import { DEFAULT_BASS_TUNING_CONFIG } from './tuning';

describe('study tab sources', () => {
  it('preserves rhythm, technique, tempo changes and inherited markings across long excerpts', () => {
    const doc = createBlankTabDocument('Line');
    const bars = Array.from({ length: 18 }, (_, i) => createEmptyBar(i));
    Object.assign(bars[0]!, { bpm: 103, tripletFeel: '8th', keySignature: 'F' });
    Object.assign(bars[17]!, { beats: 7, beatType: 8, bpm: 78 });
    const note = { stringIndex: 1, midiNote: 47, fret: 4, durationSteps: 2, finger: '3' as const, technique: 'h' as const };
    bars[17]!.columns[0]!.notes = [note];
    bars[17]!.columns[0]!.pickStroke = 'up';
    const part = { id: 'part', name: 'Bass', role: 'bass' as const, tuning: DEFAULT_BASS_TUNING_CONFIG, bars, capo: 2 };
    doc.tracks = [part];
    const tab = tabFromDocument(doc, part, 2);
    expect(validateMaterial(tab)).toBe(true);
    expect(tab).toMatchObject({ bpm: 103, instrument: 'bass', capo: 2, source: { from: 2, to: 18, trackId: 'part' } });
    expect(tab.bars).toHaveLength(17);
    expect(tab.bars[0]).toMatchObject({ index: 0, barNumber: 2, tripletFeel: '8th', keySignature: 'F' });
    expect(tab.bars[16]).toMatchObject({ beats: 7, beatType: 8, bpm: 78 });
    expect(tab.bars[16]!.columns[0]).toMatchObject({ barIndex: 16, notes: [note], pickStroke: 'up' });
    note.fret = 9;
    expect(tab.bars[16]!.columns[0]!.notes[0]!.fret).toBe(4);
    expect(() => tabFromDocument(doc, part, 2, 19)).toThrow(RangeError);
  });

  it('uses the authored meter, instrument and tuning when creating a new score', () => {
    const study = newStudy('bass');
    study.meters = [{ beats: 7, unit: 8, groups: [3, 2, 2] }, { beats: 2, unit: 2, groups: [1, 1] },
      { beats: 17, unit: 16, groups: [4, 4, 4, 5] }];
    const tab = blankTab(study, 'Line');
    expect(validateMaterial(tab)).toBe(true);
    expect(tab.bars[0]).toMatchObject({ beats: 7, beatType: 8, stepsPerBar: 14 });
    expect(tab.bars[1]).toMatchObject({ beats: 2, beatType: 2, stepsPerBar: 16 });
    expect(tab.bars[2]).toMatchObject({ beats: 17, beatType: 16, stepsPerBar: 17 });
    expect(updateMeasureMeta(tab.bars, 2, { section: 'B' })[2]!.columns).toEqual(tab.bars[2]!.columns);
    const pass = resolveStudy({ ...study, tab });
    expect(pass.bars.map(b => b.meter)).toEqual(study.meters);
    expect(pass.duration).toBeCloseTo((7/8 + 1 + 17/16) * 4 * 60 / study.bpm);
    expect(tab.tuning).toEqual(study.tuning);
  });

  it('filters untouched examples without mutating the library or hiding personal work', () => {
    const library = createDefaultTabLibrary();
    library.tabs.push(createBlankTabDocument('Personal', 'folder-metal-sub'));
    library.tabs[1]!.updatedAt = '2026-10-01';
    const visible = visibleTabLibrary(library, 'advanced');
    expect(visible.tabs.map(tab => tab.title)).toEqual([library.tabs[1]!.title, 'Personal']);
    expect(visible.tabs.every(tab => tab.folderId === null)).toBe(true);
    expect(visible.folders.map(folder => folder.name)).toEqual(['Songs']);
    expect(visibleTabLibrary(library, 'classic')).toBe(library);
    expect(library.tabs[2]!.folderId).toBe('folder-metal-sub');
  });
});

import { describe, expect, it } from 'vitest';
import { duplicateStudy, makeMetronome, newStudy, reviseStudy, validateMaterial, validateStudy } from './studies';
import { resolveStudy, studyPulses } from './studyTimeline';
import { blankTab, exerciseFromTab, tabFromDocument, tabReaderStudy, visibleTabLibrary } from './studyTab';
import { getActiveDocumentTrack } from './tabTracks';
import { createBlankTabDocument, createDefaultTabLibrary, createEmptyBar, updateMeasureMeta } from './tabBuilder';
import { DEFAULT_BASS_TUNING_CONFIG } from './tuning';

describe('study tab sources', () => {
  it('counts reader accents through simple, compound and uncommon time signatures', () => {
    const doc = createBlankTabDocument('Changing meter');
    const track = getActiveDocumentTrack(doc);
    track.bars = [
      createEmptyBar(0, 3, 6), createEmptyBar(1, 6, 6, { beatType: 8 }),
      createEmptyBar(2, 5, 5, { beatType: 16 }),
    ];
    const study = tabReaderStudy(tabFromDocument(doc, track));
    const { bars } = resolveStudy(study);
    const pattern = makeMetronome('guitar', 'Pulse', 'woodblock');
    const accents = (accent: typeof pattern.accent) => bars.map(({ meter, elapsedTicks, elapsedGroups }) =>
      studyPulses({ ...pattern, accent }, meter, elapsedTicks, elapsedGroups)
        .filter(p => p.state === 'accent').map(p => p.tick));
    expect(accents(1)).toEqual([[0, 24, 48], [0, 36], [0, 6, 12, 18, 24]]);
    expect(accents(2)).toEqual([[0, 48], [36], [6, 18]]);
    expect(accents('bar')).toEqual([[0], [0], [0]]);
  });

  it('creates independent exercises for the selected part with its opening meter and source range', () => {
    const doc = createBlankTabDocument('Duet');
    const bars = [createEmptyBar(0, 4, 8, { bpm: 97 }), createEmptyBar(1, 7, 14), createEmptyBar(2)];
    const bass = { id: 'bass', name: 'Bass', role: 'bass' as const, tuning: DEFAULT_BASS_TUNING_CONFIG, bars, capo: 1 };
    const range = { startBar: 1, endBar: 2 };
    const exercise = exerciseFromTab(doc, bass, range, false);
    expect(validateStudy(exercise)).toBe(true);
    expect(exercise).toMatchObject({
      instrument: 'bass', strings: [1, 2, 3, 4], bpm: 97, views: ['tab'], click: false,
      meters: [{ beats: 7, unit: 4, groups: [7] }],
      tab: { capo: 1, source: { id: doc.id, trackId: bass.id, from: 2, to: 3, updatedAt: doc.updatedAt } },
    });
    expect(exercise.tab!.bars.map(bar => bar.barNumber)).toEqual([2, 3]);
    const draft = exerciseFromTab(doc, bass, range, true);
    expect(draft.id).not.toBe(exercise.id);
    expect(draft.tab!.source).toBeUndefined();
    expect(draft.tab!.bars).toEqual(exercise.tab!.bars);
  });

  it('keeps only selected columns at their written beats, clipping notes and rests on a copy', () => {
    const doc = createBlankTabDocument('Pickup');
    const track = getActiveDocumentTrack(doc);
    const bar = track.bars[0]!;
    const note = { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 4 };
    bar.columns[0]!.notes = [note];
    bar.columns[1]!.annotation = 'Omit';
    bar.columns[4]!.notes = [note];
    bar.columns[8]!.restDurationSteps = 4;
    const saved = structuredClone(bar);
    const slice = (startStep: number, endStep: number) =>
      exerciseFromTab(doc, track, { startBar: 0, endBar: 0, startStep, endStep }, false).tab!;
    const part = slice(4, 5);
    expect(part.source).toBeUndefined();
    expect(part.bars[0]!.columns[1]!.annotation).toBeUndefined();
    expect(part.bars[0]!.columns.flatMap(c => c.notes)).toEqual([{ ...note, durationSteps: 2 }]);
    expect(part.bars[0]!.columns[8]!.restDurationSteps).toBeUndefined();
    expect(slice(3, 8).bars[0]!.columns[8]!.restDurationSteps).toBe(1);
    expect(slice(0, 15).source).toMatchObject({ from: 1, to: 1 });
    expect(bar).toEqual(saved);
  });

  it('normalizes inverted multi-bar and single-bar selections and clamps out-of-bounds ranges', () => {
    const doc = createBlankTabDocument('Inverted');
    const track = getActiveDocumentTrack(doc);
    track.bars = [createEmptyBar(0), createEmptyBar(1), createEmptyBar(2)];
    const noteA = { stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 4 };
    const noteB = { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 4 };
    const noteC = { stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 4 };
    track.bars[0]!.columns[4]!.notes = [noteA];
    track.bars[0]!.columns[10]!.notes = [noteB];
    track.bars[2]!.columns[2]!.notes = [noteC];
    track.bars[2]!.columns[8]!.notes = [noteA];

    // Inverted multi-bar whole-bar selection
    const multiWhole = exerciseFromTab(doc, track, { startBar: 2, endBar: 1 }, false);
    expect(validateStudy(multiWhole)).toBe(true);
    expect(multiWhole.tab!.bars.map(b => b.barNumber)).toEqual([2, 3]);
    expect(multiWhole.tab!.source).toMatchObject({ from: 2, to: 3 });

    // Inverted multi-bar selection with steps: (bar 2, step 3) back to (bar 0, step 10)
    const multiStepped = exerciseFromTab(doc, track, {
      startBar: 2, endBar: 0, startStep: 3, endStep: 10,
    }, false);
    expect(validateStudy(multiStepped)).toBe(true);
    expect(multiStepped.tab!.source).toBeUndefined();
    expect(multiStepped.tab!.bars).toHaveLength(3);
    expect(multiStepped.tab!.bars[0]!.columns[4]!.notes).toEqual([]);
    expect(multiStepped.tab!.bars[0]!.columns[10]!.notes).toEqual([noteB]);
    expect(multiStepped.tab!.bars[2]!.columns[2]!.notes).toEqual([{ ...noteC, durationSteps: 2 }]);
    expect(multiStepped.tab!.bars[2]!.columns[8]!.notes).toEqual([]);

    // Inverted single-bar selection
    const singleInverted = exerciseFromTab(doc, track, {
      startBar: 0, endBar: 0, startStep: 10, endStep: 4,
    }, false);
    expect(validateStudy(singleInverted)).toBe(true);
    expect(singleInverted.tab!.source).toBeUndefined();
    expect(singleInverted.tab!.bars[0]!.columns[4]!.notes).toEqual([noteA]);
    expect(singleInverted.tab!.bars[0]!.columns[10]!.notes).toEqual([{ ...noteB, durationSteps: 1 }]);

    // Out-of-bounds bars and steps clamp cleanly
    const clampedWhole = exerciseFromTab(doc, track, {
      startBar: -3, endBar: 99, startStep: -5, endStep: 999,
    }, false);
    expect(validateStudy(clampedWhole)).toBe(true);
    expect(clampedWhole.tab!.bars).toHaveLength(3);
    expect(clampedWhole.tab!.source).toMatchObject({ from: 1, to: 3 });

    const clampedInvertedSteps = exerciseFromTab(doc, track, {
      startBar: 0, endBar: 0, startStep: 99, endStep: 10,
    }, false);
    expect(validateStudy(clampedInvertedSteps)).toBe(true);
    expect(clampedInvertedSteps.tab!.bars[0]!.columns[4]!.notes).toEqual([]);
    expect(clampedInvertedSteps.tab!.bars[0]!.columns[10]!.notes).toEqual([noteB]);
  });

  it('rounds fractional imported document and bar BPMs so exercises pass integer study validation', () => {
    const doc = createBlankTabDocument('Fractional');
    doc.bpm = 124.6;
    const track = getActiveDocumentTrack(doc);
    track.bars = [createEmptyBar(0), createEmptyBar(1, 4, 16, { bpm: 97.4 })];

    const fromDocBpm = exerciseFromTab(doc, track, { startBar: 0, endBar: 0 }, false);
    expect(fromDocBpm.bpm).toBe(125);
    expect(fromDocBpm.tab!.bpm).toBe(125);
    expect(validateStudy(fromDocBpm)).toBe(true);

    const fromBarBpm = exerciseFromTab(doc, track, { startBar: 1, endBar: 1 }, false);
    expect(fromBarBpm.bpm).toBe(97);
    expect(fromBarBpm.tab!.bpm).toBe(97);
    expect(fromBarBpm.tab!.bars[0]!.bpm).toBe(97);
    expect(validateStudy(fromBarBpm)).toBe(true);
  });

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

  it('rejects malformed bar indices, invalid restDurationSteps, oversized note arrays, and non-string annotations', () => {
    const study = newStudy('guitar');
    const valid = blankTab(study, 'Check');
    expect(validateMaterial(valid)).toBe(true);

    const badIndex = structuredClone(valid);
    badIndex.bars[0]!.index = 4;
    expect(validateMaterial(badIndex)).toBe(false);

    const badRest = structuredClone(valid);
    badRest.bars[0]!.columns[0]!.restDurationSteps = -1;
    expect(validateMaterial(badRest)).toBe(false);

    const badAnnotation = structuredClone(valid);
    (badAnnotation.bars[0]!.columns[0]! as unknown as { annotation: unknown }).annotation = { text: 'x' };
    expect(validateMaterial(badAnnotation)).toBe(false);

    const tooManyNotes = structuredClone(valid);
    tooManyNotes.bars[0]!.columns[0]!.notes = Array.from({ length: 20 }, () => ({
      stringIndex: 0, fret: 5, midiNote: 69,
    }));
    expect(validateMaterial(tooManyNotes)).toBe(false);
  });

  it('resets inline material revisions when duplicating a study so edits receive distinct revisions', () => {
    const base = newStudy('guitar');
    const tab = blankTab(base, 'Phrase');
    const first = reviseStudy({ ...base, title: 'Original', tab });
    const firstStudy = first.value!;
    expect(firstStudy.kind).toBe('study');
    if (firstStudy.kind !== 'study' || !firstStudy.tab) throw new Error('expected study with tab');

    const copy = duplicateStudy(firstStudy, 'Copy');
    expect(copy.tab!.revision).toBe(`${copy.tab!.id}-v1`);
    copy.tab!.bpm = 140;
    const savedCopy = reviseStudy(copy, [first]);
    expect(savedCopy.value?.kind).toBe('study');
    if (savedCopy.value?.kind === 'study') {
      expect(savedCopy.value.tab!.revision).not.toBe(firstStudy.tab.revision);
    }
  });
});

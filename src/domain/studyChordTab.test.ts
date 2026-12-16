import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC } from './chordCatalog';
import { fromSequence, makeRhythm, newStudy, normalizeStudies, reviseStudy, validateStudy, type Study } from './studies';
import { copyChordTabExercise, projectChordTab } from './studyChordTab';
import { blankTab } from './studyTab';
import { resolveStudy } from './studyTimeline';
import { createEmptyBar } from './tabBars';
import { computeBarColumnGeometry, packBarsIntoFixedSystems } from './tabSheetLayout';
import { getTuningConfigByPresetId } from './tuning';

function changes(): Study {
  const tuning = getTuningConfigByPresetId('7-bb-standard')!;
  const study: Study = { ...newStudy('guitar'), tuning, title: 'Changes', views: [] };
  study.harmony = fromSequence(study, {
    id: 'source', name: 'Spread', tuning, key: null, chords: [
      { id: 'a', spec: { ...DEFAULT_CHORD_SPEC, rootPc: 10, quality: 'maj7' },
        frets: [null, 4, 3, 4, null, null, 0], overlay: null },
      { id: 'b', spec: { ...DEFAULT_CHORD_SPEC, rootPc: 5, quality: '7', inversion: 1 },
        frets: [0, 2, null, 4, 1, null, null], overlay: null },
    ],
  });
  return study;
}

describe('chord TAB', () => {
  it('uses high-to-low grips including open strings, without doubling harmony or following the rhythm track', () => {
    const study = changes();
    study.rhythm = makeRhythm(study, 'Strum');
    const original = resolveStudy(study);
    study.harmony!.showChordTab = true;
    const timeline = resolveStudy(study);
    const score = projectChordTab(study, timeline)!;
    expect(timeline.frames).toEqual(original.frames);
    expect(timeline.tab).toBeUndefined();
    expect(score.tab.bars).toHaveLength(2);
    const columns = score.tab.bars.flatMap(bar => bar.columns.filter(c => c.notes.length));
    expect(columns.map(c => c.chordName)).toEqual(['B♭maj7', 'F7/A']);
    expect(columns[0]!.notes).toEqual([
      { stringIndex: 1, fret: 4, midiNote: 62, durationSteps: 16 },
      { stringIndex: 2, fret: 3, midiNote: 57, durationSteps: 16 },
      { stringIndex: 3, fret: 4, midiNote: 53, durationSteps: 16 },
      { stringIndex: 6, fret: 0, midiNote: 34, durationSteps: 16 },
    ]);
    expect(normalizeStudies(JSON.parse(JSON.stringify([reviseStudy(study)])))[0]?.value)
      .toMatchObject({ harmony: { showChordTab: true } });
    expect(validateStudy({ ...study, harmony: { ...study.harmony, showChordTab: 1 } })).toBe(false);
  });

  it('retains exact odd meters and ties across barlines in a standalone editable snapshot', () => {
    const study = changes();
    study.meters = [{ beats: 7, unit: 8, groups: [3,2,2] }, { beats: 5, unit: 8, groups: [3,2] }];
    study.harmony!.durations = [[1,1], [1,2]];
    study.beat = [3,8];
    study.rotation = 2;
    const timeline = resolveStudy(study, 1);
    const score = projectChordTab(study, timeline)!;
    const copy = copyChordTabExercise(study, timeline, score)!;
    expect(validateStudy(copy)).toBe(true);
    expect(copy.id).not.toEqual(study.id);
    expect(copy.tab!.id).not.toEqual(study.harmony!.id);
    expect(copy.harmony).toBeUndefined();
    expect(copy.tab!.source).toBeUndefined();
    expect(copy).toMatchObject({ views: ['tab'], beat: [3,8], meters: study.meters,
      strings: [1,2,3,4,5,6,7], tuning: study.tuning, transpose: 0, rotation: 0 });
    expect(resolveStudy(copy).duration).toBeCloseTo(timeline.duration);
    const [a,b] = copy.tab!.bars;
    expect(a!.columns[0]).toMatchObject({ chordName: 'Cmaj7' });
    expect(a!.columns[0]!.notes[0]).toMatchObject({ fret: 6, durationSteps: 14 });
    expect(b!.columns[0]!.notes[0]).toMatchObject({ fret: 6, durationSteps: 2, tied: true });
    expect(b!.columns[0]!.chordName).toBeUndefined();
    expect(b!.columns[2]!.chordName).toEqual('G7/B');
    expect(b!.columns[2]!.notes[0]!.durationSteps).toBe(8);
    copy.transpose = 2;
    expect(resolveStudy(copy).tab!.bars[1]!.columns[2]).toMatchObject({
      chordName: 'A7/C♯', chordSpec: { rootPc: 9 },
    });
    b!.columns[2]!.chordName = 'Solo';
    expect(resolveStudy(copy).tab!.bars[1]!.columns[2]!.chordName).toBe('Solo');
    expect(score.tab.bars[1]!.columns[2]!.chordName).toBe('G7/B');
  });

  it('tracks repeated changes inside a bar and keeps the active range and tempo of an authored tab', () => {
    const study = changes();
    study.tab = blankTab(study, 'Independent');
    study.tab.bars = [createEmptyBar(0,4,16,{ bpm: 60 }), createEmptyBar(1), createEmptyBar(2,4,16,{ bpm: 112 })];
    study.harmony!.durations = [[1,12],[1,6]];
    const timeline = resolveStudy(study, 0, { from: 1, to: 2 });
    const score = projectChordTab(study, timeline)!;
    expect(score.positions.slice(0, 3)).toEqual([{ bar: 0, step: 0 }, { bar: 0, step: 4 }, { bar: 0, step: 12 }]);
    expect(score.tab.bars.map(bar => [bar.barNumber, bar.bpm])).toEqual([[2,60],[3,112]]);
    expect(timeline.tab!.bars.every(b => b.columns.every(c => !c.notes.length))).toBe(true);
    expect(resolveStudy(copyChordTabExercise(study, timeline, score)!).duration).toBeCloseTo(timeline.duration);
  });

  it('leaves an unvoiced chord labeled and prevents a partial copy', () => {
    const study = changes();
    const sequence = study.harmony!.sequence;
    study.harmony!.sequence = { ...sequence, chords: sequence.chords.map(c => ({ ...c, frets: null })) };
    const timeline = resolveStudy(study);
    const score = projectChordTab(study, timeline)!;
    expect(score.missing).toEqual(['B♭maj7','F7/A']);
    expect(score.tab.bars[0]!.columns[0]).toMatchObject({ chordName: 'B♭maj7', notes: [] });
    expect(copyChordTabExercise(study, timeline, score)).toBeUndefined();
  });

  it('refuses grids beyond the supported resolution instead of rounding harmonic changes', () => {
    const study = changes();
    study.harmony!.durations = [[1,105], [1,128]];
    expect(projectChordTab(study, resolveStudy(study))).toBeUndefined();
  });

  it('reserves room for adjacent chord symbols in narrow systems', () => {
    const bar = createEmptyBar(0);
    for (const column of bar.columns.slice(0, 4)) column.chordName = 'B♭7(♭9♭13)/D';
    const [row] = packBarsIntoFixedSystems([bar], 288);
    const { widths } = computeBarColumnGeometry(bar.columns, row!.barWidths[0]!);
    expect(row!.hasArticulations).toBe(true);
    expect(widths.slice(0, 4).every(width => width >= 108)).toBe(true);
  });

  it('syncs tab.bpm to overridden tempo when no authored tab exists and guards non-finite tempos', () => {
    const study = changes();
    study.bpm = 100;
    const timeline = resolveStudy(study);
    const score = projectChordTab(study, timeline)!;

    const faster = copyChordTabExercise(study, timeline, score, 148)!;
    expect(faster.bpm).toBe(148);
    expect(faster.tab!.bpm).toBe(148);
    expect(validateStudy(faster)).toBe(true);

    const clamped = copyChordTabExercise(study, timeline, score, 999)!;
    expect(clamped.bpm).toBe(400);
    expect(clamped.tab!.bpm).toBe(400);

    for (const badTempo of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const fallback = copyChordTabExercise(study, timeline, score, badTempo)!;
      expect(fallback.bpm).toBe(100);
      expect(fallback.tab!.bpm).toBe(100);
    }
  });

  it('preserves custom printed bar numbers and omits redundant carried bar BPM on sliced tabs', () => {
    const study = changes();
    study.tab = blankTab(study, 'Custom');
    study.tab.bpm = 120;
    const pickup = { ...createEmptyBar(0, 4, 16), barNumber: 0 };
    const bar1 = { ...createEmptyBar(1, 4, 16), barNumber: 1 };
    const bar2 = { ...createEmptyBar(2, 4, 16, { bpm: 120 }), barNumber: 10 };
    study.tab.bars = [pickup, bar1, bar2];

    const timeline = resolveStudy(study, 0, { from: 1, to: 2 });
    const score = projectChordTab(study, timeline)!;
    expect(score.tab.bars.map(bar => [bar.barNumber, bar.bpm])).toEqual([
      [1, undefined],
      [10, 120],
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  duplicateStudy, getMaterials, makeMetronome, newStudy, normalizeStudies, reviseStudy,
  studyCollection, validateMaterial, validateStudy, type MetronomeMaterial, type Study,
} from './studies';
import { blankTab } from './studyTab';
import { resolveStudy, studyBarFrames } from './studyTimeline';
import { resolveWorkoutStudy, studyWidget } from './studyWorkouts';

const metronome = makeMetronome('guitar', 'Click', 'cowbell');
const study: Study = { ...newStudy('guitar'), title: 'Pulse', beat: [1,4], bpm: 120, views: [], metronome };

function frames(source: Study, pattern: MetronomeMaterial, pass = 0) {
  const timeline = resolveStudy(source, pass);
  return timeline.bars.flatMap((_, i) => studyBarFrames(timeline, i, pattern));
}

describe('exercise metronome', () => {
  it('retains saved modules, detached pins, duplicates and workout snapshots', () => {
    const row = reviseStudy(metronome);
    if (row.value?.kind !== 'metronome') throw Error();
    const modified = { ...row.value, overrides: { '4/4': { 0: 'off' as const } } };
    const edit = reviseStudy({ ...study, metronome: modified }, [row]);
    if (edit.value?.kind !== 'study') throw Error();
    const copy = reviseStudy(duplicateStudy(edit.value, 'Other tempo'), [edit, row]);
    const restored = normalizeStudies(JSON.parse(JSON.stringify([row, edit, copy])));
    expect(restored).toHaveLength(3);
    expect(getMaterials(restored, 'guitar')).toEqual([row.value]);
    expect(edit.value.metronome?.basedOnRevision).toEqual(row.revision);
    expect(copy.value).toMatchObject({ metronome: { overrides: modified.overrides, sound: 'cowbell' } });
    expect(resolveWorkoutStudy(studyWidget(edit.value), restored, key => key)).toEqual(edit.value);
  });

  it('accepts a metronome by itself and rejects invalid pulse settings', () => {
    expect(validateStudy(study)).toBe(true);
    for (const patch of [
      { sound: 'bad' }, { note: 4 }, { accent: 0 }, { overrides: [] },
      { overrides: { '4/4': { 96: 'normal' } } }, { overrides: { '7/8': { 0: true } } },
      { overrides: { '3/0': {} } }, { overrides: { '17/16': { '0.5': 'accent' } } },
    ]) {
      const invalid = { ...metronome, ...patch };
      expect(validateMaterial(invalid)).toBe(false);
      expect(validateStudy({ ...study, metronome: invalid })).toBe(false);
    }
  });

  it('follows written beats and groups with silent edits isolated to each meter', () => {
    const score = { ...study, meters: [
      { beats: 7, unit: 8, groups: [3, 2, 2] },
      { beats: 17, unit: 16, groups: [4, 4, 4, 5] },
    ] };
    const result = frames(score, { ...metronome, overrides: { '7/8': { 0: 'off' } } });
    expect(result.filter(f => f.click === 2).map(f => f.at)).toEqual(
      [.75, 1.25, 1.75, 2.25, 2.75, 3.25].map(t => expect.closeTo(t, 9)));
    expect(result).toHaveLength(24);
    expect(result[0]).toMatchObject({ beat: 0, metronomeTick: 0, click: undefined });
  });

  it('keeps a continuous dotted pulse across changing meters and repeated passes', () => {
    const score = { ...study, meters: [
      { beats: 3, unit: 8, groups: [3] }, { beats: 5, unit: 16, groups: [3, 2] },
    ] };
    const duration = resolveStudy(score).duration;
    const clicks = Array.from({ length: 100 }, (_, pass) =>
      frames(score, { ...metronome, note: 'dotted-quarter' }, pass)
        .filter(f => f.click).map(f => f.at + pass * duration)).flat();
    expect(clicks.length).toBe(Math.ceil(100 * duration / .75));
    clicks.forEach((at, i) => expect(at).toBeCloseTo(i * .75, 9));
  });

  it('applies inherited TAB tempo and range without changing the exercise beat unit', () => {
    const tab = blankTab({ ...study, meters: Array(3).fill({ beats: 6, unit: 8, groups: [3,3] }) }, 'Example');
    tab.bars[0]!.bpm = 60;
    tab.bars[2]!.bpm = 120;
    const timeline = resolveStudy({ ...study, tab, beat: [3,8] }, 0, { from: 1, to: 2 });
    const pulses = timeline.bars.flatMap((_, i) => studyBarFrames(timeline, i, { ...metronome, note: 'dotted-quarter' }));
    expect(pulses.filter(f => f.click).map(f => f.at)).toEqual([0, 1, 2, 2.5]);
    expect(pulses.filter(f => f.column !== undefined)).toHaveLength(24);
    expect(timeline.duration).toBeCloseTo(3);
  });

  it.each(['displacement', 'five-against-three', 'comping', 'meshuggah'])(
    'adds subdivisions without moving displaced rhythm, harmony or TAB in %s', id => {
      const score = studyCollection('guitar', key => key).find(s => s.id.endsWith('-' + id))!;
      for (const pass of [0, 1]) {
        const original = resolveStudy(score, pass);
        const next = frames(score, { ...metronome, note: 'eighth-triplet' }, pass);
        expect(new Set(next.map(f => f.at)).size).toEqual(next.length);
        for (const field of ['beat', 'pulse', 'change', 'column'] as const) {
          const positions = (events: typeof next) => events.filter(f => f[field] !== undefined).map(f => [f.at, f[field]]);
          expect(positions(next)).toEqual(positions(original.frames));
        }
      }
    });
});

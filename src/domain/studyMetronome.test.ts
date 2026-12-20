import { describe, expect, it } from 'vitest';
import {
  duplicateStudy, getMaterials, makeMetronome, newStudy, normalizeStudies, reviseStudy,
  studyCollection, validateMaterial, validateStudy, type MetronomeMaterial, type Study,
} from './studies';
import { blankTab } from './studyTab';
import { withStudyGroups, withStudyAccent, withStudyPulseState, studyTickStride } from './studyMetronome';
import { detachModuleViews } from './studyModules';
import { resolveStudy, studyBarFrames, studyPulses } from './studyTimeline';
import { resolveWorkoutStudy, studyWidget } from './studyWorkouts';

const metronome = makeMetronome('guitar', 'Click', 'cowbell');
const study: Study = { ...newStudy('guitar'), title: 'Pulse', beat: [1,4], bpm: 120, views: [], metronome };

function frames(source: Study, pattern: MetronomeMaterial, pass = 0) {
  const timeline = resolveStudy(source, pass);
  return timeline.bars.flatMap((_, i) => studyBarFrames(timeline, i, pattern));
}

describe('exercise metronome', () => {
  it('applies group starts, fill and silence to the selected meter only', () => {
    const seven = { beats: 7, unit: 8, groups: [2, 2, 3] };
    const score = { ...study, meters: [seven, study.meters[0]!] };
    const pattern = { ...metronome, accent: 'bar' as const, overrides: {
      '7/8': { 12: 'accent', 36: 'off' }, '4/4': { 24: 'off' },
    } as const };
    const states = (value: MetronomeMaterial) => studyPulses(value, seven).map(p => p.state);
    const grouped = withStudyGroups(pattern, seven, [3, 2, 2], score);
    expect(states(grouped)).toEqual(['accent', 'off', 'off', 'normal', 'off', 'normal', 'off']);
    const full = withStudyGroups(grouped, seven, 'x', score);
    expect(states(full)).toEqual(Array(7).fill('normal'));
    const silent = withStudyGroups(full, seven, '0', score);
    expect(states(silent)).toEqual(Array(7).fill('off'));
    expect(silent.groupsByMeter).toEqual({ '7/8': [3, 2, 2] });
    expect(silent.overrides['4/4']).toEqual(pattern.overrides['4/4']);
    expect(withStudyGroups(silent, seven, [3, 2, 2], score)).toEqual(grouped);
    expect(validateMaterial(grouped)).toBe(true);
    expect(validateMaterial({ ...grouped, groupsByMeter: { '7/8': [3, 2] } })).toBe(false);
  });

  it('keeps group starts audible between fixed notes and counts accent intervals across passes', () => {
    const seven = { beats: 7, unit: 8, groups: [2, 2, 3] };
    const score = { ...study, meters: [seven] };
    const fixed = withStudyGroups({ ...metronome, note: 'quarter' }, seven, [3, 2, 2], score);
    for (const pass of [0, 1]) {
      expect(frames(score, fixed, pass).filter(f => f.click === 2).map(f => f.beat)).toEqual([0, 3, 5]);
    }
    const grouped = withStudyGroups({ ...metronome, accent: 3 }, seven, [4, 3], score);
    expect(frames(score, grouped).filter(f => f.click === 2).map(f => f.beat)).toEqual([0]);
    expect(frames(score, grouped, 1).filter(f => f.click === 2).map(f => f.beat)).toEqual([4]);
  });

  it('removes restored pulse overrides and applies new accents to all written meters while keeping rests', () => {
    const four = study.meters[0]!;
    const seven = { beats: 7, unit: 8, groups: [3, 2, 2] };
    const score = { ...study, meters: [four, seven] };
    const downbeats = { ...metronome, accent: 'bar' as const };
    const edited = withStudyPulseState(downbeats, four, 24, 'accent', score);
    const muted = withStudyPulseState(edited, four, 24, 'off', score);
    expect(withStudyPulseState(muted, four, 24, 'normal', score)).toEqual(downbeats);
    const both = withStudyPulseState(edited, seven, 0, 'off', score);
    const none = withStudyAccent(both, four, 'none', score);
    expect(none.overrides).toEqual({ '7/8': { 0: 'off' } });
    expect(frames(score, none).filter(f => f.click)).toHaveLength(10);
    expect(frames(score, none).some(f => f.click === 2)).toBe(false);
  });

  it('retains explicitly enabled cross-bar clicks and honors grouping and varying accent cycles', () => {
    const four = study.meters[0]!;
    const odd = { beats: 5, unit: 8, groups: [3, 2] };
    const score = { ...study, meters: [odd, four] };
    const pattern = { ...metronome, note: 'quarter' as const, accent: 'bar' as const };
    const enabled = withStudyPulseState(pattern, four, 0, 'accent', score);
    expect(enabled.overrides).toEqual({ '4/4': { 0: 'accent' } });
    expect(withStudyAccent(enabled, four, 'none', score).overrides).toEqual({ '4/4': { 0: 'normal' } });
    const half = { ...metronome, note: 'half' as const, overrides: { '5/8': { 36: 'normal' as const } } };
    expect(withStudyAccent(half, odd, 'group').overrides).toEqual({ '5/8': { 36: 'accent' } });
    const dotted = { ...metronome, note: 'dotted-quarter' as const, overrides: { '4/4': { 0: 'accent' as const } } };
    expect(withStudyAccent(dotted, four, 3).overrides).toEqual({ '4/4': { 0: 'normal' } });
    expect(withStudyAccent(dotted, four, 2).overrides).toEqual({ '4/4': { 0: 'accent' } });
    const variable = withStudyPulseState({ ...metronome, accent: 3 }, four, 0, 'accent');
    expect(variable.overrides).toEqual({ '4/4': { 0: 'accent' } });
  });

  it('keeps a manual pulse when the same TAB signature uses two beat groupings', () => {
    const first = { beats: 7, unit: 8, groups: [3, 2, 2] };
    const paired = { ...study, meters: [first, { ...first, groups: [2, 2, 3] }] };
    const score = { ...paired, tab: blankTab(paired, 'Alternate') };
    const edited = withStudyPulseState(metronome, first, 36, 'accent', score);
    expect(edited.overrides).toEqual({ '7/8': { 36: 'accent' } });
    const clicks = frames(score, edited).filter(frame => frame.metronomeTick === 36);
    expect(clicks.map(frame => frame.click)).toEqual([2, 2]);
    expect(withStudyAccent(edited, first, 'none', score).overrides).toEqual({});
  });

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

  it('keeps mixed-meter fixed-note editor dots aligned with playback across passes and lets muting silence all clicks (H1)', () => {
    const seven = { beats: 7, unit: 8, groups: [2, 2, 3] };
    const four = { beats: 4, unit: 4, groups: [1, 1, 1, 1] };
    const score: Study = { ...study, meters: [seven, four] };
    const quarter: MetronomeMaterial = { ...metronome, note: 'quarter', accent: 'bar' };
    const stride = studyTickStride(score);
    expect(stride).toBe(12);

    const editorSevenTicks = studyPulses(quarter, seven, 0, 0, stride).map(p => p.tick);
    const editorFourTicks = studyPulses(quarter, four, 0, 0, stride).map(p => p.tick);
    expect(editorFourTicks).toEqual([0, 12, 24, 36, 48, 60, 72, 84]);

    // Playback dot grids stay identical to editor dots across passes 0 and 1 (never jumping between 4 and 8 dots).
    for (const pass of [0, 1]) {
      const timeline = resolveStudy(score, pass);
      const passSevenTicks = studyBarFrames(timeline, 0, quarter)
        .filter(f => f.metronomeTick !== undefined)
        .map(f => f.metronomeTick);
      const passFourTicks = studyBarFrames(timeline, 1, quarter)
        .filter(f => f.metronomeTick !== undefined)
        .map(f => f.metronomeTick);
      expect(passSevenTicks).toEqual(editorSevenTicks);
      expect(passFourTicks).toEqual(editorFourTicks);
    }

    // Muting every dot shown in StudyMetronomeEditor silences playback on all passes.
    let muted = quarter;
    for (const tick of editorSevenTicks) muted = withStudyPulseState(muted, seven, tick, 'off', score);
    for (const tick of editorFourTicks) muted = withStudyPulseState(muted, four, tick, 'off', score);
    for (const pass of [0, 1, 2]) {
      expect(frames(score, muted, pass).filter(f => f.click)).toHaveLength(0);
    }
  });

  it('preserves manually checked views when detaching modules (H4)', () => {
    const withManualViews: Study = {
      ...study,
      views: ['fretboard', 'grid'],
      metronome,
    };
    expect(detachModuleViews(withManualViews, 'metronome')).toEqual(['fretboard', 'grid']);

    const withTabAndManual: Study = {
      ...study,
      tab: blankTab(study, 'Tab'),
      views: ['tab', 'fretboard'],
    };
    expect(detachModuleViews(withTabAndManual, 'tab')).toEqual(['fretboard']);

    const withScaleAndMelody: Study = {
      ...study,
      melody: { id: 'm', version: 1, kind: 'melody', instrument: 'guitar', title: 'M', revision: 'rev-1', mode: 'degrees', values: [1] },
      scale: {
        id: 's', version: 1, kind: 'scale', instrument: 'guitar', title: 'S', revision: 'rev-1',
        settings: { ...study.scale?.settings } as NonNullable<Study['scale']>['settings'],
      },
      views: ['fretboard'],
    };
    expect(detachModuleViews(withScaleAndMelody, 'melody')).toEqual(['fretboard']);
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

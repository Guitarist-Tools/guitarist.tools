import { describe, expect, it } from 'vitest';
import { makeMetronome, newStudy, normalizeStudies, reviseStudy, validateMaterial, type Study, type StudyTempoRamp } from './studies';
import { blankTab } from './studyTab';
import { resolveStudy } from './studyTimeline';
import { rampBpmAt, rampSteps, secondsToRampTarget, studyRampProgress, withRampStart } from './studyTempoRamp';

const ramp: StudyTempoRamp = { startBpm: 60, targetBpm: 120, stepBpm: 7, every: 4, unit: 'bars' };
const metronome = { ...makeMetronome('guitar', 'Ramp', 'woodblock'), ramp };
const study: Study = { ...newStudy('guitar'), title: 'Practice', bpm: 60, metronome };

describe('exercise tempo ramp settings', () => {
  it('preserves the optional ramp through revisions and restores, without changing old patterns', () => {
    const fixed = makeMetronome('guitar', 'Fixed', 'synth');
    const saved = [reviseStudy(study), reviseStudy(metronome), reviseStudy(fixed)];
    const restored = normalizeStudies(JSON.parse(JSON.stringify(saved)));
    expect(restored.find(r => r.id === study.id)?.value).toMatchObject({ metronome: { ramp } });
    expect(restored.find(r => r.id === metronome.id)?.value).toMatchObject({ ramp });
    expect(restored.find(r => r.id === fixed.id)?.value).not.toHaveProperty('ramp');
  });

  it('rejects malformed, descending, empty and out-of-range ramps', () => {
    for (const changes of [
      { startBpm: 19 }, { startBpm: 400 }, { targetBpm: 59 }, { targetBpm: 60 }, { targetBpm: 401 },
      { stepBpm: 0 }, { stepBpm: 1.5 }, { stepBpm: 381 }, { every: 0 }, { every: 33 }, { unit: 'seconds' },
    ]) {
      expect(validateMaterial({ ...metronome, ramp: { ...ramp, ...changes } })).toBe(false);
    }
    expect(validateMaterial({ ...metronome, ramp: null })).toBe(false);
  });

  it('keeps at least one playable step when changing start BPM or applying a routine tempo', () => {
    expect(withRampStart(ramp, 10)).toEqual({ ...ramp, startBpm: 20 });
    expect(withRampStart(ramp, 84.75)).toEqual({ ...ramp, startBpm: 85 });
    expect(withRampStart(ramp, 120)).toEqual({ ...ramp, startBpm: 120, targetBpm: 121 });
    expect(withRampStart(ramp, 400)).toEqual({ ...ramp, startBpm: 399, targetBpm: 400 });
  });

  it('counts across passes, clamps the final partial step and holds the target', () => {
    expect(rampSteps(ramp)).toBe(9);
    expect(rampBpmAt(ramp, 9)).toBe(120);
    expect(studyRampProgress(ramp, 1, 0, 3)).toEqual({ bpm: 60, completed: 3 });
    expect(studyRampProgress(ramp, 1, 1, 3)).toEqual({ bpm: 67, completed: 0 });
    expect(studyRampProgress(ramp, 11, 2, 3)).toEqual({ bpm: 116, completed: 3 });
    expect(studyRampProgress(ramp, 12, 0, 3).bpm).toBe(120);
    expect(studyRampProgress(ramp, 999, 2, 3).bpm).toBe(120);
    const loops = { ...ramp, unit: 'loops' as const };
    expect(studyRampProgress(loops, 3, 2, 3)).toEqual({ bpm: 60, completed: 3 });
    expect(studyRampProgress(loops, 4, 0, 3)).toEqual({ bpm: 67, completed: 0 });
  });
});

describe('time to target', () => {
  it('matches the example ramp and a launch from a later step, excluding the count-in', () => {
    const bars = resolveStudy(study).bars;
    const example = { ...ramp, stepBpm: 5 };
    expect(secondsToRampTarget(study, bars, example, 100, true)).toBeCloseTo(137.1675, 4);
    const last = { ...example, startBpm: rampBpmAt(example, 11) };
    expect(secondsToRampTarget(study, bars, last, 100, true)).toBeCloseTo(16 * 60 / 115);
    expect(secondsToRampTarget(study, bars, { ...last, startBpm: 120 }, 100, true)).toBe(0);
  });

  it('matches mixed-meter playback when a step cuts across the middle of the next pass', () => {
    const mixed = { ...ramp, every: 3, stepBpm: 35 };
    const score: Study = { ...study, metronome: { ...metronome, ramp: mixed }, beat: [3, 8], bpm: 45, meters: [
      { beats: 7, unit: 8, groups: [3, 2, 2] }, { beats: 5, unit: 16, groups: [3, 2] },
    ] };
    const duration = [0, 1, 2].reduce((sum, pass) => sum + resolveStudy(score, pass).duration, 0);
    expect(secondsToRampTarget(score, resolveStudy(score).bars, mixed, 75, true)).toBeCloseTo(duration);
  });

  it('counts only selected TAB bars and includes inherited tempo and dotted beat units', () => {
    const loops: StudyTempoRamp = { startBpm: 120, targetBpm: 150, stepBpm: 30, unit: 'loops', every: 2 };
    const tab = blankTab({ ...study, bpm: 120, meters: [
      study.meters[0]!, { beats: 6, unit: 8, groups: [3, 3] }, { beats: 5, unit: 8, groups: [3, 2] },
    ] }, 'Selected range');
    tab.bars[0]!.bpm = 60;
    tab.bars[2]!.bpm = 120;
    const score: Study = { ...study, tab, beat: [3, 8], metronome: { ...metronome, ramp: loops } };
    const pass = resolveStudy(score, 0, { from: 1, to: 2 });
    expect(secondsToRampTarget(score, pass.bars, loops, 50, true)).toBeCloseTo(2 * (4 + 5 / 3));
    expect(secondsToRampTarget(score, pass.bars, loops, 50, true)).toBeCloseTo(pass.duration * 2);
  });

  it('requires actual playback at target BPM before the final pass ends', () => {
    const bars = resolveStudy(study).bars;
    const twoBars = { ...ramp, stepBpm: 60, every: 2 };
    expect(secondsToRampTarget({ ...study, repeats: 2 }, bars, twoBars, 100, false)).toBeUndefined();
    expect(secondsToRampTarget({ ...study, repeats: 3 }, bars, twoBars, 100, false)).toBe(8);
    expect(secondsToRampTarget({ ...study, repeats: 2, echo: true }, bars, twoBars, 100, false)).toBe(8);
  });
});

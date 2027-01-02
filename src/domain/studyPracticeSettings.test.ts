import { describe, expect, it } from 'vitest';
import { getMaterials, makeMetronome, newStudy, reviseStudy, type StudyTempoRamp } from './studies';
import { initialStudySettings, studySettingsPatch } from './studyPracticeSettings';
import { withRampStart } from './studyTempoRamp';

const defaults = makeMetronome('guitar', 'Click', 'woodblock');
const study = { ...newStudy('guitar'), title: 'Warmup', bpm: 80 };
const ramp: StudyTempoRamp = { startBpm: 80, targetBpm: 110, stepBpm: 5, every: 4, unit: 'bars' };
const ramped = { ...study, metronome: { ...defaults, ramp } };

describe('saving exercise settings from a routine', () => {
  it('saves only edited controls, excluding session state and the default metronome', () => {
    const before = initialStudySettings(study, defaults, 96);
    const controls = { click: false, backing: false, countIn: 0, loop: false };
    const live = { ...before, ...controls, loopRange: { from: 1, to: 3 }, rampStep: 5, position: 12 };
    expect(studySettingsPatch(study, before, live)).toEqual(controls);
    expect(studySettingsPatch(study, before, { ...before, bpm: 105 })).toEqual({ bpm: 105 });
    expect(studySettingsPatch(study, before, { ...before, bpm: study.bpm })).toEqual({});
  });

  it('matches the player’s rounded launch BPM for a fractional routine override', () => {
    const before = initialStudySettings(study, defaults, 90.5);
    expect(studySettingsPatch(study, before, { ...before, bpm: 91, click: false })).toEqual({ click: false });
  });

  it('ignores regenerated default material IDs and translated names', () => {
    const before = initialStudySettings(study, defaults);
    const after = initialStudySettings(study, makeMetronome('guitar', 'Metrônomo', 'woodblock'));
    expect(studySettingsPatch(study, before, after)).toEqual({});
  });

  it('creates a metronome for an edited pattern and leaves it alone on the next tempo save', () => {
    const before = initialStudySettings(study, defaults);
    const after = { ...before, metronome: { ...defaults, note: 'quarter' as const } };
    const patch = studySettingsPatch(study, before, after);
    expect(patch).toEqual({ metronome: after.metronome });
    const saved = reviseStudy({ ...study, ...patch });
    if (saved.value?.kind !== 'study') throw new Error('Missing study');
    expect(studySettingsPatch(saved.value, after, { ...after, bpm: 105 })).toEqual({ bpm: 105 });
  });

  it('stores click edits on the exercise and preserves the reusable metronome preset', () => {
    const preset = reviseStudy(defaults);
    if (preset.value?.kind !== 'metronome') throw new Error('Missing metronome');
    const linked = { ...study, metronome: preset.value };
    const before = initialStudySettings(linked, defaults);
    const changes = {
      sound: 'cowbell' as const, accent: 'bar' as const, groupsByMeter: { '4/4': [2, 2] },
      overrides: { '4/4': { 24: 'off' as const } },
    };
    const after = { ...before, metronome: { ...before.metronome, ...changes } };
    const saved = reviseStudy({ ...linked, ...studySettingsPatch(linked, before, after) }, [preset]);
    expect(saved.value).toMatchObject({
      id: linked.id, metronome: { ...changes, id: preset.id, basedOnRevision: preset.revision },
    });
    expect(getMaterials([saved, preset], 'guitar')).toEqual([preset.value]);
    expect(preset.value.sound).toBe('woodblock');
  });

  it('keeps the local ramp start and automatic target increase out of a click edit', () => {
    const before = initialStudySettings(ramped, defaults, 130);
    expect(before.metronome.ramp).toMatchObject({ startBpm: 130, targetBpm: 131 });
    const patch = studySettingsPatch(ramped, before, {
      ...before, metronome: { ...before.metronome, accent: 'none' },
    });
    expect(patch).toEqual({ metronome: { ...ramped.metronome, accent: 'none' } });
  });

  it('saves an edited ramp start with its BPM and retains an explicit target', () => {
    const before = initialStudySettings(ramped, defaults, 130);
    const changed = { ...ramp, startBpm: 95, targetBpm: 145, every: 2 };
    const after = { ...before, bpm: 95, metronome: { ...before.metronome, ramp: changed } };
    expect(studySettingsPatch(ramped, before, after)).toEqual({ bpm: 95, metronome: after.metronome });
  });

  it('recognizes a return to the saved ramp even if the routine had raised its target', () => {
    const before = initialStudySettings(ramped, defaults, 130);
    const after = {
      ...before, bpm: 80, metronome: { ...before.metronome, ramp: withRampStart(before.metronome.ramp!, 80) },
    };
    expect(studySettingsPatch(ramped, before, after)).toEqual({});
  });

  it('can disable a ramp without copying the routine tempo', () => {
    const before = initialStudySettings(ramped, defaults, 96);
    const after = { ...before, metronome: { ...before.metronome, ramp: undefined } };
    expect(studySettingsPatch(ramped, before, after)).toEqual({ metronome: defaults });
  });
});

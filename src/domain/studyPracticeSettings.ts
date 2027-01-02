import { withRampStart } from './studyTempoRamp';
import type { MetronomeMaterial, Study } from './studyTypes';

/** Only authorable controls. Never persist the playhead, loop range or live ramp step. */
export type StudyPracticeSettings = Pick<Study, 'bpm' | 'click' | 'backing' | 'countIn' | 'loop'> & {
  metronome: MetronomeMaterial;
};

export function initialStudySettings(study: Study, defaults: MetronomeMaterial, customBpm?: number): StudyPracticeSettings {
  const { click, backing, countIn, loop } = study;
  const pattern = study.metronome ?? defaults;
  const ramp = pattern.ramp && customBpm !== undefined ? withRampStart(pattern.ramp, customBpm) : pattern.ramp;
  return {
    bpm: ramp?.startBpm ?? Math.max(20, Math.min(400, Math.round(customBpm ?? study.bpm))),
    click, backing, countIn, loop,
    metronome: ramp === pattern.ramp ? pattern : { ...pattern, ramp },
  };
}

// Generated defaults can acquire a new ID or translated title without a user edit.
function patternKey({ sound, accentSound, note, accent, overrides, groupsByMeter, ramp }: MetronomeMaterial) {
  return JSON.stringify([sound, accentSound, note, accent, overrides, groupsByMeter, ramp]);
}

export function studySettingsPatch(study: Study, before: StudyPracticeSettings, after: StudyPracticeSettings) {
  const patch: Partial<StudyPracticeSettings> = {};
  if (after.bpm !== before.bpm && after.bpm !== study.bpm) patch.bpm = after.bpm;
  if (after.click !== before.click) patch.click = after.click;
  if (after.backing !== before.backing) patch.backing = after.backing;
  if (after.loop !== before.loop) patch.loop = after.loop;
  if (after.countIn !== before.countIn) patch.countIn = after.countIn;
  if (after.metronome !== before.metronome && patternKey(after.metronome) !== patternKey(before.metronome)) {
    // A custom start can temporarily raise the ramp target. Keep both local unless edited.
    const { ramp } = after.metronome;
    const original = study.metronome?.ramp;
    const next = ramp && withRampStart({
      ...ramp,
      targetBpm: original && ramp.targetBpm === before.metronome.ramp?.targetBpm ? original.targetBpm : ramp.targetBpm,
    }, patch.bpm ?? study.bpm);
    const pattern = { ...after.metronome, ramp: next };
    if (!study.metronome || patternKey(pattern) !== patternKey(study.metronome)) patch.metronome = pattern;
  }
  return patch;
}

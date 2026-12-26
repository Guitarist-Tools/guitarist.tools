import { getEffectiveBpmAtBar } from './tabModel';
import type { StudyTimeline } from './studyTimeline';
import type { Study, StudyTempoRamp } from './studyTypes';

export function withRampStart(ramp: StudyTempoRamp, tempo: number): StudyTempoRamp {
  const startBpm = Math.min(399, Math.max(20, Math.round(tempo)));
  return { ...ramp, startBpm, targetBpm: Math.max(startBpm + 1, ramp.targetBpm) };
}

export function rampSteps(ramp: StudyTempoRamp) {
  return Math.ceil((ramp.targetBpm - ramp.startBpm) / ramp.stepBpm);
}

export function rampBpmAt(ramp: StudyTempoRamp, step: number) {
  return Math.min(ramp.targetBpm, ramp.startBpm + step * ramp.stepBpm);
}

/** Count played bars relative to the selected range. Count-in bars don't advance the score. */
export function studyRampProgress(ramp: StudyTempoRamp, pass: number, barIndex: number, barsPerPass: number) {
  const elapsed = ramp.unit === 'bars' ? pass * barsPerPass + barIndex : pass;
  const steps = Math.floor(elapsed / ramp.every);
  return {
    bpm: rampBpmAt(ramp, steps),
    completed: elapsed % ramp.every,
  };
}

/** Time from the first played bar to the target. A selected TAB range inherits the preceding tempo. */
export function secondsToRampTarget(
  study: Study, bars: StudyTimeline['bars'], ramp: StudyTempoRamp, speed: number, looping: boolean,
) {
  if (!bars.length) return;
  const stepBars = ramp.every * (ramp.unit === 'loops' ? bars.length : 1);
  const steps = rampSteps(ramp);
  if (!looping && steps * stepBars >= bars.length * study.repeats * (study.echo ? 2 : 1)) return;

  const { tab, beat } = study;
  let writtenBpm = tab ? getEffectiveBpmAtBar(tab.bars, tab.bpm, bars[0]!.index) : 1;
  // Accumulate one pass in equivalent beats so estimates never expand all repeated passes.
  const prefix = [0];
  for (const { index, meter } of bars) {
    writtenBpm = tab?.bars[index]?.bpm ?? writtenBpm;
    const beats = meter.beats * beat[1] / (meter.unit * beat[0]);
    prefix.push(prefix.at(-1)! + beats * (tab ? tab.bpm / writtenBpm : 1));
  }
  const beatsAt = (n: number) => Math.floor(n / bars.length) * prefix.at(-1)! + prefix[n % bars.length]!;
  let seconds = 0;
  for (let i = 0; i < steps; i++) {
    const beats = beatsAt((i + 1) * stepBars) - beatsAt(i * stepBars);
    seconds += beats * 60 / rampBpmAt(ramp, i);
  }
  return seconds * 100 / speed;
}

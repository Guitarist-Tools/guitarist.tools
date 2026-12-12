import { pulsesForMeter, STUDIO_TICKS_PER_QUARTER, STUDIO_TICKS_PER_WHOLE, type StudioMetronomePattern } from '../domain/studioMetronome';
import type { Meter, MetronomeMaterial } from '../domain/studyTypes';
import { triggerMetronomeClick } from './clickSynth';

export function trainerMeter(beats: number | Meter, bar: number) {
  const meter = typeof beats === 'number' ? { beats, unit: 4, groups: Array<number>(beats).fill(1) } : beats;
  return { meter, elapsedTicks: bar * meter.beats * STUDIO_TICKS_PER_WHOLE / meter.unit, elapsedGroups: bar * meter.groups.length };
}

export function trainerPulses(pattern: MetronomeMaterial, beats: number | Meter, bar: number) {
  const { meter, elapsedTicks, elapsedGroups } = trainerMeter(beats, bar);
  const overrides = pattern.overrides[meter.beats + '/' + meter.unit] ?? {};
  return pulsesForMeter({ ...pattern, overrides }, meter, elapsedTicks, elapsedGroups);
}

// A graded trainer owns its clock. Fill only its next scheduled interval,
// without introducing another timer or changing any scoring slots.
export function playTrainerPulses(
  ctx: AudioContext, bus: AudioNode, pattern: MetronomeMaterial, beats: number | Meter,
  startTime: number, secondsPerBeat: number, startTick: number, tickCount: number,
  bar: number, volume = 0.4,
) {
  const pulses = trainerPulses(pattern, beats, bar);
  for (const { tick, main, state } of pulses) {
    if (state === 'off' || tick < startTick || tick >= startTick + tickCount) continue;
    const time = startTime + (tick - startTick) / STUDIO_TICKS_PER_QUARTER * secondsPerBeat;
    const accent = state === 'accent';
    triggerMetronomeClick(ctx, bus, time, volume * (accent ? 1.5 : 1), pattern.sound, accent, main);
  }
}

/** The graded four-beat trainers keep their own measure and tempo unit. */
export function fourBeatPattern(value?: MetronomeMaterial): StudioMetronomePattern | undefined {
  if (!value) return;
  return {
    meter: '4/4',
    note: value.note === 'beat' ? 'quarter' : value.note,
    accent: value.accent === 'group' ? 1 : value.accent,
    overrides: value.overrides['4/4'] ?? {},
  };
}

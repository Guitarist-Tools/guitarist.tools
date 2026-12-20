import { allPulsesNormal, clickMeter } from '../domain/metronomeGroups';
import { pulsesForMeter, STUDIO_TICKS_PER_QUARTER, STUDIO_TICKS_PER_WHOLE, type StudioMetronomePattern } from '../domain/studioMetronome';
import type { Meter, MetronomeMaterial } from '../domain/studyTypes';
import { triggerMetronomeClick } from './clickSynth';

export function trainerMeter(beats: number | Meter, bar: number, pattern?: MetronomeMaterial) {
  const base = typeof beats === 'number' ? { beats, unit: 4, groups: Array<number>(beats).fill(1) } : beats;
  const meter = clickMeter(base, pattern?.groupsByMeter);
  return { meter, elapsedTicks: bar * meter.beats * STUDIO_TICKS_PER_WHOLE / meter.unit, elapsedGroups: bar * meter.groups.length };
}

export function trainerPulses(pattern: MetronomeMaterial, beats: number | Meter, bar: number) {
  const { meter, elapsedTicks, elapsedGroups } = trainerMeter(beats, bar, pattern);
  const overrides = pattern.overrides[meter.beats + '/' + meter.unit] ?? {};
  return pulsesForMeter({ ...pattern, overrides }, meter, elapsedTicks, elapsedGroups);
}

/** Preview the first bar. A fully muted pattern keeps the trainer's regular count-in. */
export function trainerCountInPattern(beats: number | Meter, pattern?: MetronomeMaterial) {
  return pattern && trainerPulses(pattern, beats, 0).some(pulse => pulse.state !== 'off') ? pattern : undefined;
}

export interface TrainerPulsePosition { bar: number; tick: number }

/** Use the trainer's existing cleanup set for visual cues between scoring slots. */
export function trainerPulseDisplay(timers: Set<number>, notify: (pulse: TrainerPulsePosition) => void, ctx: AudioContext) {
  return (pulse: TrainerPulsePosition, time: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      notify(pulse);
    }, Math.max(0, time - ctx.currentTime) * 1000);
    timers.add(id);
  };
}

// The trainer owns the clock. Visual cues include silent dots and never change scoring slots.
export function playTrainerPulses(
  ctx: AudioContext, bus: AudioNode, pattern: MetronomeMaterial, beats: number | Meter,
  startTime: number, secondsPerBeat: number, startTick: number, tickCount: number,
  bar: number, volume = 0.4, onPulse?: (pulse: TrainerPulsePosition, time: number) => void,
) {
  const pulses = trainerPulses(pattern, beats, bar);
  const key = typeof beats === 'number' ? beats + '/4' : beats.beats + '/' + beats.unit;
  const uniform = allPulsesNormal(pulses, pattern.overrides[key] ?? {});
  for (const { tick, main, state } of pulses) {
    if (tick < startTick || tick >= startTick + tickCount) continue;
    const time = startTime + (tick - startTick) / STUDIO_TICKS_PER_QUARTER * secondsPerBeat;
    onPulse?.({ bar, tick }, time);
    if (state === 'off') continue;
    const accent = state === 'accent';
    triggerMetronomeClick(ctx, bus, time, volume * (accent ? 1.5 : 1), pattern.sound, accent, uniform || main);
  }
}

/** The graded four-beat trainers keep their own measure and tempo unit. */
export function fourBeatPattern(value?: MetronomeMaterial): StudioMetronomePattern | undefined {
  if (!value) return;
  return {
    meter: '4/4',
    groups: value.groupsByMeter?.['4/4'],
    note: value.note === 'beat' ? 'quarter' : value.note,
    accent: value.accent === 'group' ? 1 : value.accent,
    overrides: value.overrides['4/4'] ?? {},
  };
}

import type { DisplacementSettings } from '../domain/displacement';
import {
  createPhraseClock,
  PhraseGrader,
  type DisplacementScore,
  type PhraseStep,
} from '../domain/displacementPlayback';
import { metronomeTone, type MetronomeSound } from '../domain/types';
import type { Meter, MetronomeMaterial } from '../domain/studyTypes';
import { STUDIO_TICKS_PER_QUARTER } from '../domain/studioMetronome';
import { getSharedAudioContext, unlockAudioContextSynchronously } from './audioContext';
import { triggerCallGuitarChug } from './callResponseSynth';
import { triggerMetronomeClick } from './clickSynth';
import { audioOutputTime, retireStalledAudioContext, watchAudioClock } from './playbackClock';
import { playTrainerPulses, trainerCountInPattern, trainerPulses } from './trainerPulse';

const ticksPerStep = STUDIO_TICKS_PER_QUARTER / 4;

export function displacementMeter(phrase: DisplacementSettings): number | Meter {
  if (phrase.meter === '4/4') return 4;
  return { beats: Number.parseInt(phrase.meter), unit: 8, groups: phrase.grouping.split('+').map(Number) };
}

export type DisplacementFrame = PhraseStep & { bar?: number; metronomeTick?: number };

export function startDisplacementPlayer(
  phrase: DisplacementSettings,
  bpm: number,
  sound: MetronomeSound,
  click: boolean,
  score: DisplacementScore,
  onFrame: (step: DisplacementFrame) => void,
  pattern?: MetronomeMaterial,
  playBacking = true,
  accentSound?: MetronomeSound,
) {
  let ctx = getSharedAudioContext();
  unlockAudioContextSynchronously(ctx);
  let stalled = watchAudioClock(ctx);
  let retried = false;
  let clickEnabled = click;
  let backingEnabled = playBacking;
  let bus = ctx.createGain();
  let pulse = ctx.createGain();
  pulse.gain.value = clickEnabled ? 1 : 0;
  pulse.connect(bus);
  let backing = ctx.createGain();
  backing.gain.value = backingEnabled ? 1 : 0;
  backing.connect(bus);
  bus.connect(ctx.destination);

  const clock = createPhraseClock(phrase, bpm);
  const meter = displacementMeter(phrase);
  const countPattern = trainerCountInPattern(meter, pattern);
  const grader = new PhraseGrader(phrase, clock, score);
  let origin = ctx.currentTime + 0.08 + clock.barMs / 1000;
  let healthyAfter = ctx.currentTime + 0.33;
  const elapsed = () => (audioOutputTime(ctx) - origin) * 1000;
  let lastElapsedMs = elapsed();
  let scheduleIndex = -clock.bar;
  let visibleIndex: number | undefined;
  let visibleBar = -1, visibleTick: number | undefined;
  let pulses: ReturnType<typeof trainerPulses> = [];
  let timer: number | undefined;

  function disconnectBuses() {
    try {
      pulse.disconnect();
      backing.disconnect();
      bus.disconnect();
    } catch {
      // Ignore already-closed context
    }
  }

  function recoverStalledContext(): boolean {
    disconnectBuses();
    if (retried) {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
      return false;
    }
    retried = true;
    retireStalledAudioContext(ctx);
    ctx = getSharedAudioContext();
    unlockAudioContextSynchronously(ctx);
    stalled = watchAudioClock(ctx);
    bus = ctx.createGain();
    pulse = ctx.createGain();
    pulse.gain.value = clickEnabled ? 1 : 0;
    pulse.connect(bus);
    backing = ctx.createGain();
    backing.gain.value = backingEnabled ? 1 : 0;
    backing.connect(bus);
    bus.connect(ctx.destination);
    origin = ctx.currentTime + 0.06 - lastElapsedMs / 1000;
    healthyAfter = ctx.currentTime + 0.31;
    scheduleIndex = Math.max(-clock.bar, Math.ceil(lastElapsedMs / clock.stepMs));
    return true;
  }

  // The timer only fills the lookahead. Compute every onset from an absolute Web Audio
  // timestamp so phrase boundaries never drift or wait for React to repaint.
  function tick() {
    if (stalled() && !recoverStalledContext()) return;
    const now = ctx.currentTime;
    if (retried && now >= healthyAfter) retried = false;
    const position = (now - origin) * 1000;
    scheduleIndex = Math.max(scheduleIndex, Math.ceil(position / clock.stepMs));
    while (scheduleIndex * clock.stepMs < position + 180) {
      const when = origin + scheduleIndex * clock.stepMs / 1000;
      const index = scheduleIndex++;
      const step = clock.stepAt(index);
      const countIn = step.phase === 'count';
      const target = countIn ? bus : pulse;
      const activePattern = countIn ? countPattern : pattern;
      if (activePattern) {
        playTrainerPulses(ctx, target, activePattern, meter, when, 4 * clock.stepMs / 1000,
          step.slot % clock.bar * ticksPerStep, ticksPerStep, countIn ? 0 : Math.floor(index / clock.bar), .5);
      } else if (step.click) {
        const accent = step.click === 2;
        const tone = metronomeTone(pattern?.sound ?? sound, pattern ? pattern.accentSound : accentSound, accent);
        triggerMetronomeClick(ctx, target, when, 0.5, tone, accent, true);
      }
      if (step.chug) triggerCallGuitarChug(ctx, backing, when, step.chug === 2);
    }

    const ms = elapsed();
    lastElapsedMs = ms;
    const current = Math.max(-clock.bar, Math.floor(ms / clock.stepMs));
    // The score still advances by sixteenths. The Studio grid can contain
    // dotted notes and triplets between those slots.
    let metronomeTick;
    if (pattern && current >= 0) {
      const bar = Math.floor(current / clock.bar);
      if (visibleBar !== bar) {
        visibleBar = bar;
        pulses = trainerPulses(pattern, meter, bar);
      }
      const tick = (ms / clock.stepMs - bar * clock.bar) * ticksPerStep;
      for (const pulse of pulses) {
        if (pulse.tick > tick) break;
        metronomeTick = pulse.tick;
      }
    }
    if (grader.advance(ms) || visibleIndex !== current || visibleTick !== metronomeTick) {
      visibleIndex = current;
      visibleTick = metronomeTick;
      const frame = clock.stepAt(current);
      onFrame(pattern ? { ...frame, bar: Math.max(0, visibleBar), metronomeTick } : frame);
    }
  }

  tick();
  timer = window.setInterval(tick, 20);
  return {
    setClick(enabled: boolean) {
      clickEnabled = enabled;
      pulse.gain.value = enabled ? 1 : 0;
    },
    setBacking(enabled: boolean) {
      backingEnabled = enabled;
      backing.gain.value = enabled ? 1 : 0;
    },
    onset(atPerfMs: number, guitar: boolean) {
      grader.onset(elapsed() + atPerfMs - performance.now(), guitar);
    },
    stop() {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
      disconnectBuses();
      grader.advance(elapsed(), true);
    },
  };
}

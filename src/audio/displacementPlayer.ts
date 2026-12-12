import type { DisplacementSettings } from '../domain/displacement';
import {
  createPhraseClock,
  PhraseGrader,
  type DisplacementScore,
  type PhraseStep,
} from '../domain/displacementPlayback';
import type { MetronomeSound } from '../domain/types';
import { getSharedAudioContext, unlockAudioContextSynchronously } from './audioContext';
import { triggerCallGuitarChug } from './callResponseSynth';
import { triggerMetronomeClick } from './clickSynth';

export function startDisplacementPlayer(
  phrase: DisplacementSettings,
  bpm: number,
  sound: MetronomeSound,
  click: boolean,
  score: DisplacementScore,
  onFrame: (step: PhraseStep) => void,
) {
  const ctx = getSharedAudioContext();
  unlockAudioContextSynchronously(ctx);
  const bus = ctx.createGain();
  const pulse = ctx.createGain();
  pulse.gain.value = click ? 1 : 0;
  pulse.connect(bus);
  bus.connect(ctx.destination);

  const clock = createPhraseClock(phrase, bpm);
  const grader = new PhraseGrader(phrase, clock, score);
  const origin = ctx.currentTime + 0.08 + clock.barMs / 1000;
  const elapsed = () => (ctx.currentTime - origin - (ctx.outputLatency || 0)) * 1000;
  let scheduleIndex = -clock.bar;
  let visibleIndex: number | undefined;

  // The timer only fills the lookahead. Compute every onset from an absolute Web Audio
  // timestamp so phrase boundaries never drift or wait for React to repaint.
  function tick() {
    const now = ctx.currentTime;
    const position = (now - origin) * 1000;
    scheduleIndex = Math.max(scheduleIndex, Math.ceil(position / clock.stepMs));
    while (scheduleIndex * clock.stepMs < position + 180) {
      const when = origin + scheduleIndex * clock.stepMs / 1000;
      const step = clock.stepAt(scheduleIndex++);
      if (step.click) {
        const accent = step.click === 2;
        const countIn = step.phase === 'count';
        triggerMetronomeClick(ctx, countIn ? bus : pulse, when, accent ? 0.5 : 0.29, sound, accent, true);
      }
      if (step.chug) triggerCallGuitarChug(ctx, bus, when, step.chug === 2);
    }

    const ms = elapsed();
    const current = Math.max(-clock.bar, Math.floor(ms / clock.stepMs));
    if (grader.advance(ms) || visibleIndex !== current) {
      visibleIndex = current;
      onFrame(clock.stepAt(current));
    }
  }

  tick();
  const timer = window.setInterval(tick, 20);
  return {
    setClick(enabled: boolean) {
      pulse.gain.value = enabled ? 1 : 0;
    },
    onset(atPerfMs: number, guitar: boolean) {
      grader.onset(elapsed() + atPerfMs - performance.now(), guitar);
    },
    stop() {
      window.clearInterval(timer);
      pulse.disconnect();
      bus.disconnect();
      grader.advance(elapsed(), true);
    },
  };
}

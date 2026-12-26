import { STUDIO_TICKS_PER_WHOLE } from '../domain/studioMetronome';
import type { MetronomeMaterial } from '../domain/studyTypes';
import { playTrainerPulses, trainerCountInPattern, type TrainerPulsePosition } from './trainerPulse';
import type { InstrumentFamily } from '../domain/modes/types';
import { metronomeTone, type MetronomeSound } from '../domain/types';
import { triggerMetronomeClick } from './clickSynth';
import { audioOutputTime } from './playbackClock';

/**
 * Synthesizes a tight, percussive guitar chug (E2+B2) or bass pocket thump (E1+E2) at an exact
 * Web Audio clock time so Call-and-Response motifs cut cleanly through speakers or headphones.
 */
export function triggerCallGuitarChug(
  ctx: AudioContext,
  destination: AudioNode,
  time: number,
  accented: boolean,
  instrument: InstrumentFamily = 'guitar',
): void {
  const isBass = instrument === 'bass';
  const peakGain = accented ? (isBass ? 0.42 : 0.34) : isBass ? 0.30 : 0.24;
  const decaySec = accented ? (isBass ? 0.19 : 0.145) : isBass ? 0.135 : 0.105;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(
    isBass ? (accented ? 780 : 560) : accented ? 1650 : 1200,
    time,
  );
  filter.frequency.exponentialRampToValueAtTime(isBass ? 140 : 280, time + decaySec);
  filter.Q.value = isBass ? 1.8 : 2.4;

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, time);
  amp.gain.linearRampToValueAtTime(peakGain, time + 0.005);
  amp.gain.exponentialRampToValueAtTime(0.0008, time + decaySec);

  filter.connect(amp);
  amp.connect(destination);

  // Guitar: E2 (82.41 Hz) + B2 (123.47 Hz) power-chord chug; Bass: E1 (41.20 Hz) + E2 (82.41 Hz) + B2 (123.47 Hz) harmonic punch
  const freqs = isBass ? ([41.2, 82.41, 123.47] as const) : ([82.41, 123.47] as const);
  let remaining = freqs.length;
  for (const freq of freqs) {
    const osc = ctx.createOscillator();
    osc.type = isBass && freq < 50 ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    osc.connect(filter);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
      } catch {
        // Already disconnected
      }
      remaining -= 1;
      if (remaining === 0) {
        try {
          filter.disconnect();
          amp.disconnect();
        } catch {
          // Already disconnected
        }
      }
    };
    osc.start(time);
    osc.stop(time + decaySec + 0.02);
  }
}

export interface ScheduledCallResponseTimings {
  readonly countInStartAudio: number;
  readonly callStartAudio: number;
  readonly responseStartAudio: number;
  readonly responseEndAudio: number;
  readonly responseStartPerfMs: number;
  readonly sixteenthSec: number;
  readonly pulses: ReadonlyArray<TrainerPulsePosition & { time: number }>;
  readonly setClick: (enabled: boolean) => void;
  /** Immediately silences and disconnects all scheduled clicks and guitar chugs for this cycle. */
  readonly cancel: () => void;
}

/**
 * Schedules a complete Count-In → Call → Response audio cycle on `ctx` with sample-accurate
 * Web Audio timing, returning aligned `performance.now()` timestamps for onset grading.
 */
export function scheduleCallResponseCycle(opts: {
  ctx: AudioContext;
  bpm: number;
  bars: 1 | 2;
  slots: readonly number[];
  accentSlots: readonly number[];
  includeCountIn: boolean;
  clickEnabled: boolean;
  clickSound: MetronomeSound;
  accentSound?: MetronomeSound;
  clickPattern?: MetronomeMaterial;
  instrument?: InstrumentFamily;
}): ScheduledCallResponseTimings {
  const {
    ctx,
    bpm,
    bars,
    slots,
    accentSlots,
    includeCountIn,
    clickEnabled,
    instrument = 'guitar',
  } = opts;
  const clickSound = opts.clickPattern?.sound ?? opts.clickSound;
  const accentSound = opts.clickPattern ? opts.clickPattern.accentSound : opts.accentSound;
  const safeBpm = Math.max(40, Math.min(240, bpm));
  const beatSec = 60 / safeBpm;
  const sixteenthSec = beatSec / 4;
  const barSec = beatSec * 4;
  const phraseSec = barSec * bars;

  const startOffset = 0.08;
  const countInStartAudio = ctx.currentTime + startOffset;
  const countInSec = includeCountIn ? barSec : 0;
  const callStartAudio = countInStartAudio + countInSec;
  const responseStartAudio = callStartAudio + phraseSec;
  const responseEndAudio = responseStartAudio + phraseSec;

  const accentSet = new Set(accentSlots);
  const cycleBus = ctx.createGain();
  cycleBus.gain.setValueAtTime(1, ctx.currentTime);
  cycleBus.connect(ctx.destination);
  const clickBus = ctx.createGain();
  clickBus.gain.value = clickEnabled ? 1 : 0;
  clickBus.connect(cycleBus);
  const pulses: Array<TrainerPulsePosition & { time: number }> = [];

  let cancelled = false;
  let cleanupTimer: number | null = null;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (cleanupTimer !== null) {
      window.clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    try {
      const now = ctx.currentTime;
      cycleBus.gain.cancelScheduledValues(now);
      cycleBus.gain.setValueAtTime(0, now);
      clickBus.disconnect();
      cycleBus.disconnect();
    } catch {
      // Already disconnected or context closed
    }
  };
  const autoCleanupMs = Math.max(250, Math.ceil((responseEndAudio - ctx.currentTime + 0.5) * 1000));
  cleanupTimer = window.setTimeout(cancel, autoCleanupMs);

  // Bypass the Click toggle during the count. The display still counts four beats.
  if (includeCountIn) {
    const pattern = trainerCountInPattern(4, opts.clickPattern);
    if (pattern) {
      playTrainerPulses(ctx, cycleBus, pattern, 4, countInStartAudio, beatSec, 0, STUDIO_TICKS_PER_WHOLE, 0, 0.72);
    } else {
      for (let b = 0; b < 4; b++) {
        triggerMetronomeClick(ctx, cycleBus, countInStartAudio + b * beatSec,
          0.72, metronomeTone(clickSound, accentSound, b === 0), b === 0, true);
      }
    }
  }

  function pulsePhase(start: number, barOffset: number, volume: number) {
    if (opts.clickPattern) {
      for (let bar = 0; bar < bars; bar++) {
        playTrainerPulses(ctx, clickBus, opts.clickPattern, 4, start + bar * 4 * beatSec, beatSec,
          0, STUDIO_TICKS_PER_WHOLE, bar + barOffset, volume, (pulse, time) => pulses.push({ ...pulse, time }));
      }
      return;
    }
    for (let b = 0; b < bars * 4; b++) {
      const accent = b % 4 === 0;
      const tone = metronomeTone(clickSound, accentSound, accent);
      triggerMetronomeClick(ctx, clickBus, start + b * beatSec, volume, tone, accent, true);
    }
  }

  pulsePhase(callStartAudio, 0, 0.36);
  for (const slot of slots) {
    triggerCallGuitarChug(
      ctx,
      cycleBus,
      callStartAudio + slot * sixteenthSec,
      accentSet.has(slot),
      instrument,
    );
  }

  pulsePhase(responseStartAudio, bars, 0.48);

  // Convert responseStartAudio into performance.now() domain for live onset comparison
  const perfNow = performance.now();
  const audioNow = audioOutputTime(ctx);
  const responseStartPerfMs = perfNow + (responseStartAudio - audioNow) * 1000;

  return {
    countInStartAudio,
    callStartAudio,
    responseStartAudio,
    responseEndAudio,
    responseStartPerfMs,
    sixteenthSec,
    pulses,
    setClick(enabled) { clickBus.gain.value = enabled ? 1 : 0; },
    cancel,
  };
}

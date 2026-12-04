import type { MetronomeSound } from '../domain/types';
import { triggerMetronomeClick } from './clickSynth';

/**
 * Synthesizes a tight, percussive palm-muted guitar chug hit at an exact Web Audio clock time.
 * Uses a low-passed sawtooth + fifth harmonic power-chord pair plus a brief pick-transient click
 * so Call-and-Response motifs cut cleanly through speakers or headphones.
 */
export function triggerCallGuitarChug(
  ctx: AudioContext,
  destination: AudioNode,
  time: number,
  accented: boolean,
): void {
  const peakGain = accented ? 0.34 : 0.24;
  const decaySec = accented ? 0.145 : 0.105;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(accented ? 1650 : 1200, time);
  filter.frequency.exponentialRampToValueAtTime(280, time + decaySec);
  filter.Q.value = 2.4;

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, time);
  amp.gain.linearRampToValueAtTime(peakGain, time + 0.005);
  amp.gain.exponentialRampToValueAtTime(0.0008, time + decaySec);

  filter.connect(amp);
  amp.connect(destination);

  // E2 (82.41 Hz) + B2 (123.47 Hz) power-chord chug
  const freqs = [82.41, 123.47] as const;
  let remaining = freqs.length;
  for (const freq of freqs) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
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
}): ScheduledCallResponseTimings {
  const { ctx, bpm, bars, slots, accentSlots, includeCountIn, clickEnabled, clickSound } = opts;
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
      cycleBus.disconnect();
    } catch {
      // Already disconnected or context closed
    }
  };
  const autoCleanupMs = Math.max(250, Math.ceil((responseEndAudio - ctx.currentTime + 0.5) * 1000));
  cleanupTimer = window.setTimeout(cancel, autoCleanupMs);

  // 1. Count-in clicks (always audible during count-in so player locks onto tempo)
  if (includeCountIn) {
    for (let b = 0; b < 4; b++) {
      triggerMetronomeClick(
        ctx,
        cycleBus,
        countInStartAudio + b * beatSec,
        b === 0 ? 0.72 : 0.52,
        clickSound,
        b === 0,
        true,
      );
    }
  }

  // 2. Call phase: subtle quarter pulse (if click enabled) + guitar chug motif
  const totalBeats = bars * 4;
  if (clickEnabled) {
    for (let b = 0; b < totalBeats; b++) {
      triggerMetronomeClick(
        ctx,
        cycleBus,
        callStartAudio + b * beatSec,
        b % 4 === 0 ? 0.36 : 0.24,
        clickSound,
        b % 4 === 0,
        true,
      );
    }
  }

  for (const slot of slots) {
    triggerCallGuitarChug(
      ctx,
      cycleBus,
      callStartAudio + slot * sixteenthSec,
      accentSet.has(slot),
    );
  }

  // 3. Response phase: subtle quarter pulse (if click enabled) so player stays anchored to the groove
  if (clickEnabled) {
    for (let b = 0; b < totalBeats; b++) {
      triggerMetronomeClick(
        ctx,
        cycleBus,
        responseStartAudio + b * beatSec,
        b % 4 === 0 ? 0.48 : 0.32,
        clickSound,
        b % 4 === 0,
        true,
      );
    }
  }

  // Convert responseStartAudio into performance.now() domain for live onset comparison
  const perfNow = performance.now();
  const audioNow = ctx.currentTime;
  const responseStartPerfMs = perfNow + (responseStartAudio - audioNow) * 1000;

  return {
    countInStartAudio,
    callStartAudio,
    responseStartAudio,
    responseEndAudio,
    responseStartPerfMs,
    sixteenthSec,
    cancel,
  };
}

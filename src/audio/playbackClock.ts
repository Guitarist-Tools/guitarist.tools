import { unlockAudioContextSynchronously } from './audioContext';

interface StampTracker {
  lastContextTime: number;
  lastAdvancePerfMs: number;
  maxStepSec: number;
  observedDelaySec: number;
  sawHardwareClock: boolean;
}

const trackers = new WeakMap<AudioContext, StampTracker>();
const inputLeaseCounts = new WeakMap<AudioContext, number>();
const retiredContexts = new WeakSet<AudioContext>();
const STALL_MS = 750;
const MIN_INTERPOLATION_SEC = 0.02;
const MAX_INTERPOLATION_SEC = 0.12;
const MAX_PLAUSIBLE_PIPELINE_DELAY_SEC = 1.0;

/** Marks an `AudioContext` as actively hosting a live `MediaStream` input graph (`tunerEngine` / `rhythmInput`). */
export function acquireAudioInputLease(ctx: AudioContext): () => void {
  inputLeaseCounts.set(ctx, (inputLeaseCounts.get(ctx) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (inputLeaseCounts.get(ctx) ?? 1) - 1;
    if (remaining <= 0) inputLeaseCounts.delete(ctx);
    else inputLeaseCounts.set(ctx, remaining);
  };
}

export function hasAudioInputLease(ctx: AudioContext | null | undefined): boolean {
  return Boolean(ctx && (inputLeaseCounts.get(ctx) ?? 0) > 0);
}

export function isAudioContextRetired(ctx: AudioContext | null | undefined): boolean {
  return Boolean(ctx && retiredContexts.has(ctx));
}

/**
 * Closes a stalled or route-invalidated `AudioContext` when no active `MediaStream` capture graph
 * holds a lease on it, allowing `getSharedAudioContext()` to mint a fresh replacement on next read.
 */
export function retireStalledAudioContext(ctx: AudioContext | null | undefined): boolean {
  if (!ctx || hasAudioInputLease(ctx)) return false;
  retiredContexts.add(ctx);
  if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
    void Promise.resolve(ctx.close()).catch(() => {});
  }
  return true;
}

function outputTimestamp(ctx: AudioContext) {
  try {
    return ctx.getOutputTimestamp?.();
  } catch {
    return undefined;
  }
}

/** Audio time reaching the output device now, in seconds. currentTime is the render head. */
export function audioOutputTime(ctx: AudioContext): number {
  const head = ctx.currentTime;
  const nowPerf = performance.now();
  const stamp = outputTimestamp(ctx);
  let tracker = trackers.get(ctx);

  if (
    stamp?.contextTime !== undefined &&
    stamp.performanceTime !== undefined &&
    stamp.contextTime >= 0 &&
    stamp.contextTime <= head &&
    (stamp.performanceTime > 0 || stamp.contextTime > 0)
  ) {
    const age = nowPerf - stamp.performanceTime;
    const ageFresh = age >= -100 && age < 250;
    const withinPipelineWindow =
      stamp.contextTime > 0 && head - stamp.contextTime <= MAX_PLAUSIBLE_PIPELINE_DELAY_SEC;

    if (ageFresh || withinPipelineWindow) {
      if (!tracker) {
        tracker = {
          lastContextTime: stamp.contextTime,
          lastAdvancePerfMs: nowPerf,
          maxStepSec: MIN_INTERPOLATION_SEC,
          observedDelaySec: Math.max(0, Math.min(MAX_PLAUSIBLE_PIPELINE_DELAY_SEC, head - stamp.contextTime)),
          sawHardwareClock: stamp.contextTime > 0,
        };
        trackers.set(ctx, tracker);
      } else if (stamp.contextTime > tracker.lastContextTime) {
        const stepSec = stamp.contextTime - tracker.lastContextTime;
        tracker.lastContextTime = stamp.contextTime;
        tracker.lastAdvancePerfMs = nowPerf;
        if (stepSec > 0 && stepSec <= 0.25) {
          tracker.maxStepSec = Math.max(
            MIN_INTERPOLATION_SEC,
            Math.min(MAX_INTERPOLATION_SEC, stepSec * 1.25),
          );
        }
        if (withinPipelineWindow) {
          tracker.observedDelaySec = Math.max(0, head - stamp.contextTime);
        }
        tracker.sawHardwareClock = true;
      }

      if (ageFresh) {
        const interpSec = Math.min(Math.max(0, age) / 1000, tracker.maxStepSec);
        return Math.min(head, stamp.contextTime + interpSec);
      }

      // On macOS WKWebView after system sleep/wake, CoreAudio `mHostTime` (`mach_absolute_time`)
      // can skew `stamp.performanceTime` against `performance.now()` while `stamp.contextTime`
      // keeps advancing normally. Interpolate from the observed local advance time instead of
      // falling back to `ctx.currentTime - 0` (WebKit leaves `outputLatency` undefined).
      const sinceAdvanceMs = nowPerf - tracker.lastAdvancePerfMs;
      if (withinPipelineWindow && sinceAdvanceMs >= 0 && sinceAdvanceMs < 250) {
        const interpSec = Math.min(sinceAdvanceMs / 1000, tracker.maxStepSec);
        return Math.min(head, stamp.contextTime + interpSec);
      }
    }

    if (tracker && stamp.contextTime === tracker.lastContextTime) {
      return Math.min(head, stamp.contextTime + tracker.maxStepSec);
    }
  }

  const reportedLatency = (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
  const fallbackLatency = reportedLatency > 0 ? reportedLatency : (tracker?.observedDelaySec ?? 0);
  return Math.max(0, head - fallbackLatency);
}

/** One ordered queue per transport. A shorter output delay can make several
 * cues due at once. Independent wall timers can deliver them out of order. */
export class OutputCues {
  private pending: { time: number; notify: () => void }[] = [];
  private timer?: number;

  clear() {
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = [];
  }

  schedule(ctx: AudioContext, time: number, notify: () => void) {
    const index = this.pending.findIndex(cue => cue.time > time);
    if (index === -1) this.pending.push({ time, notify });
    else this.pending.splice(index, 0, { time, notify });
    if (this.pending.length === 1 || index === 0) this.arm(ctx);
  }

  private arm(ctx: AudioContext) {
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    const { time } = this.pending[0]!;
    // Sleep until render time, then track changes while the frame is buffered.
    const remaining = (time - audioOutputTime(ctx)) * 1000;
    const renderIn = (time - ctx.currentTime) * 1000;
    const delay = Math.min(remaining, Math.max(25, renderIn));
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      if (ctx.state === 'closed') return this.clear();
      const now = audioOutputTime(ctx);
      while (this.pending.length && this.pending[0]!.time <= now + .002) {
        this.pending.shift()!.notify();
      }
      if (this.pending.length && this.timer === undefined) this.arm(ctx);
    }, Math.max(0, Math.ceil(delay)));
  }
}

/** Poll from the existing lookahead loop. A running state alone does not guarantee progress. */
export function watchAudioClock(ctx: AudioContext) {
  let head = ctx.currentTime;
  let lastProgress = performance.now();
  let lastOutput = trackers.get(ctx)?.sawHardwareClock ? -1 : 0;
  let outputProgress = lastProgress;
  let state = ctx.state ?? 'running';
  let interrupted = state !== 'running';
  return () => {
    state = ctx.state ?? 'running';
    if (state === 'closed') return true;
    if (state === 'running') {
      interrupted = false;
      // Some devices keep accepting render blocks while the output stops, or drop their
      // hardware sink mid-session so `contextTime` resets to 0 after having advanced.
      const output = outputTimestamp(ctx)?.contextTime;
      if (output !== undefined && output > 0 && output <= ctx.currentTime) {
        const existing = trackers.get(ctx);
        if (existing) {
          existing.sawHardwareClock = true;
        } else {
          trackers.set(ctx, {
            lastContextTime: output,
            lastAdvancePerfMs: performance.now(),
            maxStepSec: MIN_INTERPOLATION_SEC,
            observedDelaySec: Math.max(0, Math.min(MAX_PLAUSIBLE_PIPELINE_DELAY_SEC, ctx.currentTime - output)),
            sawHardwareClock: true,
          });
        }
        if (output !== lastOutput) {
          lastOutput = output;
          outputProgress = performance.now();
        } else if (performance.now() - outputProgress >= STALL_MS) {
          return true;
        }
      } else if (lastOutput !== 0 && (output === 0 || output === undefined)) {
        if (performance.now() - outputProgress >= STALL_MS) {
          return true;
        }
      }
      if (ctx.currentTime > head) {
        head = ctx.currentTime;
        lastProgress = performance.now();
      }
    } else if (!interrupted) {
      // Timers may have been suspended for minutes. Give resume() its
      // full window from the first observation of the interruption.
      interrupted = true;
      lastProgress = outputProgress = performance.now();
      unlockAudioContextSynchronously(ctx);
    }
    return performance.now() - lastProgress >= STALL_MS;
  };
}

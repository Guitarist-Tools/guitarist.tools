import { unlockAudioContextSynchronously } from './audioContext';

const lastPosition = new WeakMap<AudioContext, number>();
const STALL_MS = 750;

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
  const stamp = outputTimestamp(ctx);
  if (stamp?.contextTime !== undefined && stamp.performanceTime !== undefined &&
      stamp.contextTime >= 0 && stamp.contextTime <= head && stamp.performanceTime > 0) {
    const age = performance.now() - stamp.performanceTime;
    // Interpolate between samples, but never project a frozen timestamp
    // through an interruption. Recovery uses this position to resume Tabs.
    if (age >= -100 && age < 250) {
      lastPosition.set(ctx, stamp.contextTime);
      return Math.min(head, stamp.contextTime + Math.min(age, 20) / 1000);
    }
    if (stamp.contextTime === lastPosition.get(ctx)) return Math.min(head, stamp.contextTime + .02);
  }
  return head - (ctx.baseLatency || 0) - (ctx.outputLatency || 0);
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
  let lastOutput = 0;
  let outputProgress = lastProgress;
  let interrupted = ctx.state !== 'running';
  return () => {
    if (ctx.state === 'closed') return true;
    if (ctx.state === 'running') {
      interrupted = false;
      // Some devices keep accepting render blocks while the output stops.
      // Require a real hardware position first: zero is normal during startup.
      const output = outputTimestamp(ctx)?.contextTime;
      if (output && output > 0 && output <= ctx.currentTime) {
        if (output !== lastOutput) {
          lastOutput = output;
          outputProgress = performance.now();
        } else if (performance.now() - outputProgress >= STALL_MS) {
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

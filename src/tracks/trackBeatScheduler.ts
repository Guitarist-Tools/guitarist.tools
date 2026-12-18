import { triggerMetronomeClick } from '../audio/clickSynth';
import { buildScheduledClickEvents, MIN_CLICK_SPACING_SEC, type EffectiveBeat } from './beatMapMath';
import { splitElapsedWindowForLoop, type TrackLoopRange } from './trackLoopMath';
import type { SmartMetronomeSettings } from './types';

const SCHEDULE_AHEAD_SEC = 0.12;
const LOOKAHEAD_MS = 25;

/**
 * Sample-accurate lookahead metronome scheduler locked to the multi-track stem AudioContext.
 * Supports variable tempo, changing meters, interpolated subdivisions, seamless hardware-synced
 * section looping, and live setting edits without interrupting stem playback.
 */
export class TrackBeatScheduler {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private timerId: number | null = null;
  private startAtAudioTime = 0;
  private startSongOffset = 0;
  private playbackRate = 1;
  private scheduledUntilSongElapsed = 0;
  private lastScheduledAudioTime = -1;
  private lastPlayedAudioTime = -1;
  private pending: { time: number; envelope: GainNode }[] = [];
  private activeLoopRange: TrackLoopRange | null = null;
  private maxSongEndTime: number | null = null;
  private isRunning = false;

  private effectiveBeats: readonly EffectiveBeat[] = [];
  private settings: SmartMetronomeSettings;

  constructor(initialSettings: SmartMetronomeSettings) {
    this.settings = initialSettings;
  }

  public setEffectiveBeats(beats: readonly EffectiveBeat[]): void {
    if (this.effectiveBeats === beats) return;
    this.effectiveBeats = beats;
    this.reschedule();
  }

  public updateSettings(next: SmartMetronomeSettings): void {
    const previous = this.settings;
    this.settings = next;
    if (this.gainNode && this.ctx) {
      const target = next.enabled ? next.volume : 0;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.01);
    }
    if (previous.enabled !== next.enabled || (previous.volume > 0) !== (next.volume > 0) ||
        previous.soundType !== next.soundType || previous.subdivision !== next.subdivision ||
        previous.accentDownbeat !== next.accentDownbeat) {
      this.reschedule();
    }
  }

  /** Preserve ringing clicks. Only unsounded attacks belong to the old grid. */
  private retireClicks(now: number, cancelFuture = false): void {
    while (this.pending.length && this.pending[0]!.time <= now) {
      this.lastPlayedAudioTime = this.pending.shift()!.time;
    }
    if (cancelFuture) {
      for (const click of this.pending) click.envelope.disconnect();
      this.pending.length = 0;
      this.lastScheduledAudioTime = this.lastPlayedAudioTime;
    }
  }

  private reschedule(): void {
    if (!this.isRunning || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.retireClicks(now, true);
    this.scheduledUntilSongElapsed = Math.max(0, now - this.startAtAudioTime) * this.playbackRate;
    this.scheduleWindow();
  }

  /** Re-anchors playback rate in-place without tearing down audio nodes or interrupting playback. */
  public setPlaybackRate(
    nextRate: number,
    anchorAudioTime: number,
    currentSongOffset: number,
  ): void {
    const clamped = Math.max(0.25, Math.min(2, nextRate || 1));
    this.playbackRate = clamped;
    if (!this.isRunning || !this.ctx) return;
    // Skip re-anchoring only when genuinely waiting on a future count-in (>100ms ahead),
    // not when a small positive WSOLA latency-compensation delta places `startAtAudioTime` ~20-40ms ahead.
    if (this.startAtAudioTime - this.ctx.currentTime > 0.1) return;
    this.startAtAudioTime = anchorAudioTime;
    this.startSongOffset = currentSongOffset;
    this.reschedule();
  }

  public start(
    ctx: AudioContext,
    startAtAudioTime: number,
    startSongOffset: number,
    loopRange: TrackLoopRange | null = null,
    maxSongEndTime: number | null = null,
    destinationNode?: AudioNode,
    playbackRate = 1,
  ): void {
    this.stop();
    this.ctx = ctx;
    this.startAtAudioTime = startAtAudioTime;
    this.startSongOffset = startSongOffset;
    this.playbackRate = Math.max(0.25, Math.min(2, playbackRate || 1));
    this.activeLoopRange = loopRange;
    this.maxSongEndTime = maxSongEndTime;
    this.scheduledUntilSongElapsed = -0.001;
    this.lastScheduledAudioTime = -1;
    this.lastPlayedAudioTime = -1;
    this.isRunning = true;

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0, ctx.currentTime);
    if (this.settings.enabled) {
      gainNode.gain.linearRampToValueAtTime(this.settings.volume, ctx.currentTime + 0.008);
    }

    // Gentle peak limiter lets the user boost metronome volume up to 200% over loud mixes without digital clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.04;

    gainNode.connect(limiter);
    limiter.connect(destinationNode ?? ctx.destination);
    this.gainNode = gainNode;
    this.limiterNode = limiter;

    this.scheduleWindow();
    this.timerId = window.setInterval(() => this.scheduleWindow(), LOOKAHEAD_MS);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.ctx) this.retireClicks(this.ctx.currentTime, true);
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    const oldGain = this.gainNode;
    const oldLimiter = this.limiterNode;
    const oldCtx = this.ctx;
    this.gainNode = null;
    this.limiterNode = null;
    this.ctx = null;

    if (!oldGain && !oldLimiter) return;

    const cleanup = () => {
      try {
        oldGain?.disconnect();
      } catch {
        // Already disconnected during AudioContext teardown.
      }
      try {
        oldLimiter?.disconnect();
      } catch {
        // Already disconnected during AudioContext teardown.
      }
    };

    if (oldGain && oldCtx && oldCtx.state === 'running') {
      try {
        const now = oldCtx.currentTime;
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(oldGain.gain.value, now);
        oldGain.gain.linearRampToValueAtTime(0, now + 0.012);
        window.setTimeout(cleanup, 24);
        return;
      } catch {
        // Fall through to immediate cleanup
      }
    }
    cleanup();
  }

  private scheduleWindow(): void {
    if (!this.isRunning || !this.ctx || !this.gainNode) return;
    this.retireClicks(this.ctx.currentTime);
    if (this.ctx.currentTime + SCHEDULE_AHEAD_SEC < this.startAtAudioTime) return;

    const nowSongElapsed = Math.max(0, this.ctx.currentTime - this.startAtAudioTime) * this.playbackRate;
    const horizonSongElapsed = nowSongElapsed + SCHEDULE_AHEAD_SEC * this.playbackRate;
    if (horizonSongElapsed <= this.scheduledUntilSongElapsed) return;

    if (!this.settings.enabled || this.settings.volume <= 0 || this.effectiveBeats.length === 0) {
      this.scheduledUntilSongElapsed = Math.max(nowSongElapsed, this.scheduledUntilSongElapsed);
      return;
    }

    const windowStart = Math.max(this.scheduledUntilSongElapsed, nowSongElapsed);
    const slices = splitElapsedWindowForLoop(
      this.startSongOffset,
      windowStart,
      horizonSongElapsed,
      this.activeLoopRange,
    );

    for (const slice of slices) {
      const clampedSliceEnd =
        this.maxSongEndTime !== null ? Math.min(slice.songEnd, this.maxSongEndTime) : slice.songEnd;
      if (clampedSliceEnd <= slice.songStart) continue;
      const events = buildScheduledClickEvents(
        this.effectiveBeats,
        this.settings.subdivision,
        slice.songStart,
        clampedSliceEnd,
        this.settings.accentDownbeat,
        this.playbackRate,
      );
      for (const event of events) {
        const eventSongElapsed = slice.audioElapsedStart + (event.time - slice.songStart);
        const audioTime = this.startAtAudioTime + eventSongElapsed / this.playbackRate;
        // Never retroactively compress past beats onto `now` (prevents burst clicks on start/stall)
        if (audioTime < this.ctx.currentTime - 0.002) continue;
        const scheduledAt = Math.max(audioTime, this.ctx.currentTime);
        if (
          this.lastScheduledAudioTime >= 0 &&
          scheduledAt - this.lastScheduledAudioTime < MIN_CLICK_SPACING_SEC
        ) {
          continue;
        }
        this.lastScheduledAudioTime = scheduledAt;

        const { isAccent } = event;
        const relativeGain = isAccent ? 1.0 : event.isBeat ? 0.78 : 0.38;
        const envelope = triggerMetronomeClick(
          this.ctx,
          this.gainNode,
          scheduledAt,
          relativeGain,
          this.settings.soundType,
          isAccent,
          event.isBeat,
        );
        if (envelope) this.pending.push({ time: scheduledAt, envelope });
      }
    }

    this.scheduledUntilSongElapsed = horizonSongElapsed;
  }
}

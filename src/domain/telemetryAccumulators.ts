/**
 * Bounded, low-overhead session telemetry accumulator for rhythm and timing exercises.
 * Preserves full-session accuracy, timing dispersion (std-dev), tight/early ratios,
 * peak BPM across speed ramps, and per-slot weak-spot hotspots without unbounded memory growth.
 */

import {
  buildTopMissedTargets,
  computeSampleStdDev,
  type PracticeActivityMetrics,
} from './practiceActivity';

const MAX_OFFSET_SAMPLES = 600;

export interface RhythmHitInput {
  readonly grade: 'tight' | 'close' | 'off';
  readonly deltaMs?: number | null;
  readonly slotLabel?: string;
}

export class RhythmTelemetryAccumulator {
  private offsets: number[] = [];
  private offsetSum = 0;
  private offsetCount = 0;
  private tightCount = 0;
  private closeCount = 0;
  private offCount = 0;
  private earlyCount = 0;
  private streak = 0;
  private bestStreak = 0;
  private peakBpm = 0;
  private missedSlots = new Map<string, number>();

  public reset(initialBpm = 0): void {
    this.offsets = [];
    this.offsetSum = 0;
    this.offsetCount = 0;
    this.tightCount = 0;
    this.closeCount = 0;
    this.offCount = 0;
    this.earlyCount = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.peakBpm = initialBpm;
    this.missedSlots.clear();
  }

  public noteBpm(bpm: number): void {
    if (Number.isFinite(bpm) && bpm > this.peakBpm) {
      this.peakBpm = Math.round(bpm);
    }
  }

  public recordHit(input: RhythmHitInput): void {
    if (input.grade === 'tight') {
      this.tightCount += 1;
      this.streak += 1;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
    } else if (input.grade === 'close') {
      this.closeCount += 1;
      this.streak += 1;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
    } else {
      this.offCount += 1;
      this.streak = 0;
      if (input.slotLabel) {
        this.missedSlots.set(input.slotLabel, (this.missedSlots.get(input.slotLabel) ?? 0) + 1);
      }
    }

    if (input.deltaMs !== undefined && input.deltaMs !== null && Number.isFinite(input.deltaMs)) {
      this.offsetSum += input.deltaMs;
      this.offsetCount += 1;
      if (input.deltaMs < 0) this.earlyCount += 1;
      if (this.offsets.length >= MAX_OFFSET_SAMPLES) {
        this.offsets.shift();
      }
      this.offsets.push(input.deltaMs);
    }
  }

  public toMetrics(currentBpm: number): Partial<PracticeActivityMetrics> {
    const attempts = this.tightCount + this.closeCount + this.offCount;
    const hits = this.tightCount + this.closeCount;
    const safeBpm = Number.isFinite(currentBpm) && currentBpm > 0 ? Math.round(currentBpm) : undefined;
    const peakCandidate = Math.max(this.peakBpm, safeBpm ?? 0);
    const peakBpm = peakCandidate > 0 ? peakCandidate : undefined;
    if (attempts === 0) {
      return { bpm: safeBpm, peakBpm };
    }

    return {
      bpm: safeBpm,
      peakBpm,
      accuracyPct: Math.round((hits / attempts) * 100),
      hits,
      misses: this.offCount,
      attempts,
      bestStreak: this.bestStreak > 0 ? this.bestStreak : undefined,
      avgTimingOffsetMs:
        this.offsetCount > 0
          ? Math.round((this.offsetSum / this.offsetCount) * 10) / 10
          : undefined,
      timingStdDevMs: computeSampleStdDev(this.offsets),
      tightHitPct: Math.round((this.tightCount / attempts) * 1000) / 10,
      earlyHitPct:
        this.offsetCount > 0
          ? Math.round((this.earlyCount / this.offsetCount) * 1000) / 10
          : undefined,
      missedTargets: buildTopMissedTargets(this.missedSlots),
    };
  }
}

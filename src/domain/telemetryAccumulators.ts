/**
 * Bounded, low-overhead session telemetry accumulator for rhythm and timing exercises.
 * Preserves full-session accuracy, timing dispersion (std-dev), tight/early ratios,
 * peak BPM across speed ramps, and per-slot weak-spot hotspots without unbounded memory growth.
 */

import {
  buildTopMissedTargets,
  computeSampleStdDev,
  type PracticeActivityMetrics,
  type RhythmSubdivisionKey,
  type SubdivisionTimingStat,
} from './practiceActivity';

const MAX_OFFSET_SAMPLES = 600;
const SUBDIVISION_ORDER: readonly RhythmSubdivisionKey[] = ['1', 'e', '&', 'a'];

interface SubdivisionBucket {
  attempts: number;
  hits: number;
  tightHits: number;
  offsetSum: number;
  offsetCount: number;
}

export interface RhythmHitInput {
  readonly grade: 'tight' | 'close' | 'off';
  readonly deltaMs?: number | null;
  readonly slotLabel?: string;
  readonly subdivisionKey?: RhythmSubdivisionKey;
}

export class RhythmTelemetryAccumulator {
  private offsets: number[] = [];
  private offsetSum = 0;
  private offsetCount = 0;
  private tightCount = 0;
  private closeCount = 0;
  private offCount = 0;
  private strayCount = 0;
  private earlyCount = 0;
  private streak = 0;
  private bestStreak = 0;
  private peakBpm = 0;
  private completedBars = 0;
  private missedSlots = new Map<string, number>();
  private subdivisions = new Map<RhythmSubdivisionKey, SubdivisionBucket>();

  public reset(initialBpm = 0): void {
    this.offsets = [];
    this.offsetSum = 0;
    this.offsetCount = 0;
    this.tightCount = 0;
    this.closeCount = 0;
    this.offCount = 0;
    this.strayCount = 0;
    this.earlyCount = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.peakBpm = initialBpm;
    this.completedBars = 0;
    this.missedSlots.clear();
    this.subdivisions.clear();
  }

  public noteBpm(bpm: number): void {
    if (Number.isFinite(bpm) && bpm > this.peakBpm) {
      this.peakBpm = Math.round(bpm);
    }
  }

  public recordCompletedBar(): void {
    this.completedBars += 1;
  }

  private getOrCreateSubdivision(key: RhythmSubdivisionKey): SubdivisionBucket {
    let bucket = this.subdivisions.get(key);
    if (!bucket) {
      bucket = { attempts: 0, hits: 0, tightHits: 0, offsetSum: 0, offsetCount: 0 };
      this.subdivisions.set(key, bucket);
    }
    return bucket;
  }

  public recordHit(input: RhythmHitInput): void {
    const isOnGrid = input.grade === 'tight' || input.grade === 'close';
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

    const hasFiniteDelta =
      input.deltaMs !== undefined && input.deltaMs !== null && Number.isFinite(input.deltaMs);
    if (hasFiniteDelta) {
      const delta = input.deltaMs as number;
      this.offsetSum += delta;
      this.offsetCount += 1;
      if (delta < 0) this.earlyCount += 1;
      if (this.offsets.length >= MAX_OFFSET_SAMPLES) {
        this.offsets.shift();
      }
      this.offsets.push(delta);
    }

    if (input.subdivisionKey) {
      const bucket = this.getOrCreateSubdivision(input.subdivisionKey);
      bucket.attempts += 1;
      if (isOnGrid) bucket.hits += 1;
      if (input.grade === 'tight') bucket.tightHits += 1;
      if (hasFiniteDelta) {
        bucket.offsetSum += input.deltaMs as number;
        bucket.offsetCount += 1;
      }
    }
  }

  /** Records a missed target slot without an attack timing delta. */
  public recordMiss(slotLabel?: string, subdivisionKey?: RhythmSubdivisionKey): void {
    this.recordHit({ grade: 'off', deltaMs: null, slotLabel, subdivisionKey });
  }

  /**
   * Records a stray/ghost attack outside expected note slots without inflating expected-note attempts.
   * Rest-slot strays still track per-slot counts so Statistics can report rest cleanliness.
   */
  public recordStray(
    slotLabel?: string,
    subdivisionKey?: RhythmSubdivisionKey,
    isRestSlot = false,
  ): void {
    this.strayCount += 1;
    if (!isRestSlot) return;
    this.streak = 0;
    if (slotLabel) {
      this.missedSlots.set(slotLabel, (this.missedSlots.get(slotLabel) ?? 0) + 1);
    }
    if (subdivisionKey) {
      const bucket = this.getOrCreateSubdivision(subdivisionKey);
      bucket.attempts += 1;
    }
  }

  public getStrayCount(): number {
    return this.strayCount;
  }

  public getMatchedHitCount(): number {
    return this.tightCount + this.closeCount;
  }

  private buildSubdivisionStats(): Partial<Record<RhythmSubdivisionKey, SubdivisionTimingStat>> | undefined {
    if (this.subdivisions.size === 0) return undefined;
    const out: Partial<Record<RhythmSubdivisionKey, SubdivisionTimingStat>> = {};
    for (const key of SUBDIVISION_ORDER) {
      const bucket = this.subdivisions.get(key);
      if (!bucket || bucket.attempts <= 0) continue;
      out[key] = {
        attempts: bucket.attempts,
        hits: bucket.hits,
        tightHits: bucket.tightHits,
        ...(bucket.offsetCount > 0
          ? { avgOffsetMs: Math.round((bucket.offsetSum / bucket.offsetCount) * 10) / 10 }
          : {}),
      };
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  public toMetrics(currentBpm: number): Partial<PracticeActivityMetrics> {
    const attempts = this.tightCount + this.closeCount + this.offCount;
    const hits = this.tightCount + this.closeCount;
    const safeBpm = Number.isFinite(currentBpm) && currentBpm > 0 ? Math.round(currentBpm) : undefined;
    const peakCandidate = Math.max(this.peakBpm, safeBpm ?? 0);
    const peakBpm = peakCandidate > 0 ? peakCandidate : undefined;
    if (attempts === 0) {
      return {
        bpm: safeBpm,
        peakBpm,
        ...(this.strayCount > 0 ? { strayHits: this.strayCount } : {}),
        ...(this.completedBars > 0 ? { completedCycles: this.completedBars } : {}),
      };
    }

    const subdivisionStats = this.buildSubdivisionStats();
    return {
      bpm: safeBpm,
      peakBpm,
      accuracyPct: Math.round((hits / attempts) * 100),
      hits,
      misses: this.offCount,
      attempts,
      ...(this.strayCount > 0 ? { strayHits: this.strayCount } : {}),
      bestStreak: this.bestStreak > 0 ? this.bestStreak : undefined,
      ...(this.completedBars > 0 ? { completedCycles: this.completedBars } : {}),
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
      ...(subdivisionStats ? { subdivisionStats } : {}),
    };
  }
}

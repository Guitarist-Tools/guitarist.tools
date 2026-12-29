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
const MAX_FATIGUE_BUCKETS = 64;
const MIN_ATTEMPTS_FOR_FATIGUE = 24;
const SUBDIVISION_ORDER: readonly RhythmSubdivisionKey[] = ['1', 'e', '&', 'a', 'trip', 'let'];

interface FatigueBucket {
  attempts: number;
  onGrid: number;
  offsetSum: number;
  offsetCount: number;
}

export interface FatigueDriftSnapshot {
  readonly accuracyDeltaPct: number;
  readonly offsetDriftMs: number | null;
}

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
  private fatigueBuckets: FatigueBucket[] = [];
  private fatigueBucketSpan = 1;
  private fatigueActive: FatigueBucket | null = null;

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
    this.fatigueBuckets = [];
    this.fatigueBucketSpan = 1;
    this.fatigueActive = null;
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

    this.recordFatigueSample(isOnGrid, hasFiniteDelta ? (input.deltaMs as number) : null);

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

  /** Computes first-half vs second-half accuracy and timing offset drift without sliding-window bias. */
  public getFatigueDrift(): FatigueDriftSnapshot | null {
    const allBuckets = this.fatigueActive
      ? [...this.fatigueBuckets, this.fatigueActive]
      : this.fatigueBuckets;
    const totalAttempts = allBuckets.reduce((sum, b) => sum + b.attempts, 0);
    if (totalAttempts < MIN_ATTEMPTS_FOR_FATIGUE || allBuckets.length < 2) return null;

    const halfTarget = totalAttempts / 2;
    let firstAtt = 0;
    let firstHits = 0;
    let firstOffSum = 0;
    let firstOffCnt = 0;
    let secondAtt = 0;
    let secondHits = 0;
    let secondOffSum = 0;
    let secondOffCnt = 0;
    let seen = 0;

    for (const bucket of allBuckets) {
      if (seen + bucket.attempts / 2 <= halfTarget) {
        firstAtt += bucket.attempts;
        firstHits += bucket.onGrid;
        firstOffSum += bucket.offsetSum;
        firstOffCnt += bucket.offsetCount;
      } else {
        secondAtt += bucket.attempts;
        secondHits += bucket.onGrid;
        secondOffSum += bucket.offsetSum;
        secondOffCnt += bucket.offsetCount;
      }
      seen += bucket.attempts;
    }

    if (firstAtt < 4 || secondAtt < 4) return null;
    const firstPct = (firstHits / firstAtt) * 100;
    const secondPct = (secondHits / secondAtt) * 100;
    const accuracyDeltaPct = Math.round((secondPct - firstPct) * 10) / 10;
    const offsetDriftMs =
      firstOffCnt >= 4 && secondOffCnt >= 4
        ? Math.round((secondOffSum / secondOffCnt - firstOffSum / firstOffCnt) * 10) / 10
        : null;
    return { accuracyDeltaPct, offsetDriftMs };
  }

  private recordFatigueSample(onGrid: boolean, deltaMs: number | null): void {
    if (!this.fatigueActive) {
      this.fatigueActive = { attempts: 0, onGrid: 0, offsetSum: 0, offsetCount: 0 };
    }
    this.fatigueActive.attempts += 1;
    if (onGrid) this.fatigueActive.onGrid += 1;
    if (deltaMs !== null) {
      this.fatigueActive.offsetSum += deltaMs;
      this.fatigueActive.offsetCount += 1;
    }
    if (this.fatigueActive.attempts < this.fatigueBucketSpan) return;

    this.fatigueBuckets.push(this.fatigueActive);
    this.fatigueActive = null;
    if (this.fatigueBuckets.length < MAX_FATIGUE_BUCKETS) return;

    const merged: FatigueBucket[] = [];
    for (let i = 0; i < this.fatigueBuckets.length; i += 2) {
      const a = this.fatigueBuckets[i]!;
      const b = this.fatigueBuckets[i + 1];
      if (!b) {
        merged.push(a);
      } else {
        merged.push({
          attempts: a.attempts + b.attempts,
          onGrid: a.onGrid + b.onGrid,
          offsetSum: a.offsetSum + b.offsetSum,
          offsetCount: a.offsetCount + b.offsetCount,
        });
      }
    }
    this.fatigueBuckets = merged;
    this.fatigueBucketSpan *= 2;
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
    const fatigue = this.getFatigueDrift();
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
      ...(fatigue ? { fatigueAccuracyDeltaPct: fatigue.accuracyDeltaPct } : {}),
      ...(fatigue && fatigue.offsetDriftMs !== null
        ? { fatigueOffsetDriftMs: fatigue.offsetDriftMs }
        : {}),
      missedTargets: buildTopMissedTargets(this.missedSlots),
      ...(subdivisionStats ? { subdivisionStats } : {}),
    };
  }
}

/**
 * Session telemetry tracker for Gallop & Rhythm Sync drills (shared by Web & Native CoreAudio).
 *
 * Uses a bounded-gap pending-miss queue so:
 * - Count-in silence before the first attack never produces false misses.
 * - Mid-groove dropped strokes (e.g. a dropped gallop `a` upstroke) are accurately recorded as
 *   missed slots with their subdivision key and reset the streak once the next strum arrives.
 * - Latency-compensated late hits whose target already fired `onTargetExpired` are excluded by
 *   `targetId` and never double-counted as misses.
 * - Deliberate mid-session pauses (> 1 bar of silence) and stopping to reach for Stop/Exit never
 *   penalize the guitarist with trailing false misses.
 * - Stray off-grid hits (e.g. strumming through the silent `e` gap) are faithfully recorded.
 */

import {
  formatSixteenthSlotLabel,
  formatSubdivisionKey,
  type PracticeActivityMetrics,
} from './practiceActivity';
import type { HitJudgment, ScheduledTarget } from './rhythm';
import { RhythmTelemetryAccumulator } from './telemetryAccumulators';

const MAX_PENDING_EXPIRED = 32;
const MIN_PAUSE_GAP_SEC = 1.5;

export class GallopTelemetryTracker {
  private readonly accumulator = new RhythmTelemetryAccumulator();
  private lastAttackAudioTime: number | null = null;
  private pendingExpired: ScheduledTarget[] = [];
  private readonly playedBarsInStretch = new Set<number>();

  /** Resets all accumulated telemetry for a brand-new practice session entry. */
  public reset(initialBpm = 0): void {
    this.accumulator.reset(initialBpm);
    this.lastAttackAudioTime = null;
    this.pendingExpired = [];
    this.playedBarsInStretch.clear();
  }

  /**
   * Clears transient playback-stretch state on pause, stop, or clock reset without wiping
   * accumulated session telemetry (preserving short-pause continuity).
   */
  public onPauseOrStop(): void {
    this.lastAttackAudioTime = null;
    this.pendingExpired = [];
    this.playedBarsInStretch.clear();
  }

  /** Records peak BPM encountered during the session (including speed ramp steps). */
  public noteBpm(bpm: number): void {
    this.accumulator.noteBpm(bpm);
  }

  /** Queues an expired unplayed target slot when the guitarist is already actively playing. */
  public onTargetExpired(target: ScheduledTarget): void {
    if (this.lastAttackAudioTime === null) return;
    if (this.pendingExpired.some((existing) => existing.id === target.id)) return;
    if (this.pendingExpired.length >= MAX_PENDING_EXPIRED) {
      this.pendingExpired.shift();
    }
    this.pendingExpired.push(target);
  }

  /** Records a graded pick attack matched to a scheduled target slot. */
  public onAttackMatched(judgment: HitJudgment, barDurationSec: number): void {
    this.commitOrDiscardPendingMisses(judgment.hitTime, barDurationSec, judgment.targetId);
    this.markPlayedBar(judgment.barIndex);
    this.accumulator.recordHit({
      grade: judgment.grade,
      deltaMs: judgment.deltaMs,
      slotLabel:
        judgment.grade === 'off' ? `Beat ${formatSixteenthSlotLabel(judgment.slotInBar)}` : undefined,
      subdivisionKey: formatSubdivisionKey(judgment.slotInBar),
    });
    this.lastAttackAudioTime = judgment.hitTime;
  }

  /** Records an unmatched stray attack during an active PLAY bar (e.g. hitting a silent rest gap). */
  public onStrayAttack(
    audioTime: number,
    _barIndex: number,
    slotInBar: number,
    isExpectedTargetSlot: boolean,
    barDurationSec: number,
  ): void {
    this.commitOrDiscardPendingMisses(audioTime, barDurationSec);
    const labelPrefix = isExpectedTargetSlot ? 'Beat' : 'Rest';
    this.accumulator.recordMiss(
      `${labelPrefix} ${formatSixteenthSlotLabel(slotInBar)}`,
      formatSubdivisionKey(slotInBar),
    );
    this.lastAttackAudioTime = audioTime;
  }

  /** Returns the complete sanitized-ready metrics snapshot for `usePracticeActivityTracker`. */
  public toMetrics(currentBpm: number): Partial<PracticeActivityMetrics> {
    return this.accumulator.toMetrics(currentBpm);
  }

  private commitOrDiscardPendingMisses(
    currentAttackAudioTime: number,
    barDurationSec: number,
    excludeTargetId?: number,
  ): void {
    if (this.pendingExpired.length === 0) return;
    const pauseThresholdSec = Math.max(
      MIN_PAUSE_GAP_SEC,
      Number.isFinite(barDurationSec) && barDurationSec > 0 ? barDurationSec : MIN_PAUSE_GAP_SEC,
    );
    const gapSec =
      this.lastAttackAudioTime !== null ? currentAttackAudioTime - this.lastAttackAudioTime : Infinity;
    const isWithinActiveGroove = gapSec >= 0 && gapSec <= pauseThresholdSec;

    const remaining: ScheduledTarget[] = [];
    for (const missed of this.pendingExpired) {
      if (excludeTargetId !== undefined && missed.id === excludeTargetId) {
        continue;
      }
      if (missed.audioTime >= currentAttackAudioTime) {
        if (isWithinActiveGroove) {
          remaining.push(missed);
        }
        continue;
      }
      if (isWithinActiveGroove) {
        this.accumulator.recordMiss(
          `Beat ${formatSixteenthSlotLabel(missed.slotInBar)}`,
          formatSubdivisionKey(missed.slotInBar),
        );
      }
    }
    this.pendingExpired = remaining;
  }

  private markPlayedBar(barIndex: number): void {
    if (this.playedBarsInStretch.has(barIndex)) return;
    this.playedBarsInStretch.add(barIndex);
    this.accumulator.recordCompletedBar();
  }
}

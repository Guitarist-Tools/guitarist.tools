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
  formatBarSlotLabel,
  formatBarSlotSubdivisionKey,
  type PracticeActivityMetrics,
} from './practiceActivity';
import type { HitJudgment, ScheduledTarget } from './rhythm';
import {
  RhythmTelemetryAccumulator,
  type FatigueDriftSnapshot,
} from './telemetryAccumulators';

const MAX_PENDING_EXPIRED = 32;
const MIN_PAUSE_GAP_SEC = 1.5;
const MAX_LATE_ATTRIBUTION_SEC = 0.18;
const MIN_STRAYS_FOR_THRESHOLD_HINT = 8;
const STRAY_RATIO_FOR_THRESHOLD_HINT = 0.12;

export class GallopTelemetryTracker {
  private readonly accumulator = new RhythmTelemetryAccumulator();
  private lastAttackAudioTime: number | null = null;
  private pendingExpired: ScheduledTarget[] = [];
  private readonly playedBarsInStretch = new Set<number>();
  private hintStrayBaseline = 0;
  private hintHitBaseline = 0;
  private slotsPerBar: 12 | 16 = 16;

  /** Sets the active bar slot count (16 for 8ths/16ths, 12 for triplets) for subdivision formatting. */
  public setSlotsPerBar(slots: 12 | 16): void {
    this.slotsPerBar = slots;
  }

  /** Returns live first-half vs second-half stamina drift once >= 24 attempts are recorded. */
  public getFatigueDrift(): FatigueDriftSnapshot | null {
    return this.accumulator.getFatigueDrift();
  }

  /** Resets all accumulated telemetry for a brand-new practice session entry. */
  public reset(initialBpm = 0): void {
    this.accumulator.reset(initialBpm);
    this.lastAttackAudioTime = null;
    this.pendingExpired = [];
    this.playedBarsInStretch.clear();
    this.hintStrayBaseline = 0;
    this.hintHitBaseline = 0;
  }

  /**
   * Resets only the live low-threshold hint window (e.g. when the user raises the gate threshold
   * or clicks Reset Stats) without wiping persisted session telemetry.
   */
  public resetThresholdHintWindow(): void {
    this.hintStrayBaseline = this.accumulator.getStrayCount();
    this.hintHitBaseline = this.accumulator.getMatchedHitCount();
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
        judgment.grade === 'off'
          ? `Beat ${formatBarSlotLabel(judgment.slotInBar, this.slotsPerBar)}`
          : undefined,
      subdivisionKey: formatBarSlotSubdivisionKey(judgment.slotInBar, this.slotsPerBar),
    });
    this.lastAttackAudioTime = judgment.hitTime;
  }

  /**
   * Records an unmatched attack during an active PLAY bar.
   *
   * If a scheduled target just expired within the late dead zone, attributes this attack as a single
   * late off-grid attempt on that target (preserving its real `deltaMs` and avoiding double-penalizing
   * one late pick stroke as both a missed beat and a stray rest hit). Otherwise tracks it separately as
   * a stray/ghost trigger without inflating expected-note `attempts`.
   */
  public onStrayAttack(
    audioTime: number,
    _barIndex: number,
    slotInBar: number,
    isExpectedTargetSlot: boolean,
    barDurationSec: number,
  ): void {
    const attributed = this.findRecentlyExpiredTarget(audioTime, barDurationSec);
    if (attributed) {
      this.commitOrDiscardPendingMisses(audioTime, barDurationSec, attributed.id);
      this.markPlayedBar(attributed.barIndex);
      const deltaMs = Math.round((audioTime - attributed.audioTime) * 1000);
      this.accumulator.recordHit({
        grade: 'off',
        deltaMs,
        slotLabel: `Beat ${formatBarSlotLabel(attributed.slotInBar, this.slotsPerBar)}`,
        subdivisionKey: formatBarSlotSubdivisionKey(attributed.slotInBar, this.slotsPerBar),
      });
      this.lastAttackAudioTime = audioTime;
      return;
    }

    this.commitOrDiscardPendingMisses(audioTime, barDurationSec);
    const labelPrefix = isExpectedTargetSlot ? 'Beat' : 'Rest';
    this.accumulator.recordStray(
      `${labelPrefix} ${formatBarSlotLabel(slotInBar, this.slotsPerBar)}`,
      formatBarSlotSubdivisionKey(slotInBar, this.slotsPerBar),
      !isExpectedTargetSlot,
    );
    this.lastAttackAudioTime = audioTime;
  }

  /** Returns true when stray/ghost triggers suggest the onset gate threshold is set too low. */
  public shouldShowThresholdHint(): boolean {
    const strays = Math.max(0, this.accumulator.getStrayCount() - this.hintStrayBaseline);
    if (strays < MIN_STRAYS_FOR_THRESHOLD_HINT) return false;
    const hits = Math.max(0, this.accumulator.getMatchedHitCount() - this.hintHitBaseline);
    const total = hits + strays;
    return total > 0 && strays / total >= STRAY_RATIO_FOR_THRESHOLD_HINT;
  }

  /** Returns the complete sanitized-ready metrics snapshot for `usePracticeActivityTracker`. */
  public toMetrics(currentBpm: number): Partial<PracticeActivityMetrics> {
    return this.accumulator.toMetrics(currentBpm);
  }

  private findRecentlyExpiredTarget(
    attackAudioTime: number,
    barDurationSec: number,
  ): ScheduledTarget | null {
    if (this.pendingExpired.length === 0 || this.lastAttackAudioTime === null) return null;
    const safeBar = Number.isFinite(barDurationSec) && barDurationSec > 0 ? barDurationSec : MIN_PAUSE_GAP_SEC;
    const pauseThresholdSec = Math.max(MIN_PAUSE_GAP_SEC, safeBar);
    const gapSec = attackAudioTime - this.lastAttackAudioTime;
    if (gapSec < 0 || gapSec > pauseThresholdSec) return null;

    const maxAttrSec = Math.min(MAX_LATE_ATTRIBUTION_SEC, safeBar / 8);
    let best: ScheduledTarget | null = null;
    let bestDelta = Infinity;
    for (const target of this.pendingExpired) {
      const delta = attackAudioTime - target.audioTime;
      if (delta > 0 && delta <= maxAttrSec && delta < bestDelta) {
        best = target;
        bestDelta = delta;
      }
    }
    return best;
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
          `Beat ${formatBarSlotLabel(missed.slotInBar, this.slotsPerBar)}`,
          formatBarSlotSubdivisionKey(missed.slotInBar, this.slotsPerBar),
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

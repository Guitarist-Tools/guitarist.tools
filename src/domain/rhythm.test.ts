import { describe, expect, it } from 'vitest';
import {
  computeDebounceSec,
  computeMatchWindows,
  computeTimingStats,
  createEmptyTimingStats,
  getBarPhase,
  getRhythmPattern,
  gradeHitOffset,
  isTargetSlot,
  matchAttackToTarget,
  recordTimingHit,
  recordTimingMiss,
  type ScheduledTarget,
} from './rhythm';

describe('rhythm pattern grid and timing grader', () => {
  it('should expose Gallop with no subtitle and map its slots to 1, &, and a on every beat', () => {
    const gallop = getRhythmPattern('gallop');
    expect(gallop.title).toBe('Gallop');
    expect(gallop.subtitle).toBe('');
    const active = Array.from({ length: 16 }, (_, s) => isTargetSlot(gallop, s));
    expect(active).toEqual([
      true, false, true, true,
      true, false, true, true,
      true, false, true, true,
      true, false, true, true,
    ]);
  });

  it('should classify timing error into tight, close, and off grades with early/late direction', () => {
    expect(gradeHitOffset(0)).toEqual({ grade: 'tight', direction: 'on' });
    expect(gradeHitOffset(-22)).toEqual({ grade: 'tight', direction: 'on' });
    expect(gradeHitOffset(-40)).toEqual({ grade: 'close', direction: 'early' });
    expect(gradeHitOffset(45)).toEqual({ grade: 'close', direction: 'late' });
    expect(gradeHitOffset(72)).toEqual({ grade: 'off', direction: 'late' });
  });

  it('should match attacks to the nearest unconsumed target and compute accurate stats', () => {
    const targets: ScheduledTarget[] = [
      { id: 1, barIndex: 0, slotInBar: 0, audioTime: 1.0 },
      { id: 2, barIndex: 0, slotInBar: 2, audioTime: 1.2 },
      { id: 3, barIndex: 0, slotInBar: 3, audioTime: 1.3 },
    ];
    const consumed = new Set<number>();

    const j1 = matchAttackToTarget(1.01, targets, consumed, 0.08);
    expect(j1?.targetId).toBe(1);
    expect(j1?.grade).toBe('tight');
    consumed.add(1);

    const j2 = matchAttackToTarget(1.165, targets, consumed, 0.08);
    expect(j2?.targetId).toBe(2);
    expect(j2?.grade).toBe('close');
    expect(j2?.direction).toBe('early');
    consumed.add(2);

    const j3 = matchAttackToTarget(1.365, targets, consumed, 0.08);
    expect(j3?.targetId).toBe(3);
    expect(j3?.grade).toBe('off');
    consumed.add(3);

    const stats = computeTimingStats([j1!, j2!, j3!]);
    expect(stats.totalHits).toBe(3);
    expect(stats.tightCount).toBe(1);
    expect(stats.onGridPercent).toBe(67);
    expect(stats.bestStreak).toBe(2);
    expect(stats.currentStreak).toBe(0);
  });

  it('should prevent late gallop hits at 45 BPM from stealing upcoming slots and causing cascading misses', () => {
    const slotSec = 60 / 45 / 4; // 0.3333s
    const targets: ScheduledTarget[] = [
      { id: 1, barIndex: 0, slotInBar: 2, audioTime: 2 * slotSec },
      { id: 2, barIndex: 0, slotInBar: 3, audioTime: 3 * slotSec },
      { id: 3, barIndex: 0, slotInBar: 4, audioTime: 4 * slotSec },
    ];
    const consumed = new Set<number>();
    const { maxLateSec, maxEarlySec } = computeMatchWindows(45);

    // Late '&' (+180ms), late 'a' (+120ms), late '2' (+90ms): each must match its own slot
    const j1 = matchAttackToTarget(2 * slotSec + 0.18, targets, consumed, maxLateSec, maxEarlySec);
    expect(j1?.slotInBar).toBe(2);
    consumed.add(j1!.targetId);

    const j2 = matchAttackToTarget(3 * slotSec + 0.12, targets, consumed, maxLateSec, maxEarlySec);
    expect(j2?.slotInBar).toBe(3);
    consumed.add(j2!.targetId);

    const j3 = matchAttackToTarget(4 * slotSec + 0.09, targets, consumed, maxLateSec, maxEarlySec);
    expect(j3?.slotInBar).toBe(4);
  });

  it('should scale debounce below 16th-note spacing for fast gallop tempos', () => {
    const sixteenthAt180 = 60 / 180 / 4; // 83.3ms
    expect(computeDebounceSec(180)).toBeLessThan(sixteenthAt180 * 0.65);
  });

  it('should alternate active play bars and rest bars cleanly for 2-play / 1-rest cycles', () => {
    expect(getBarPhase(0, 2, 1)).toEqual({ mode: 'play', barInPhase: 1, phaseLength: 2 });
    expect(getBarPhase(1, 2, 1)).toEqual({ mode: 'play', barInPhase: 2, phaseLength: 2 });
    expect(getBarPhase(2, 2, 1)).toEqual({ mode: 'rest', barInPhase: 1, phaseLength: 1 });
    expect(getBarPhase(3, 2, 1)).toEqual({ mode: 'play', barInPhase: 1, phaseLength: 2 });
    expect(getBarPhase(5, 4, 0).mode).toBe('play');
  });

  it('tracks cumulative hits and monotonic bestStreak past 64 hits and resets currentStreak on misses', () => {
    let stats = createEmptyTimingStats();
    for (let i = 0; i < 80; i += 1) {
      stats = recordTimingHit(stats, { grade: 'tight', direction: 'on', deltaMs: 4 });
    }
    expect(stats.totalHits).toBe(80);
    expect(stats.currentStreak).toBe(80);
    expect(stats.bestStreak).toBe(80);
    expect(stats.onGridPercent).toBe(100);
    expect(stats.tightPercent).toBe(100);

    // An off-grid hit resets currentStreak but never shrinks bestStreak
    stats = recordTimingHit(stats, { grade: 'off', direction: 'late', deltaMs: 75 });
    expect(stats.totalHits).toBe(81);
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(80);

    // Subsequent on-grid hits rebuild currentStreak while keeping bestStreak intact
    for (let i = 0; i < 5; i += 1) {
      stats = recordTimingHit(stats, { grade: 'close', direction: 'early', deltaMs: -35 });
    }
    expect(stats.currentStreak).toBe(5);
    expect(stats.bestStreak).toBe(80);

    // Missed target or stray attack breaks currentStreak without changing totalHits or bestStreak
    const afterMiss = recordTimingMiss(stats);
    expect(afterMiss.currentStreak).toBe(0);
    expect(afterMiss.bestStreak).toBe(80);
    expect(afterMiss.totalHits).toBe(86);

    // Repeated miss when streak is already 0 is a referential no-op
    expect(recordTimingMiss(afterMiss)).toBe(afterMiss);
  });
});

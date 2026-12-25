import { describe, expect, it } from 'vitest';
import { GallopTelemetryTracker } from './gallopTelemetry';
import type { HitJudgment, ScheduledTarget } from './rhythm';

function makeHit(
  targetId: number,
  barIndex: number,
  slotInBar: number,
  hitTime: number,
  deltaMs: number,
  grade: HitJudgment['grade'] = Math.abs(deltaMs) <= 25 ? 'tight' : Math.abs(deltaMs) <= 55 ? 'close' : 'off',
): HitJudgment {
  return {
    targetId,
    barIndex,
    slotInBar,
    hitTime,
    targetTime: hitTime - deltaMs / 1000,
    deltaMs,
    grade,
    direction: grade === 'tight' ? 'on' : deltaMs < 0 ? 'early' : 'late',
  };
}

describe('GallopTelemetryTracker', () => {
  it('ignores count-in silence before first strum and trailing silence on stop', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 140) * 4;

    // Count-in bar expires unplayed before the guitarist plays anything
    const preTarget: ScheduledTarget = { id: 1, barIndex: 0, slotInBar: 0, audioTime: 0.5 };
    tracker.onTargetExpired(preTarget);

    // Guitarist plays 3 clean gallop strokes on beat 1 (slots 0, 2, 3)
    tracker.onAttackMatched(makeHit(2, 1, 0, 2.0, -4, 'tight'), barDur);
    tracker.onAttackMatched(makeHit(3, 1, 2, 2.21, 6, 'tight'), barDur);
    tracker.onAttackMatched(makeHit(4, 1, 3, 2.32, 12, 'tight'), barDur);

    // Guitarist stops to click Stop/Exit -> trailing targets expire after last attack
    tracker.onTargetExpired({ id: 5, barIndex: 1, slotInBar: 4, audioTime: 2.43 });
    tracker.onTargetExpired({ id: 6, barIndex: 1, slotInBar: 6, audioTime: 2.64 });
    tracker.onPauseOrStop();

    const snap = tracker.toMetrics(140);
    expect(snap.attempts).toBe(3);
    expect(snap.hits).toBe(3);
    expect(snap.misses).toBe(0);
    expect(snap.accuracyPct).toBe(100);
    expect(snap.tightHitPct).toBe(100);
    expect(snap.completedCycles).toBe(1);
    expect(snap.missedTargets).toBeUndefined();
    expect(snap.subdivisionStats).toEqual({
      '1': { attempts: 1, hits: 1, tightHits: 1, avgOffsetMs: -4 },
      '&': { attempts: 1, hits: 1, tightHits: 1, avgOffsetMs: 6 },
      a: { attempts: 1, hits: 1, tightHits: 1, avgOffsetMs: 12 },
    });
  });

  it('records mid-groove dropped gallop upstrokes and tracks stray rest-slot hits separately', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 150) * 4; // 1.6s

    // Beat 1: hit 1 and &, DROP the 'a' upstroke (slot 3)
    tracker.onAttackMatched(makeHit(1, 0, 0, 1.0, -5, 'tight'), barDur);
    tracker.onAttackMatched(makeHit(2, 0, 2, 1.2, 8, 'tight'), barDur);
    tracker.onTargetExpired({ id: 3, barIndex: 0, slotInBar: 3, audioTime: 1.3 });

    // Beat 2: hit 2 -> commits the dropped Beat 1a miss and breaks streak!
    tracker.onAttackMatched(makeHit(4, 0, 4, 1.4, -2, 'tight'), barDur);
    // Accidental stray strum on silent '2e' gap (slot 5, non-target)
    tracker.onStrayAttack(1.5, 0, 5, false, barDur);
    // Hit 2& and 2a
    tracker.onAttackMatched(makeHit(5, 0, 6, 1.6, 30, 'close'), barDur);
    tracker.onAttackMatched(makeHit(6, 0, 7, 1.72, 34, 'close'), barDur);

    const snap = tracker.toMetrics(150);
    expect(snap.attempts).toBe(6); // 5 matched + 1 dropped 1a (stray 2e tracked separately!)
    expect(snap.hits).toBe(5);
    expect(snap.misses).toBe(1);
    expect(snap.strayHits).toBe(1);
    expect(snap.accuracyPct).toBe(83);
    expect(snap.bestStreak).toBe(2);
    expect(snap.missedTargets).toEqual({ 'Beat 1a': 1, 'Rest 2e': 1 });
    expect(snap.subdivisionStats).toEqual({
      '1': { attempts: 2, hits: 2, tightHits: 2, avgOffsetMs: -3.5 },
      e: { attempts: 1, hits: 0, tightHits: 0 },
      '&': { attempts: 2, hits: 2, tightHits: 1, avgOffsetMs: 19 },
      a: { attempts: 2, hits: 1, tightHits: 0, avgOffsetMs: 34 },
    });
  });

  it('attributes a late dead-zone attack once to the expired target instead of double-penalizing', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 150) * 4; // 1.6s (16th = 100ms, maxLate = 72ms)

    // Establish active groove on beat 1
    tracker.onAttackMatched(makeHit(1, 0, 0, 1.0, 0, 'tight'), barDur);
    tracker.onAttackMatched(makeHit(2, 0, 2, 1.2, 4, 'tight'), barDur);
    tracker.onAttackMatched(makeHit(3, 0, 3, 1.3, 8, 'tight'), barDur);

    // Beat 2 (1.40s) expires at 1.472s, then player strikes Beat 2 late at 1.49s (+90ms)
    tracker.onTargetExpired({ id: 4, barIndex: 0, slotInBar: 4, audioTime: 1.4 });
    tracker.onStrayAttack(1.49, 0, 5, false, barDur);

    // Double-trigger bounce on already-hit '&' slot must not inflate '&' attempts
    tracker.onAttackMatched(makeHit(5, 0, 6, 1.6, 5, 'tight'), barDur);
    tracker.onStrayAttack(1.66, 0, 6, true, barDur);

    const snap = tracker.toMetrics(150);
    expect(snap.attempts).toBe(5); // 4 matched + 1 single late 'off' hit on Beat 2 (not 2 misses!)
    expect(snap.hits).toBe(4);
    expect(snap.misses).toBe(1);
    expect(snap.strayHits).toBe(1); // Only the double-trigger bounce on '&'
    expect(snap.missedTargets).toEqual({ 'Beat 2': 1 });
    expect(snap.subdivisionStats?.['1']).toEqual({ attempts: 2, hits: 1, tightHits: 1, avgOffsetMs: 45 });
    expect(snap.subdivisionStats?.['&']).toEqual({ attempts: 2, hits: 2, tightHits: 2, avgOffsetMs: 4.5 });
    expect(snap.subdivisionStats?.e).toBeUndefined();
  });

  it('triggers threshold hint only once stray/ghost detections exceed count and ratio floors', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 150) * 4;

    for (let i = 0; i < 10; i++) {
      tracker.onAttackMatched(makeHit(i + 1, i, 0, 1 + i * barDur, 0, 'tight'), barDur);
    }
    expect(tracker.shouldShowThresholdHint()).toBe(false);

    for (let i = 0; i < 8; i++) {
      tracker.onStrayAttack(1 + i * barDur + 0.1, i, 1, false, barDur);
    }
    expect(tracker.shouldShowThresholdHint()).toBe(true);

    // Raising threshold or clicking Reset clears the live hint window without losing persisted session telemetry
    tracker.resetThresholdHintWindow();
    expect(tracker.shouldShowThresholdHint()).toBe(false);
    tracker.onAttackMatched(makeHit(11, 10, 0, 1 + 10 * barDur, 0, 'tight'), barDur);
    expect(tracker.shouldShowThresholdHint()).toBe(false);
    expect(tracker.toMetrics(150).strayHits).toBe(8);
  });

  it('discards expired targets across a deliberate >1-bar pause and preserves telemetry across short stop/start', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 120) * 4; // 2.0s

    tracker.onAttackMatched(makeHit(1, 0, 0, 1.0, 0, 'tight'), barDur);
    // Player rests for 2 full bars (4s > barDur)
    tracker.onTargetExpired({ id: 2, barIndex: 0, slotInBar: 2, audioTime: 1.25 });
    tracker.onTargetExpired({ id: 3, barIndex: 0, slotInBar: 3, audioTime: 1.375 });
    // Resumes playing at 5.0s -> gap is 4.0s > 2.0s so pause targets are discarded
    tracker.onAttackMatched(makeHit(4, 2, 0, 5.0, 2, 'tight'), barDur);

    // Short stop/resume keeps accumulated session counts
    tracker.onPauseOrStop();
    tracker.onAttackMatched(makeHit(5, 0, 0, 0.2, -3, 'tight'), barDur);

    const snap = tracker.toMetrics(120);
    expect(snap.attempts).toBe(3);
    expect(snap.hits).toBe(3);
    expect(snap.misses).toBe(0);
    expect(snap.completedCycles).toBe(3);
  });

  it('never double-counts a latency-compensated hit whose target already fired onTargetExpired', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 150) * 4; // 1.6s

    // Establish active groove with downbeat hit on beat 1
    tracker.onAttackMatched(makeHit(1, 0, 0, 1.0, 0, 'tight'), barDur);

    // Uncompensated audio clock marks target 2 expired, then latency-compensated attack matches target 2
    tracker.onTargetExpired({ id: 2, barIndex: 0, slotInBar: 2, audioTime: 1.2 });
    tracker.onAttackMatched(makeHit(2, 0, 2, 1.24, 40, 'close'), barDur);

    // High-latency ordering: target 4 at 1.4s expires before compensated hit for target 3 at 1.3s arrives
    tracker.onTargetExpired({ id: 4, barIndex: 0, slotInBar: 4, audioTime: 1.4 });
    tracker.onAttackMatched(makeHit(3, 0, 3, 1.31, 10, 'tight'), barDur);

    const beforeNext = tracker.toMetrics(150);
    expect(beforeNext.attempts).toBe(3);
    expect(beforeNext.hits).toBe(3);
    expect(beforeNext.misses).toBe(0);
    expect(beforeNext.bestStreak).toBe(3);

    // Once a subsequent hit arrives AFTER target 4 (1.6s > 1.4s), unplayed target 4 is committed as missed
    tracker.onAttackMatched(makeHit(5, 0, 6, 1.6, 0, 'tight'), barDur);
    const afterNext = tracker.toMetrics(150);
    expect(afterNext.attempts).toBe(5);
    expect(afterNext.hits).toBe(4);
    expect(afterNext.misses).toBe(1);
    expect(afterNext.missedTargets).toEqual({ 'Beat 2': 1 });
  });

  it('does not count bars from isolated stray noise or double-count interleaved bar indices', () => {
    const tracker = new GallopTelemetryTracker();
    const barDur = (60 / 140) * 4;

    // Single stray spike must not emit completedCycles
    tracker.onStrayAttack(0.5, 0, 1, false, barDur);
    expect(tracker.toMetrics(140).completedCycles).toBeUndefined();

    // Early downbeat of bar 1 followed by stray stamped on bar 0 and another hit on bar 1 = 1 unique bar
    tracker.onAttackMatched(makeHit(1, 1, 0, 1.7, -10, 'tight'), barDur);
    tracker.onStrayAttack(1.75, 0, 15, true, barDur);
    tracker.onAttackMatched(makeHit(2, 1, 2, 1.9, 5, 'tight'), barDur);
    expect(tracker.toMetrics(140).completedCycles).toBe(1);
  });
});

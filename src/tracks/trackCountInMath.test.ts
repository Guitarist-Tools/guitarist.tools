import { describe, expect, it } from 'vitest';
import type { EffectiveBeat } from './beatMapMath';
import { computePitchRestorerLatencySec } from './pitchPreservingWorkletSource';
import {
  buildCountInPlan,
  getCountInLiveState,
  reanchorLoopPassesForRateChange,
  resolveLoopPassDisplay,
  type ScheduledLoopPass,
} from './trackCountInMath';

function makeBeat(time: number, localBpm: number, beatsPerBar: number, barIndex: number): EffectiveBeat {
  return {
    time,
    beatInBar: 1,
    barIndex,
    isDownbeat: true,
    localBpm,
    beatsPerBar,
  };
}

describe('trackCountInMath', () => {
  it('derives tempo and meter from the beat map near the playback start position', () => {
    const beats: EffectiveBeat[] = [
      makeBeat(0, 100, 4, 0),
      makeBeat(12, 150, 3, 5),
    ];

    const plan = buildCountInPlan(beats, 12.1);
    expect(plan).not.toBeNull();
    expect(plan!.bpm).toBe(150);
    expect(plan!.beatsPerBar).toBe(3);
    expect(plan!.totalBeats).toBe(3);
    expect(plan!.beatDurationSec).toBeCloseTo(0.4, 5);
    expect(plan!.totalDurationSec).toBeCloseTo(1.2, 5);
    expect(plan!.clicks.map((c) => c.isAccent)).toEqual([true, false, false]);
  });

  it('falls back cleanly to song median BPM or 120 BPM 4/4 when no beat map exists', () => {
    const withFallback = buildCountInPlan([], 0, 136, 4);
    expect(withFallback!.bpm).toBe(136);
    expect(withFallback!.totalBeats).toBe(4);

    const defaultPlan = buildCountInPlan([], 0);
    expect(defaultPlan!.bpm).toBe(120);
    expect(defaultPlan!.beatsPerBar).toBe(4);
    expect(defaultPlan!.totalDurationSec).toBeCloseTo(2.0, 5);
  });

  it('tracks active count-in beat numbers and clears once song start arrives', () => {
    const plan = buildCountInPlan([], 0, 120, 4)!; // 0.5s per beat, 2.0s total
    const startAt = 10.0;

    expect(getCountInLiveState(10.05, startAt, plan)).toMatchObject({
      currentBeat: 1,
      beatsPerBar: 4,
      beatsRemaining: 4,
    });
    expect(getCountInLiveState(11.1, startAt, plan)).toMatchObject({
      currentBeat: 3,
      beatsPerBar: 4,
      beatsRemaining: 2,
    });
    expect(getCountInLiveState(11.8, startAt, plan)).toMatchObject({
      currentBeat: 4,
      beatsPerBar: 4,
      beatsRemaining: 1,
    });
    expect(getCountInLiveState(12.01, startAt, plan)).toBeNull();
  });

  it('tracks count-in and playback cleanly across repeated loop passes', () => {
    const plan = buildCountInPlan([], 10, 120, 4)!; // 2.0s count-in
    // Pass 1: count-in [0..2), audio [2..6) for song [10..14)
    // Pass 2: count-in [6..8), audio [8..12) for song [10..14)
    const passes: ScheduledLoopPass[] = [
      { passNumber: 1, countInStartAt: 0, songStartAt: 2, songEndAt: 6, audioStartOffset: 10 },
      { passNumber: 2, countInStartAt: 6, songStartAt: 8, songEndAt: 12, audioStartOffset: 10 },
    ];

    // Pass 1 count-in beat 2
    const p1Count = resolveLoopPassDisplay(0.6, passes, plan)!;
    expect(p1Count.passNumber).toBe(1);
    expect(p1Count.songTime).toBe(10);
    expect(p1Count.countInState?.currentBeat).toBe(2);

    // Pass 1 mid-loop audio
    const p1Play = resolveLoopPassDisplay(3.5, passes, plan)!;
    expect(p1Play.passNumber).toBe(1);
    expect(p1Play.songTime).toBeCloseTo(11.5, 5);
    expect(p1Play.countInState).toBeNull();

    // Pass 2 count-in beat 3 (automatically repeats count-in before loop pass 2!)
    const p2Count = resolveLoopPassDisplay(7.1, passes, plan)!;
    expect(p2Count.passNumber).toBe(2);
    expect(p2Count.songTime).toBe(10);
    expect(p2Count.countInState?.currentBeat).toBe(3);

    // Pass 2 audio playback
    const p2Play = resolveLoopPassDisplay(9.25, passes, plan)!;
    expect(p2Play.passNumber).toBe(2);
    expect(p2Play.songTime).toBeCloseTo(11.25, 5);
    expect(p2Play.countInState).toBeNull();
  });

  it('phase-locks count-in leadInOffsetSec to the song first beat so beat 1 lands cleanly after beat 4', () => {
    const beats: EffectiveBeat[] = [
      makeBeat(0.18, 120, 4, 0),
      makeBeat(0.68, 120, 4, 0),
    ];
    const plan = buildCountInPlan(beats, 0)!;
    expect(plan.leadInOffsetSec).toBeCloseTo(0.18, 4);
    // Count-in clicks at 0.0, 0.5, 1.0, 1.5; song starts at 2.0 - 0.18 = 1.82 -> Beat 1 (0.18) lands at exact 2.00!
    const songStartAt = plan.totalDurationSec - plan.leadInOffsetSec;
    expect(songStartAt + 0.18).toBeCloseTo(plan.totalDurationSec, 5);
  });

  it('keeps a fixed click in phase through a long intro at different practice speeds', () => {
    const beats = [{ ...makeBeat(1.35, 120, 4, 0), fixed: true }];
    for (const rate of [0.5, 1, 1.5]) {
      const plan = buildCountInPlan(beats, 0, 120, 4, 1, rate)!;
      const firstHit = plan.totalDurationSec - plan.leadInOffsetSec + beats[0]!.time / rate;
      expect(firstHit / plan.beatDurationSec).toBeCloseTo(6);
    }
    // No steady pulse can be assumed across gaps in a detected beat map.
    expect(buildCountInPlan([makeBeat(1.35, 120, 4, 0)], 0)!.leadInOffsetSec).toBe(0);
  });

  it('scales count-in BPM, lead-in offset, and loop pass playhead cleanly at slowed-down playback rates', () => {
    const beats: EffectiveBeat[] = [makeBeat(0.2, 160, 4, 0)];
    const plan = buildCountInPlan(beats, 0, 160, 4, 1, 0.5)!;
    expect(plan.bpm).toBeCloseTo(80, 5);
    expect(plan.beatDurationSec).toBeCloseTo(0.75, 5);
    expect(plan.leadInOffsetSec).toBeCloseTo(0.4, 5); // 0.2s song lead-in takes 0.4s real time at 0.5x

    // 4s song loop takes 8s real time at 0.5x: count-in [0..3), audio [3..11) for song [10..14)
    const passes: ScheduledLoopPass[] = [
      { passNumber: 1, countInStartAt: 0, songStartAt: 3, songEndAt: 11, audioStartOffset: 10 },
    ];
    const mid = resolveLoopPassDisplay(7, passes, plan, 0.5)!;
    expect(mid.songTime).toBeCloseTo(12, 5); // 4s real elapsed * 0.5 = 2s song elapsed -> 10 + 2 = 12s
  });

  it('never flashes countInState during atomic start lead when a pass was resynced without count-in', () => {
    const plan = buildCountInPlan([], 10, 120, 4)!;
    // Simulates changing speed or seeking mid-loop: baseStartAt = ctx.currentTime + 0.03s, includeCountIn = false
    const passes: ScheduledLoopPass[] = [
      {
        passNumber: 1,
        countInStartAt: 5.03,
        songStartAt: 5.03,
        songEndAt: 9.03,
        audioStartOffset: 11.2,
        hasCountIn: false,
      },
    ];
    const duringAtomicLead = resolveLoopPassDisplay(5.005, passes, plan, 0.85)!;
    expect(duringAtomicLead.countInState).toBeNull();
    expect(duringAtomicLead.songTime).toBeCloseTo(11.2, 5);

    // Even if hasCountIn is omitted, equal countInStartAt and songStartAt must never trigger a phantom count-in
    const legacyPass: ScheduledLoopPass[] = [
      { passNumber: 1, countInStartAt: 5.03, songStartAt: 5.03, songEndAt: 9.03, audioStartOffset: 11.2 },
    ];
    expect(resolveLoopPassDisplay(5.01, legacyPass, plan, 1.0)!.countInState).toBeNull();
  });

  it('keeps countInState visible through pickup leadInOffsetSec at 50% speed while advancing playhead', () => {
    const beats: EffectiveBeat[] = [makeBeat(0.25, 120, 4, 0)];
    // At 0.5x: 60 BPM, 1.0s per beat, 4.0s total count-in, leadInOffsetSec = 0.5s
    const plan = buildCountInPlan(beats, 0, 120, 4, 1, 0.5)!;
    expect(plan.totalDurationSec).toBeCloseTo(4.0, 5);
    expect(plan.leadInOffsetSec).toBeCloseTo(0.5, 5);

    const passes: ScheduledLoopPass[] = [
      {
        passNumber: 1,
        countInStartAt: 10.0,
        songStartAt: 13.5,
        songEndAt: 21.5,
        audioStartOffset: 0,
        hasCountIn: true,
      },
    ];

    // At 13.75s (halfway through pickup before Beat 1 at 14.0s): Beat 4 is still displayed and songTime has moved to 0.125s
    const duringPickup = resolveLoopPassDisplay(13.75, passes, plan, 0.5)!;
    expect(duringPickup.countInState?.currentBeat).toBe(4);
    expect(duringPickup.songTime).toBeCloseTo(0.125, 5);

    // At 14.05s (just past Beat 1): count-in overlay clears and songTime is 0.275s
    const afterBeatOne = resolveLoopPassDisplay(14.05, passes, plan, 0.5)!;
    expect(afterBeatOne.countInState).toBeNull();
    expect(afterBeatOne.songTime).toBeCloseTo(0.275, 5);
  });

  it('re-anchors loop passes cleanly when slowing down mid-loop so Pass 2 count-in never starts early', () => {
    const plan = buildCountInPlan([], 10, 120, 4, 1, 1.0)!;
    // Loop [10..18] (8s) started at 1.0x: Pass 1 audio [2..10), Pass 2 count-in already pre-scheduled at 10!
    const passes: ScheduledLoopPass[] = [
      { passNumber: 1, countInStartAt: 0, songStartAt: 2, songEndAt: 10, audioStartOffset: 10, hasCountIn: true },
      { passNumber: 2, countInStartAt: 10, songStartAt: 12, songEndAt: 20, audioStartOffset: 10, hasCountIn: true },
    ];

    // At audioNow = 6.0 (songTime = 14.0, 4s of song left), user slows down from 1.0x to 0.5x!
    const res = reanchorLoopPassesForRateChange(passes, 6.0, 1.0, 0.5, 18.0, plan)!;
    expect(res.wasInCountIn).toBe(false);
    expect(res.passNumber).toBe(1);
    expect(res.currentSongPos).toBeCloseTo(14.0, 5);
    // Pre-scheduled Pass 2 at old songEndAt=10 MUST be dropped!
    expect(res.passes).toHaveLength(1);
    // Remaining 4s of song at 0.5x takes 8s real time -> new songEndAt = 6.0 + 8.0 = 14.0 (NOT 10.0!)
    expect(res.passes[0]!.songEndAt).toBeCloseTo(14.0, 5);

    // Simulate a second slider drag step 0.5s later (audioNow = 6.5) from 0.5x to 0.75x:
    // Audio only moved 0.5 * 0.5 = 0.25s -> songPos = 14.25s, remaining = 3.75s -> 5.0s real time -> songEndAt = 11.5
    const step2 = reanchorLoopPassesForRateChange(res.passes, 6.5, 0.5, 0.75, 18.0, plan)!;
    expect(step2.currentSongPos).toBeCloseTo(14.25, 5);
    expect(step2.passes[0]!.songEndAt).toBeCloseTo(11.5, 5);
  });

  it('detects speed change during active count-in so count-in restarts cleanly at the new tempo', () => {
    const plan = buildCountInPlan([], 10, 120, 4, 1, 1.0)!; // 2.0s count-in
    const passes: ScheduledLoopPass[] = [
      { passNumber: 2, countInStartAt: 10, songStartAt: 12, songEndAt: 20, audioStartOffset: 10, hasCountIn: true },
    ];

    const res = reanchorLoopPassesForRateChange(passes, 10.8, 1.0, 0.75, 18.0, plan)!;
    expect(res.wasInCountIn).toBe(true);
    expect(res.passNumber).toBe(2);
    expect(res.currentSongPos).toBe(10);
  });

  it('computes exact WSOLA pitch-restorer group delay (0 at 1.0x, exact positive delay at slowed/sped rates)', () => {
    expect(computePitchRestorerLatencySec(1.0, 48000)).toBe(0);
    expect(computePitchRestorerLatencySec(1.0, 0)).toBe(0);

    // At 0.5x (pitchRatio = 2.0): baseDelay = 2048 + 192 + 512 = 2752; midDelay = 2752 - 1024 = 1728 -> 36ms @ 48kHz
    expect(computePitchRestorerLatencySec(0.5, 48000)).toBeCloseTo(1728 / 48000, 6);
    // At 0.75x (pitchRatio = 4/3): baseDelay = ceil(2048/3) + 704 = 1387; midDelay = 1387 - 1024/3
    const expected75 = (1387 - 1024 * (1 / 0.75 - 1)) / 48000;
    expect(computePitchRestorerLatencySec(0.75, 48000)).toBeCloseTo(expected75, 6);
    // At 1.25x (pitchRatio = 0.8): baseDelay = 704; midDelay = 704 - 1024 * (-0.2) = 908.8
    expect(computePitchRestorerLatencySec(1.25, 48000)).toBeCloseTo(908.8 / 48000, 6);
  });
});

describe('counting into a written meter', () => {
  it('keeps all nine eighths in 9/8 at double speed while clicking only group starts', () => {
    const beats = Array.from({ length: 9 }, (_, i): EffectiveBeat => ({
      ...makeBeat(i * 0.25, 240, 9, 0),
      beatUnit: 8,
      isDownbeat: i === 0,
      beatInBar: i + 1,
      groupOnly: true,
      groupStart: i % 3 === 0,
      accent: i === 3 ? 'normal' : 'accent',
    }));
    const plan = buildCountInPlan(beats, 0, 120, 4, 2, 2)!;
    expect(plan.totalBeats).toBe(18);
    expect(plan.totalDurationSec).toBeCloseTo(2.25);
    expect(plan.clicks.map(c => c.offsetSeconds)).toEqual([0, 0.375, 0.75, 1.125, 1.5, 1.875]);
    expect(plan.clicks.map(c => c.isAccent)).toEqual([true, false, true, true, false, true]);
    expect(getCountInLiveState(1.05, 0, plan)?.currentBeat).toBe(9);
  });

  it('keeps fast written units in phase without firing click bursts', () => {
    const pulse: EffectiveBeat = { ...makeBeat(0, 1200, 8, 0), accent: 'accent', beatUnit: 32 };
    const plan = buildCountInPlan([pulse], 0, 120, 4, 1, 2)!;
    expect(plan.totalDurationSec).toBeCloseTo(0.2);
    expect(plan.clicks.map(c => c.beatInBar)).toEqual([1, 3, 5, 7]);
  });

  it('switches count-in patterns on the new bar and keeps muted positions silent', () => {
    const beats = [
      makeBeat(0, 120, 4, 0),
      ...Array.from({ length: 5 }, (_, i): EffectiveBeat => ({
        ...makeBeat(2 + 0.25 * i, 240, 5, 1),
        beatUnit: 8,
        beatInBar: i + 1,
        isDownbeat: i === 0,
        accent: i === 2 ? 'off' : i === 3 ? 'accent' : 'normal',
      })),
    ];
    const plan = buildCountInPlan(beats, 2)!;
    expect(plan.clicks.map(c => c.beatInBar)).toEqual([1, 2, 4, 5]);
    expect(plan.clicks.map(c => c.isAccent)).toEqual([false, false, true, false]);
    expect(plan.totalDurationSec).toBeCloseTo(1.25);
  });
});

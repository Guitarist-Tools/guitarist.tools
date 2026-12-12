import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STRUMMING_PATTERN_ID,
  MUTED_FRETBOARD_VOICING,
  STRUMMING_PATTERNS,
  computeStrumBarAccuracy,
  evaluateMissedStrumSlot,
  formatStrumPatternArrows,
  getCompletedStrumSlotIndex,
  getRequiredStrumSlots,
  getStrummingPattern,
  matchOnsetToStrumSlot,
} from './strummingPatterns';

describe('strummingPatterns domain', () => {
  it('orders popular 4/4 strumming patterns from rank 1..12 with 8 slots each', () => {
    expect(STRUMMING_PATTERNS).toHaveLength(12);
    expect(STRUMMING_PATTERNS[0]!.id).toBe('island-pop');
    expect(getStrummingPattern('missing').id).toBe(DEFAULT_STRUMMING_PATTERN_ID);

    STRUMMING_PATTERNS.forEach((pattern, idx) => {
      expect(pattern.rank).toBe(idx + 1);
      expect(pattern.slots).toHaveLength(8);
      expect(getRequiredStrumSlots(pattern).length).toBeGreaterThanOrEqual(4);
    });
  });

  it('formats arrow notation consistently for down, up, chuck, and rest slots', () => {
    expect(formatStrumPatternArrows(['D', '-', 'D', 'U', '-', 'U', 'D', 'U'])).toBe(
      '↓ · ↓ ↑ · ↑ ↓ ↑',
    );
    expect(formatStrumPatternArrows(['D', '-', 'X', 'U', '-', 'U', 'X', 'U'])).toBe(
      '↓ · × ↑ · ↑ × ↑',
    );
  });

  it('matches onsets to expected strum slots, flags rest hits as extra, and ignores out-of-window onsets', () => {
    const pattern = getStrummingPattern('island-pop'); // ['D', '-', 'D', 'U', '-', 'U', 'D', 'U']
    const eighthMs = 300; // 100 BPM
    const slotTimes = [0, 300, 600, 900, 1200, 1500, 1800, 2100];

    // On-time hit on beat 1 (slot 0 = 'D')
    expect(matchOnsetToStrumSlot(18, slotTimes, pattern.slots, eighthMs)).toEqual({
      slotIndex: 0,
      kind: 'hit',
    });

    // Accidental strum on slot 1 ('-')
    expect(matchOnsetToStrumSlot(295, slotTimes, pattern.slots, eighthMs)).toEqual({
      slotIndex: 1,
      kind: 'extra',
    });

    // Way outside any slot tolerance window
    expect(matchOnsetToStrumSlot(3000, slotTimes, pattern.slots, eighthMs)).toBeNull();
  });

  it('computes bar accuracy with penalties for missed slots and accidental rest hits', () => {
    const pattern = getStrummingPattern('island-pop'); // 6 required slots: 0, 2, 3, 5, 6, 7
    const allHit = new Set([0, 2, 3, 5, 6, 7]);
    expect(computeStrumBarAccuracy(pattern, allHit, new Set())).toBe(100);

    // 1 extra rest hit deducts 0.5 from 6 hits => 5.5/6 = 92%
    expect(computeStrumBarAccuracy(pattern, allHit, new Set([1]))).toBe(92);

    // Only 3 of 6 required slots hit => 50%
    expect(computeStrumBarAccuracy(pattern, new Set([0, 2, 3]), new Set())).toBe(50);

    // Zero hits => 0%
    expect(computeStrumBarAccuracy(pattern, new Set(), new Set([1, 4]))).toBe(0);
  });

  it('defines a muted fretboard voicing with all 6 strings muted and no pitch classes', () => {
    expect(MUTED_FRETBOARD_VOICING.frets).toEqual([null, null, null, null, null, null]);
    expect(MUTED_FRETBOARD_VOICING.pitchClasses).toEqual([]);
  });

  it('detects missed final 4& slot when wrapping from slot 7 to slot 0', () => {
    const pattern = getStrummingPattern('island-pop'); // slot 7 is 'U' (4&)
    expect(getCompletedStrumSlotIndex(0, pattern.slots.length, false)).toBeNull();
    expect(getCompletedStrumSlotIndex(3, pattern.slots.length, true)).toBe(2);
    expect(getCompletedStrumSlotIndex(0, pattern.slots.length, true)).toBe(7);

    // Unhit 4& slot records an 'off' miss for 'Strum 4&' before bar reset
    const prevSlot = getCompletedStrumSlotIndex(0, pattern.slots.length, true);
    expect(evaluateMissedStrumSlot(pattern.slots, new Set([0, 2, 3, 5, 6]), prevSlot)).toEqual({
      slotIndex: 7,
      slotLabel: 'Strum 4&',
    });

    // Hit 4& slot does not trigger a miss
    expect(
      evaluateMissedStrumSlot(pattern.slots, new Set([0, 2, 3, 5, 6, 7]), prevSlot),
    ).toBeNull();

    // Rest 4& slot does not trigger a miss
    expect(
      evaluateMissedStrumSlot(['D', '-', 'D', 'U', '-', 'U', 'D', '-'], new Set(), prevSlot),
    ).toBeNull();
  });
});

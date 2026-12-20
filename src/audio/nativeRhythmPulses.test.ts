import { describe, expect, it } from 'vitest';
import { makeMetronome } from '../domain/studies';
import { STUDIO_ACCENT_INTERVALS, STUDIO_NOTES } from '../domain/studioMetronome';
import { nativeRhythmPulses } from './nativeRhythmPulses';

describe('nativeRhythmPulses', () => {
  const pattern = makeMetronome('guitar', 'Gallop', 'woodblock');

  it('distinguishes a fully muted pattern from restoring the original click', () => {
    expect(nativeRhythmPulses()).toEqual([]);
    const silent = nativeRhythmPulses({ ...pattern, overrides: {
      '4/4': { 0: 'off', 24: 'off', 48: 'off', 72: 'off' },
    } });
    expect(silent).toEqual(Array(96).fill(0));
  });

  it('sends custom accents, subdivisions and normal beats between graded slots', () => {
    const pulses = nativeRhythmPulses({ ...pattern, note: 'eighth-triplet', accent: 'bar',
      overrides: { '4/4': { 0: 'off', 16: 'accent' } } });
    expect(pulses.slice(0, 25).flatMap((level, tick) => level ? [[tick, level]] : []))
      .toEqual([[8, 1], [16, 3], [24, 2]]);
  });

  it('completes the accent cycle in groups while retaining four quarter-note slots', () => {
    const pulses = nativeRhythmPulses({ ...pattern, accent: 2, groupsByMeter: { '4/4': [2, 1, 1] } });
    expect(pulses).toHaveLength(2 * 96);
    expect(pulses.filter(level => level !== 0)).toEqual([3, 1, 2, 3, 2, 1, 3, 2]);
  });

  it('continues dotted notes across bars and fits every Studio cycle in the native buffer', () => {
    const pulses = nativeRhythmPulses({ ...pattern, note: 'dotted-quarter', accent: 5 });
    expect(pulses).toHaveLength(15 * 96);
    expect(pulses[96]).toBe(0);
    expect(pulses[108]).toBe(1);
    expect(pulses[360]).toBe(3);
    for (const note of STUDIO_NOTES) for (const accent of STUDIO_ACCENT_INTERVALS) {
      expect(nativeRhythmPulses({ ...pattern, note, accent }).length).toBeLessThanOrEqual(15 * 96);
    }
  });

  it('returns an empty array instead of looping on malformed note or accent values (L1)', () => {
    expect(nativeRhythmPulses({ ...pattern, note: 'bad' as typeof pattern.note })).toEqual([]);
    expect(nativeRhythmPulses({ ...pattern, accent: 0 as typeof pattern.accent })).toEqual([]);
    expect(nativeRhythmPulses({ ...pattern, accent: -2 as typeof pattern.accent })).toEqual([]);
    expect(nativeRhythmPulses({ ...pattern, accent: 7 as typeof pattern.accent })).toEqual([]);
    expect(nativeRhythmPulses({ ...pattern, accent: Number.NaN as typeof pattern.accent })).toEqual([]);
    expect(nativeRhythmPulses({ ...pattern, accent: 'bogus' as typeof pattern.accent })).toEqual([]);
  });
});

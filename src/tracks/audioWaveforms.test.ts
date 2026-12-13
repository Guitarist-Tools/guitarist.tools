import { describe, expect, it } from 'vitest';
import { computeMasterWaveformPeaks, formatTrackTime } from './audioWaveforms';
import type { StemMetadata } from './types';

function makeStem(id: string, isSub = false): StemMetadata {
  return {
    id,
    label: id,
    group: 'main',
    filename: `${id}.mp3`,
    format: 'mp3',
    size_bytes: 1024,
    is_experimental: false,
    is_sub_stem: isSub,
    parent_stem: isSub ? 'guitar' : null,
  };
}

describe('computeMasterWaveformPeaks', () => {
  it('blends active stems into a normalized full-song waveform without double-counting split guitar', () => {
    const stems = [
      makeStem('drums'),
      makeStem('guitar'),
      makeStem('lead_guitar', true),
      makeStem('rhythm_guitar', true),
    ];
    const waveforms = {
      drums: new Float32Array([0.2, 0.8, 0.1, 0.4]),
      guitar: new Float32Array([1.0, 0.0, 0.0, 0.0]),
      lead_guitar: new Float32Array([0.0, 0.2, 0.9, 0.1]),
      rhythm_guitar: new Float32Array([0.1, 0.2, 0.3, 0.6]),
    };

    // Split mode excludes parent `guitar`, so index 0 should stay low while index 2 peaks
    const splitMaster = computeMasterWaveformPeaks(waveforms, stems, 'split', true);
    expect(splitMaster).toBeDefined();
    expect(splitMaster!.length).toBe(4);
    expect(splitMaster![0]!).toBeLessThan(0.35);
    expect(Math.max(...Array.from(splitMaster!))).toBeCloseTo(1, 5);

    // Combined mode excludes sub-stems and includes parent `guitar` (strong at index 0)
    const combinedMaster = computeMasterWaveformPeaks(waveforms, stems, 'combined', true);
    expect(combinedMaster).toBeDefined();
    expect(combinedMaster![0]!).toBeGreaterThan(0.7);
  });
});

describe('formatTrackTime', () => {
  it('formats whole seconds by default', () => {
    expect(formatTrackTime(0)).toBe('0:00');
    expect(formatTrackTime(182.53)).toBe('3:02');
    expect(formatTrackTime(59.999)).toBe('0:59');
    expect(formatTrackTime(-3)).toBe('0:00');
    expect(formatTrackTime(Number.NaN)).toBe('0:00');
    expect(formatTrackTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  it('formats millisecond precision with zero padding and carry-over rounding', () => {
    expect(formatTrackTime(0, { showMilliseconds: true })).toBe('0:00.000');
    expect(formatTrackTime(182.53, { showMilliseconds: true })).toBe('3:02.530');
    expect(formatTrackTime(61.005, { showMilliseconds: true })).toBe('1:01.005');
    expect(formatTrackTime(59.9999, { showMilliseconds: true })).toBe('1:00.000');
    expect(formatTrackTime(3661.042, { showMilliseconds: true })).toBe('61:01.042');
    expect(formatTrackTime(-1, { showMilliseconds: true })).toBe('0:00.000');
    expect(formatTrackTime(Number.NaN, { showMilliseconds: true })).toBe('0:00.000');
  });
});

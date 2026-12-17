import { describe, expect, it } from 'vitest';
import {
  buildSeparationToken,
  computeMasterWaveformPeaks,
  formatTrackFileSize,
  formatTrackTime,
  isPureStemSubsetDeletion,
  remainingDecodedStems,
} from './audioWaveforms';
import { hasGuitarMixModes } from './guitarMix';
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

describe('remainingDecodedStems', () => {
  const drums = makeStem('drums');
  const piano = makeStem('piano');
  const decoded = {
    buffers: { drums: { duration: 2 } as AudioBuffer, piano: { duration: 3 } as AudioBuffer },
    waveforms: { drums: new Float32Array([1]), piano: new Float32Array([0]) },
    duration: 3,
  };

  it('reuses the surviving buffers and peaks and drops the deleted stem', () => {
    const kept = remainingDecodedStems(decoded, [drums, piano], [drums]);
    expect(Object.keys(kept!.buffers)).toEqual(['drums']);
    expect(Object.keys(kept!.waveforms)).toEqual(['drums']);
    expect(kept!.buffers.drums).toBe(decoded.buffers.drums);
    expect(kept!.waveforms.drums).toBe(decoded.waveforms.drums);
    expect(kept!.duration).toBe(2);
  });

  it('forces a fresh decode for changed or regenerated files', () => {
    expect(remainingDecodedStems(decoded, [drums, piano], [{ ...drums, size_bytes: 12 }])).toBeNull();
    expect(remainingDecodedStems(decoded, [drums, piano], [{ ...drums, filename: 'new.mp3' }])).toBeNull();
    expect(remainingDecodedStems(decoded, [drums], [drums, piano])).toBeNull();
  });

  it('prevents WAV false-positive reuse when separationToken changes despite identical size_bytes', () => {
    const wavDrums: StemMetadata = { ...drums, filename: 'drums.wav', format: 'wav', size_bytes: 264_644 };
    const wavPiano: StemMetadata = { ...piano, filename: 'piano.wav', format: 'wav', size_bytes: 264_644 };
    const tokenA = buildSeparationToken({
      separation_started_at: '2026-12-01T12:00:00Z',
      mode: 'ensemble',
      output_format: 'wav',
      split_guitar: true,
    });
    const tokenB = buildSeparationToken({
      separation_started_at: '2026-12-01T12:05:00Z',
      mode: 'ensemble',
      output_format: 'wav',
      split_guitar: false,
    });

    expect(remainingDecodedStems(decoded, [wavDrums, wavPiano], [wavDrums], tokenA, tokenA)).not.toBeNull();
    expect(remainingDecodedStems(decoded, [wavDrums, wavPiano], [wavDrums], tokenA, tokenB)).toBeNull();
    expect(isPureStemSubsetDeletion([wavDrums, wavPiano], [wavDrums], tokenA, tokenA)).toBe(true);
    expect(isPureStemSubsetDeletion([wavDrums, wavPiano], [wavDrums], tokenA, tokenB)).toBe(false);
  });
});

describe('formatTrackFileSize', () => {
  it('handles negative, NaN, and infinite values safely and formats B, KB, and MB', () => {
    expect(formatTrackFileSize(-1)).toBe('0 B');
    expect(formatTrackFileSize(-1024)).toBe('0 B');
    expect(formatTrackFileSize(Number.NaN)).toBe('0 B');
    expect(formatTrackFileSize(Number.POSITIVE_INFINITY)).toBe('0 B');
    expect(formatTrackFileSize(Number.NEGATIVE_INFINITY)).toBe('0 B');
    expect(formatTrackFileSize(0)).toBe('0 B');
    expect(formatTrackFileSize(512)).toBe('512 B');
    expect(formatTrackFileSize(1024)).toBe('1.0 KB');
    expect(formatTrackFileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});

describe('computeMasterWaveformPeaks', () => {
  it('keeps Rhythm separate from Full Guitar after deleting Lead and ignores hidden solos', () => {
    const guitar = makeStem('guitar');
    const rhythm = makeStem('rhythm_guitar', true);
    const stems = [guitar, rhythm, makeStem('drums')];
    const waveforms = {
      guitar: new Float32Array([0, 0, 1]),
      rhythm_guitar: new Float32Array([1, 0, 0]),
      drums: new Float32Array([0, 1, 0]),
    };
    const mix = {
      guitar: { volume: 1, isMuted: false, isSolo: true },
      rhythm_guitar: { volume: 0.5, isMuted: false, isSolo: false },
      drums: { volume: 1, isMuted: false, isSolo: false },
    };

    const hasSplit = hasGuitarMixModes(stems);
    expect(hasSplit).toBe(true);
    expect(computeMasterWaveformPeaks(waveforms, stems, 'split', hasSplit, mix))
      .toEqual(new Float32Array([0.5, 1, 0]));
    expect(hasGuitarMixModes([guitar])).toBe(false);
    expect(hasGuitarMixModes([rhythm])).toBe(false);
  });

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

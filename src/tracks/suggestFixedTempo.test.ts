import { describe, expect, it } from 'vitest';
import { suggestFixedTempo } from './suggestFixedTempo';
import type { BeatMarker } from './types';

function markers(times: number[], first = 0): BeatMarker[] {
  return times.map((time, i) => ({
    time, is_downbeat: i === first, local_bpm: 120, beats_per_bar: 4,
    beat_in_bar: (i % 4) + 1, bar_index: Math.floor(i / 4),
  }));
}

describe('suggestFixedTempo', () => {
  it('fits a fractional tempo over the whole recording, respecting an opening pickup', () => {
    const detected = markers(Array.from({ length: 480 }, (_, i) => 0.2 + i * 60 / 117.25), 2);
    expect(suggestFixedTempo(detected)).toEqual({ bpm: 117.25, firstDownbeat: 1.223 });
  });

  it('recovers a steady pulse through missed beats, quantized timing and long offbeat passages', () => {
    // Only the opening hit and final passage follow the main pulse.
    const times = Array.from({ length: 400 }, (_, i) => {
      const beat = i >= 1 && i < 330 ? i + 0.5 : i;
      return Math.round((0.314 + beat * 60 / 133) * 50) / 50;
    }).filter((_, i) => i % 31 !== 20);
    const suggestion = suggestFixedTempo(markers(times));
    expect(suggestion?.bpm).toBe(133);
    expect(suggestion?.firstDownbeat).toBeCloseTo(0.314, 2);
  });

  it('leaves a downbeat alone when the rest of the grid disagrees with its phase', () => {
    const detected = markers([0.1, 0.61, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
    expect(suggestFixedTempo(detected)).toEqual({ bpm: 120, firstDownbeat: 0.1 });
  });

  it('uses the first pulse if the detector has no downbeat labels', () => {
    const detected = markers([0.25, 0.75, 1.25, 2.25], -1);
    expect(suggestFixedTempo(detected)).toEqual({ bpm: 120, firstDownbeat: 0.25 });
  });

  it('ignores invalid times and duplicates without changing the source markers', () => {
    const detected = markers([NaN, 1, 0, -1, 0.5, 0.5, Infinity], 2);
    const before = [...detected];
    expect(suggestFixedTempo(detected)).toEqual({ bpm: 120, firstDownbeat: 0 });
    expect(detected).toEqual(before);
  });

  it('requires a usable interval and a supported tempo', () => {
    for (const times of [[], [0], [1, 1], [0, 0.01], [0, 3]]) {
      expect(suggestFixedTempo(markers(times))).toBeNull();
    }
    expect(suggestFixedTempo(markers([0, 0.2]))?.bpm).toBe(300);
    expect(suggestFixedTempo(markers([0, 2]))?.bpm).toBe(30);
  });
});

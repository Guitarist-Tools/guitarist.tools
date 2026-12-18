import { describe, expect, it } from 'vitest';
import { buildEffectiveBeats, buildFixedBeats, buildScheduledClickEvents } from './beatMapMath';
import {
  formatLoopBarRange,
  mapElapsedToSongPosition,
  normalizeTrackLoopRange,
  nudgeSongPosition,
  resizeTrackLoopBoundary,
  resolveTrackPlayStart,
  resolveTrackSeekWithLoop,
  splitElapsedWindowForLoop,
  translateTrackLoopRange,
} from './trackLoopMath';
import type { BeatMap } from './types';

function makeBeatMap(): BeatMap {
  // 4 bars of 4/4 at 120 BPM (downbeats at 0, 2, 4, 6)
  return {
    version: 1,
    engine: 'beat_this',
    model: 'final0',
    analyzed_at: '2026-11-30T00:00:00Z',
    duration_seconds: 10,
    median_bpm: 120,
    min_bpm: 120,
    max_bpm: 120,
    is_variable_tempo: false,
    dominant_beats_per_bar: 4,
    overrides: { tempo_multiplier: 1, downbeat_shift: 0, offset_ms: 0 },
    beats: Array.from({ length: 16 }, (_, i) => ({
      time: i * 0.5,
      bar_index: Math.floor(i / 4),
      beat_in_bar: (i % 4) + 1,
      is_downbeat: i % 4 === 0,
      local_bpm: 120,
      beats_per_bar: 4,
    })),
    segments: [],
  };
}

describe('trackLoopMath', () => {
  it('clicks A exactly once and excludes B across fractional loop boundaries', () => {
    const beats = buildFixedBeats({ bpm: 126, firstDownbeat: 0.396, beatsPerBar: 4, beatUnit: 4 }, 5);
    const loop = { startTime: beats[0]!.time, endTime: beats[4]!.time };
    const span = loop.endTime - loop.startTime;
    for (let pass = 1; pass <= 100; pass++) {
      const edge = pass * span;
      for (const split of [edge - 0.01, edge, edge + 0.01]) {
        const slices = [
          ...splitElapsedWindowForLoop(loop.startTime, edge - 0.02, split, loop),
          ...splitElapsedWindowForLoop(loop.startTime, split, edge + 0.02, loop),
        ];
        const clicks = slices.flatMap(s => buildScheduledClickEvents(beats, 1, s.songStart, s.songEnd));
        expect(clicks.map(c => c.time)).toEqual([loop.startTime]);
      }
    }
  });

  it('nudges within song bounds, wrapping in both directions inside a loop', () => {
    const loop = { startTime: 4, endTime: 6 };
    expect(nudgeSongPosition(0, -0.02, null, 12)).toBe(0);
    expect(nudgeSongPosition(11.99, 0.02, null, 12)).toBe(12);
    expect(nudgeSongPosition(4.01, -0.02, loop, 12)).toBeCloseTo(5.99);
    expect(nudgeSongPosition(5.99, 0.02, loop, 12)).toBeCloseTo(4.01);
    expect(nudgeSongPosition(1, -0.02, loop, 12)).toBeCloseTo(0.98);
  });
  it('normalizes reversed loop bounds and snaps to bar downbeats when requested', () => {
    const beats = buildEffectiveBeats(makeBeatMap());
    const snapped = normalizeTrackLoopRange(5.8, 2.2, 10, beats);
    expect(snapped).toEqual({ startTime: 2, endTime: 6 });
    expect(formatLoopBarRange(snapped!, beats)).toBe('Bars 2–3');
  });

  it('matches TabPlayer seek behavior for lead-in, inside, and past-end seeks', () => {
    const range = { startTime: 4, endTime: 8 };
    expect(resolveTrackSeekWithLoop(2.5, true, range)).toEqual({
      startTime: 2.5,
      nextLoopEnabled: true,
      nextLoopRange: range,
    });
    expect(resolveTrackSeekWithLoop(6.0, true, range)).toEqual({
      startTime: 6.0,
      nextLoopEnabled: true,
      nextLoopRange: range,
    });
    expect(resolveTrackSeekWithLoop(8.5, true, range)).toEqual({
      startTime: 8.5,
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
    expect(resolveTrackPlayStart(9.0, true, range)).toBe(4);
    expect(resolveTrackPlayStart(3.0, true, range)).toBe(3.0);
    // Starting from 0:00 when a later section loop (e.g. Solo 2:12-2:30) is active jumps directly to loop start
    expect(resolveTrackPlayStart(0, true, { startTime: 132, endTime: 150 })).toBe(132);
  });

  it('maps monotonic elapsed time cleanly across multiple loop passes including lead-in', () => {
    const range = { startTime: 2, endTime: 6 }; // 4s loop
    // Lead-in starting at 1.0s:
    expect(mapElapsedToSongPosition(1.0, 0.5, range)).toEqual({ songTime: 1.5, passNumber: 1 });
    expect(mapElapsedToSongPosition(1.0, 4.5, range)).toEqual({ songTime: 5.5, passNumber: 1 });
    // At elapsed 5.2s -> rawPos = 6.2s -> wrapped to 2.2s on pass 2!
    const wrapped = mapElapsedToSongPosition(1.0, 5.2, range);
    expect(wrapped.songTime).toBeCloseTo(2.2, 5);
    expect(wrapped.passNumber).toBe(2);
    // At elapsed 9.5s -> rawPos = 10.5s -> wrapped to 2.5s on pass 3!
    const pass3 = mapElapsedToSongPosition(1.0, 9.5, range);
    expect(pass3.songTime).toBeCloseTo(2.5, 5);
    expect(pass3.passNumber).toBe(3);
  });

  it('splits a lookahead window crossing the loop boundary into pre-wrap and post-wrap slices', () => {
    const range = { startTime: 2, endTime: 6 };
    // Starting at 2.0s, elapsed window [3.95, 4.07) crosses endTime=6.0 at elapsed=4.0
    const slices = splitElapsedWindowForLoop(2.0, 3.95, 4.07, range);
    expect(slices).toHaveLength(2);
    expect(slices[0]!.songStart).toBeCloseTo(5.95, 4);
    expect(slices[0]!.songEnd).toBeCloseTo(6.0, 4);
    expect(slices[0]!.audioElapsedStart).toBeCloseTo(3.95, 4);
    expect(slices[1]!.songStart).toBeCloseTo(2.0, 4);
    expect(slices[1]!.songEnd).toBeCloseTo(2.07, 4);
    expect(slices[1]!.audioElapsedStart).toBeCloseTo(4.0, 4);
  });

  it('keeps the untouched anchor boundary pinned when resizing one edge with bar snapping on', () => {
    const beats = buildEffectiveBeats(makeBeatMap());
    // Suppose a tab section starts slightly off-beat at 2.35s; dragging the right handle to 5.8s
    // must snap ONLY the right edge (6.0s) and keep startTime pinned at 2.35s.
    const resized = resizeTrackLoopBoundary(2.35, 5.8, 10, beats);
    expect(resized).toEqual({ startTime: 2.35, endTime: 6 });

    // Dragging the right handle past the left anchor cleanly flips the bounds while keeping 2.35 pinned.
    const flipped = resizeTrackLoopBoundary(2.35, 0.2, 10, beats);
    expect(flipped).toEqual({ startTime: 0, endTime: 2.35 });
  });

  it('slides an existing loop window while preserving its exact duration span', () => {
    const initial = { startTime: 2, endTime: 5.5 }; // 3.5s span
    expect(translateTrackLoopRange(initial, 1.5, 10)).toEqual({ startTime: 3.5, endTime: 7.0 });
    // Clamps against end of song without shrinking the 3.5s span
    expect(translateTrackLoopRange(initial, 9, 10)).toEqual({ startTime: 6.5, endTime: 10 });
    // Clamps against start of song without shrinking the 3.5s span
    expect(translateTrackLoopRange(initial, -5, 10)).toEqual({ startTime: 0, endTime: 3.5 });
  });
});

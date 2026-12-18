import { describe, expect, it } from 'vitest';
import {
  buildEffectiveBeats,
  buildFixedBeats,
  buildScheduledClickEvents,
  findBeatStateAtTime,
  findNearestDownbeatTime,
  sanitizeRawBeatMarkers,
} from './beatMapMath';
import { buildCountInPlan } from './trackCountInMath';
import type { BeatMap } from './types';

function makeVariableTempoBeatMap(): BeatMap {
  // 4 beats at 120 BPM (0.5s apart) + 4 beats at 150 BPM (0.4s apart)
  const times = [0.5, 1.0, 1.5, 2.0, 2.5, 2.9, 3.3, 3.7];
  const bpms = [120, 120, 120, 120, 150, 150, 150, 150];
  return {
    version: 1,
    engine: 'beat_this',
    model: 'final0',
    analyzed_at: '2026-11-30T00:00:00Z',
    duration_seconds: 4.5,
    median_bpm: 135,
    min_bpm: 120,
    max_bpm: 150,
    is_variable_tempo: true,
    dominant_beats_per_bar: 4,
    overrides: { tempo_multiplier: 1, downbeat_shift: 0, offset_ms: 0 },
    beats: times.map((time, idx) => ({
      time,
      bar_index: Math.floor(idx / 4),
      beat_in_bar: (idx % 4) + 1,
      is_downbeat: idx % 4 === 0,
      local_bpm: bpms[idx]!,
      beats_per_bar: 4,
    })),
    segments: [],
  };
}

describe('fixed metronome', () => {
  const fixed = { bpm: 126, firstDownbeat: 0.396, beatsPerBar: 4, beatUnit: 4 };

  it('anchors every bar to the chosen time without accumulating rounded intervals', () => {
    const beats = buildFixedBeats(fixed, 214.3867);
    expect(beats).toHaveLength(450);
    expect(beats[0]!.time).toBe(0.396);
    expect(findBeatStateAtTime(beats, 0.395)).toBeNull();
    expect(findBeatStateAtTime(beats, 0.396)).toBe(beats[0]);
    expect(beats[448]!).toMatchObject({ barIndex: 112, beatInBar: 1, isDownbeat: true });
    expect(beats[448]!.time).toBeCloseTo(0.396 + 448 * 60 / 126, 10);
    expect(findNearestDownbeatTime(beats, 2.4)).toBeCloseTo(2.30076, 5);
    expect(buildScheduledClickEvents(beats, 1, 0, 0.396)).toEqual([]);
    expect(buildScheduledClickEvents(beats, 1, 0, 3).filter(e => e.isAccent)).toHaveLength(2);
    expect(buildScheduledClickEvents(beats, 1, 0, 3, false).some(e => e.isAccent)).toBe(false);
  });

  it('keeps the chosen pulse in odd meters, count-ins and the last subdivision', () => {
    const beats = buildFixedBeats({ ...fixed, bpm: 120, beatsPerBar: 7, beatUnit: 8, firstDownbeat: 0.25 }, 4.2);
    expect(beats[7]).toMatchObject({ time: 3.75, isDownbeat: true, beatUnit: 8, barIndex: 1 });
    expect(buildScheduledClickEvents(beats, 2, 3.7, 4.2).map(e => e.time)).toEqual([3.75, 4]);
    const count = buildCountInPlan(beats, 0, 111, 4, 1, 0.5)!;
    expect(count).toMatchObject({ bpm: 60, beatsPerBar: 7, leadInOffsetSec: 0.5 });
    expect(count.clicks).toHaveLength(7);
    const slow = buildFixedBeats({ ...fixed, bpm: 36 }, 20);
    expect(buildCountInPlan(slow, 0, 120, 4, 1, 0.5)?.bpm).toBe(18);
  });

  it('excludes beats at the song end and rejects unusable input', () => {
    expect(buildFixedBeats({ ...fixed, bpm: 120, firstDownbeat: 0 }, 1)).toHaveLength(2);
    expect(buildFixedBeats(fixed, 0.396)).toEqual([]);
    expect(buildFixedBeats({ ...fixed, bpm: 0 }, 100)).toEqual([]);
    expect(buildFixedBeats(fixed, Infinity)).toEqual([]);
  });
});

describe('beatMapMath', () => {
  it('interpolates subdivisions accurately across changing tempo sections', () => {
    const effective = buildEffectiveBeats(makeVariableTempoBeatMap());
    const events = buildScheduledClickEvents(effective, 2, 0.4, 3.4);

    // At 120 BPM (0.5s beat), eighth note between 0.5 and 1.0 lands at 0.75
    expect(events.some((e) => !e.isBeat && Math.abs(e.time - 0.75) < 0.001)).toBe(true);
    // At 150 BPM (0.4s beat), eighth note between 2.5 and 2.9 lands at 2.7
    expect(events.some((e) => !e.isBeat && Math.abs(e.time - 2.7) < 0.001)).toBe(true);
  });

  it('doubles and halves beats cleanly with tempo_multiplier overrides', () => {
    const map = makeVariableTempoBeatMap();
    const doubled = buildEffectiveBeats(map, {
      tempo_multiplier: 2,
      downbeat_shift: 0,
      offset_ms: 0,
    });
    expect(doubled).toHaveLength(15);
    expect(doubled[1]!.time).toBeCloseTo(0.75, 3);
    expect(doubled[0]!.localBpm).toBe(240);

    const halved = buildEffectiveBeats(map, {
      tempo_multiplier: 0.5,
      downbeat_shift: 0,
      offset_ms: 0,
    });
    expect(halved).toHaveLength(4);
    expect(halved[0]!.time).toBeCloseTo(0.5, 3);
    expect(halved[1]!.time).toBeCloseTo(1.5, 3);
    expect(halved[0]!.localBpm).toBe(60);
  });

  it('rotates downbeats via downbeat_shift and applies millisecond offset', () => {
    const map = makeVariableTempoBeatMap();
    const shifted = buildEffectiveBeats(map, {
      tempo_multiplier: 1,
      downbeat_shift: 1,
      offset_ms: 20,
    });

    // Old beat 2 (at 1.0s) becomes downbeat Beat 1 shifted by +20ms -> 1.02s
    expect(shifted[0]!.isDownbeat).toBe(false);
    expect(shifted[1]!.isDownbeat).toBe(true);
    expect(shifted[1]!.beatInBar).toBe(1);
    expect(shifted[1]!.time).toBeCloseTo(1.02, 4);
  });

  it('finds live beat state and nearest downbeat for snap-to-bar seeking', () => {
    const effective = buildEffectiveBeats(makeVariableTempoBeatMap());
    const state = findBeatStateAtTime(effective, 2.95);
    expect(state?.barIndex).toBe(1);
    expect(state?.beatInBar).toBe(2);
    expect(state?.localBpm).toBe(150);

    expect(findNearestDownbeatTime(effective, 2.2)).toBeCloseTo(2.5, 3);
    expect(findNearestDownbeatTime(effective, 0.9)).toBeCloseTo(0.5, 3);
  });

  it('drops stray intro orphan beats before long gaps and clustered double-hit ghost beats', () => {
    const raw = [
      // Two isolated intro clicks followed by a 2.5s silence gap before the real 120 BPM groove
      { time: 0.2, bar_index: 0, beat_in_bar: 1, is_downbeat: true, local_bpm: 120, beats_per_bar: 4 },
      { time: 0.7, bar_index: 0, beat_in_bar: 2, is_downbeat: false, local_bpm: 120, beats_per_bar: 4 },
      // Real groove at 120 BPM (0.5s spacing) with a clustered 0.16s ghost hit injected at 3.36s
      { time: 3.2, bar_index: 1, beat_in_bar: 1, is_downbeat: true, local_bpm: 120, beats_per_bar: 4 },
      { time: 3.36, bar_index: 1, beat_in_bar: 2, is_downbeat: false, local_bpm: 300, beats_per_bar: 4 },
      { time: 3.7, bar_index: 1, beat_in_bar: 3, is_downbeat: false, local_bpm: 120, beats_per_bar: 4 },
      { time: 4.2, bar_index: 1, beat_in_bar: 4, is_downbeat: false, local_bpm: 120, beats_per_bar: 4 },
    ];

    const cleaned = sanitizeRawBeatMarkers(raw, 120);
    expect(cleaned.map((b) => b.time)).toEqual([3.2, 3.7, 4.2]);
  });
});

describe('edited beat grids', () => {
  function groupedBar(groupsOnly = false): BeatMap {
    const groupStarts = [0, 2, 4];
    const times = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75];
    return {
      ...makeVariableTempoBeatMap(),
      grid: {
        pulses: groupStarts.map(i => ({
          time: times[i]!, source_time: times[i]!, downbeat: i === 0, pinned: i === 0,
        })),
        meters: [{
          time: 0, beats: 7, unit: 8, pulse: 'group', groups: [2, 2, 3],
          clicks: groupsOnly ? 'groups' : 'all',
          accents: ['accent', 'normal', 'accent', 'normal', 'accent', 'normal', 'normal'],
        }],
        boundaries: [],
        section_edges: [],
      },
      beats: times.map((time, i) => ({
        time, bar_index: 0, beat_in_bar: i + 1, beats_per_bar: 7, beat_unit: 8,
        is_downbeat: i === 0, local_bpm: 480, group_start: groupStarts.includes(i),
        accent: groupStarts.includes(i) ? 'accent' : 'normal', group_only: groupsOnly,
      })),
    };
  }

  it('preserves all seven close pulses and their custom accents even with legacy overrides', () => {
    const map = groupedBar();
    const beats = buildEffectiveBeats(map, { tempo_multiplier: 2, downbeat_shift: 1, offset_ms: 40 });
    expect(beats.map(b => b.time)).toEqual(map.beats.map(b => b.time));
    const events = buildScheduledClickEvents(beats, 1, 0, 1, false);
    expect(events).toHaveLength(7);
    expect(events.filter(e => e.isAccent).map(e => e.beatInBar)).toEqual([1, 3, 5]);
    expect(findBeatStateAtTime(beats, 0.55)).toMatchObject({
      beatsPerBar: 7, beatUnit: 8, beatInBar: 5, isDownbeat: false,
    });
  });

  it('plays only 2+2+3 group starts across adjacent scheduler windows', () => {
    const beats = buildEffectiveBeats(groupedBar(true));
    const events = [
      ...buildScheduledClickEvents(beats, 4, 0, 0.25),
      ...buildScheduledClickEvents(beats, 4, 0.25, 1),
    ];
    expect(events.map(e => e.time)).toEqual([0, 0.25, 0.5]);
    expect(findNearestDownbeatTime(beats, 0.5)).toBe(0);
  });

  it('silences muted pulses and their subdivisions, and honors neutral downbeats', () => {
    const beats = buildEffectiveBeats(groupedBar());
    const edited = [
      { ...beats[0]!, accent: 'normal' as const },
      { ...beats[1]!, accent: 'off' as const },
      beats[2]!,
    ];
    const events = buildScheduledClickEvents(edited, 2, 0, 0.3);
    expect(events.map(e => [e.time, e.isAccent])).toEqual([
      [0, false], [0.0625, false], [0.25, true],
    ]);
    const legacy = buildEffectiveBeats(makeVariableTempoBeatMap());
    expect(buildScheduledClickEvents(legacy, 1, 0, 4, false).every(e => !e.isAccent)).toBe(true);
  });
});

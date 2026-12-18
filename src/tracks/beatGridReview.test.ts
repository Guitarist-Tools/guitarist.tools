import { expect, it } from 'vitest';
import { beatGridChanges } from './beatGridReview';
import type { BeatMarker } from './types';

function layout(beats: BeatMarker[]) {
  const pulses = beats.map(b => ({
    time: b.time, downbeat: b.is_downbeat, pinned: false, source_time: b.time,
  }));
  return { beats, grid: { pulses, meters: [], boundaries: [], section_edges: [] } };
}

const beats: BeatMarker[] = Array.from({ length: 6 }, (_, i) => ({
  time: i / 2, beat_in_bar: i % 2 + 1, bar_index: Math.floor(i / 2),
  is_downbeat: i % 2 === 0, beats_per_bar: 2, beat_unit: 4, local_bpm: 120,
}));

it('reviews a new start between pulses without reporting every renumbered bar', () => {
  const added = { ...beats[0]!, time: 0.75, bar_index: 1, beats_per_bar: 1 };
  const after = [
    ...beats.slice(0, 2), added,
    ...beats.slice(2).map(beat => ({ ...beat, bar_index: beat.bar_index + 1 })),
  ];
  const changes = beatGridChanges(layout(beats), layout(after));
  expect(changes).toMatchObject([{ at: 0.75, from: undefined, to: added }]);
});

it('reports meter and accent changes once per bar, independently of local tempo', () => {
  const after = beats.map(b => {
    if (b.time < 1) return { ...b, local_bpm: 118 };
    if (b.time < 2) return { ...b, beat_unit: 8, beats_per_bar: 3 };
    return { ...b, accent: b.is_downbeat ? null : 'accent' as const, group_start: !b.is_downbeat };
  });
  expect(beatGridChanges(layout(beats), layout(after))).toMatchObject([
    { at: 1, from: { beats_per_bar: 2 }, to: { beats_per_bar: 3, beat_unit: 8 }, accentsOnly: false },
    { at: 2, accentsOnly: true },
  ]);
});

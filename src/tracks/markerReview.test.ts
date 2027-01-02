import { describe, expect, it } from 'vitest';
import { buildMarkerReview, previewMarkerReview } from './markerReview';
import {
  buildPracticeMapFromChapters, EMPTY_SONG_PRACTICE_MAP, normalizeSongPracticeMap,
  type SongPracticeMap,
} from './songMarkersMath';
import type { SongChapter } from './songSectionMath';

function chapter(label: string, index: number, offset = 0): SongChapter {
  return {
    id: `ch-${index}`, label, startTime: index * 10 + offset, endTime: (index + 1) * 10 + offset,
    startBarIndex: index * 4, endBarIndex: index * 4 + 3,
    startBarNumber: index * 4 + 1, endBarNumber: index * 4 + 4, source: 'synced-tab',
  };
}

const labels = ['Intro', 'Chorus', 'Solo', 'Chorus', 'Outro'];
const chapters = labels.map((label, i) => chapter(label, i));
const originals = buildPracticeMapFromChapters(labels.map((label, i) => chapter(label, i, 1)), 60);

describe('reviewing marker changes', () => {
  it('imports each written section once, with independent choices for markers and loops', () => {
    const review = buildMarkerReview(EMPTY_SONG_PRACTICE_MAP, chapters, 60);
    const all = previewMarkerReview(review, review.initialSelection).next!;
    expect(all.markers.map(m => m.label)).toEqual([...labels, 'End']);
    expect(all.sections.map(s => s.name)).toEqual(labels);
    const repeat = buildMarkerReview(all, chapters, 60);
    expect(repeat.newSections).toEqual([]);
    expect(repeat.initialSelection.size).toBe(0);
    expect(previewMarkerReview(repeat, repeat.initialSelection).next).toBeNull();

    const subset = new Set(review.initialSelection);
    subset.delete('m-2');
    subset.delete('sec-4');
    const partial = previewMarkerReview(review, subset).next!;
    expect(partial.markers.map(m => m.time)).toEqual([0, 20, 30, 40, 50]);
    expect(partial.sections.map(s => s.name)).toEqual(['Solo', 'Outro']);
    const finish = buildMarkerReview(partial, chapters, 60);
    expect(finish.boundaries[3]?.saved?.time).toBe(30);
    expect(finish.boundaries[1]?.saved).toBeUndefined();
    expect(finish.initialSelection.has('m-2')).toBe(false);
  });

  it('keeps IDs and progress, moves both written Choruses, and reports every shared endpoint', () => {
    const loop = {
      ...originals.sections[1]!, id: 'custom', name: 'Long', endMarkerId: 'm-5',
      bestCleanSpeedPct: 95, verifiedTakeAtIso: '2026-12-01T00:00:00Z',
    };
    const map = {
      ...originals,
      markers: [
        ...originals.markers.map(m => ({ ...m, color: 'danger' as const })),
        { id: 'bookmark', label: 'Bend', time: 8, color: 'info' as const },
      ],
      sections: [...originals.sections, loop],
    };
    const review = buildMarkerReview(map, chapters, 60);
    const preview = previewMarkerReview(review, new Set(['m-2', 'm-4']));
    expect(preview.affected.map(s => s.section.id)).toEqual(['sec-1', 'sec-2', 'sec-3', 'sec-4', 'custom']);
    const restored = normalizeSongPracticeMap(preview.next)!;
    expect(restored.sections).toEqual(map.sections);
    expect(restored.markers.map(m => m.time)).toEqual([1, 8, 10, 21, 30, 41, 51]);
    expect(restored.markers[1]).toEqual(map.markers.at(-1));
    expect(restored.markers[4]).toMatchObject({ id: 'm-4', color: 'danger', label: 'Chorus' });
    expect(map.markers[1]?.time).toBe(11);
  });

  it('preselects the final End only when it terminates the matched final section', () => {
    const review = buildMarkerReview(originals, chapters, 60);
    expect(review.initialSelection.size).toBe(6);
    expect(previewMarkerReview(review, review.initialSelection).next?.markers.at(-1)?.time).toBe(50);
    const unlinked = buildMarkerReview({ ...originals, sections: originals.sections.slice(0, -1) }, chapters, 60);
    expect(unlinked.initialSelection.has('m-6')).toBe(false);
    const renamed = buildMarkerReview({ ...originals, sections: originals.sections.map(s =>
      s.id === 'sec-5' ? { ...s, name: 'Different' } : s) }, chapters, 60);
    expect(renamed.initialSelection.has('m-6')).toBe(false);
  });

  it('leaves renamed and ambiguous markers unselected and never reuses a positional ID', () => {
    const custom: SongPracticeMap = {
      ...originals,
      markers: [
        { id: 'bookmark', label: 'Chorus', time: 9, color: 'success' },
        ...originals.markers.map(m => m.id === 'm-1' ? { ...m, label: 'Pickup' } : m),
      ],
    };
    const review = buildMarkerReview(custom, chapters, 60);
    expect(review.boundaries[0]?.saved?.label).toBe('Pickup');
    for (const id of ['m-1', 'm-2', 'm-4']) expect(review.initialSelection.has(id)).toBe(false);
    const preview = previewMarkerReview(review, new Set(['m-1']));
    expect(preview.next?.markers[0]).toMatchObject({ id: 'm-1', label: 'Pickup', time: 0 });
    expect(preview.next?.markers[1]).toEqual(custom.markers[0]);
    const added = buildMarkerReview(custom, [...chapters, chapter('Extra', 5)], 60);
    const extra = previewMarkerReview(added, new Set(['m-6']));
    expect(extra.next?.markers.find(m => m.label === 'Extra')?.id).not.toBe('m-6');
    expect(extra.next?.markers.find(m => m.id === 'm-6')?.label).toBe('End');
  });

  it('rejects a locked map, reversed or collapsed saved loops, and both capacity overflows', () => {
    const locked = buildMarkerReview({ ...originals, markersLocked: true }, chapters, 60);
    expect(previewMarkerReview(locked, new Set(['m-2']))).toMatchObject({ issue: 'locked', next: null });
    for (const offset of [10.9, 12]) {
      const shifted = labels.map((label, i) => chapter(label, i, offset));
      const review = buildMarkerReview(originals, shifted, 70);
      expect(previewMarkerReview(review, new Set(['m-1']))).toMatchObject({ issue: 'boundary', next: null });
    }

    const hundred = Array.from({ length: 100 }, (_, i) => chapter('Part', i));
    const full = buildMarkerReview(EMPTY_SONG_PRACTICE_MAP, hundred, 1000);
    expect(previewMarkerReview(full, full.initialSelection)).toMatchObject({ issue: 'limit', next: null });
    const sections = hundred.map(({ id }) => ({ ...originals.sections[0]!, id }));
    const atLimit = buildMarkerReview({ ...originals, sections }, chapters, 60);
    expect(previewMarkerReview(atLimit, new Set(['sec-2']))).toMatchObject({ issue: 'limit', next: null });
  });
});

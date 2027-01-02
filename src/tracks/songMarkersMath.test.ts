import { describe, expect, it } from 'vitest';
import type { EffectiveBeat } from './beatMapMath';
import {
  addSongMarkerAtTime,
  buildPracticeMapFromChapters,
  deleteSongMarker,
  extendLoopStartOneBarEarlier,
  formatSavedSectionDisplay,
  groupSectionsByStart,
  moveSongMarker,
  normalizeSongPracticeMap,
  nudgeSongMarkerByBars,
  numberSongMarkers,
  renameSongSection,
  resolveChainedSectionEndpoints,
  resolveChainedSectionsRange,
  resolveMarkerPairRange,
  resolveSavedSectionRange,
  saveSongSection,
  scaleLoopLengthByFactor,
  updateSongMarkerMeta,
} from './songMarkersMath';
import { normalizeTrackStudioPreferences } from '../domain/trackStudioPrefs';

function make44Beats(bpm: number, barCount: number): EffectiveBeat[] {
  const beatDur = 60 / bpm;
  const beats: EffectiveBeat[] = [];
  for (let bar = 0; bar < barCount; bar += 1) {
    for (let b = 1; b <= 4; b += 1) {
      beats.push({
        time: (bar * 4 + (b - 1)) * beatDur,
        barIndex: bar,
        beatInBar: b,
        isDownbeat: b === 1,
        localBpm: bpm,
        beatsPerBar: 4,
      });
    }
  }
  return beats;
}

describe('songMarkersMath', () => {
  it('creates chronologically numbered markers, snaps to bars, and updates saved sections when a marker moves', () => {
    const beats = make44Beats(120, 16); // 1 bar = 2.0s
    const duration = 32;

    const r1 = addSongMarkerAtTime([], 4.15, duration, { snapBeats: beats, label: 'Verse 1' });
    const r2 = addSongMarkerAtTime(r1.markers, 12.05, duration, { snapBeats: beats, label: 'Chorus' });
    const r3 = addSongMarkerAtTime(r2.markers, 20.1, duration, { snapBeats: beats, label: 'Solo' });

    expect(r3.markers.map((m) => m.time)).toEqual([4, 12, 20]);
    const numbered = numberSongMarkers(r3.markers);
    expect(numbered.map((m) => `${m.number}:${m.label}`)).toEqual([
      '1:Verse 1',
      '2:Chorus',
      '3:Solo',
    ]);

    const saved = saveSongSection([], r3.markers, r1.created.id, r2.created.id, 'Verse');
    expect(saved).not.toBeNull();
    expect(formatSavedSectionDisplay(numbered, saved!.created)).toEqual({
      title: 'Verse',
      markerSpan: '1 → 2',
    });

    // Move Chorus marker from 12s -> 16s: saved Verse section automatically moves with it!
    const moved = moveSongMarker(r3.markers, r2.created.id, 15.9, duration, beats);
    const updatedRange = resolveSavedSectionRange(moved, saved!.created, duration);
    expect(updatedRange).toEqual({ startTime: 4, endTime: 16 });
  });

  it('groups overlapping loops by their current earlier marker and only advertises usable shortcuts', () => {
    const markers = numberSongMarkers(Array.from({ length: 11 }, (_, i) => ({
      id: 'm-' + i, time: i, label: '', color: 'accent' as const,
    })));
    const forward = { id: 'a', name: 'Intro', startMarkerId: 'm-0', endMarkerId: 'm-1' };
    const reversed = { id: 'b', name: 'Long', startMarkerId: 'm-10', endMarkerId: 'm-0' };
    const groups = groupSectionsByStart(markers, [forward, reversed]);
    expect(groups.get('m-0')).toEqual([forward, reversed]);
    expect(groups.has('m-10')).toBe(false);
    expect(formatSavedSectionDisplay(markers, reversed).markerSpan).toBeNull();
  });

  it('nudges markers by whole bars and deletes dependent sections cleanly', () => {
    const beats = make44Beats(120, 16);
    const r1 = addSongMarkerAtTime([], 4, 32, { label: 'A' });
    const r2 = addSongMarkerAtTime(r1.markers, 8, 32, { label: 'B' });
    const r3 = addSongMarkerAtTime(r2.markers, 16, 32, { label: 'C' });

    const nudged = nudgeSongMarkerByBars(r3.markers, r2.created.id, 2, 32, beats);
    expect(nudged.find((m) => m.id === r2.created.id)?.time).toBe(12);

    const s1 = saveSongSection([], nudged, r1.created.id, r2.created.id, 'Part 1')!;
    const s2 = saveSongSection(s1.sections, nudged, r2.created.id, r3.created.id, 'Part 2')!;
    const pruned = deleteSongMarker(
      { markers: nudged, sections: s2.sections, markersLocked: false },
      r2.created.id,
    );
    expect(pruned.markers).toHaveLength(2);
    expect(pruned.sections).toHaveLength(0);
  });

  it('chains overlapping/adjacent saved sections and supports temporary -1 bar lead-in & x2/div2 scaling', () => {
    const beats = make44Beats(120, 16); // 2s per bar
    const r1 = addSongMarkerAtTime([], 4, 32, { label: 'Verse' });
    const r2 = addSongMarkerAtTime(r1.markers, 12, 32, { label: 'Chorus' });
    const r3 = addSongMarkerAtTime(r2.markers, 20, 32, { label: 'Bridge' });

    const s1 = saveSongSection([], r3.markers, r1.created.id, r2.created.id, 'Verse')!;
    const s2 = saveSongSection(s1.sections, r3.markers, r2.created.id, r3.created.id, 'Chorus')!;

    const chained = resolveChainedSectionsRange(
      r3.markers,
      s2.sections,
      [s1.created.id, s2.created.id],
      32,
    );
    expect(chained).toEqual({ startTime: 4, endTime: 20 });

    const verseRange = resolveMarkerPairRange(r3.markers, r1.created.id, r2.created.id, 32)!;
    const withLeadIn = extendLoopStartOneBarEarlier(verseRange, 32, beats);
    expect(withLeadIn).toEqual({ startTime: 2, endTime: 12 });

    const halved = scaleLoopLengthByFactor(verseRange, 0.5, 32, beats);
    expect(halved).toEqual({ startTime: 4, endTime: 8 });

    const doubled = scaleLoopLengthByFactor(verseRange, 2, 32, beats);
    expect(doubled).toEqual({ startTime: 4, endTime: 20 });
  });

  it('normalizes persisted practice maps and builds markers from tab chapters', () => {
    const fromChapters = buildPracticeMapFromChapters(
      [
        {
          id: 'c1',
          label: 'Intro',
          startTime: 0,
          endTime: 16,
          startBarIndex: 0,
          endBarIndex: 7,
          startBarNumber: 1,
          endBarNumber: 8,
          source: 'synced-tab',
        },
        {
          id: 'c2',
          label: 'Verse',
          startTime: 16,
          endTime: 32,
          startBarIndex: 8,
          endBarIndex: 15,
          startBarNumber: 9,
          endBarNumber: 16,
          source: 'synced-tab',
        },
      ],
      60,
    );
    expect(fromChapters.markers).toHaveLength(3);
    expect(fromChapters.sections).toHaveLength(2);

    const renamed = updateSongMarkerMeta(fromChapters.markers, 'm-1', {
      label: 'Clean Intro',
      color: 'success',
    });
    const hydrated = normalizeSongPracticeMap({
      markers: renamed,
      sections: [
        ...fromChapters.sections,
        { id: 'bad', name: 'Broken', startMarkerId: 'missing', endMarkerId: 'm-2' },
      ],
      markersLocked: true,
    });
    expect(hydrated?.markersLocked).toBe(true);
    expect(hydrated?.markers[0]?.label).toBe('Clean Intro');
    expect(hydrated?.sections).toHaveLength(2);
  });

  it('rejects <0.25s marker pairs, supports swapped order, no-beat nudging, end-clamped doubling, and studio pref round-trip', () => {
    const beats = make44Beats(120, 16); // 2s/bar, last downbeat at 30s
    const r1 = addSongMarkerAtTime([], 4.0, 32, { label: 'A' });
    const r2 = addSongMarkerAtTime(r1.markers, 4.1, 32, { label: 'TooClose' });
    const r3 = addSongMarkerAtTime(r2.markers, 16.0, 32, { label: 'B' });

    // Markers closer than MIN_TRACK_LOOP_SEC (0.25s) cannot form a section
    expect(saveSongSection([], r3.markers, r1.created.id, r2.created.id, 'Tiny')).toBeNull();
    expect(resolveMarkerPairRange(r3.markers, r1.created.id, r2.created.id, 32)).toBeNull();

    // Swapped start/end markers normalize chronologically
    const swapped = saveSongSection([], r3.markers, r3.created.id, r1.created.id, 'Full Riff')!;
    expect(swapped.created.startMarkerId).toBe(r1.created.id);
    expect(swapped.created.endMarkerId).toBe(r3.created.id);
    const renamed = renameSongSection(swapped.sections, swapped.created.id, 'Main Riff');
    expect(renamed[0]?.name).toBe('Main Riff');

    // No-beat-map nudging and lead-in fall back cleanly to seconds
    const nudgedNoBeats = nudgeSongMarkerByBars(r3.markers, r1.created.id, 2, 32, []);
    expect(nudgedNoBeats.find((m) => m.id === r1.created.id)?.time).toBe(5);
    const leadInNoBeats = extendLoopStartOneBarEarlier({ startTime: 10, endTime: 18 }, 32, []);
    expect(leadInNoBeats).toEqual({ startTime: 8, endTime: 18 });

    // Doubling near track end clamps to duration and never shrinks below current end
    const doubledNearEnd = scaleLoopLengthByFactor({ startTime: 28, endTime: 31 }, 2, 32, beats);
    expect(doubledNearEnd).toEqual({ startTime: 28, endTime: 32 });

    // Chained endpoints resolve earliest startMarkerId and latest endMarkerId
    const m4 = addSongMarkerAtTime(r3.markers, 24.0, 32, { label: 'C' });
    const secA = saveSongSection([], m4.markers, r1.created.id, r3.created.id, 'Verse')!;
    const secB = saveSongSection(secA.sections, m4.markers, r3.created.id, m4.created.id, 'Chorus')!;
    const chained = resolveChainedSectionEndpoints(
      m4.markers,
      secB.sections,
      [secB.created.id, secA.created.id],
      32,
    );
    expect(chained).toEqual({
      startMarkerId: r1.created.id,
      endMarkerId: m4.created.id,
      range: { startTime: 4, endTime: 24 },
    });

    // TrackStudioPreferences round-trips songPracticeByJobId
    const prefs = normalizeTrackStudioPreferences({
      songPracticeByJobId: {
        'job-1': {
          markers: m4.markers,
          sections: secB.sections,
          markersLocked: false,
        },
      },
    });
    expect(prefs.songPracticeByJobId['job-1']?.sections).toHaveLength(2);
  });
});

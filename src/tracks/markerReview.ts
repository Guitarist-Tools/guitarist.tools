import {
  addSongMarkerAtTime, buildPracticeMapFromChapters, MAX_MARKERS_PER_SONG,
  MAX_SECTIONS_PER_SONG, numberSongMarkers, saveSongSection,
  type SongMarker, type SongPracticeMap, type SongSavedSection,
} from './songMarkersMath';
import type { SongChapter } from './songSectionMath';
import { MIN_TRACK_LOOP_SEC, type TrackLoopRange } from './trackLoopMath';

interface Boundary {
  proposed: SongMarker;
  saved?: SongMarker;
  uncertain: boolean;
}

interface MarkerReview {
  original: SongPracticeMap;
  duration: number;
  boundaries: Boundary[];
  newSections: SongSavedSection[];
  initialSelection: Set<string>;
}

const labelKey = (label: string) => label.trim().toLowerCase();

/**
 * Imported IDs are positional. Never use them to identify stored markers. Reserve exact
 * matches first, then pair repeated names in song order. A renamed marker can still
 * match its saved section or its position, but never preselect a guess.
 */
export function buildMarkerReview(
  original: SongPracticeMap, chapters: readonly SongChapter[], duration: number,
): MarkerReview {
  const suggested = buildPracticeMapFromChapters(chapters, duration);
  const available = new Set<SongMarker>(numberSongMarkers(original.markers));
  const boundaries: Boundary[] = suggested.markers.map(proposed => ({ proposed, uncertain: false }));
  const sameName = (a: SongMarker, b: SongMarker) => labelKey(a.label) === labelKey(b.label);
  const match = (entry: Boundary, saved: SongMarker, uncertain = false) => {
    entry.saved = saved;
    entry.uncertain = uncertain;
    available.delete(saved);
  };

  for (const entry of boundaries) {
    const exact = [...available].find(m => m.time === entry.proposed.time && sameName(m, entry.proposed));
    if (exact) match(entry, exact);
  }
  for (const entry of boundaries) {
    if (entry.saved) continue;
    const named = [...available].filter(m => sameName(m, entry.proposed));
    const remaining = boundaries.filter(b => !b.saved && sameName(b.proposed, entry.proposed));
    if (named.length && named.length === remaining.length) {
      const ambiguous = named.some((m, i) => i > 0 && m.time === named[i - 1]!.time);
      remaining.forEach((candidate, i) => {
        const marker = named[i]!;
        const linked = original.sections.some(s =>
          s.startMarkerId === marker.id && labelKey(s.name) === labelKey(marker.label));
        match(candidate, marker, ambiguous || !linked);
      });
    }
  }
  for (const entry of boundaries) {
    if (entry.saved) continue;
    const { proposed } = entry;
    const candidates = [...available].filter(m => sameName(m, proposed) ||
      m.time === proposed.time || original.sections.some(s =>
        s.startMarkerId === m.id && labelKey(s.name) === labelKey(proposed.label)));
    const nearest = candidates.sort((a, b) =>
      Math.abs(a.time - proposed.time) - Math.abs(b.time - proposed.time))[0];
    if (nearest) match(entry, nearest, true);
    else entry.uncertain = original.markers.some(m => sameName(m, proposed));
  }

  // The synthetic End marker never starts a section. Confirm it from the last
  // matched chapter instead. An unrelated user bookmark named End stays opt-in.
  const end = boundaries.at(-1);
  const last = boundaries.at(-2);
  if (end?.saved && last?.saved && sameName(end.proposed, end.saved) &&
    original.sections.some(section =>
      section.startMarkerId === last.saved?.id && section.endMarkerId === end.saved?.id &&
      labelKey(section.name) === labelKey(last.proposed.label))) {
    end.uncertain = false;
  }

  const byId = new Map(boundaries.map(b => [b.proposed.id, b]));
  const newSections = suggested.sections.filter(s => {
    const a = byId.get(s.startMarkerId)?.saved?.id;
    const b = byId.get(s.endMarkerId)?.saved?.id;
    return !original.sections.some(existing =>
      (existing.startMarkerId === a && existing.endMarkerId === b) ||
      (existing.startMarkerId === b && existing.endMarkerId === a));
  });
  const initialSelection = new Set<string>();
  if (!original.markersLocked) {
    for (const { proposed, saved, uncertain } of boundaries) {
      if (!uncertain && proposed.time !== saved?.time) initialSelection.add(proposed.id);
    }
    if (!original.markers.length) {
      for (const section of newSections) initialSelection.add(section.id);
    }
  }
  return { original, duration, boundaries, newSections, initialSelection };
}

interface AffectedSection {
  section: SongSavedSection;
  before: TrackLoopRange;
  after: TrackLoopRange;
}

export function previewMarkerReview(review: MarkerReview, selected: ReadonlySet<string>) {
  const { original, duration, boundaries, newSections } = review;
  const ids = new Map<string, string>();
  const moved = new Map<string, number>();
  let markers = original.markers;
  let sections = original.sections;
  let issue: 'locked' | 'limit' | 'boundary' | undefined;
  for (const { saved, proposed } of boundaries) {
    if (saved) {
      ids.set(proposed.id, saved.id);
      if (selected.has(proposed.id) && saved.time !== proposed.time) moved.set(saved.id, proposed.time);
    } else if (selected.has(proposed.id)) {
      const added = addSongMarkerAtTime(markers, proposed.time, duration, proposed);
      markers = added.markers;
      ids.set(proposed.id, added.created.id);
    }
  }
  if (moved.size) {
    markers = markers.map(m => moved.has(m.id) ? { ...m, time: moved.get(m.id)! } : m)
      .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  }

  const times = new Map(markers.map(m => [m.id, m.time]));
  const beforeTimes = new Map(original.markers.map(m => [m.id, m.time]));
  const affected: AffectedSection[] = [];
  for (const section of original.sections) {
    const { startMarkerId: a, endMarkerId: b } = section;
    if (!moved.has(a) && !moved.has(b)) continue;
    const before = { startTime: beforeTimes.get(a)!, endTime: beforeTimes.get(b)! };
    const after = { startTime: times.get(a)!, endTime: times.get(b)! };
    const span = after.endTime - after.startTime;
    if (Math.abs(span) < MIN_TRACK_LOOP_SEC || span * (before.endTime - before.startTime) < 0) {
      issue = 'boundary';
    }
    affected.push({ section, before, after });
  }
  const additions = newSections.map(section => {
    const a = ids.get(section.startMarkerId);
    const b = ids.get(section.endMarkerId);
    if (!a || !b) return { section, range: null };
    const range = { startTime: times.get(a)!, endTime: times.get(b)! };
    if (selected.has(section.id)) {
      const saved = saveSongSection(sections, markers, a, b, section.name);
      if (!saved || range.startTime >= range.endTime) issue = 'boundary';
      else sections = saved.sections;
    }
    return { section, range };
  });

  if (markers.length > MAX_MARKERS_PER_SONG || sections.length > MAX_SECTIONS_PER_SONG) issue = 'limit';
  if (original.markersLocked) issue = 'locked';
  const changed = moved.size > 0 || markers.length !== original.markers.length ||
    sections.length !== original.sections.length;
  const next = changed && !issue ? { ...original, markers, sections } : null;
  return { affected, additions, issue, next };
}

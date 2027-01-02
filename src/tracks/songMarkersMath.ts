import { findNearestDownbeatTime, type EffectiveBeat } from './beatMapMath';
import type { SongChapter } from './songSectionMath';
import {
  MIN_TRACK_LOOP_SEC,
  normalizeTrackLoopRange,
  type TrackLoopRange,
} from './trackLoopMath';

export type SongMarkerColor = 'accent' | 'success' | 'info' | 'warning' | 'danger';

export const SONG_MARKER_COLORS: readonly SongMarkerColor[] = [
  'accent',
  'success',
  'info',
  'warning',
  'danger',
];

export interface SongMarker {
  readonly id: string;
  readonly time: number;
  readonly label: string;
  readonly color: SongMarkerColor;
}

export interface NumberedSongMarker extends SongMarker {
  /** 1-based chronological display index (`1, 2, 3...`). */
  readonly number: number;
}

export interface SongSavedSection {
  readonly id: string;
  readonly name: string;
  readonly startMarkerId: string;
  readonly endMarkerId: string;
  /** Optional best clean speed percentage achieved for this section (0..125). */
  readonly bestCleanSpeedPct?: number;
  /** Optional ISO timestamp when a clean recorded take was verified. */
  readonly verifiedTakeAtIso?: string;
  /** Last edit timestamp for two-way sync LWW merge. */
  readonly updatedAt?: string;
}

export interface SongPracticeMap {
  readonly markers: readonly SongMarker[];
  readonly sections: readonly SongSavedSection[];
  readonly markersLocked: boolean;
}

export const EMPTY_SONG_PRACTICE_MAP: SongPracticeMap = {
  markers: [],
  sections: [],
  markersLocked: false,
};

export const MAX_MARKERS_PER_SONG = 100;
export const MAX_SECTIONS_PER_SONG = 100;
const MAX_LABEL_LEN = 64;

function isValidColor(value: unknown): value is SongMarkerColor {
  return (
    value === 'accent' ||
    value === 'success' ||
    value === 'info' ||
    value === 'warning' ||
    value === 'danger'
  );
}

function clampTime(time: number, duration: number): number {
  if (!Number.isFinite(time)) return 0;
  const max = Number.isFinite(duration) && duration > 0 ? duration : Math.max(0, time);
  return Math.round(Math.max(0, Math.min(max, time)) * 1000) / 1000;
}

function makeUniqueId(prefix: string, existingIds: ReadonlySet<string>): string {
  let seq = existingIds.size + 1;
  while (existingIds.has(`${prefix}-${seq}`)) {
    seq += 1;
  }
  return `${prefix}-${seq}`;
}

function snapTimeIfEnabled(
  rawTime: number,
  duration: number,
  snapBeats?: readonly EffectiveBeat[],
): number {
  const clamped = clampTime(rawTime, duration);
  if (!snapBeats || snapBeats.length === 0) return clamped;
  const snapped = findNearestDownbeatTime(snapBeats, clamped);
  return clampTime(snapped, duration);
}

/** Returns markers sorted chronologically with stable tie-breaking and 1-based numbers. */
export function numberSongMarkers(markers: readonly SongMarker[]): NumberedSongMarker[] {
  return [...markers]
    .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))
    .map((marker, idx) => ({
      ...marker,
      number: idx + 1,
    }));
}

/** Formats a marker option or chip label like `1 · Verse 1` (or `1` when unnamed). */
export function formatNumberedMarkerLabel(marker: NumberedSongMarker, fallback = 'Marker'): string {
  const trimmed = marker.label.trim();
  return trimmed.length > 0 ? `${marker.number} · ${trimmed}` : `${fallback} ${marker.number}`;
}

/** Creates and inserts a new marker at the playhead time (optionally bar-snapped). */
export function addSongMarkerAtTime(
  markers: readonly SongMarker[],
  rawTime: number,
  duration: number,
  options: {
    readonly snapBeats?: readonly EffectiveBeat[];
    readonly label?: string;
    readonly color?: SongMarkerColor;
  } = {},
): { readonly markers: SongMarker[]; readonly created: SongMarker } {
  const existingIds = new Set(markers.map((m) => m.id));
  const id = makeUniqueId('m', existingIds);
  const time = snapTimeIfEnabled(rawTime, duration, options.snapBeats);
  const color =
    options.color ?? SONG_MARKER_COLORS[markers.length % SONG_MARKER_COLORS.length] ?? 'accent';
  const label = (options.label ?? '').trim().slice(0, MAX_LABEL_LEN);
  const created: SongMarker = { id, time, label, color };
  const sorted = numberSongMarkers([...markers, created]).map(
    ({ id: mId, time: mTime, label: mLabel, color: mColor }) => ({
      id: mId,
      time: mTime,
      label: mLabel,
      color: mColor,
    }),
  );
  return { markers: sorted, created };
}

/** Moves an existing marker to a new time (re-sorting chronologically while preserving its ID). */
export function moveSongMarker(
  markers: readonly SongMarker[],
  markerId: string,
  nextTime: number,
  duration: number,
  snapBeats?: readonly EffectiveBeat[],
): SongMarker[] {
  const time = snapTimeIfEnabled(nextTime, duration, snapBeats);
  const updated = markers.map((m) => (m.id === markerId ? { ...m, time } : m));
  return numberSongMarkers(updated).map(
    ({ id, time: mTime, label, color }) => ({ id, time: mTime, label, color }),
  );
}

/**
 * Nudges a marker by whole bars using the song's downbeat grid (or ±0.5s when no beat map exists).
 */
export function nudgeSongMarkerByBars(
  markers: readonly SongMarker[],
  markerId: string,
  deltaBars: number,
  duration: number,
  effectiveBeats: readonly EffectiveBeat[],
): SongMarker[] {
  const target = markers.find((m) => m.id === markerId);
  if (!target || deltaBars === 0) return [...markers];

  const downbeats = effectiveBeats.filter((b) => b.isDownbeat);
  if (downbeats.length >= 2) {
    let nearestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < downbeats.length; i += 1) {
      const dist = Math.abs(downbeats[i]!.time - target.time);
      if (dist < bestDist) {
        bestDist = dist;
        nearestIdx = i;
      }
    }
    const nextIdx = Math.max(0, Math.min(downbeats.length - 1, nearestIdx + deltaBars));
    return moveSongMarker(markers, markerId, downbeats[nextIdx]!.time, duration);
  }

  return moveSongMarker(markers, markerId, target.time + deltaBars * 0.5, duration);
}

export function updateSongMarkerMeta(
  markers: readonly SongMarker[],
  markerId: string,
  patch: { readonly label?: string; readonly color?: SongMarkerColor },
): SongMarker[] {
  return markers.map((m) => {
    if (m.id !== markerId) return m;
    return {
      ...m,
      ...(patch.label !== undefined ? { label: patch.label.trim().slice(0, MAX_LABEL_LEN) } : {}),
      ...(patch.color !== undefined && isValidColor(patch.color) ? { color: patch.color } : {}),
    };
  });
}

/** Deletes a marker and removes any saved sections that depended on that marker. */
export function deleteSongMarker(map: SongPracticeMap, markerId: string): SongPracticeMap {
  return {
    ...map,
    markers: map.markers.filter((m) => m.id !== markerId),
    sections: map.sections.filter(
      (s) => s.startMarkerId !== markerId && s.endMarkerId !== markerId,
    ),
  };
}

/** Resolves a valid `TrackLoopRange` between any two markers (chronologically ordered). */
export function resolveMarkerPairRange(
  markers: readonly SongMarker[],
  startMarkerId: string | null | undefined,
  endMarkerId: string | null | undefined,
  duration: number,
): TrackLoopRange | null {
  if (!startMarkerId || !endMarkerId || startMarkerId === endMarkerId) return null;
  const startMarker = markers.find((m) => m.id === startMarkerId);
  const endMarker = markers.find((m) => m.id === endMarkerId);
  if (!startMarker || !endMarker) return null;
  const lo = Math.min(startMarker.time, endMarker.time);
  const hi = Math.max(startMarker.time, endMarker.time);
  if (hi - lo < MIN_TRACK_LOOP_SEC) return null;
  return normalizeTrackLoopRange(lo, hi, duration);
}

/**
 * Index loops by their audible start. Dragging one boundary past the other
 * swaps the start without changing either saved marker ID.
 */
export function groupSectionsByStart(
  markers: readonly SongMarker[], sections: readonly SongSavedSection[],
): Map<string, SongSavedSection[]> {
  const times = new Map(markers.map(m => [m.id, m.time]));
  const groups = new Map<string, SongSavedSection[]>();
  for (const section of sections) {
    const { startMarkerId: a, endMarkerId: b } = section;
    const start = times.get(a);
    const end = times.get(b);
    if (start == null || end == null) continue;
    const first = start <= end ? a : b;
    const group = groups.get(first) ?? [];
    group.push(section);
    groups.set(first, group);
  }
  return groups;
}

/** Resolves a saved section's live loop range from the current marker positions. */
export function resolveSavedSectionRange(
  markers: readonly SongMarker[],
  section: SongSavedSection,
  duration: number,
): TrackLoopRange | null {
  return resolveMarkerPairRange(markers, section.startMarkerId, section.endMarkerId, duration);
}

export interface ChainedSectionResolution {
  readonly startMarkerId: string;
  readonly endMarkerId: string;
  readonly range: TrackLoopRange;
}

/**
 * Resolves the combined span AND bounding start/end marker IDs across one or more
 * selected saved sections (for chaining joins and keeping From/To pickers in sync).
 */
export function resolveChainedSectionEndpoints(
  markers: readonly SongMarker[],
  sections: readonly SongSavedSection[],
  selectedSectionIds: readonly string[],
  duration: number,
): ChainedSectionResolution | null {
  let earliestMarker: SongMarker | null = null;
  let latestMarker: SongMarker | null = null;

  for (const id of selectedSectionIds) {
    const sec = sections.find((s) => s.id === id);
    if (!sec) continue;
    const startM = markers.find((m) => m.id === sec.startMarkerId);
    const endM = markers.find((m) => m.id === sec.endMarkerId);
    if (!startM || !endM) continue;
    const [loM, hiM] = startM.time <= endM.time ? [startM, endM] : [endM, startM];
    if (!earliestMarker || loM.time < earliestMarker.time) {
      earliestMarker = loM;
    }
    if (!latestMarker || hiM.time > latestMarker.time) {
      latestMarker = hiM;
    }
  }

  if (!earliestMarker || !latestMarker) return null;
  const range = resolveMarkerPairRange(markers, earliestMarker.id, latestMarker.id, duration);
  if (!range) return null;
  return {
    startMarkerId: earliestMarker.id,
    endMarkerId: latestMarker.id,
    range,
  };
}

/** Resolves the combined span across one or more selected saved sections (for chaining joins). */
export function resolveChainedSectionsRange(
  markers: readonly SongMarker[],
  sections: readonly SongSavedSection[],
  selectedSectionIds: readonly string[],
  duration: number,
): TrackLoopRange | null {
  return (
    resolveChainedSectionEndpoints(markers, sections, selectedSectionIds, duration)?.range ?? null
  );
}

/** Include the keyboard range only when both markers have shortcuts. */
export function formatSavedSectionDisplay(
  numberedMarkers: readonly NumberedSongMarker[],
  section: SongSavedSection,
  fallback = 'Section',
): { readonly title: string; readonly markerSpan: string | null } {
  const startM = numberedMarkers.find((m) => m.id === section.startMarkerId);
  const endM = numberedMarkers.find((m) => m.id === section.endMarkerId);
  const markerSpan =
    startM && endM && startM.number <= 9 && endM.number <= 9
      ? `${Math.min(startM.number, endM.number)} → ${Math.max(startM.number, endM.number)}`
      : null;
  const title = section.name.trim() || (markerSpan ? `${fallback} ${markerSpan}` : fallback);
  return { title, markerSpan };
}

/** Saves a named section referencing two markers (normalizing start <= end chronologically). */
export function saveSongSection(
  sections: readonly SongSavedSection[],
  markers: readonly SongMarker[],
  startMarkerId: string,
  endMarkerId: string,
  name: string,
  explicitId?: string,
): { readonly sections: SongSavedSection[]; readonly created: SongSavedSection } | null {
  if (!startMarkerId || !endMarkerId || startMarkerId === endMarkerId) return null;
  const startM = markers.find((m) => m.id === startMarkerId);
  const endM = markers.find((m) => m.id === endMarkerId);
  if (!startM || !endM) return null;
  if (Math.abs(startM.time - endM.time) < MIN_TRACK_LOOP_SEC) return null;

  const [orderedStartId, orderedEndId] =
    startM.time <= endM.time ? [startM.id, endM.id] : [endM.id, startM.id];
  const existingIds = new Set(sections.map((s) => s.id));
  const id =
    explicitId && !existingIds.has(explicitId) ? explicitId : makeUniqueId('sec', existingIds);
  const fallbackName = startM.label.trim() || `Section ${sections.length + 1}`;
  const cleanName = (name.trim() || fallbackName).slice(0, MAX_LABEL_LEN);
  const created: SongSavedSection = {
    id,
    name: cleanName,
    startMarkerId: orderedStartId,
    endMarkerId: orderedEndId,
  };
  return { sections: [...sections, created], created };
}

export function renameSongSection(
  sections: readonly SongSavedSection[],
  sectionId: string,
  name: string,
): SongSavedSection[] {
  const clean = name.trim().slice(0, MAX_LABEL_LEN);
  if (!clean) return [...sections];
  return sections.map((s) => (s.id === sectionId ? { ...s, name: clean } : s));
}

export function deleteSongSection(
  sections: readonly SongSavedSection[],
  sectionId: string,
): SongSavedSection[] {
  return sections.filter((s) => s.id !== sectionId);
}

/**
 * Temporarily extends a loop's start one bar earlier (for a run-in before a hard passage)
 * without mutating any saved markers or sections.
 */
export function extendLoopStartOneBarEarlier(
  range: TrackLoopRange,
  duration: number,
  effectiveBeats: readonly EffectiveBeat[],
): TrackLoopRange | null {
  const downbeats = effectiveBeats.filter((b) => b.isDownbeat);
  if (downbeats.length >= 2) {
    let nearestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < downbeats.length; i += 1) {
      const dist = Math.abs(downbeats[i]!.time - range.startTime);
      if (dist < bestDist) {
        bestDist = dist;
        nearestIdx = i;
      }
    }
    const prevIdx = Math.max(0, nearestIdx - 1);
    const nextStart = downbeats[prevIdx]!.time;
    return normalizeTrackLoopRange(nextStart, range.endTime, duration);
  }
  const fallbackStep = Math.max(1.5, Math.min(4, (range.endTime - range.startTime) * 0.25));
  return normalizeTrackLoopRange(Math.max(0, range.startTime - fallbackStep), range.endTime, duration);
}

/**
 * Temporarily halves (`0.5`) or doubles (`2`) the active loop length anchored at `range.startTime`
 * (snapping the new end to the bar grid when a beat map exists).
 */
export function scaleLoopLengthByFactor(
  range: TrackLoopRange,
  factor: 0.5 | 2,
  duration: number,
  effectiveBeats: readonly EffectiveBeat[],
): TrackLoopRange | null {
  const span = range.endTime - range.startTime;
  if (span <= 0 || duration <= 0) return null;
  const unclampedEnd = range.startTime + span * factor;
  if (factor === 2 && unclampedEnd >= duration) {
    return normalizeTrackLoopRange(range.startTime, duration, duration);
  }
  const targetEnd = Math.min(duration, unclampedEnd);
  const snappedEnd =
    effectiveBeats.length > 0 ? findNearestDownbeatTime(effectiveBeats, targetEnd) : targetEnd;
  const candidateEnd =
    snappedEnd > range.startTime + MIN_TRACK_LOOP_SEC ? snappedEnd : targetEnd;
  const finalEnd = factor === 2 ? Math.max(range.endTime, candidateEnd) : candidateEnd;
  return normalizeTrackLoopRange(range.startTime, finalEnd, duration);
}

/** Proposes markers & saved sections from synced tab chapters (opt-in helper). */
export function buildPracticeMapFromChapters(
  chapters: readonly SongChapter[],
  duration: number,
): SongPracticeMap {
  if (chapters.length === 0 || duration <= 0) return EMPTY_SONG_PRACTICE_MAP;
  const markers: SongMarker[] = [];
  const sections: SongSavedSection[] = [];

  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i]!;
    const color = SONG_MARKER_COLORS[i % SONG_MARKER_COLORS.length] ?? 'accent';
    markers.push({
      id: `m-${i + 1}`,
      time: clampTime(ch.startTime, duration),
      label: ch.label.trim().slice(0, MAX_LABEL_LEN),
      color,
    });
  }

  const lastChapter = chapters[chapters.length - 1]!;
  const endMarkerId = `m-${chapters.length + 1}`;
  markers.push({
    id: endMarkerId,
    time: clampTime(lastChapter.endTime, duration),
    label: 'End',
    color: 'info',
  });

  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i]!;
    const startMarkerId = `m-${i + 1}`;
    const nextMarkerId = `m-${i + 2}`;
    if (resolveMarkerPairRange(markers, startMarkerId, nextMarkerId, duration)) {
      sections.push({
        id: `sec-${i + 1}`,
        name: ch.label.trim().slice(0, MAX_LABEL_LEN) || `Section ${i + 1}`,
        startMarkerId,
        endMarkerId: nextMarkerId,
      });
    }
  }

  return {
    markers: numberSongMarkers(markers).map(({ id, time, label, color }) => ({
      id,
      time,
      label,
      color,
    })),
    sections,
    markersLocked: false,
  };
}

/** Strict runtime sanitizer for persisted `SongPracticeMap` records (`localStorage` / `practice.json` / backups). */
export function normalizeSongPracticeMap(raw: unknown): SongPracticeMap | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<SongPracticeMap>;

  const seenMarkerIds = new Set<string>();
  const rawMarkers: SongMarker[] = [];
  if (Array.isArray(candidate.markers)) {
    for (const item of candidate.markers) {
      if (rawMarkers.length >= MAX_MARKERS_PER_SONG) break;
      if (!item || typeof item !== 'object') continue;
      const m = item as Partial<SongMarker>;
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id || seenMarkerIds.has(id)) continue;
      if (typeof m.time !== 'number' || !Number.isFinite(m.time) || m.time < 0) continue;
      seenMarkerIds.add(id);
      rawMarkers.push({
        id,
        time: Math.round(m.time * 1000) / 1000,
        label: typeof m.label === 'string' ? m.label.trim().slice(0, MAX_LABEL_LEN) : '',
        color: isValidColor(m.color) ? m.color : 'accent',
      });
    }
  }

  const markers = numberSongMarkers(rawMarkers).map(({ id, time, label, color }) => ({
    id,
    time,
    label,
    color,
  }));
  const validMarkerIds = new Set(markers.map((m) => m.id));

  const seenSectionIds = new Set<string>();
  const sections: SongSavedSection[] = [];
  if (Array.isArray(candidate.sections)) {
    for (const item of candidate.sections) {
      if (sections.length >= MAX_SECTIONS_PER_SONG) break;
      if (!item || typeof item !== 'object') continue;
      const s = item as Partial<SongSavedSection>;
      const id = typeof s.id === 'string' ? s.id.trim() : '';
      const startMarkerId = typeof s.startMarkerId === 'string' ? s.startMarkerId.trim() : '';
      const endMarkerId = typeof s.endMarkerId === 'string' ? s.endMarkerId.trim() : '';
      if (
        !id ||
        seenSectionIds.has(id) ||
        !startMarkerId ||
        !endMarkerId ||
        startMarkerId === endMarkerId ||
        !validMarkerIds.has(startMarkerId) ||
        !validMarkerIds.has(endMarkerId)
      ) {
        continue;
      }
      seenSectionIds.add(id);
      const speedRaw = s.bestCleanSpeedPct;
      const bestCleanSpeedPct =
        typeof speedRaw === 'number' && Number.isFinite(speedRaw)
          ? Math.round(Math.max(0, Math.min(125, speedRaw)))
          : undefined;
      const verifiedTakeAtIso =
        typeof s.verifiedTakeAtIso === 'string' && s.verifiedTakeAtIso.trim().length > 0
          ? s.verifiedTakeAtIso.trim()
          : undefined;
      const updatedAt =
        typeof s.updatedAt === 'string' && s.updatedAt.trim().length > 0
          ? s.updatedAt.trim()
          : undefined;
      sections.push({
        id,
        name:
          typeof s.name === 'string' && s.name.trim()
            ? s.name.trim().slice(0, MAX_LABEL_LEN)
            : `Section ${sections.length + 1}`,
        startMarkerId,
        endMarkerId,
        ...(bestCleanSpeedPct !== undefined ? { bestCleanSpeedPct } : {}),
        ...(verifiedTakeAtIso ? { verifiedTakeAtIso } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      });
    }
  }

  const markersLocked = Boolean(candidate.markersLocked);
  if (markers.length === 0 && sections.length === 0 && !markersLocked) {
    return null;
  }

  return { markers, sections, markersLocked };
}

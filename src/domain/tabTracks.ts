import type { InstrumentFamily } from './modes/types';
import { createEmptyBar, createUid, type CustomTabDocument, type TabEditorTrack } from './tabBuilder';
import type { TabBar, TabTrackRole } from './tabModel';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  DEFAULT_GUITAR_TUNING_CONFIG,
  inferTuningInstrument,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from './tuning';

/** Resolves the effective instrument (`'guitar'` | `'bass'`) for a tab track. */
export function resolveTrackInstrument(
  track: Pick<TabEditorTrack, 'instrument' | 'role' | 'tuning'>,
  fallbackTuning?: GuitarTuningConfig,
): InstrumentFamily {
  if (track.instrument === 'bass' || track.instrument === 'guitar') {
    return track.instrument;
  }
  if (track.role === 'bass') return 'bass';
  const tuning = track.tuning ?? fallbackTuning;
  return tuning ? inferTuningInstrument(normalizeGuitarTuning(tuning)) : 'guitar';
}

/** Returns the normalized track list for any document (single-track docs expose one virtual track). */
export function getDocumentTracks(doc: CustomTabDocument): TabEditorTrack[] {
  if (doc.tracks && doc.tracks.length > 0) {
    return doc.tracks;
  }
  const role = doc.role ?? 'rhythm';
  const instrument = resolveTrackInstrument({ role, tuning: doc.tuning });
  return [
    {
      id: doc.activeTrackId ?? 'track-main',
      name:
        doc.trackName ||
        (role === 'bass'
          ? 'Bass'
          : role === 'lead'
            ? 'Lead Guitar'
            : role === 'solo'
              ? 'Guitar Solo'
              : instrument === 'bass'
                ? 'Bass 1'
                : 'Guitar 1'),
      role,
      instrument,
      tuning: doc.tuning,
      bars: doc.bars,
      volume: 1,
      capo: doc.capo,
      autoLetRing: doc.autoLetRing,
    },
  ];
}

/** Returns the active track of a document. */
export function getActiveDocumentTrack(doc: CustomTabDocument): TabEditorTrack {
  const tracks = getDocumentTracks(doc);
  return tracks.find((t) => t.id === doc.activeTrackId) ?? tracks[0]!;
}

/** Switches the active track while keeping top-level `bars` & `tuning` backward-compatible. */
export function selectActiveTrack(doc: CustomTabDocument, trackId: string): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const target = tracks.find((t) => t.id === trackId) ?? tracks[0]!;
  return {
    ...doc,
    tracks,
    activeTrackId: target.id,
    bars: target.bars,
    tuning: target.tuning ?? doc.tuning,
    role: target.role,
    trackName: target.name,
    capo: target.capo,
    autoLetRing: target.autoLetRing,
  };
}

/** Updates bars on the active track and mirrors them onto `doc.bars`. */
export function updateActiveTrackBars(
  doc: CustomTabDocument,
  nextBars: TabBar[],
  score?: ReadonlyMap<string, TabBar[]>,
): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const active = getActiveDocumentTrack(doc);
  const nextTracks = tracks.map(track => {
    const bars = track.id === active.id ? nextBars : score?.get(track.id);
    return bars && bars !== track.bars ? { ...track, bars } : track;
  });
  return {
    ...doc,
    bars: nextBars,
    ...(doc.tracks && doc.tracks.length > 0 ? { tracks: nextTracks, activeTrackId: active.id } : {}),
  };
}

/** Updates tuning on the active track and mirrors it onto `doc.tuning`. */
export function updateActiveTrackTuning(
  doc: CustomTabDocument,
  nextTuning: GuitarTuningConfig,
  nextBars: TabBar[],
): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const active = getActiveDocumentTrack(doc);
  const nextInstrument = inferTuningInstrument(nextTuning);
  const nextRole: TabTrackRole =
    nextInstrument === 'bass'
      ? 'bass'
      : active.role === 'bass'
        ? 'rhythm'
        : active.role;
  const nextTracks = tracks.map((t) =>
    t.id === active.id
      ? { ...t, tuning: nextTuning, bars: nextBars, instrument: nextInstrument, role: nextRole }
      : t,
  );
  return {
    ...doc,
    tuning: nextTuning,
    bars: nextBars,
    role: nextRole,
    ...(doc.tracks && doc.tracks.length > 0 ? { tracks: nextTracks, activeTrackId: active.id } : {}),
  };
}

/** Adds a new synchronized blank track matching the current bar count & time signatures. */
export function addTrackToDocument(
  doc: CustomTabDocument,
  name: string,
  role: TabTrackRole = 'lead',
  options?: { tuning?: GuitarTuningConfig; instrument?: InstrumentFamily },
): CustomTabDocument {
  const existing = getDocumentTracks(doc);
  const refBars = existing[0]?.bars ?? doc.bars;
  const freshBars = refBars.map((b, idx) =>
    createEmptyBar(idx, b.beats ?? 4, b.stepsPerBar, {
      beatType: b.beatType,
      section: b.section,
      bpm: b.bpm,
    }),
  );
  const resolvedInstrument: InstrumentFamily =
    options?.instrument ??
    (role === 'bass'
      ? 'bass'
      : options?.tuning
        ? inferTuningInstrument(options.tuning)
        : inferTuningInstrument(normalizeGuitarTuning(doc.tuning)));
  const resolvedTuning =
    options?.tuning ??
    (resolvedInstrument === 'bass'
      ? DEFAULT_BASS_TUNING_CONFIG
      : (doc.tuning && inferTuningInstrument(normalizeGuitarTuning(doc.tuning)) === 'guitar'
          ? doc.tuning
          : DEFAULT_GUITAR_TUNING_CONFIG));
  const defaultTrackLabel =
    resolvedInstrument === 'bass' ? `Bass ${existing.length + 1}` : `Guitar ${existing.length + 1}`;
  const newTrack: TabEditorTrack = {
    id: createUid('trk'),
    name: name.trim() || defaultTrackLabel,
    role,
    instrument: resolvedInstrument,
    tuning: resolvedTuning,
    bars: freshBars.length > 0 ? freshBars : [createEmptyBar(0, 4, 16)],
    volume: 0.9,
  };
  const nextTracks = [...existing, newTrack];
  return {
    ...doc,
    tracks: nextTracks,
    activeTrackId: newTrack.id,
    bars: newTrack.bars,
    tuning: newTrack.tuning,
    role: newTrack.role,
    trackName: newTrack.name,
  };
}

/** Updates mute / solo / name / volume / capo / autoLetRing / instrument on any track in the document. */
export function updateTrackProps(
  doc: CustomTabDocument,
  trackId: string,
  patch: Partial<
    Pick<
      TabEditorTrack,
      'name' | 'muted' | 'solo' | 'volume' | 'role' | 'instrument' | 'capo' | 'autoLetRing'
    >
  >,
): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const nextTracks = tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t));
  const active = nextTracks.find((t) => t.id === (doc.activeTrackId ?? tracks[0]!.id)) ?? nextTracks[0]!;
  return {
    ...doc,
    tracks: nextTracks,
    activeTrackId: active.id,
    trackName: active.name,
    role: active.role,
    capo: active.capo,
    autoLetRing: active.autoLetRing,
  };
}

/** Deletes a track (always keeping at least 1 track). */
export function removeTrackFromDocument(doc: CustomTabDocument, trackId: string): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  if (tracks.length <= 1) return doc;
  const remaining = tracks.filter((t) => t.id !== trackId);
  const nextActive = remaining.find((t) => t.id === doc.activeTrackId) ?? remaining[0]!;
  return {
    ...doc,
    tracks: remaining,
    activeTrackId: nextActive.id,
    bars: nextActive.bars,
    tuning: nextActive.tuning ?? doc.tuning,
    trackName: nextActive.name,
    role: nextActive.role,
  };
}

export interface TabDraftStateSnapshot {
  readonly tabId: string;
  readonly doc: CustomTabDocument;
  readonly dirty: boolean;
}

/**
 * Resolves the effective working tab document and dirty state when combining persisted
 * edits (`draftState`) with non-mutating track viewing (`viewedTrack`).
 */
export function resolveWorkingTabDraft(
  activeTab: CustomTabDocument | null,
  draftState: TabDraftStateSnapshot | null,
  viewedTrack: { readonly tabId: string; readonly trackId: string } | null,
): { readonly workingTab: CustomTabDocument | null; readonly isDirty: boolean } {
  const baseTab = activeTab && draftState?.tabId === activeTab.id ? draftState.doc : activeTab;
  const effectiveViewedTrackId =
    activeTab && viewedTrack?.tabId === activeTab.id ? viewedTrack.trackId : null;
  const workingTab =
    baseTab && effectiveViewedTrackId ? selectActiveTrack(baseTab, effectiveViewedTrackId) : baseTab;
  const isDirty = Boolean(activeTab && draftState?.tabId === activeTab.id && draftState.dirty);
  return { workingTab, isDirty };
}

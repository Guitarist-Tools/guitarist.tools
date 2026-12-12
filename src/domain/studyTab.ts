import type { PracticeProfileId } from './modes/types';
import { materialHeader, type Study, type TabMaterial } from './studies';
import { createEmptyBar, type CustomTabDocument, type TabLibraryState } from './tabBuilder';
import { getEffectiveBpmAtBar, TAB_BEAT_TYPES, type TabBar } from './tabModel';
import { getActiveDocumentTrack, resolveTrackInstrument } from './tabTracks';
import { normalizeGuitarTuning } from './tuning';

/** Advanced hides untouched examples only. Keep user content accessible at the root. */
export function visibleTabLibrary(library: TabLibraryState, profile: PracticeProfileId): TabLibraryState {
  if (profile === 'classic') return library;
  const hidden = new Set(library.folders.filter(folder =>
    ['folder-riffs', 'folder-metal-sub', 'folder-leads'].includes(folder.id)
    && folder.createdAt === folder.updatedAt,
  ).map(folder => folder.id));
  const folders = library.folders.filter(folder => !hidden.has(folder.id)).map(folder =>
    folder.parentId && hidden.has(folder.parentId) ? { ...folder, parentId: null } : folder);
  const tabs = library.tabs.filter(tab =>
    !['starter-tab-gallop', 'starter-tab-blues'].includes(tab.id) || tab.createdAt !== tab.updatedAt,
  ).map(tab => tab.folderId && hidden.has(tab.folderId) ? { ...tab, folderId: null } : tab);
  return { ...library, folders, tabs };
}

export function blankTab(study: Study, title: string): TabMaterial {
  const bars = study.meters.map(({ beats, unit }, i) => {
    const beatType = TAB_BEAT_TYPES.find(n => n === unit);
    if (!beatType) throw new RangeError('Unsupported meter');
    const bar = createEmptyBar(i, beats, beats * Math.max(1, 16 / unit));
    return { ...bar, beats, beatType };
  });
  return {
    ...materialHeader(study.instrument, title), kind: 'tab', tuning: study.tuning,
    capo: 0, bpm: study.bpm, bars,
  };
}

export function copyExcerpt(
  source: readonly TabBar[],
  startBar: number,
  bars: readonly TabBar[],
): TabBar[] {
  // Preserve the feel and key in effect when the excerpt begins partway through a score.
  const preceding = source.slice(0, startBar - 1).reverse();
  const tripletFeel = preceding.find((bar) => bar.tripletFeel !== undefined)?.tripletFeel;
  const keySignature = preceding.find((bar) => bar.keySignature !== undefined)?.keySignature;
  return structuredClone(bars).map((bar, index) => ({
    ...bar,
    index,
    barNumber: bar.barNumber ?? startBar + index,
    ...(index === 0 && tripletFeel && !bar.tripletFeel ? { tripletFeel } : {}),
    ...(index === 0 && keySignature && !bar.keySignature ? { keySignature } : {}),
    columns: bar.columns.map((column) => ({ ...column, barIndex: index })),
  }));
}

/** Freeze the chosen track and one-based inclusive range, independent of later source edits. */
export function tabFromDocument(
  doc: CustomTabDocument,
  track = getActiveDocumentTrack(doc),
  from = 1,
  to = track.bars.length,
): TabMaterial {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > track.bars.length) {
    throw new RangeError('Invalid bar range');
  }
  const instrument = resolveTrackInstrument(track, doc.tuning);
  return {
    ...materialHeader(instrument, doc.title), kind: 'tab',
    tuning: normalizeGuitarTuning(track.tuning ?? doc.tuning, instrument),
    capo: track.capo ?? 0,
    bpm: getEffectiveBpmAtBar(track.bars, doc.bpm, from - 1),
    bars: copyExcerpt(track.bars, from, track.bars.slice(from - 1, to)),
    source: { id: doc.id, trackId: track.id, from, to, updatedAt: doc.updatedAt },
  };
}

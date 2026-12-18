import type { PracticeProfileId } from './modes/types';
import { materialHeader, newStudy, type Study, type TabMaterial } from './studies';
import { defaultBeatGroups } from './studioMetronome';
import { createEmptyBar, type CustomTabDocument, type TabEditorTrack, type TabLibraryState } from './tabBuilder';
import { newBlankStudy } from './studyModules';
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
  return structuredClone(bars).map((bar, index) => {
    const normalizedBpm =
      typeof bar.bpm === 'number' && Number.isFinite(bar.bpm) && bar.bpm > 0
        ? Math.max(1, Math.min(999, Math.round(bar.bpm)))
        : undefined;
    return {
      ...bar,
      index,
      barNumber: bar.barNumber ?? startBar + index,
      ...(bar.bpm !== undefined ? { bpm: normalizedBpm } : {}),
      ...(index === 0 && tripletFeel && !bar.tripletFeel ? { tripletFeel } : {}),
      ...(index === 0 && keySignature && !bar.keySignature ? { keySignature } : {}),
      columns: bar.columns.map((column) => ({ ...column, barIndex: index })),
    };
  });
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
    bpm: Math.max(1, Math.min(999, Math.round(getEffectiveBpmAtBar(track.bars, doc.bpm, from - 1)))),
    bars: copyExcerpt(track.bars, from, track.bars.slice(from - 1, to)),
    source: { id: doc.id, trackId: track.id, from, to, updatedAt: doc.updatedAt },
  };
}

/** Give the reader a meter for each bar without changing authored exercise groupings. */
export function tabReaderStudy(tab: TabMaterial): Study {
  return {
    ...newStudy(tab.instrument), tab, views: ['tab'], title: tab.title, bpm: tab.bpm,
    tuning: tab.tuning, strings: tab.tuning.midiNotes.map((_, i) => i + 1),
    meters: tab.bars.map(({ beats = 4, beatType: unit = 4 }) => ({
      beats, unit, groups: defaultBeatGroups(beats, unit),
    })),
  };
}

export interface TabExcerpt {
  startBar: number;
  endBar: number;
  startStep?: number;
  endStep?: number;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function normalizeExcerpt(
  bars: readonly TabBar[],
  range: TabExcerpt,
): { startBar: number; endBar: number; startStep: number; endStep: number } {
  if (bars.length === 0) throw new RangeError('Invalid bar range');
  const maxBar = bars.length - 1;
  const invertedBars = range.startBar > range.endBar;
  const rawStartBar = invertedBars ? range.endBar : range.startBar;
  const rawEndBar = invertedBars ? range.startBar : range.endBar;
  const rawStartStep = invertedBars ? range.endStep : range.startStep;
  const rawEndStep = invertedBars ? range.startStep : range.endStep;

  const startBar = clampInt(rawStartBar, 0, maxBar);
  const endBar = clampInt(rawEndBar, 0, maxBar);
  const startMaxStep = Math.max(0, (bars[startBar]?.stepsPerBar ?? 16) - 1);
  const endMaxStep = Math.max(0, (bars[endBar]?.stepsPerBar ?? 16) - 1);
  let startStep = rawStartStep === undefined ? 0 : clampInt(rawStartStep, 0, startMaxStep);
  let endStep = rawEndStep === undefined ? endMaxStep : clampInt(rawEndStep, 0, endMaxStep);

  if (startBar === endBar && startStep > endStep) {
    [startStep, endStep] = [endStep, startStep];
  }
  return { startBar, endBar, startStep, endStep };
}

/** Capture the active part without changing the source tab or its selection. */
export function exerciseFromTab(
  doc: CustomTabDocument,
  track: TabEditorTrack,
  range: TabExcerpt,
  unsaved: boolean,
): Study {
  const { startBar, endBar, startStep: start, endStep: end } = normalizeExcerpt(track.bars, range);
  const tab = tabFromDocument(doc, track, startBar + 1, endBar + 1);
  tab.title = tab.title.slice(0, 100);
  const first = tab.bars[0]!;
  const last = tab.bars.at(-1)!;
  const partial = start > 0 || end < last.stepsPerBar - 1;
  // Source refresh is defined only for whole, saved bars.
  if (unsaved || partial) delete tab.source;
  if (partial) {
    // Keep the beat positions, including pickups. Remove markings outside the selection.
    for (const bar of new Set([first, last])) {
      const blank = createEmptyBar(bar.index, bar.beats, bar.stepsPerBar);
      const limit = bar === last ? end + 1 : bar.stepsPerBar;
      bar.columns = bar.columns.map((column, step) => {
        if ((bar === first && step < start) || step >= limit) return blank.columns[step]!;
        if (limit < bar.stepsPerBar) {
          const left = limit - step;
          if (column.restDurationSteps) column.restDurationSteps = Math.min(left, column.restDurationSteps);
          for (const note of column.notes) {
            if (note.durationSteps && note.durationSteps > left) note.durationSteps = left;
          }
        }
        return column;
      });
    }
  }
  const beats = first.beats ?? 4;
  return {
    ...newBlankStudy(tab.instrument), title: tab.title, tab, views: ['tab'],
    tuning: tab.tuning, strings: tab.tuning.midiNotes.map((_, i) => i + 1),
    meters: [{ beats, unit: first.beatType ?? 4, groups: [beats] }],
    bpm: Math.max(20, Math.min(400, Math.round(tab.bpm))),
  };
}

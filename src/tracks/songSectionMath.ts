import type { TabBar } from '../domain/tabModel';
import { buildPlaybackBarOrder } from '../domain/tabAuthoringOps';
import type { EffectiveBeat } from './beatMapMath';
import type { SyncedBarTiming } from './tabSyncMath';
import { normalizeTrackLoopRange, type TrackLoopRange } from './trackLoopMath';

export interface SongChapter {
  readonly id: string;
  readonly label: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly startBarIndex: number;
  readonly endBarIndex: number;
  readonly startBarNumber: number;
  readonly endBarNumber: number;
  readonly source: 'synced-tab' | 'beat-map-estimate';
}

export interface ChapterSelectionState {
  readonly selectedIds: readonly string[];
  readonly anchorId: string | null;
}

export interface ResolvedChapterSelection {
  readonly selectedChapters: readonly SongChapter[];
  /** Contiguous merged playback ranges in chronological order. */
  readonly segments: readonly TrackLoopRange[];
  /** Bounding `[firstStart, lastEnd]` across all selected chapters. */
  readonly boundingRange: TrackLoopRange | null;
  /** True when non-adjacent sections are selected (e.g., Cmd+Click Intro + Solo). */
  readonly isDisjoint: boolean;
  readonly summaryLabel: string;
}

export interface ResolvedSongSection {
  readonly label: string;
  readonly range: TrackLoopRange;
  readonly source: 'tab' | 'stem-energy' | 'structure-estimate' | 'marker';
  readonly startBarIndex?: number;
  readonly endBarIndex?: number;
}

export interface TabSectionSpan {
  readonly label: string;
  readonly startBarIdx: number;
  readonly endBarIdx: number;
}

export interface SongSectionOption {
  /** Canonical section label saved in `widget.sectionQuery` (e.g. `"Pre-Solo"`). */
  readonly value: string;
  /** Display label shown in select boxes (e.g. `"Pre-Solo (Bars 49–56)"`). */
  readonly label: string;
  readonly source: 'tab' | 'estimated';
  readonly startBarNumber?: number;
  readonly endBarNumber?: number;
}

export const STANDARD_SONG_SECTION_OPTIONS: readonly SongSectionOption[] = [
  { value: 'Intro', label: 'Intro', source: 'estimated' },
  { value: 'Main Riff', label: 'Main Riff', source: 'estimated' },
  { value: 'Verse', label: 'Verse', source: 'estimated' },
  { value: 'Pre-Chorus', label: 'Pre-Chorus', source: 'estimated' },
  { value: 'Chorus', label: 'Chorus', source: 'estimated' },
  { value: 'Bridge', label: 'Bridge', source: 'estimated' },
  { value: 'Pre-Solo', label: 'Pre-Solo', source: 'estimated' },
  { value: 'Solo', label: 'Solo', source: 'estimated' },
  { value: 'Outro', label: 'Outro', source: 'estimated' },
];

const SECTION_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  preSolo: ['pre solo', 'presolo', 'before solo', 'solo lead in', 'solo buildup', 'pre guitar solo'],
  preChorus: ['pre chorus', 'prechorus', 'build up'],
  postChorus: ['post chorus', 'postchorus'],
  solo: ['solo', 'guitar solo', 'lead', 'lead solo', 'main solo', 'outro solo', 'guitar break'],
  intro: ['intro', 'introduction', 'opening'],
  verse: ['verse', 'verse 1', 'verse 2', 'verse 3'],
  chorus: ['chorus', 'chorus 1', 'chorus 2', 'hook', 'refrain'],
  bridge: ['bridge', 'interlude', 'breakdown', 'middle 8'],
  outro: ['outro', 'ending', 'coda', 'fade'],
  riff: ['riff', 'main riff', 'intro riff', 'theme'],
};

function normalizeSectionText(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isPreSoloText(norm: string): boolean {
  return /\bpre\s*solo\b|\bpresolo\b|\bbefore\s+(?:the\s+)?solo\b|\bsolo\s+lead\s+in\b|\bpre\s+guitar\s+solo\b/.test(
    norm,
  );
}

function isPreChorusText(norm: string): boolean {
  return /\bpre\s*chorus\b|\bprechorus\b/.test(norm);
}

/** Extracts contiguous `[startBarIdx, endBarIdx]` spans from tab bars that carry `bar.section` tags. */
export function extractTabSectionSpans(bars: readonly TabBar[]): TabSectionSpan[] {
  const spans: TabSectionSpan[] = [];
  let currentLabel: string | null = null;
  let currentStart = -1;

  for (let i = 0; i < bars.length; i += 1) {
    const raw = bars[i]?.section?.trim();
    if (raw) {
      if (currentLabel !== null && currentStart >= 0) {
        spans.push({ label: currentLabel, startBarIdx: currentStart, endBarIdx: i - 1 });
      }
      currentLabel = raw;
      currentStart = i;
    }
  }

  if (currentLabel !== null && currentStart >= 0 && bars.length > 0) {
    spans.push({ label: currentLabel, startBarIdx: currentStart, endBarIdx: bars.length - 1 });
  }
  return spans;
}

/** Scores how closely a tab section label matches a user query like `"solo"`, `"pre-solo"`, or `"guitar solo"`. */
export function scoreSectionLabelMatch(label: string, query: string): number {
  const normLabel = normalizeSectionText(label);
  const normQuery = normalizeSectionText(query);
  if (!normLabel || !normQuery) return 0;
  if (normLabel === normQuery) return 100;

  // Prevent compound prefix collisions: "pre-solo" must never match plain "solo" (and vice versa)
  const queryPreSolo = isPreSoloText(normQuery);
  const labelPreSolo = isPreSoloText(normLabel);
  if (queryPreSolo !== labelPreSolo) {
    if (queryPreSolo && /\bsolo\b/.test(normLabel)) return 0;
    if (labelPreSolo && /\bsolo\b/.test(normQuery)) return 15;
  }
  const queryPreChorus = isPreChorusText(normQuery);
  const labelPreChorus = isPreChorusText(normLabel);
  if (queryPreChorus !== labelPreChorus) {
    if (queryPreChorus && /\bchorus\b/.test(normLabel)) return 0;
    if (labelPreChorus && /\bchorus\b/.test(normQuery)) return 15;
  }

  if (normLabel.includes(normQuery) || normQuery.includes(normLabel)) return 85;

  for (const aliases of Object.values(SECTION_SYNONYMS)) {
    const queryInGroup = aliases.some((a) => normQuery === a || normQuery.includes(a));
    const labelInGroup = aliases.some((a) => normLabel === a || normLabel.includes(a));
    if (queryInGroup && labelInGroup) return 70;
  }

  const queryWords = normQuery.split(' ').filter((w) => w.length >= 3);
  let hits = 0;
  for (const w of queryWords) {
    if (normLabel.includes(w)) hits += 1;
  }
  return queryWords.length > 0 ? Math.round((hits / queryWords.length) * 50) : 0;
}

/** Returns true if a tab's bars contain a section marker matching `sectionQuery`. */
export function tabHasMatchingSection(bars: readonly TabBar[], sectionQuery: string): boolean {
  if (!sectionQuery.trim()) return false;
  return extractTabSectionSpans(bars).some(
    (span) => scoreSectionLabelMatch(span.label, sectionQuery) >= 60,
  );
}

/**
 * Resolves a requested section (e.g. "Solo") directly against synced tab bar timings.
 * Returns null if the tab has no matching section marker or missing timings.
 */
export function resolveSectionFromSyncedTab(
  sectionQuery: string,
  bars: readonly TabBar[],
  timings: readonly SyncedBarTiming[],
  durationSec: number,
  userOffsetSec = 0,
): ResolvedSongSection | null {
  if (!sectionQuery.trim() || bars.length === 0 || timings.length === 0 || durationSec <= 0) {
    return null;
  }

  const spans = extractTabSectionSpans(bars);
  let bestSpan: TabSectionSpan | null = null;
  let bestScore = 0;
  for (const span of spans) {
    const score = scoreSectionLabelMatch(span.label, sectionQuery);
    if (score > bestScore) {
      bestScore = score;
      bestSpan = span;
    }
  }
  if (!bestSpan || bestScore < 60) return null;

  const startTiming = timings[bestSpan.startBarIdx];
  const endTiming = timings[Math.min(timings.length - 1, bestSpan.endBarIdx)];
  if (!startTiming || !endTiming) return null;

  const startSec = Math.max(0, startTiming.start_sec - userOffsetSec);
  const endSec = Math.min(durationSec, Math.max(startSec + 1, endTiming.end_sec - userOffsetSec));
  const normalized = normalizeTrackLoopRange(startSec, endSec, durationSec);
  if (!normalized) return null;

  return {
    label: bestSpan.label,
    range: normalized,
    source: 'tab',
    startBarIndex: bestSpan.startBarIdx,
    endBarIndex: bestSpan.endBarIdx,
  };
}

/**
 * Fallback section locator when no synced tab has matching section labels:
 * - For "solo"/"lead": finds the highest-energy ~20s window on the lead/guitar stem in the
 *   middle-to-late section of the track (35%–88%), snapped cleanly to downbeats.
 * - For "intro"/"outro"/"chorus"/"verse"/"bridge": selects a beat-snapped structural window.
 */
export function estimateSongSectionFallback(
  sectionQuery: string,
  durationSec: number,
  effectiveBeats: readonly EffectiveBeat[],
  leadGuitarPeaks?: Float32Array,
): ResolvedSongSection | null {
  const norm = normalizeSectionText(sectionQuery);
  if (!norm || durationSec <= 4) return null;

  const beatsArg = effectiveBeats.length > 0 ? effectiveBeats : undefined;
  const label = sectionQuery.trim();

  if (norm.includes('intro') || norm.includes('opening')) {
    const range = normalizeTrackLoopRange(0, Math.min(durationSec, 18), durationSec, beatsArg);
    return range ? { label, range, source: 'structure-estimate' } : null;
  }

  if (norm.includes('outro') || norm.includes('ending')) {
    const start = Math.max(0, durationSec - 20);
    const range = normalizeTrackLoopRange(start, durationSec, durationSec, beatsArg);
    return range ? { label, range, source: 'structure-estimate' } : null;
  }

  const wantsPreSolo = isPreSoloText(norm);
  const wantsSolo = !wantsPreSolo && (norm.includes('solo') || norm.includes('lead'));

  // Solo / Pre-Solo detection via highest-energy contiguous window on lead guitar stem
  if (
    (wantsSolo || wantsPreSolo) &&
    leadGuitarPeaks &&
    leadGuitarPeaks.length >= 24
  ) {
    const windowSec = Math.min(24, Math.max(12, durationSec * 0.12));
    const windowBins = Math.max(4, Math.round((windowSec / durationSec) * leadGuitarPeaks.length));
    const minBin = Math.floor(leadGuitarPeaks.length * 0.35);
    const maxBin = Math.max(minBin + 1, Math.floor(leadGuitarPeaks.length * 0.88) - windowBins);

    let bestStartBin = minBin;
    let bestEnergy = -1;
    for (let i = minBin; i <= maxBin; i += 1) {
      let sum = 0;
      for (let k = 0; k < windowBins; k += 1) {
        sum += leadGuitarPeaks[i + k] ?? 0;
      }
      if (sum > bestEnergy) {
        bestEnergy = sum;
        bestStartBin = i;
      }
    }

    const soloStartSec = (bestStartBin / leadGuitarPeaks.length) * durationSec;
    const startSec = wantsPreSolo ? Math.max(0, soloStartSec - windowSec) : soloStartSec;
    const endSec = wantsPreSolo
      ? Math.max(startSec + 6, soloStartSec)
      : Math.min(durationSec, soloStartSec + windowSec);
    const range = normalizeTrackLoopRange(startSec, endSec, durationSec, beatsArg);
    if (range) return { label, range, source: 'stem-energy' };
  }

  // Generic structural estimate (pre-solo ~46%, solo ~60%, bridge ~55%, chorus ~32%, verse ~18%)
  const anchorRatio = wantsPreSolo
    ? 0.46
    : wantsSolo
      ? 0.6
      : norm.includes('bridge') || norm.includes('breakdown')
        ? 0.55
        : norm.includes('chorus') || norm.includes('hook')
          ? 0.32
          : 0.18;
  const startSec = durationSec * anchorRatio;
  const endSec = Math.min(durationSec, startSec + Math.min(22, durationSec * 0.12));
  const range = normalizeTrackLoopRange(startSec, endSec, durationSec, beatsArg);
  return range ? { label, range, source: 'structure-estimate' } : null;
}

/** Extracts an implied section name from a spoken title like "Pre-Solo of Seek and Destroy" if omitted. */
export function inferSectionFromTitle(title: string): string | undefined {
  const norm = normalizeSectionText(title);
  if (!norm) return undefined;
  const ordered: Array<[RegExp, string]> = [
    [/\b(pre\s*solo|presolo|before\s+(?:the\s+)?solo|solo\s+lead\s+in|pre\s+guitar\s+solo)\b/, 'Pre-Solo'],
    [/\b(pre\s*chorus|prechorus)\b/, 'Pre-Chorus'],
    [/\b(post\s*chorus|postchorus)\b/, 'Post-Chorus'],
    [/\b(outro\s+solo)\b/, 'Outro Solo'],
    [/\b(guitar\s+solo|lead\s+solo|main\s+solo|solo)\b/, 'Solo'],
    [/\b(main\s+riff|intro\s+riff|riff)\b/, 'Main Riff'],
    [/\b(intro|introduction|opening)\b/, 'Intro'],
    [/\b(chorus|hook|refrain)\b/, 'Chorus'],
    [/\b(verse)\b/, 'Verse'],
    [/\b(bridge|breakdown|interlude|middle\s+8)\b/, 'Bridge'],
    [/\b(outro|ending|coda)\b/, 'Outro'],
  ];
  for (const [pattern, label] of ordered) {
    if (pattern.test(norm)) return label;
  }
  return undefined;
}

const MIN_CHAPTER_SPAN_SEC = 0.25;
const ADJACENT_CHAPTER_GAP_EPSILON_SEC = 0.2;

/**
 * Instant frontend fallback that maps tab bars directly onto the song's beat-map measures
 * while backend audio-synced alignment runs (or if beat-free sync isn't available yet).
 * Automatically compensates for 0.5x / 2x beat-tracker meter differences and tab repeats.
 */
export function estimateBarTimingsFromBeatMap(
  bars: readonly TabBar[],
  effectiveBeats: readonly EffectiveBeat[],
  durationSec: number,
): SyncedBarTiming[] {
  if (bars.length === 0 || effectiveBeats.length < 4 || durationSec <= 0) return [];

  const playbackOrder = buildPlaybackBarOrder(bars);
  const playedBars = playbackOrder.length > 0 ? playbackOrder.map((idx) => bars[idx]!) : bars;
  const totalTabBeats = playedBars.reduce((acc, b) => acc + Math.max(1, Math.round(b.beats || 4)), 0);
  if (totalTabBeats <= 0) return [];

  // Extract beat timestamps and rescale by 0.5x or 2x when beat tracker ran double/half time vs tab
  let beatTimes = effectiveBeats.map((b) => b.time);
  const firstDownbeatIdx = Math.max(
    0,
    effectiveBeats.findIndex((b) => b.isDownbeat),
  );
  const ratio = Math.max(1, beatTimes.length - 1) / totalTabBeats;
  if (ratio >= 1.55) {
    const parity = firstDownbeatIdx % 2;
    const halved: number[] = [];
    for (let i = parity; i < beatTimes.length; i += 2) {
      halved.push(beatTimes[i]!);
    }
    if (halved.length >= 4) beatTimes = halved;
  } else if (ratio <= 0.68) {
    const doubled: number[] = [];
    for (let i = 0; i < beatTimes.length; i += 1) {
      doubled.push(beatTimes[i]!);
      if (i + 1 < beatTimes.length) {
        doubled.push(0.5 * (beatTimes[i]! + beatTimes[i + 1]!));
      }
    }
    beatTimes = doubled;
  }

  const startBeatOffset = ratio >= 1.55 ? 0 : firstDownbeatIdx;
  const avgBeatDur =
    beatTimes.length >= 2
      ? Math.max(0.15, (beatTimes[beatTimes.length - 1]! - beatTimes[0]!) / (beatTimes.length - 1))
      : durationSec / Math.max(1, totalTabBeats);

  const beatTimeAt = (beatIdx: number): number => {
    if (beatIdx < 0) return 0;
    if (beatIdx < beatTimes.length) return beatTimes[beatIdx]!;
    const last = beatTimes[beatTimes.length - 1] ?? 0;
    return Math.min(durationSec, last + (beatIdx - (beatTimes.length - 1)) * avgBeatDur);
  };

  // Walk expanded playback order so repeated bars consume the right number of song measures,
  // then retain primary (first) timing per written bar index.
  const primaryByWritten = new Map<number, { start: number; end: number }>();
  let cursorBeat = startBeatOffset;
  const order = playbackOrder.length > 0 ? playbackOrder : bars.map((_, i) => i);

  for (const writtenIdx of order) {
    const barBeats = Math.max(1, Math.round(bars[writtenIdx]?.beats || 4));
    const startSec = Math.max(0, Math.min(durationSec, beatTimeAt(cursorBeat)));
    const endSec = Math.max(
      Math.min(durationSec, startSec + 0.1),
      Math.min(durationSec, beatTimeAt(cursorBeat + barBeats)),
    );
    if (!primaryByWritten.has(writtenIdx)) {
      primaryByWritten.set(writtenIdx, { start: startSec, end: endSec });
    }
    cursorBeat += barBeats;
  }

  const timings: SyncedBarTiming[] = [];
  for (let i = 0; i < bars.length; i += 1) {
    const hit = primaryByWritten.get(i);
    const prevEnd = timings[timings.length - 1]?.end_sec ?? 0;
    const startSec = hit ? hit.start : Math.min(durationSec, prevEnd);
    const endSec = hit ? Math.max(startSec + 0.08, hit.end) : Math.min(durationSec, startSec + 0.5);
    timings.push({
      bar_index: i,
      start_sec: Math.min(durationSec, startSec),
      end_sec: Math.min(durationSec, endSec),
    });
  }
  return timings;
}

/**
 * Extracts chronological `SongChapter[]` (Intro, Verse 1, Chorus, Solo, Outro...) from a tab's
 * section markers mapped onto synced (or beat-map-estimated) bar timestamps.
 */
export function extractSongChaptersFromTab(
  bars: readonly TabBar[],
  timings: readonly SyncedBarTiming[],
  durationSec: number,
  source: 'synced-tab' | 'beat-map-estimate' = 'synced-tab',
  userOffsetSec = 0,
): SongChapter[] {
  if (bars.length === 0 || timings.length === 0 || durationSec <= 0) return [];
  const spans = extractTabSectionSpans(bars);
  if (spans.length === 0) return [];

  const chapters: SongChapter[] = [];
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i]!;
    const startTiming = timings[span.startBarIdx];
    const endTiming = timings[Math.min(timings.length - 1, span.endBarIdx)];
    if (!startTiming || !endTiming) continue;

    const rawStart = Math.max(0, Math.min(durationSec, startTiming.start_sec - userOffsetSec));
    const prevChapter = chapters[chapters.length - 1];
    const startTime = prevChapter ? Math.max(prevChapter.endTime, rawStart) : rawStart;
    const rawEnd = Math.max(startTime, Math.min(durationSec, endTiming.end_sec - userOffsetSec));
    if (rawEnd - startTime < MIN_CHAPTER_SPAN_SEC) continue;

    const startBarNumber = bars[span.startBarIdx]?.barNumber ?? span.startBarIdx + 1;
    const endBarNumber = bars[span.endBarIdx]?.barNumber ?? span.endBarIdx + 1;
    const slug = normalizeSectionText(span.label).replace(/\s+/g, '-') || 'section';

    chapters.push({
      id: `chapter-${i}-${span.startBarIdx}-${slug}`,
      label: span.label,
      startTime,
      endTime: rawEnd,
      startBarIndex: span.startBarIdx,
      endBarIndex: span.endBarIdx,
      startBarNumber,
      endBarNumber,
      source,
    });
  }

  return chapters;
}

/**
 * Computes the next chapter selection for plain click, Cmd/Ctrl+click (multi-toggle),
 * or Shift+click (contiguous range selection). Preserves chronological chapter order.
 */
export function toggleChapterSelection(
  chapters: readonly SongChapter[],
  currentIds: readonly string[],
  clickedId: string,
  modifiers: { readonly multi?: boolean; readonly range?: boolean } = {},
  anchorId: string | null = null,
): ChapterSelectionState {
  const clickedIndex = chapters.findIndex((c) => c.id === clickedId);
  if (clickedIndex < 0) {
    return { selectedIds: currentIds, anchorId };
  }

  const orderIndexById = new Map<string, number>();
  chapters.forEach((chapter, idx) => orderIndexById.set(chapter.id, idx));

  const sortChronologically = (ids: Iterable<string>): string[] =>
    [...new Set(ids)]
      .filter((id) => orderIndexById.has(id))
      .sort((a, b) => (orderIndexById.get(a) ?? 0) - (orderIndexById.get(b) ?? 0));

  if (modifiers.range && (anchorId || currentIds.length > 0)) {
    const resolvedAnchorId =
      anchorId && orderIndexById.has(anchorId) ? anchorId : currentIds[0] ?? clickedId;
    const anchorIdx = orderIndexById.get(resolvedAnchorId) ?? clickedIndex;
    const from = Math.min(anchorIdx, clickedIndex);
    const to = Math.max(anchorIdx, clickedIndex);
    const rangeIds = chapters.slice(from, to + 1).map((c) => c.id);
    const merged = modifiers.multi ? [...currentIds, ...rangeIds] : rangeIds;
    return {
      selectedIds: sortChronologically(merged),
      anchorId: resolvedAnchorId,
    };
  }

  if (modifiers.multi) {
    const exists = currentIds.includes(clickedId);
    const nextIds = exists
      ? currentIds.filter((id) => id !== clickedId)
      : sortChronologically([...currentIds, clickedId]);
    return {
      selectedIds: nextIds,
      anchorId: exists ? (nextIds[nextIds.length - 1] ?? null) : clickedId,
    };
  }

  // Plain click: clicking the sole selected chapter toggles it off; otherwise selects only clickedId.
  if (currentIds.length === 1 && currentIds[0] === clickedId) {
    return { selectedIds: [], anchorId: null };
  }
  return { selectedIds: [clickedId], anchorId: clickedId };
}

/**
 * Resolves a set of selected chapter IDs into merged contiguous playback segments,
 * bounding range, and a concise display summary.
 */
export function resolveSelectedChapterRanges(
  chapters: readonly SongChapter[],
  selectedIds: readonly string[],
  durationSec: number,
): ResolvedChapterSelection {
  if (chapters.length === 0 || selectedIds.length === 0 || durationSec <= 0) {
    return {
      selectedChapters: [],
      segments: [],
      boundingRange: null,
      isDisjoint: false,
      summaryLabel: '',
    };
  }

  const selectedSet = new Set(selectedIds);
  const indexedSelected = chapters
    .map((chapter, index) => ({ chapter, index }))
    .filter(({ chapter }) => selectedSet.has(chapter.id));

  if (indexedSelected.length === 0) {
    return {
      selectedChapters: [],
      segments: [],
      boundingRange: null,
      isDisjoint: false,
      summaryLabel: '',
    };
  }

  const mergedRaw: Array<{ start: number; end: number; lastIdx: number }> = [];
  for (const { chapter, index } of indexedSelected) {
    const prev = mergedRaw[mergedRaw.length - 1];
    const isContiguous =
      prev !== undefined &&
      (index === prev.lastIdx + 1 || chapter.startTime - prev.end <= ADJACENT_CHAPTER_GAP_EPSILON_SEC);
    if (isContiguous && prev) {
      prev.end = Math.max(prev.end, chapter.endTime);
      prev.lastIdx = index;
    } else {
      mergedRaw.push({ start: chapter.startTime, end: chapter.endTime, lastIdx: index });
    }
  }

  const segments: TrackLoopRange[] = [];
  for (const seg of mergedRaw) {
    const normalized = normalizeTrackLoopRange(seg.start, seg.end, durationSec);
    if (normalized) segments.push(normalized);
  }

  const first = segments[0];
  const last = segments[segments.length - 1];
  const boundingRange =
    first && last ? normalizeTrackLoopRange(first.startTime, last.endTime, durationSec) : null;

  const selectedChapters = indexedSelected.map((entry) => entry.chapter);
  const summaryLabel =
    selectedChapters.length === 1
      ? selectedChapters[0]!.label
      : selectedChapters.length <= 3
        ? selectedChapters.map((c) => c.label).join(' + ')
        : `${selectedChapters[0]!.label} + ${selectedChapters.length - 1} parts`;

  return {
    selectedChapters,
    segments,
    boundingRange,
    isDisjoint: segments.length > 1,
    summaryLabel,
  };
}

/** Returns the ID of the chapter active at `currentTimeSec`, or null if outside all chapters. */
export function findActiveChapterIdAtTime(
  chapters: readonly SongChapter[],
  currentTimeSec: number,
): string | null {
  for (const chapter of chapters) {
    if (currentTimeSec >= chapter.startTime - 0.02 && currentTimeSec < chapter.endTime) {
      return chapter.id;
    }
  }
  return null;
}

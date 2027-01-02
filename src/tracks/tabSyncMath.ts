import { findPlayedBar, pickOccurrence } from './tabTimeline';
import type { InstrumentFamily } from '../domain/modes/types';
import type { CustomTabDocument } from '../domain/tabBuilder';
import type { TabBar, TabTrackRole, UploadedTabSong } from '../domain/tabModel';
import { inferTuningInstrument, type GuitarTuningConfig } from '../domain/tuning';
import {
  normalizeLoopRange,
  type TabLoopRange,
  type TabPos,
} from '../audio/guitarSynth';
import { MIN_TRACK_LOOP_SEC, type TrackLoopRange } from './trackLoopMath';
import {
  extractTabSectionSpans,
  tabHasMatchingSection,
  type SongSectionOption,
} from './songSectionMath';

export interface SyncedTabCandidate {
  readonly key: string;
  readonly songId: string;
  readonly trackId: string;
  readonly title: string;
  readonly artist: string;
  readonly trackName: string;
  readonly role: TabTrackRole;
  readonly instrument?: InstrumentFamily;
  readonly bpm: number;
  readonly tuning?: GuitarTuningConfig;
  readonly capo?: number;
  readonly bars: readonly TabBar[];
  readonly source: 'tabs' | 'builder';
  readonly sourceFileName?: string;
  readonly updatedAt?: string;
}

export interface SyncedBarTiming {
  readonly bar_index: number;
  readonly start_sec: number;
  readonly end_sec: number;
}

export interface TabSyncResult {
  readonly strategy: string;
  readonly stem_used: string;
  readonly confidence: number;
  readonly offset_sec: number;
  readonly audio_duration_sec: number;
  readonly tuning_cents?: number;
  readonly semitone_shift?: number;
  readonly beat_grid_scale?: number;
  readonly alignment_mode?: string;
  readonly tab_bars_count?: number;
  readonly song_measures_count?: number;
  readonly alignment_warnings?: readonly string[];
  readonly bars: readonly SyncedBarTiming[];
}

const NOISE_WORDS = new Set([
  'remastered',
  'remaster',
  'official',
  'video',
  'audio',
  'hq',
  'hd',
  '320kbs',
  '320kbps',
  'lyrics',
  'lyric',
  'live',
  'album',
  'version',
  'mp3',
  'mp4',
  'wav',
  'flac',
  'm4a',
  'the',
  'a',
  'an',
]);

function fallbackTrackNameForRole(role: TabTrackRole): string {
  if (role === 'rhythm') return 'Rhythm Guitar';
  if (role === 'lead') return 'Lead Guitar';
  if (role === 'solo') return 'Solo Section';
  if (role === 'bass') return 'Bass';
  return 'Tab';
}

function inferCandidateInstrument(
  role: TabTrackRole,
  tuning?: GuitarTuningConfig,
  explicit?: InstrumentFamily,
): InstrumentFamily | undefined {
  if (explicit === 'bass' || explicit === 'guitar') return explicit;
  if (role === 'bass') return 'bass';
  if (tuning) return inferTuningInstrument(tuning);
  return undefined;
}

/** Collects all playable tab tracks from both the Tabs Library and Tab Builder. */
export function collectAvailableTabCandidates(
  tabSongs: readonly UploadedTabSong[],
  customTabs: readonly CustomTabDocument[],
): SyncedTabCandidate[] {
  const candidates: SyncedTabCandidate[] = [];

  for (const song of tabSongs) {
    for (const track of song.tracks) {
      if (track.bars.length === 0) continue;
      const instrument = inferCandidateInstrument(track.role, track.tuning);
      candidates.push({
        key: `tabs:${song.id}:${track.id}`,
        songId: song.id,
        trackId: track.id,
        title: song.title,
        artist: song.artist,
        trackName: track.name,
        role: track.role,
        ...(instrument ? { instrument } : {}),
        bpm: track.bpm || song.bpm || 120,
        tuning: track.tuning,
        bars: track.bars,
        source: 'tabs',
        sourceFileName: track.sourceFileName,
        updatedAt: song.updatedAt,
      });
    }
  }

  for (const doc of customTabs) {
    if (doc.tracks && doc.tracks.length > 1) {
      for (const track of doc.tracks) {
        if (track.bars.length === 0) continue;
        const role = track.role ?? 'custom';
        const trackTuning = track.tuning ?? doc.tuning;
        const instrument = inferCandidateInstrument(role, trackTuning, track.instrument);
        candidates.push({
          key: `builder:${doc.id}:${track.id}`,
          songId: doc.id,
          trackId: track.id,
          title: doc.title,
          artist: doc.artist,
          trackName: track.name.trim() || fallbackTrackNameForRole(role),
          role,
          ...(instrument ? { instrument } : {}),
          bpm: doc.bpm || 120,
          tuning: trackTuning,
          capo: track.capo ?? (track.id === doc.activeTrackId ? doc.capo : undefined),
          bars: track.bars,
          source: 'builder',
          sourceFileName: doc.sourceFileName,
          updatedAt: doc.updatedAt,
        });
      }
      continue;
    }

    if (doc.bars.length === 0) continue;
    const role = doc.role ?? 'custom';
    const singleTrack = doc.tracks?.[0];
    const instrument = inferCandidateInstrument(role, doc.tuning, singleTrack?.instrument);
    candidates.push({
      key: `builder:${doc.id}`,
      songId: doc.id,
      trackId: doc.id,
      title: doc.title,
      artist: doc.artist,
      trackName: doc.trackName?.trim() || fallbackTrackNameForRole(role),
      role,
      ...(instrument ? { instrument } : {}),
      bpm: doc.bpm || 120,
      tuning: doc.tuning,
      capo: singleTrack?.capo ?? doc.capo,
      bars: doc.bars,
      source: 'builder',
      sourceFileName: doc.sourceFileName,
      updatedAt: doc.updatedAt,
    });
  }

  return candidates;
}

export function normalizeSongTokens(raw: string): string[] {
  const stripped = raw
    .replace(/\[[^\]]*\]/g, ' ') // strip YouTube IDs like [FLTchCiC0T0]
    .replace(/\([^)]*remaster[^)]*\)/gi, ' ')
    .replace(/\.(mp3|mp4|wav|flac|m4a|ogg)$/i, ' ')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  return stripped
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !NOISE_WORDS.has(tok));
}

export function scoreTabCandidateMatch(
  songTitle: string,
  songArtist: string,
  candidate: SyncedTabCandidate,
): number {
  const queryTitleTokens = normalizeSongTokens(songTitle);
  const queryAllTokens = new Set([...queryTitleTokens, ...normalizeSongTokens(songArtist)]);
  const candTitleTokens = normalizeSongTokens(candidate.title);
  if (queryTitleTokens.length === 0 || candTitleTokens.length === 0) return 0;

  const queryJoined = [...queryAllTokens].join(' ');
  const candJoined = candTitleTokens.join(' ');

  let overlap = 0;
  for (const tok of candTitleTokens) {
    if (queryAllTokens.has(tok)) overlap += 1;
  }
  const candCoverage = overlap / candTitleTokens.length;
  const queryCoverage = overlap / Math.max(1, queryTitleTokens.length);
  let score = 0.72 * candCoverage + 0.28 * queryCoverage;

  if (candJoined.length >= 4 && queryJoined.includes(candJoined)) {
    score = Math.max(score, 0.92);
  }

  // Mild artist confirmation bonus when both artist fields are present
  const candArtistTokens = normalizeSongTokens(candidate.artist);
  if (candArtistTokens.length > 0) {
    const artistHit = candArtistTokens.some((tok) => queryAllTokens.has(tok));
    if (artistHit) score = Math.min(1.0, score + 0.08);
  }

  // Slightly prefer rhythm/full tracks as default play-along reference when tied
  if (candidate.role === 'rhythm') score += 0.005;

  return Math.min(1, score);
}

/** Finds the best matching existing tab track for an extracted song, or null if none match closely. */
export function findBestMatchingTabCandidate(
  songTitle: string,
  songArtist: string,
  candidates: readonly SyncedTabCandidate[],
  minScore = 0.62,
  preferredSection?: string,
  preferredInstrument?: InstrumentFamily,
): { readonly candidate: SyncedTabCandidate; readonly score: number } | null {
  let best: SyncedTabCandidate | null = null;
  let bestScore = 0;
  let bestRankScore = 0;
  const wantSolo = Boolean(
    preferredSection &&
      !/\bpre[\s-]*solo\b/i.test(preferredSection) &&
      /\b(solo|lead)\b/i.test(preferredSection),
  );

  for (const candidate of candidates) {
    const score = scoreTabCandidateMatch(songTitle, songArtist, candidate);
    let rankScore = score;
    if (score >= minScore && preferredInstrument) {
      const candInstrument: InstrumentFamily =
        candidate.instrument ?? (candidate.role === 'bass' ? 'bass' : 'guitar');
      if (candInstrument === preferredInstrument) {
        rankScore += 0.04;
      }
    }
    if (score >= minScore && preferredSection?.trim()) {
      if (tabHasMatchingSection(candidate.bars, preferredSection)) {
        rankScore += 0.15;
      }
      if (wantSolo && (candidate.role === 'lead' || candidate.role === 'solo')) {
        rankScore += 0.08;
      }
    }
    if (rankScore > bestRankScore) {
      bestRankScore = rankScore;
      bestScore = score;
      best = candidate;
    }
  }

  if (!best || bestScore < minScore) return null;
  return { candidate: best, score: bestScore };
}

/**
 * Loads all distinct named song parts (e.g. Intro, Verse, Pre-Solo, Solo) from any saved tab
 * matching `songTitle` / `songArtist`, ordered chronologically with human bar ranges.
 */
export function collectSongSectionOptions(
  songTitle: string,
  songArtist: string,
  candidates: readonly SyncedTabCandidate[],
  minScore = 0.62,
): SongSectionOption[] {
  if (!songTitle.trim() || candidates.length === 0) return [];

  const matched = candidates
    .map((candidate) => ({
      candidate,
      score: scoreTabCandidateMatch(songTitle, songArtist, candidate),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score);

  const seen = new Set<string>();
  const sections: SongSectionOption[] = [];

  for (const { candidate } of matched) {
    const spans = extractTabSectionSpans(candidate.bars);
    for (const span of spans) {
      const value = span.label.trim();
      const key = value.toLowerCase();
      if (!value || seen.has(key)) continue;
      seen.add(key);

      const startBarNumber = candidate.bars[span.startBarIdx]?.barNumber ?? span.startBarIdx + 1;
      const endBarNumber = candidate.bars[span.endBarIdx]?.barNumber ?? span.endBarIdx + 1;
      const barRangeText =
        endBarNumber > startBarNumber
          ? `Bars ${startBarNumber}–${endBarNumber}`
          : `Bar ${startBarNumber}`;

      sections.push({
        value,
        label: `${value} (${barRangeText})`,
        source: 'tab',
        startBarNumber,
        endBarNumber,
      });
    }
  }

  return sections;
}

/**
 * Resolves the live `{ bar, step }` tab cursor for the current audio playback time using O(log N) search.
 * Snaps to the active column's `stepInBar` when a bar has sparse columns so the cursor never disappears
 * between notes, and uses a tiny epsilon so click-to-seek round-trips land on the exact clicked column.
 * Returns null during intros before bar 0 starts or after the final bar completes.
 */
export function resolveSyncedTabCursor(
  currentTimeSec: number,
  timings: readonly SyncedBarTiming[],
  bars: readonly TabBar[],
  userOffsetSec = 0,
): TabPos | null {
  if (timings.length === 0 || bars.length === 0) return null;
  const t = currentTimeSec + userOffsetSec;
  const first = timings[0]!;
  const last = timings[timings.length - 1]!;
  if (t < first.start_sec - 1e-4 || t >= last.end_sec) return null;

  const matchIdx = Math.max(0, findPlayedBar(timings, t));
  const timing = timings[matchIdx]!;
  const bar = bars[timing.bar_index];
  if (!bar) return null;

  const stepsPerBar = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const barDuration = Math.max(1e-6, timing.end_sec - timing.start_sec);
  const frac = Math.max(0, Math.min(0.9999, (t - timing.start_sec) / barDuration + 1e-4));
  const rawStep = Math.floor(frac * stepsPerBar);

  // Snap to the active column in sparse bars (e.g. quarter notes at steps 0, 4, 8, 12 in a 16-step bar)
  let step = 0;
  if (bar.columns.length > 0) {
    let activeColStep = bar.columns[0]!.stepInBar;
    for (let i = 0; i < bar.columns.length; i += 1) {
      const colStep = bar.columns[i]!.stepInBar;
      if (colStep <= rawStep) {
        activeColStep = colStep;
      } else {
        break;
      }
    }
    step = activeColStep;
  }

  return { bar: bar.index, step };
}

/** Converts a clicked tab position `{ bar, step }` back into the real song timestamp in seconds. */
export function resolveSyncedTabPositionToSeconds(
  pos: TabPos,
  timings: readonly SyncedBarTiming[],
  bars: readonly TabBar[],
  userOffsetSec = 0,
  currentTimeSec = 0,
  duration = Infinity,
): number | null {
  const index = bars.findIndex(bar => bar.index === pos.bar);
  const target = index < 0 ? pos.bar : index;
  const bar = bars[target];
  const timing = timings[pickOccurrence(timings, target, currentTimeSec + userOffsetSec, bars)];
  if (!timing || !bar || timing.end_sec <= userOffsetSec ||
      timing.start_sec >= duration + userOffsetSec) return null;
  const steps = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const frac = Math.max(0, Math.min(0.999, pos.step / steps));
  const sec = timing.start_sec + frac * (timing.end_sec - timing.start_sec) - userOffsetSec;
  return sec < duration ? Math.max(0, sec) : null;
}

/**
 * Converts an active song loop `{ startTime, endTime }` (in seconds) into an inclusive
 * `{ startBar, startStep, endBar, endStep }` loop region over the synchronized tablature.
 * Returns null if the song loop does not overlap the tab's timeline span.
 */
export function resolveTrackLoopToTabLoop(
  trackLoop: TrackLoopRange | null,
  timings: readonly SyncedBarTiming[],
  bars: readonly TabBar[],
  userOffsetSec = 0,
): TabLoopRange | null {
  if (!trackLoop || timings.length === 0 || bars.length === 0) return null;

  const firstTiming = timings[0]!;
  const lastTiming = timings[timings.length - 1]!;
  const tabStartSec = firstTiming.start_sec - userOffsetSec;
  const tabEndSec = lastTiming.end_sec - userOffsetSec;

  if (trackLoop.endTime <= tabStartSec || trackLoop.startTime >= tabEndSec) {
    return null;
  }

  const clampedStartSec = Math.max(tabStartSec, trackLoop.startTime);
  const clampedEndSec = Math.min(tabEndSec, trackLoop.endTime);

  const firstBar = bars[firstTiming.bar_index] ?? bars[0]!;
  const lastBar = bars[lastTiming.bar_index] ?? bars[bars.length - 1]!;
  const fallbackStart: TabPos = {
    bar: firstBar.index,
    step: firstBar.columns[0]?.stepInBar ?? 0,
  };
  const fallbackEnd: TabPos = {
    bar: lastBar.index,
    step: lastBar.columns[lastBar.columns.length - 1]?.stepInBar ?? 0,
  };

  const startPos =
    resolveSyncedTabCursor(clampedStartSec, timings, bars, userOffsetSec) ?? fallbackStart;

  // Song loop `endTime` is exclusive: subtract a small boundary epsilon so a loop ending
  // cleanly on bar N's downbeat closes on bar N-1's final note rather than bleeding into bar N.
  const endProbeSec = Math.max(clampedStartSec, clampedEndSec - 0.001);
  const endPos =
    resolveSyncedTabCursor(endProbeSec, timings, bars, userOffsetSec) ?? fallbackEnd;

  return normalizeLoopRange(startPos, endPos);
}

/**
 * Converts a dragged tab loop `{ startBar, startStep, endBar, endStep }` (inclusive of the
 * ending column) back into a song `TrackLoopRange` `{ startTime, endTime }` in seconds.
 */
export function resolveTabLoopToTrackLoop(
  tabLoop: TabLoopRange,
  timings: readonly SyncedBarTiming[],
  bars: readonly TabBar[],
  songDurationSec: number,
  userOffsetSec = 0,
  currentTimeSec = 0,
): TrackLoopRange | null {
  if (timings.length === 0 || bars.length === 0 || songDurationSec <= 0) return null;

  const normalized = normalizeLoopRange(
    { bar: tabLoop.startBar, step: tabLoop.startStep },
    { bar: tabLoop.endBar, step: tabLoop.endStep },
  );

  const startIdx = bars.findIndex(bar => bar.index === normalized.startBar);
  const endIdx = bars.findIndex(bar => bar.index === normalized.endBar);
  const barIndex = startIdx < 0 ? normalized.startBar : startIdx;
  const endIndex = endIdx < 0 ? normalized.endBar : endIdx;
  const startBar = bars[barIndex];
  const endBar = bars[endIndex];
  const now = currentTimeSec + userOffsetSec;
  let from = pickOccurrence(timings, barIndex, now, bars);
  // An explicit ending selects its own pass even if the playhead is on the other one.
  if (endBar?.volta) {
    const ending = pickOccurrence(timings, endIndex, now, bars);
    for (let i = ending; i >= 0; i--) {
      if (timings[i]!.bar_index === barIndex) {
        from = i;
        break;
      }
    }
  }
  const startTiming = timings[from];
  const endTiming = timings.find((timing, i) => i >= from && timing.bar_index === endIndex);
  if (!startBar || !endBar || !startTiming || !endTiming) return null;
  const startFrac = normalized.startStep / Math.max(1, startBar.stepsPerBar || startBar.columns.length || 8);
  const startRaw = startTiming.start_sec + startFrac * (startTiming.end_sec - startTiming.start_sec) - userOffsetSec;

  const stepsPerBar = Math.max(1, endBar.stepsPerBar || endBar.columns.length || 8);
  let endFrac = 1;
  for (let i = 0; i < endBar.columns.length; i += 1) {
    const colStep = endBar.columns[i]!.stepInBar;
    if (colStep > normalized.endStep) {
      endFrac = Math.max(0, Math.min(1, colStep / stepsPerBar));
      break;
    }
  }

  const endBarDur = endTiming.end_sec - endTiming.start_sec;
  const endRaw = Math.max(0, endTiming.start_sec + endFrac * endBarDur - userOffsetSec);

  let startTime = Math.max(0, Math.min(songDurationSec, startRaw));
  let endTime = Math.max(0, Math.min(songDurationSec, endRaw));
  if (endTime <= startTime) return null;

  const minSpan = Math.min(MIN_TRACK_LOOP_SEC, songDurationSec);
  if (endTime - startTime < minSpan) {
    endTime = Math.min(songDurationSec, startTime + minSpan);
    if (endTime - startTime < minSpan) {
      startTime = Math.max(0, endTime - minSpan);
    }
  }

  return { startTime, endTime };
}

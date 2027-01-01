import { handSpanSummary, type HandSpanCalibration } from '../domain/handSpan';
import { visibleTabLibrary } from '../domain/studyTab';
import type { ResolvedWorkspaceMode } from '../domain/modes/types';
import { getVisibleExercisePresets, WIDGET_META_MAP } from '../domain/routineWidgets';
import { getEffectiveBpmAtBar, type TabBar, type TripletFeel } from '../domain/tabModel';
import { getDefaultTuningForInstrument, getTuningStringLabels, type GuitarTuningConfig } from '../domain/tuning';
import type { PracticeData } from '../domain/types';
import { loadTabLibrary } from '../state/tabLibraryDb';
import { resolveSavedSectionRange } from '../tracks/songMarkersMath';
import { extractTabSectionSpans, scoreSectionLabelMatch } from '../tracks/songSectionMath';
import { collectAvailableTabCandidates, type SyncedTabCandidate } from '../tracks/tabSyncMath';
import type { TrackLoopRange } from '../tracks/trackLoopMath';
import { getTrackDisplayMetadata } from '../tracks/trackMetadata';
import type { TrackJobRecord } from '../tracks/types';
import { fetchExtractedSongs } from '../tracks/useAvailableSongs';
import { assertArgumentKeys, boundedInteger, McpToolError as McpLibraryError, optionalInteger, optionalString } from './arguments';
import { exerciseUsesMcpTempo, getMcpExerciseSettingDefinitions } from './exerciseSettings';

export { McpToolError as McpLibraryError } from './arguments';

const SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 50;
const EXCERPT_LIMIT = 8;
const MAX_EXCERPT_LIMIT = 16;

interface TabSection {
  id: string;
  label: string;
  startBar: number;
  endBar: number;
}

interface StudioSong {
  job: TrackJobRecord;
  title: string;
  artist?: string;
  album?: string;
  sections: ReadonlyArray<TrackLoopRange & { id: string; label: string }>;
}

export interface McpLibrary {
  tabs: readonly SyncedTabCandidate[];
  songs: readonly StudioSong[];
  songsStatus: 'available' | 'unavailable' | 'not_requested';
}

export interface TabExcerptSelection {
  tabId: string;
  section?: string;
  startBar?: number;
  endBar?: number;
  offset?: number;
  limit?: number;
}

function describeTuning(tuning: GuitarTuningConfig) {
  return { ...tuning, stringLabels: getTuningStringLabels(tuning) };
}

export function getBuilderCatalog(
  mode: ResolvedWorkspaceMode,
  tuning: GuitarTuningConfig,
  handSpan?: HandSpanCalibration,
) {
  const presets = mode.profile.id === 'advanced' ? [] : getVisibleExercisePresets(mode).filter((preset) => preset.id !== 'song');
  const exercises = presets.map((preset) => {
    const defaults = preset.buildWidget();
    return {
      id: preset.id,
      label: preset.label,
      description: preset.subtitle,
      defaultDurationMin: preset.defaultDurationMin,
      ...(exerciseUsesMcpTempo(preset.id) ? { defaultBpm: WIDGET_META_MAP[defaults.type].defaultBpm } : {}),
      settings: getMcpExerciseSettingDefinitions(preset.id, tuning),
    };
  });
  const timer = WIDGET_META_MAP.timer;
  exercises.push({
    id: timer.type,
    label: timer.label,
    description: timer.description,
    defaultDurationMin: timer.defaultDurationMin,
    defaultBpm: timer.defaultBpm,
    settings: getMcpExerciseSettingDefinitions(timer.type, tuning),
  });
  return {
    instrument: mode.instrument.id,
    profile: mode.state.profile,
    fretCount: mode.effectiveFretCount,
    handSpan: handSpan ?? null,
    handSpanReach: handSpanSummary(handSpan, mode.effectiveFretCount),
    tuning: describeTuning(tuning),
    stringIndexOrder: '0 is the highest string',
    exercises,
  };
}

export async function loadMcpLibrary(
  data: Pick<PracticeData, 'tabSongs' | 'trackStudio' | 'workspaceMode'>,
  { includeSongs = true }: { includeSongs?: boolean } = {},
): Promise<McpLibrary> {
  const [allTabs, extracted] = await Promise.all([
    loadTabLibrary(),
    includeSongs ? fetchExtractedSongs(true, false).catch(() => null) : null,
  ]);
  // The practice store clears legacy tabs after migrating them. Use the migrated copy
  // during that transition so the same arrangement is not listed twice.
  const library = visibleTabLibrary(allTabs, data.workspaceMode?.profile ?? 'classic');
  const savedIds = new Set(library.tabs.map((tab) => tab.id));
  const legacy = data.tabSongs.map((song) => ({
    ...song,
    tracks: song.tracks.filter((track) => !savedIds.has(`migrated-${song.id}-${track.id}`)),
  }));
  const tabs = collectAvailableTabCandidates(legacy, library.tabs);
  const songs = (extracted?.jobs ?? []).map((job): StudioSong => {
    const { title, artist, album } = getTrackDisplayMetadata(job);
    const map = data.trackStudio.songPracticeByJobId[job.id];
    const sections = [];
    if (map && job.duration_seconds) {
      for (const section of map.sections) {
        const range = resolveSavedSectionRange(map.markers, section, job.duration_seconds);
        if (range) sections.push({ id: `song-section:${section.id}`, label: section.name, ...range });
      }
    }
    return { job, title, artist: artist ?? undefined, album: album ?? undefined, sections };
  });
  const songsStatus = !includeSongs ? 'not_requested' : extracted?.apiBaseUrl ? 'available' : 'unavailable';
  return { tabs, songs, songsStatus };
}

function tabSections(tab: SyncedTabCandidate): TabSection[] {
  return extractTabSectionSpans(tab.bars).map(({ label, startBarIdx, endBarIdx }) => ({
    id: `tab-section:${startBarIdx + 1}:${label}`,
    label,
    startBar: startBarIdx + 1,
    endBar: endBarIdx + 1,
  }));
}

function normalizeText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function rankMatch(query: string, title: string, artist: string | undefined): number {
  if (!query) return 1;
  const titleKey = normalizeText(title);
  const artistKey = normalizeText(artist ?? '');
  if (query === titleKey || query === artistKey) return 3;
  if (titleKey.includes(query) || artistKey.includes(query)) return 2;
  const combined = `${titleKey} ${artistKey}`;
  return query.split(' ').every((token) => combined.includes(token)) ? 1 : 0;
}

export function describeTab(tab: SyncedTabCandidate) {
  return {
    kind: 'tab' as const,
    tabId: tab.key,
    source: tab.source,
    sourceTabId: tab.songId,
    trackId: tab.trackId,
    title: tab.title,
    artist: tab.artist,
    trackName: tab.trackName,
    role: tab.role,
    sourceFileName: tab.sourceFileName?.split(/[\\/]/).at(-1),
    updatedAt: tab.updatedAt,
    capo: tab.capo ?? 0,
    instrument: tab.instrument ?? (tab.role === 'bass' ? 'bass' : 'guitar'),
    barCount: tab.bars.length,
    hasNotation: true,
    hasAudio: false,
    playback: 'synthesized' as const,
  };
}

function describeSong(song: StudioSong) {
  return {
    kind: 'song' as const,
    songId: song.job.id,
    title: song.title,
    artist: song.artist,
    album: song.album,
    trackNames: song.job.stems.map((stem) => stem.label),
    durationSeconds: song.job.duration_seconds,
    bpm: song.job.median_bpm,
    hasNotation: false,
    hasAudio: song.job.stems.length > 0,
    sections: song.sections,
  };
}

export function searchLibrary(
  library: McpLibrary,
  args: Record<string, unknown>,
) {
  assertArgumentKeys(args, ['query', 'offset', 'limit']);
  const query = optionalString(args.query, 'query') ?? '';
  const offset = optionalInteger(args.offset, 'offset') ?? 0;
  const limit = optionalInteger(args.limit, 'limit') ?? SEARCH_LIMIT;
  boundedInteger(offset, 'offset', 0);
  boundedInteger(limit, 'limit', 1, MAX_SEARCH_LIMIT);
  const normalized = normalizeText(query);
  const matches = [
    ...library.tabs.map((tab) => ({ kind: 'tab' as const, tab, title: tab.title, artist: tab.artist })),
    ...library.songs.map((song) => ({ kind: 'song' as const, song, title: song.title, artist: song.artist })),
  ].map((entry) => ({ ...entry, rank: rankMatch(normalized, entry.title, entry.artist) }))
    .filter((entry) => entry.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.title.localeCompare(b.title));
  return {
    matches: matches.slice(offset, offset + limit).map((entry) => entry.kind === 'tab'
      ? { ...describeTab(entry.tab), sections: tabSections(entry.tab) }
      : describeSong(entry.song)),
    total: matches.length,
    nextOffset: offset + limit < matches.length ? offset + limit : null,
    songsStatus: library.songsStatus,
  };
}

function resolveSection<T extends { id: string; label: string }>(
  sections: readonly T[],
  section: string | undefined,
  type: 'tab' | 'song',
): T | undefined {
  if (section === undefined) return undefined;
  const query = section.trim();
  const byId = sections.find(({ id }) => id === query);
  if (byId) return byId;
  const normalizedQuery = normalizeText(query);
  const ranked = sections.map((choice) => ({
    choice,
    score: normalizedQuery.length > 0 && normalizeText(choice.label) === normalizedQuery
      ? 100
      : scoreSectionLabelMatch(choice.label, query),
  })).filter(({ score }) => score >= 70).sort((a, b) => b.score - a.score);
  const best = query && !query.startsWith(`${type}-section:`) ? ranked[0] : undefined;
  if (!best) throw new McpLibraryError('That section is unavailable. Choose a section from the list.', { choices: sections });
  const tied = ranked.filter(({ score }) => score === best.score);
  if (tied.length > 1) {
    throw new McpLibraryError('That section name matches multiple passages. Use a section ID.', {
      choices: tied.map(({ choice }) => choice),
    });
  }
  return best.choice;
}

export function resolveTabExcerpt(library: McpLibrary, selection: TabExcerptSelection) {
  const candidate = library.tabs.find((tab) => tab.key === selection.tabId);
  if (!candidate) {
    const audio = library.songs.find(({ job }) => job.id === selection.tabId);
    if (audio) {
      throw new McpLibraryError('This Songs Studio entry is audio-only. Choose a saved tab to read notation.', describeSong(audio));
    }
    const sameDocument = library.tabs.filter(({ key }) =>
      selection.tabId === key || selection.tabId.startsWith(`${key}:`) ||
      key.startsWith(`${selection.tabId.split(':').slice(0, 2).join(':')}:`),
    );
    const choices = sameDocument.length > 0 ? sameDocument : library.tabs;
    throw new McpLibraryError('The tab ID is unavailable. Choose a current tab ID or search the library again.', {
      tabId: selection.tabId,
      choices: choices.slice(0, SEARCH_LIMIT).map(describeTab),
    });
  }
  const section = resolveSection(tabSections(candidate), selection.section, 'tab');
  const from = section?.startBar ?? 1;
  const to = section?.endBar ?? candidate.bars.length;
  const startBar = boundedInteger(selection.startBar ?? from, 'startBar', from, to);
  const endBar = boundedInteger(selection.endBar ?? to, 'endBar', startBar, to);
  const instrument = candidate.instrument ?? (candidate.role === 'bass' ? 'bass' : 'guitar');
  return {
    candidate,
    bars: candidate.bars.slice(startBar - 1, endBar),
    startBar,
    endBar,
    section: section?.label,
    bpm: getEffectiveBpmAtBar(candidate.bars, candidate.bpm, startBar - 1),
    tuning: candidate.tuning ?? getDefaultTuningForInstrument(instrument),
  };
}

export function readTabExcerpt(library: McpLibrary, args: Record<string, unknown>) {
  assertArgumentKeys(args, ['tabId', 'section', 'startBar', 'endBar', 'offset', 'limit']);
  const tabId = optionalString(args.tabId, 'tabId')?.trim();
  if (!tabId) throw new McpLibraryError('tabId is required. Use the ID from search_library.');
  const selection: TabExcerptSelection = {
    tabId,
    section: optionalString(args.section, 'section'),
    startBar: optionalInteger(args.startBar, 'startBar'),
    endBar: optionalInteger(args.endBar, 'endBar'),
    offset: optionalInteger(args.offset, 'offset'),
    limit: optionalInteger(args.limit, 'limit'),
  };
  const excerpt = resolveTabExcerpt(library, selection);
  const offset = boundedInteger(selection.offset ?? 0, 'offset', 0, excerpt.bars.length - 1);
  const limit = boundedInteger(selection.limit ?? EXCERPT_LIMIT, 'limit', 1, MAX_EXCERPT_LIMIT);
  const chunk = excerpt.bars.slice(offset, offset + limit);
  const firstBar = excerpt.startBar + offset;
  const tuning = describeTuning(excerpt.tuning);
  let bpm = getEffectiveBpmAtBar(excerpt.candidate.bars, excerpt.candidate.bpm, firstBar - 1);
  const preceding = excerpt.candidate.bars.slice(0, firstBar - 1).reverse();
  let tripletFeel: TripletFeel = preceding.find((bar) => bar.tripletFeel !== undefined)?.tripletFeel ?? 'none';
  let keySignature = preceding.find((bar) => bar.keySignature !== undefined)?.keySignature;
  return {
    ...describeTab(excerpt.candidate),
    section: excerpt.section,
    startBar: excerpt.startBar,
    endBar: excerpt.endBar,
    tuning,
    stringIndexOrder: '0 is the highest string',
    bars: chunk.map((bar: TabBar, index) => {
      if (bar.bpm && Number.isFinite(bar.bpm) && bar.bpm > 0) bpm = bar.bpm;
      tripletFeel = bar.tripletFeel ?? tripletFeel;
      keySignature = bar.keySignature ?? keySignature;
      return {
        ...bar,
        position: firstBar + index,
        meter: { numerator: bar.beats ?? 4, denominator: bar.beatType ?? 4 },
        effectiveBpm: bpm,
        effectiveTripletFeel: tripletFeel,
        effectiveKeySignature: keySignature,
      };
    }),
    nextOffset: offset + chunk.length < excerpt.bars.length ? offset + chunk.length : null,
  };
}

export function resolveStudioSong(library: McpLibrary, songId: string, section?: string) {
  const song = library.songs.find(({ job }) => job.id === songId);
  if (!song || song.job.stems.length === 0) {
    if (library.songsStatus !== 'available') {
      throw new McpLibraryError('Songs Studio is unavailable. Open Songs Studio and retry.', { songId });
    }
    throw new McpLibraryError('The Songs Studio ID is unavailable or has no playable audio. Choose a current ID or search the library again.', {
      songId,
      choices: library.songs.filter(({ job }) => job.stems.length > 0).slice(0, SEARCH_LIMIT).map(describeSong),
    });
  }
  const selected = resolveSection(song.sections, section, 'song');
  return {
    job: song.job,
    title: song.title,
    artist: song.artist,
    section: selected?.label,
    sectionRange: selected && { startTime: selected.startTime, endTime: selected.endTime },
  };
}

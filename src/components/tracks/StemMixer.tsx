import { useI18n } from '../../i18n/useI18n';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { blocksAppShortcut } from '../../utils/keyboardShortcuts';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { normalizeTabScoreView, type TabScoreView } from '../../domain/tabScoreView';
import {
  type FixedMetronome,
  clampRecorderSplitRatio,
  clampSongPitchSemitones,
  clampSongPlaybackRate,
  clampSyncedTabZoom,
  DEFAULT_RECORDER_SPLIT_RATIO,
  DEFAULT_SONG_PLAYBACK_RATE,
  formatSemitoneShift,
  MAX_RECORDER_SPLIT_RATIO,
  MAX_SONG_PLAYBACK_RATE,
  MIN_RECORDER_SPLIT_RATIO,
  MIN_SONG_PLAYBACK_RATE,
} from '../../domain/trackStudioPrefs';
import { revealDesktopDataDir } from '../../state/desktopStorage';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { formatRigButtonLabel } from '../../domain/rigSearch';
import { useNavigationGuard } from '../../state/navigationGuard';
import type { TrackMixPresetPatch } from '../../state/practiceContext';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import {
  buildSeparationToken,
  computeMasterWaveformPeaks,
  formatTrackTime,
} from '../../tracks/audioWaveforms';
import { BeatGridEditor } from './BeatGridEditor';
import { buildEffectiveBeats, buildFixedBeats, findNearestDownbeatTime } from '../../tracks/beatMapMath';
import {
  collectAvailableTabCandidates,
  findBestMatchingTabCandidate,
} from '../../tracks/tabSyncMath';
import {
  correctBarTimings,
  describePlayedBars,
  estimateTempoTimings,
  type TabTimingPin,
} from '../../tracks/tabTimeline';
import {
  addSongMarkerAtTime,
  type SongPracticeMap,
  deleteSongMarker,
  deleteSongSection,
  EMPTY_SONG_PRACTICE_MAP,
  MAX_MARKERS_PER_SONG,
  extendLoopStartOneBarEarlier,
  formatSavedSectionDisplay,
  moveSongMarker,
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
  type SongMarkerColor,
} from '../../tracks/songMarkersMath';
import {
  estimateBarTimingsFromBeatMap,
  estimateSongSectionFallback,
  extractSongChaptersFromTab,
  resolveSectionFromSyncedTab,
  resolveSelectedChapterRanges,
  toggleChapterSelection,
  type ResolvedChapterSelection,
  type ResolvedSongSection,
} from '../../tracks/songSectionMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import {
  clampTimelineZoom,
  computeSectionZoomTarget,
  computeViewportWindow,
  computeZoomedScrollLeft,
  stepTimelineZoom,
  type TimelineViewportWindow,
} from '../../tracks/timelineViewportMath';
import {
  normalizeTrackLoopRange,
  resolveTrackSeekWithLoop,
  type TrackLoopRange,
} from '../../tracks/trackLoopMath';
import { getStemVisualMeta } from '../../tracks/mobileMixPresets';
import { isStemActiveForGuitarMode } from '../../tracks/guitarMix';
import { downloadAllStemsUrl } from '../../tracks/tracksApi';
import { formatSeparationPipelineBadge } from '../../tracks/separationModes';
import type {
  BeatMap,
  GuitarMixMode,
  SeparationMode,
  SmartMetronomeSettings,
  StemMetadata,
  TrackJobRecord,
} from '../../tracks/types';
import { CrossoverHintBanner } from './CrossoverHintBanner';
import { useMultiTrackAudio } from '../../tracks/useMultiTrackAudio';
import { usePlayAlongRecorder } from '../../tracks/usePlayAlongRecorder';
import { useSongAutoBalance } from '../../tracks/useSongAutoBalance';
import { useSyncedTabAlignment } from '../../tracks/useSyncedTabAlignment';
import { useTrackBeatMap } from '../../tracks/useTrackBeatMap';
import { useIsPhone } from '../../hooks/useIsPhone';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import {
  advanceSpeedRampOnPass,
  createInitialSpeedRampState,
  SONG_SPEED_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { showAppToast } from '../ui/AppToast';
import { MetronomeIcon } from '../metronome/MetronomeControls';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { PercentLevelInput } from './PercentLevelInput';
import { SmartMetronomeBar } from './SmartMetronomeBar';
import { SongPitchControl } from './SongPitchControl';
import type { RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { SongMarkersPanel } from './SongMarkersPanel';
import { DeleteStemDialog } from './DeleteStemDialog';
import { StemTrackRow } from './StemTrackRow';
import {
  SyncedTabMarkerList,
  SyncedTabPracticeControls,
} from './SyncedTabPracticeControls';
import { usePracticeNavigation } from './usePracticeNavigation';
import { SyncedTabPreview } from './SyncedTabPreview';
import { TrackArtwork } from './TrackArtwork';
import { SongLoopBar, TrackLoopTimeline } from './TrackLoopTimeline';
import { RecorderElapsedText, VideoRecorderPanel } from './VideoRecorderPanel';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { Suspense } from 'react';
import styles from '../../pages/TrackExtractionPage.module.css';

const TakeAnalysisPanel = lazyWithRetry(
  () => import('./TakeAnalysisPanel').then((mod) => ({ default: mod.TakeAnalysisPanel })),
  'take-analysis',
);

interface StemMixerProps {
  readonly apiBaseUrl: string;
  readonly job: TrackJobRecord;
  readonly initialPlaybackRate?: number;
  readonly initialSectionQuery?: string;
  readonly initialSectionRange?: TrackLoopRange;
  readonly initialAutoLoop?: boolean;
  readonly initialAutoCountIn?: boolean;
  readonly activeRigName?: string | null;
  readonly onOpenRigPicker?: () => void;
  readonly onBackToLibrary?: () => void;
  readonly onEditMetadata?: (job: TrackJobRecord) => void;
  readonly onDeleteStem?: (jobId: string, stemId: string) => Promise<void>;
  readonly onReseparateTrack?: (job: TrackJobRecord) => void;
  readonly onQuickUpgradeToUltra?: (job: TrackJobRecord) => void;
  readonly supportsSixStemRoformer?: boolean;
  readonly quickUpgradeMode?: SeparationMode;
  readonly onContextMenuTrack?: (job: TrackJobRecord, x: number, y: number) => void;
  readonly onBeatMapDetected?: (jobId: string, beatMap: BeatMap) => void;
  readonly workoutContext?: WorkoutContext;
  readonly headingLevel?: 'h1' | 'h2';
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}

const FULL_VIEW_WINDOW: TimelineViewportWindow = { startRatio: 0, endRatio: 1, spanRatio: 1 };
const VIEWPORT_SYNC_EPSILON = 0.0005;
const EMPTY_LOOP_SEGMENTS: readonly TrackLoopRange[] = [];
const DEFAULT_STEM_MIX_STATE = { volume: 1, isMuted: false, isSolo: false } as const;
const QUICK_LOOP_SPAN_SEC = 8;
const MIX_PRESET_SAVE_DEBOUNCE_MS = 220;

const STEM_MIXER_RECORDING_GUARD_OWNER = 'stem-mixer-recording';

function pipelineBadge(mode: TrackJobRecord['mode']): string {
  return formatSeparationPipelineBadge(mode);
}

export function StemMixer({
  apiBaseUrl,
  job,
  initialPlaybackRate,
  initialSectionQuery,
  initialSectionRange,
  initialAutoLoop,
  initialAutoCountIn,
  activeRigName,
  onOpenRigPicker,
  onBackToLibrary,
  onEditMetadata,
  onDeleteStem,
  onReseparateTrack,
  onQuickUpgradeToUltra,
  supportsSixStemRoformer = true,
  quickUpgradeMode = 'stem_fission',
  onContextMenuTrack,
  onBeatMapDetected,
  workoutContext,
  headingLevel = 'h1',
  onPlayingChange,
  onRegisterTransport,
}: StemMixerProps) {
  const { t } = useI18n();
  const { setGuard, guardAction } = useNavigationGuard();
  const isPhone = useIsPhone();
  const [pendingStemId, setPendingStemId] = useState<string | null>(null);
  const pendingStem = useMemo(
    () => (pendingStemId ? job.stems.find((s) => s.id === pendingStemId) ?? null : null),
    [job.stems, pendingStemId],
  );
  const canDeleteStems = Boolean(onDeleteStem && job.stems.length > 1);
  if (pendingStemId !== null && (!canDeleteStems || !pendingStem)) {
    setPendingStemId(null);
  }
  const pendingStemLabel = useMemo(() => {
    if (!pendingStem) return '';
    const visualMeta = getStemVisualMeta(pendingStem);
    return visualMeta.fullNameKey ? t(visualMeta.fullNameKey) : pendingStem.label;
  }, [pendingStem, t]);
  const handleRequestDeleteStem = useCallback(
    (target: { stem: StemMetadata; label: string }) => {
      setPendingStemId(target.stem.id);
    },
    [],
  );
  const stemListRef = useRef<HTMLUListElement>(null);
  const [crossoverHintDismissed, setCrossoverHintDismissed] = useState(false);
  const {
    data: practiceData,
    setMetronomeSound,
    updateTrackStudioPrefs,
    saveTrackMixPreset,
    saveSongPracticeMap,
  } = usePractice();
  const workspaceMode = useWorkspaceMode();
  const trackPrefs = practiceData.trackStudio;
  const rawMixPreset = trackPrefs.trackMixByJobId[job.id];
  const songPracticeMap = trackPrefs.songPracticeByJobId[job.id] ?? EMPTY_SONG_PRACTICE_MAP;
  const numberedMarkers = useMemo(
    () => numberSongMarkers(songPracticeMap.markers),
    [songPracticeMap.markers],
  );
  const savedMixPreset = useMemo(() => {
    const base = trackPrefs.trackMixByJobId[job.id];
    if (initialPlaybackRate === undefined) return base;
    return {
      ...base,
      masterVolume: base?.masterVolume ?? 1.0,
      stemVolumes: base?.stemVolumes ?? {},
      playbackRate: clampSongPlaybackRate(initialPlaybackRate),
    };
  }, [initialPlaybackRate, job.id, trackPrefs.trackMixByJobId]);

  const metronomeSettings = useMemo<SmartMetronomeSettings>(
    () => ({
      enabled: rawMixPreset?.smartMetronomeEnabled ?? trackPrefs.smartMetronomeEnabled,
      volume: trackPrefs.smartMetronomeVolume,
      soundType: practiceData.metronomeSound,
      accentSound: practiceData.metronomeAccentSound,
      subdivision: rawMixPreset?.smartMetronomeSubdivision ?? trackPrefs.smartMetronomeSubdivision,
      accentDownbeat:
        rawMixPreset?.smartMetronomeAccentDownbeat ?? trackPrefs.smartMetronomeAccentDownbeat,
    }),
    [
      practiceData.metronomeSound,
      practiceData.metronomeAccentSound,
      rawMixPreset?.smartMetronomeAccentDownbeat,
      rawMixPreset?.smartMetronomeEnabled,
      rawMixPreset?.smartMetronomeSubdivision,
      trackPrefs.smartMetronomeAccentDownbeat,
      trackPrefs.smartMetronomeEnabled,
      trackPrefs.smartMetronomeSubdivision,
      trackPrefs.smartMetronomeVolume,
    ],
  );
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopRange, setLoopRange] = useState<TrackLoopRange | null>(null);
  const [draftLoop, setDraftLoop] = useState<TrackLoopRange | null>(null);
  const speedRampConfig = rawMixPreset?.songSpeedRamp ?? trackPrefs.songSpeedRamp;
  const [speedRampState, setSpeedRampState] = useState<SpeedRampState>(() =>
    createInitialSpeedRampState(
      rawMixPreset?.songSpeedRamp ?? trackPrefs.songSpeedRamp,
      SONG_SPEED_RAMP_BOUNDS,
    ),
  );
  const speedRampConfigRef = useRef(speedRampConfig);
  const speedRampStateRef = useRef(speedRampState);
  useEffect(() => {
    speedRampConfigRef.current = speedRampConfig;
  }, [speedRampConfig]);
  const prevLoopPassRef = useRef(1);
  const [chapterSelectState, setChapterSelectState] = useState<{
    readonly contextKey: string;
    readonly ids: readonly string[];
    readonly anchorId: string | null;
    readonly selection?: ResolvedChapterSelection;
  }>({ contextKey: '', ids: [], anchorId: null });
  const [markerSelectionState, setMarkerSelectionState] = useState<{
    readonly jobId: string;
    readonly fromMarkerId: string | null;
    readonly toMarkerId: string | null;
    readonly sectionIds: readonly string[];
  }>({ jobId: '', fromMarkerId: null, toMarkerId: null, sectionIds: [] });
  const markerSelection = useMemo(
    () =>
      markerSelectionState.jobId === job.id
        ? markerSelectionState
        : { jobId: job.id, fromMarkerId: null, toMarkerId: null, sectionIds: [] },
    [job.id, markerSelectionState],
  );
  const lastDisjointJumpAtRef = useRef(0);
  const lastPointARef = useRef<{ jobId: string; time: number } | null>(null);
  const masterVolumeId = useId();
  const speedSliderId = useId();
  const { library: tabLibrary } = useTabLibrary();

  const snapToBars = trackPrefs.snapToBars;
  const countInBars = (rawMixPreset?.countInEnabled ?? trackPrefs.countInEnabled) ? 1 : 0;
  const showMarkerMilliseconds = !isPhone;
  const [isRecorderOpen, setIsRecorderOpen] = useState(false);
  const [resolvedSection, setResolvedSection] = useState<ResolvedSongSection | null>(null);
  const sectionAppliedSourceRef = useRef<'none' | 'fallback' | 'tab' | 'manual'>('none');
  const sectionZoomKeyRef = useRef<string | null>(null);
  const lastNonZeroMasterVolRef = useRef(savedMixPreset?.masterVolume || 1.0);
  const [autoBalanceEnabled, setAutoBalanceEnabled] = useState(
    () => savedMixPreset?.autoBalance === true,
  );

  // Resizable right-panel video split state (default 70% song / 30% video)
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const dragSplitRatioRef = useRef<number>(trackPrefs.recorderSplitRatio);
  const splitterRafRef = useRef<number | null>(null);
  const effectiveVideoSplitRatio = trackPrefs.recorderSplitRatio;

  // Full-song zoom & horizontal scroll viewport state (shared across Master Timeline & all Stems)
  const [zoom, setZoom] = useState(1);
  const followPlayhead = trackPrefs.followPlayhead;
  const [viewWindow, setViewWindow] = useState<TimelineViewportWindow>(FULL_VIEW_WINDOW);
  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollLeftRef = useRef<number | null>(null);
  const viewportSyncRafRef = useRef<number | null>(null);

  const handleBeatMapReady = useCallback(
    (beatMap: BeatMap) => onBeatMapDetected?.(job.id, beatMap),
    [job.id, onBeatMapDetected],
  );

  const beatState = useTrackBeatMap(apiBaseUrl, job.id, job.beat_map_status, handleBeatMapReady);

  const displayMeta = getTrackDisplayMetadata(job);
  const tabCandidates = useMemo(
    () => collectAvailableTabCandidates(practiceData.tabSongs, tabLibrary.tabs),
    [practiceData.tabSongs, tabLibrary.tabs],
  );
  const autoTabMatch = useMemo(
    () =>
      findBestMatchingTabCandidate(
        `${displayMeta.title} ${job.original_filename}`,
        displayMeta.artist ?? '',
        tabCandidates,
        0.62,
        initialSectionQuery,
        workspaceMode.instrument.id,
      ),
    [
      displayMeta.title,
      displayMeta.artist,
      job.original_filename,
      tabCandidates,
      initialSectionQuery,
      workspaceMode.instrument.id,
    ],
  );
  const savedTabKey = trackPrefs.syncedTabKeyByJobId[job.id];
  const selectedTabKey =
    (savedTabKey && tabCandidates.some((c) => c.key === savedTabKey) ? savedTabKey : null) ??
    autoTabMatch?.candidate.key ??
    '';
  const selectedTab = useMemo(
    () => tabCandidates.find((c) => c.key === selectedTabKey) ?? null,
    [tabCandidates, selectedTabKey],
  );
  const isSyncedTabOpen =
    trackPrefs.syncedTabsOpen !== undefined ? trackPrefs.syncedTabsOpen : Boolean(autoTabMatch);
  const savedTabOffsetSec = trackPrefs.syncedTabOffsetByJobId[job.id] ?? 0;

  const chapterContextKey = `${job.id}:${selectedTabKey}`;
  const selectedChapterIds = useMemo(
    () => (chapterSelectState.contextKey === chapterContextKey ? chapterSelectState.ids : []),
    [chapterSelectState, chapterContextKey],
  );
  const chapterAnchorId =
    chapterSelectState.contextKey === chapterContextKey ? chapterSelectState.anchorId : null;

  const clearChapterSelection = useCallback(() => {
    setChapterSelectState({ contextKey: '', ids: [], anchorId: null });
  }, []);

  const beatGridSignature = useMemo(() => {
    const bm = beatState.beatMap;
    if (!bm) return 'none';
    const ov = bm.overrides;
    return `${bm.revision ?? 0}:${bm.beats.length}:${ov.tempo_multiplier}:${ov.downbeat_shift}:${ov.offset_ms}`;
  }, [beatState.beatMap]);

  const tabAlignment = useSyncedTabAlignment({
    apiBaseUrl,
    jobId: job.id,
    selectedTab,
    beatGridSignature,
  });

  // The overview follows the latest alignment. A loop already chosen by the player
  // keeps its original audio segments until the selection changes.
  const durationHint =
    tabAlignment.activeSync?.audio_duration_sec ??
    beatState.beatMap?.duration_seconds ??
    job.duration_seconds ??
    0;

  const pinKey = JSON.stringify([job.id, selectedTabKey]);
  const timingPins = trackPrefs.syncedTabPins[pinKey];
  const saveTimingPins = useCallback((pins: readonly TabTimingPin[], settingStart: boolean) => {
    updateTrackStudioPrefs({
      syncedTabPins: { ...trackPrefs.syncedTabPins, [pinKey]: pins },
      // A new pin captures an absolute playhead time, including any fine adjustment.
      ...(settingStart && {
        syncedTabOffsetByJobId: { ...trackPrefs.syncedTabOffsetByJobId, [job.id]: 0 },
      }),
    });
  }, [job.id, pinKey, trackPrefs.syncedTabPins, trackPrefs.syncedTabOffsetByJobId, updateTrackStudioPrefs]);

  const matchedTimings = tabAlignment.activeSync?.bars;
  const playedBars = useMemo(() => {
    if (!selectedTab) return [];
    const { bars, bpm } = selectedTab;
    const timings = matchedTimings?.length
      ? matchedTimings
      : beatState.effectiveBeats.length >= 4 && durationHint > 0
        ? estimateBarTimingsFromBeatMap(bars, beatState.effectiveBeats, durationHint)
        : estimateTempoTimings(bars, bpm);
    return describePlayedBars(bars, timings);
  }, [selectedTab, matchedTimings, beatState.effectiveBeats, durationHint]);
  const correctedBars = useMemo(
    () => correctBarTimings(playedBars, timingPins ?? [], durationHint),
    [playedBars, timingPins, durationHint],
  );
  const songChapters = useMemo(() => {
    if (!selectedTab || durationHint <= 0) return [];
    return extractSongChaptersFromTab(
      selectedTab.bars, correctedBars, durationHint,
      matchedTimings?.length ? 'synced-tab' : 'beat-map-estimate', savedTabOffsetSec,
    );
  }, [selectedTab, durationHint, correctedBars, matchedTimings, savedTabOffsetSec]);

  const chapterSelection = useMemo(
    () => chapterSelectState.contextKey === chapterContextKey && chapterSelectState.selection
      ? chapterSelectState.selection
      : resolveSelectedChapterRanges([], [], 0),
    [chapterSelectState, chapterContextKey],
  );

  const chapterDrivenLoopRange =
    selectedChapterIds.length > 0
      ? chapterSelection.isDisjoint
        ? chapterSelection.boundingRange
        : (chapterSelection.segments[0] ?? null)
      : null;

  const markerDrivenLoopRange = useMemo(() => {
    const boundDuration =
      durationHint > 0
        ? durationHint
        : Math.max(0, ...songPracticeMap.markers.map((m) => m.time));
    if (boundDuration <= 0) return null;
    if (markerSelection.sectionIds.length > 1) {
      return resolveChainedSectionsRange(
        songPracticeMap.markers,
        songPracticeMap.sections,
        markerSelection.sectionIds,
        boundDuration,
      );
    }
    if (markerSelection.sectionIds.length === 1) {
      const sec = songPracticeMap.sections.find((s) => s.id === markerSelection.sectionIds[0]);
      if (sec) {
        return resolveSavedSectionRange(songPracticeMap.markers, sec, boundDuration);
      }
    }
    return resolveMarkerPairRange(
      songPracticeMap.markers,
      markerSelection.fromMarkerId,
      markerSelection.toMarkerId,
      boundDuration,
    );
  }, [
    durationHint,
    markerSelection.fromMarkerId,
    markerSelection.sectionIds,
    markerSelection.toMarkerId,
    songPracticeMap.markers,
    songPracticeMap.sections,
  ]);

  const activeSavedSectionSummary = useMemo(() => {
    if (markerSelection.sectionIds.length > 0) {
      const names = markerSelection.sectionIds
        .map((id) => songPracticeMap.sections.find((s) => s.id === id))
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
        .map((s) => {
          const { title, markerSpan } = formatSavedSectionDisplay(numberedMarkers, s);
          return markerSpan ? `${title} (${markerSpan})` : title;
        });
      if (names.length > 0) return names.join(' + ');
    }
    if (markerSelection.fromMarkerId && markerSelection.toMarkerId) {
      const fromM = numberedMarkers.find((m) => m.id === markerSelection.fromMarkerId);
      const toM = numberedMarkers.find((m) => m.id === markerSelection.toMarkerId);
      if (fromM && toM) {
        const lo = Math.min(fromM.number, toM.number);
        const hi = Math.max(fromM.number, toM.number);
        return t('songs.markersRangeSummary', { from: lo, to: hi });
      }
    }
    return '';
  }, [
    markerSelection.fromMarkerId,
    markerSelection.sectionIds,
    markerSelection.toMarkerId,
    numberedMarkers,
    songPracticeMap.sections,
    t,
  ]);

  const hasTempMarkerAdjustment = Boolean(markerDrivenLoopRange && loopRange);
  const effectiveLoopRange = loopRange ?? chapterDrivenLoopRange ?? markerDrivenLoopRange;
  const activeLoopRange = loopEnabled ? effectiveLoopRange : null;

  const [gridSession, setGridSession] = useState<{ start: number; rate: number } | null>(null);
  const [audition, setAudition] = useState<{
    map: BeatMap; loop: TrackLoopRange | null; stem: string; click: boolean;
  } | null>(null);
  // Fixed is a playback choice. The editor and synced tab alignment keep the saved beat map.
  const songDuration = beatState.beatMap?.duration_seconds || job.duration_seconds || durationHint;
  const savedFixed = trackPrefs.fixedMetronomeByJobId[job.id];
  const fixed = savedFixed && savedFixed.firstDownbeat < songDuration ? savedFixed : undefined;
  const fixedBpm = fixed?.enabled ? fixed.bpm : undefined;
  const { firstDownbeat, beatsPerBar, beatUnit } = fixed ?? {};
  const playbackBeats = useMemo(() => {
    if (!fixedBpm || firstDownbeat == null || !beatsPerBar || !beatUnit) return beatState.effectiveBeats;
    return buildFixedBeats({ bpm: fixedBpm, firstDownbeat, beatsPerBar, beatUnit }, songDuration);
  }, [fixedBpm, firstDownbeat, beatsPerBar, beatUnit, songDuration, beatState.effectiveBeats]);
  const updateFixed = useCallback((next: FixedMetronome) => {
    updateTrackStudioPrefs({
      fixedMetronomeByJobId: { ...trackPrefs.fixedMetronomeByJobId, [job.id]: next },
    });
  }, [job.id, trackPrefs.fixedMetronomeByJobId, updateTrackStudioPrefs]);

  const auditionMap = audition?.map;
  const listeningGrid = useMemo(() => auditionMap ? buildEffectiveBeats(auditionMap)
    : playbackBeats, [auditionMap, playbackBeats]);
  const listeningSettings = useMemo<SmartMetronomeSettings>(() => audition
    ? { ...metronomeSettings, enabled: audition.click, subdivision: 1, accentDownbeat: true }
    : metronomeSettings, [audition, metronomeSettings]);
  const separationToken = buildSeparationToken(job);
  const audio = useMultiTrackAudio(
    apiBaseUrl,
    job.id,
    job.stems,
    listeningGrid,
    listeningSettings,
    gridSession ? audition?.loop ?? null : activeLoopRange,
    gridSession ? 0 : countInBars,
    beatState.beatMap?.median_bpm ?? job.median_bpm,
    beatState.beatMap?.dominant_beats_per_bar ?? job.dominant_beats_per_bar,
    savedMixPreset,
    separationToken,
    audition?.stem,
  );

  const {
    seek: seekAudio,
    stop: stopAudio,
    play: playAudio,
    togglePlay: togglePlayAudio,
    setMasterVolume: setAudioMasterVolume,
    setPlaybackRate: setAudioPlaybackRate,
    setPitchSemitones: setAudioPitchSemitones,
    setVolume: setAudioStemVolume,
    toggleMute: toggleStemMute,
    toggleSolo: toggleStemSolo,
    resetStem: resetAudioStem,
    resetMix: resetAudioMix,
    setGuitarMode: setAudioGuitarMode,
    getCurrentTime: getAudioCurrentTime,
    subscribeTime: subscribeAudioTime,
    ensureAudioOutputBus,
  } = audio;

  const effectiveTimelineDuration = audio.duration > 0 ? audio.duration : durationHint;

  const onPlayingChangeRef = useRef(onPlayingChange);
  const prevSongPlayingRef = useRef(false);
  const songPlayingRef = useRef(audio.isPlaying);
  const playAudioRef = useRef(playAudio);
  const togglePlayAudioRef = useRef(togglePlayAudio);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);
  useEffect(() => {
    songPlayingRef.current = audio.isPlaying;
    if (audio.isPlaying) sectionAppliedSourceRef.current = 'manual';
    playAudioRef.current = playAudio;
    togglePlayAudioRef.current = togglePlayAudio;
  }, [audio.isPlaying, playAudio, togglePlayAudio]);

  useEffect(() => {
    if (audio.isPlaying === prevSongPlayingRef.current) return;
    prevSongPlayingRef.current = audio.isPlaying;
    onPlayingChangeRef.current?.(audio.isPlaying);
  }, [audio.isPlaying]);

  useEffect(() => {
    return () => {
      if (prevSongPlayingRef.current) {
        prevSongPlayingRef.current = false;
        onPlayingChangeRef.current?.(false);
      }
    };
  }, []);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => {
      if (next) {
        if (!songPlayingRef.current) {
          playAudioRef.current();
        }
      } else if (songPlayingRef.current) {
        togglePlayAudioRef.current();
      }
    });
    return () => onRegisterTransport(null);
  }, [onRegisterTransport]);

  // Smooth multi-section playback when non-adjacent chapters are Cmd+Clicked (e.g. Intro + Solo)
  useEffect(() => {
    if (
      gridSession ||
      !audio.isPlaying ||
      !loopEnabled ||
      !chapterSelection.isDisjoint ||
      chapterSelection.segments.length < 2
    ) {
      return;
    }
    const segments = chapterSelection.segments;
    return subscribeAudioTime((timeSec) => {
      const nowMs = performance.now();
      if (nowMs - lastDisjointJumpAtRef.current < 140) return;

      for (const seg of segments) {
        if (timeSec >= seg.startTime - 0.12 && timeSec < seg.endTime - 0.035) {
          return;
        }
      }

      const nextSeg = segments.find((seg) => seg.startTime > timeSec + 0.05) ?? segments[0];
      if (nextSeg) {
        lastDisjointJumpAtRef.current = nowMs;
        seekAudio(nextSeg.startTime);
      }
    });
  }, [
    audio.isPlaying,
    gridSession,
    loopEnabled,
    chapterSelection.isDisjoint,
    chapterSelection.segments,
    subscribeAudioTime,
    seekAudio,
  ]);

  const handleRecorderStopPlayback = useCallback(() => stopAudio(), [stopAudio]);

  const handleCloseSyncedTab = useCallback(() => {
    updateTrackStudioPrefs({ syncedTabsOpen: false });
  }, [updateTrackStudioPrefs]);
  const handleSelectSyncedTabKey = useCallback(
    (nextKey: string) => {
      updateTrackStudioPrefs({
        syncedTabKeyByJobId: {
          ...trackPrefs.syncedTabKeyByJobId,
          [job.id]: nextKey,
        },
      });
    },
    [job.id, trackPrefs.syncedTabKeyByJobId, updateTrackStudioPrefs],
  );
  const handleSyncedTabOffsetChange = useCallback(
    (nextOffsetSec: number) => {
      updateTrackStudioPrefs({
        syncedTabOffsetByJobId: {
          ...trackPrefs.syncedTabOffsetByJobId,
          [job.id]: nextOffsetSec,
        },
      });
    },
    [job.id, trackPrefs.syncedTabOffsetByJobId, updateTrackStudioPrefs],
  );
  const handleSyncedTabExpandedChange = useCallback(
    (expanded: boolean) => {
      updateTrackStudioPrefs({ syncedTabsExpanded: expanded });
    },
    [updateTrackStudioPrefs],
  );
  const handleSyncedTabZoomChange = useCallback(
    (nextZoom: number) => {
      updateTrackStudioPrefs({ syncedTabZoom: clampSyncedTabZoom(nextZoom) });
    },
    [updateTrackStudioPrefs],
  );
  const handleSyncedTabScoreViewChange = useCallback(
    (view: TabScoreView) => {
      updateTrackStudioPrefs({
        syncedTabScoreViewByJobId: { ...trackPrefs.syncedTabScoreViewByJobId, [job.id]: view },
      });
    },
    [job.id, trackPrefs.syncedTabScoreViewByJobId, updateTrackStudioPrefs],
  );

  // Automatically enable count-in when launched from a section exercise (e.g. "Play the solo of ...")
  useEffect(() => {
    if (
      (initialAutoCountIn || (initialSectionQuery && initialAutoLoop !== false)) &&
      rawMixPreset?.countInEnabled === undefined
    ) {
      saveTrackMixPreset(job.id, { countInEnabled: true });
    }
  }, [
    initialAutoCountIn,
    initialAutoLoop,
    initialSectionQuery,
    job.id,
    rawMixPreset?.countInEnabled,
    saveTrackMixPreset,
  ]);

  const pendingMixPatchRef = useRef<TrackMixPresetPatch | null>(null);
  const mixSaveTimerRef = useRef<number | null>(null);

  const flushPendingMixSave = useCallback(() => {
    if (mixSaveTimerRef.current !== null) {
      window.clearTimeout(mixSaveTimerRef.current);
      mixSaveTimerRef.current = null;
    }
    const patch = pendingMixPatchRef.current;
    if (!patch) return;
    pendingMixPatchRef.current = null;
    saveTrackMixPreset(job.id, patch);
  }, [job.id, saveTrackMixPreset]);

  const scheduleMixPresetSave = useCallback(
    (patch: TrackMixPresetPatch, immediate = false) => {
      const prev = pendingMixPatchRef.current ?? {};
      pendingMixPatchRef.current = {
        ...prev,
        ...patch,
        ...(prev.stemVolumes || patch.stemVolumes
          ? { stemVolumes: { ...prev.stemVolumes, ...patch.stemVolumes } }
          : {}),
        ...(prev.stemMuted || patch.stemMuted
          ? { stemMuted: { ...prev.stemMuted, ...patch.stemMuted } }
          : {}),
        ...(prev.stemSolo || patch.stemSolo
          ? { stemSolo: { ...prev.stemSolo, ...patch.stemSolo } }
          : {}),
      };
      if (immediate) {
        flushPendingMixSave();
        return;
      }
      if (mixSaveTimerRef.current !== null) {
        window.clearTimeout(mixSaveTimerRef.current);
      }
      mixSaveTimerRef.current = window.setTimeout(flushPendingMixSave, MIX_PRESET_SAVE_DEBOUNCE_MS);
    },
    [flushPendingMixSave],
  );

  useEffect(() => {
    return () => {
      flushPendingMixSave();
    };
  }, [flushPendingMixSave]);

  const handleAutoAdjustMaster = useCallback(
    (next: number) => {
      if (next > 0.001) lastNonZeroMasterVolRef.current = next;
      setAudioMasterVolume(next);
    },
    [setAudioMasterVolume],
  );

  const handleCommitSettledMaster = useCallback(
    (settled: number) => {
      scheduleMixPresetSave({ masterVolume: settled }, true);
    },
    [scheduleMixPresetSave],
  );

  const autoBalance = useSongAutoBalance({
    enabled: !gridSession && autoBalanceEnabled,
    isPlaying: audio.isPlaying,
    masterVolume: audio.masterVolume,
    getMasterRms: audio.getMasterRms,
    onAdjustMasterVolume: handleAutoAdjustMaster,
    onCommitSettledMasterVolume: handleCommitSettledMaster,
  });
  const notifyManualMasterChange = autoBalance.notifyManualMasterChange;

  const handleMasterVolumeChange = useCallback(
    (next: number) => {
      notifyManualMasterChange();
      if (next > 0.001) lastNonZeroMasterVolRef.current = next;
      setAudioMasterVolume(next);
      scheduleMixPresetSave({ masterVolume: next });
    },
    [notifyManualMasterChange, scheduleMixPresetSave, setAudioMasterVolume],
  );

  const handleToggleAutoBalance = useCallback(() => {
    const next = !autoBalanceEnabled;
    setAutoBalanceEnabled(next);
    if (next && audio.masterVolume <= 0.001) {
      const restored = lastNonZeroMasterVolRef.current || 1.0;
      setAudioMasterVolume(restored);
      scheduleMixPresetSave({ autoBalance: next, masterVolume: restored }, true);
    } else {
      scheduleMixPresetSave({ autoBalance: next }, true);
    }
  }, [audio.masterVolume, autoBalanceEnabled, scheduleMixPresetSave, setAudioMasterVolume]);

  const handlePitchSemitonesChange = useCallback(
    (next: number) => {
      const clamped = clampSongPitchSemitones(next);
      setAudioPitchSemitones(clamped);
      scheduleMixPresetSave({ pitchSemitones: clamped }, true);
    },
    [setAudioPitchSemitones, scheduleMixPresetSave],
  );

  const handlePlaybackRateChange = useCallback(
    (next: number) => {
      const clamped = clampSongPlaybackRate(next);
      setAudioPlaybackRate(clamped);
      scheduleMixPresetSave({ playbackRate: clamped });
      const pct = Math.round(clamped * 100);
      setSpeedRampState((prev) => {
        const nextState = {
          ...prev,
          currentValue: pct,
          reachedTarget: pct >= speedRampConfigRef.current.targetValue,
        };
        speedRampStateRef.current = nextState;
        return nextState;
      });
    },
    [setAudioPlaybackRate, scheduleMixPresetSave],
  );

  const handleChangeSpeedRamp = useCallback(
    (next: SpeedRampConfig) => {
      const wasEnabled = speedRampConfigRef.current.enabled;
      const startChanged = next.startValue !== speedRampConfigRef.current.startValue;
      speedRampConfigRef.current = next;
      scheduleMixPresetSave({ songSpeedRamp: next }, true);

      if (next.enabled && (!wasEnabled || startChanged)) {
        const fresh = createInitialSpeedRampState(next, SONG_SPEED_RAMP_BOUNDS);
        setSpeedRampState(fresh);
        speedRampStateRef.current = fresh;
        prevLoopPassRef.current = 1;
        setAudioPlaybackRate(clampSongPlaybackRate(next.startValue / 100));
        scheduleMixPresetSave({ playbackRate: clampSongPlaybackRate(next.startValue / 100) });
        if (!loopEnabled) {
          setLoopEnabled(true);
        }
      }
    },
    [loopEnabled, scheduleMixPresetSave, setAudioPlaybackRate],
  );

  const handleResetSpeedRamp = useCallback(() => {
    const fresh = createInitialSpeedRampState(speedRampConfigRef.current, SONG_SPEED_RAMP_BOUNDS);
    setSpeedRampState(fresh);
    speedRampStateRef.current = fresh;
    prevLoopPassRef.current = 1;
    const rate = clampSongPlaybackRate(fresh.currentValue / 100);
    setAudioPlaybackRate(rate);
    scheduleMixPresetSave({ playbackRate: rate });
  }, [scheduleMixPresetSave, setAudioPlaybackRate]);

  useEffect(() => {
    if (gridSession || !audio.isPlaying || !loopEnabled) {
      prevLoopPassRef.current = audio.loopPass;
      return;
    }
    if (audio.loopPass > prevLoopPassRef.current && speedRampConfigRef.current.enabled) {
      const res = advanceSpeedRampOnPass(
        speedRampConfigRef.current,
        speedRampStateRef.current,
        SONG_SPEED_RAMP_BOUNDS,
      );
      speedRampStateRef.current = res.state;
      // Schedule state update asynchronously to satisfy react-hooks/set-state-in-effect cleanly
      window.queueMicrotask(() => {
        setSpeedRampState(res.state);
        if (res.stepped) {
          const rate = clampSongPlaybackRate(res.nextValue / 100);
          setAudioPlaybackRate(rate);
          scheduleMixPresetSave({ playbackRate: rate });
        }
      });
    }
    prevLoopPassRef.current = audio.loopPass;
  }, [audio.isPlaying, audio.loopPass, gridSession, loopEnabled, scheduleMixPresetSave, setAudioPlaybackRate]);

  const handleStemVolumeChange = useCallback(
    (stemId: string, volume: number) => {
      setAudioStemVolume(stemId, volume);
      scheduleMixPresetSave({ stemVolumes: { [stemId]: volume } });
    },
    [setAudioStemVolume, scheduleMixPresetSave],
  );

  const handleToggleStemMute = useCallback(
    (stemId: string) => {
      const cur = audio.mixState[stemId] ?? DEFAULT_STEM_MIX_STATE;
      toggleStemMute(stemId);
      scheduleMixPresetSave({ stemMuted: { [stemId]: !cur.isMuted } });
    },
    [audio.mixState, scheduleMixPresetSave, toggleStemMute],
  );

  const handleToggleStemSolo = useCallback(
    (stemId: string) => {
      const cur = audio.mixState[stemId] ?? DEFAULT_STEM_MIX_STATE;
      toggleStemSolo(stemId);
      scheduleMixPresetSave({ stemSolo: { [stemId]: !cur.isSolo } });
    },
    [audio.mixState, scheduleMixPresetSave, toggleStemSolo],
  );

  const handleResetStem = useCallback(
    (stemId: string) => {
      resetAudioStem(stemId);
      scheduleMixPresetSave(
        {
          stemVolumes: { [stemId]: 1.0 },
          stemMuted: { [stemId]: false },
          stemSolo: { [stemId]: false },
        },
        true,
      );
    },
    [resetAudioStem, scheduleMixPresetSave],
  );

  const handleResetMix = useCallback(() => {
    notifyManualMasterChange();
    lastNonZeroMasterVolRef.current = 1.0;
    resetAudioMix();
    const stemVolumes: Record<string, number> = {};
    const stemMuted: Record<string, boolean> = {};
    const stemSolo: Record<string, boolean> = {};
    for (const stem of job.stems) {
      stemVolumes[stem.id] = 1.0;
      stemMuted[stem.id] = false;
      stemSolo[stem.id] = false;
    }
    scheduleMixPresetSave(
      {
        masterVolume: 1.0,
        stemVolumes,
        stemMuted,
        stemSolo,
      },
      true,
    );
  }, [job.stems, notifyManualMasterChange, resetAudioMix, scheduleMixPresetSave]);

  const handleGuitarModeChange = useCallback(
    (mode: GuitarMixMode) => {
      setAudioGuitarMode(mode);
      scheduleMixPresetSave({ guitarMode: mode }, true);
    },
    [scheduleMixPresetSave, setAudioGuitarMode],
  );

  const handleToggleMasterMute = useCallback(() => {
    if (audio.masterVolume > 0.001) {
      lastNonZeroMasterVolRef.current = audio.masterVolume;
      handleMasterVolumeChange(0);
    } else {
      handleMasterVolumeChange(lastNonZeroMasterVolRef.current || 1.0);
    }
  }, [audio.masterVolume, handleMasterVolumeChange]);

  const handleRecorderGainsChange = useCallback(
    (gains: { readonly guitarGain: number; readonly backingGain: number }) => {
      updateTrackStudioPrefs({
        recordedGuitarGain: gains.guitarGain,
        recordedBackingGain: gains.backingGain,
      });
    },
    [updateTrackStudioPrefs],
  );

  const [isTakeAnalysisOpen, setIsTakeAnalysisOpen] = useState(false);

  const recorder = usePlayAlongRecorder({
    isEnabled: isRecorderOpen,
    songTitle: displayMeta.title,
    hasBackingTrack: true,
    ensureAudioOutputBus,
    isTrackPlaying: audio.isPlaying,
    onStartTrackPlayback: playAudio,
    onStopTrackPlayback: handleRecorderStopPlayback,
    activeRigName,
    initialGuitarGain: trackPrefs.recordedGuitarGain,
    initialBackingGain: trackPrefs.recordedBackingGain,
    onGainsChange: handleRecorderGainsChange,
    getSongTimeSec: audio.getCurrentTime,
    getPlaybackRate: () => audio.playbackRate,
    isCountInActive: () => Boolean(audio.countInState),
  });

  const handleLoopAnalyzedBars = useCallback(
    (startSec: number, endSec: number, startBar: number, endBar: number) => {
      const clampedStart = Math.max(0, startSec);
      const clampedEnd = Math.max(clampedStart + 0.25, endSec);
      setLoopRange({ startTime: clampedStart, endTime: clampedEnd });
      setLoopEnabled(true);
      audio.seek(clampedStart);
      showAppToast({
        message: t('takeAnalysis.loopedToast', {
          bars: startBar === endBar ? `${startBar}` : `${startBar}-${endBar}`,
        }),
        tone: 'info',
      });
    },
    [audio, t],
  );

  const { resetPreview: resetRecorderPreview } = recorder;
  const isRecorderActiveForGuard =
    recorder.status === 'recording' || recorder.status === 'saving';

  const openGrid = () => {
    const start = audio.getCurrentTime();
    audio.stop(start);
    setGridSession({ start, rate: audio.playbackRate });
  };
  const gridDisabled = audio.isLoading || !!audio.loadError || isRecorderActiveForGuard ||
    beatState.isSavingOverrides || beatState.isAnalyzing || beatState.effectiveBeats.length < 2 ||
    (beatState.effectiveBeats[1]?.time ?? Infinity) > (beatState.beatMap?.duration_seconds ?? 0);

  const handleToggleRecorderOpen = useCallback(() => {
    if (isRecorderActiveForGuard) return;
    if (isRecorderOpen) {
      resetRecorderPreview();
      setIsRecorderOpen(false);
    } else {
      setIsRecorderOpen(true);
    }
  }, [isRecorderActiveForGuard, isRecorderOpen, resetRecorderPreview]);

  const handleCloseRecorder = useCallback(() => {
    if (isRecorderActiveForGuard) return;
    resetRecorderPreview();
    setIsRecorderOpen(false);
  }, [isRecorderActiveForGuard, resetRecorderPreview]);

  useEffect(() => {
    if (!isRecorderActiveForGuard) {
      setGuard(null, STEM_MIXER_RECORDING_GUARD_OWNER);
      return;
    }
    setGuard(
      {
        isDirty: true,
        title: t('guard.recordingTitle'),
        message: t('guard.recordingMessage'),
        keepLabel: t('guard.keepRecording'),
        discardLabel: t('guard.discardRecording'),
        onSave: null,
        onDiscard: () => {
          resetRecorderPreview();
          setIsRecorderOpen(false);
        },
      },
      STEM_MIXER_RECORDING_GUARD_OWNER,
    );
    return () => {
      setGuard(null, STEM_MIXER_RECORDING_GUARD_OWNER);
    };
  }, [isRecorderActiveForGuard, resetRecorderPreview, setGuard, t]);

  const applyLiveSplitStyle = useCallback((ratio: number) => {
    const container = splitContainerRef.current;
    if (!container) return;
    const vidPct = Math.round(ratio * 100);
    container.style.setProperty('--song-pane-fr', `${100 - vidPct}fr`);
    container.style.setProperty('--video-pane-fr', `${vidPct}fr`);
  }, []);

  useEffect(() => {
    return () => {
      if (splitterRafRef.current !== null) {
        cancelAnimationFrame(splitterRafRef.current);
      }
    };
  }, []);

  const handleSplitterPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const container = splitContainerRef.current;
      if (!container) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const next = clampRecorderSplitRatio((rect.right - event.clientX) / rect.width);
      dragSplitRatioRef.current = next;
      setIsDraggingSplitter(true);
      applyLiveSplitStyle(next);
    },
    [applyLiveSplitStyle],
  );

  const handleSplitterPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingSplitter) return;
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const next = clampRecorderSplitRatio((rect.right - event.clientX) / rect.width);
      dragSplitRatioRef.current = next;
      if (splitterRafRef.current === null) {
        splitterRafRef.current = requestAnimationFrame(() => {
          splitterRafRef.current = null;
          applyLiveSplitStyle(dragSplitRatioRef.current);
        });
      }
    },
    [applyLiveSplitStyle, isDraggingSplitter],
  );

  const handleSplitterPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingSplitter) return;
      if (splitterRafRef.current !== null) {
        cancelAnimationFrame(splitterRafRef.current);
        splitterRafRef.current = null;
      }
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture was already released.
      }
      const committed = clampRecorderSplitRatio(dragSplitRatioRef.current);
      applyLiveSplitStyle(committed);
      setIsDraggingSplitter(false);
      updateTrackStudioPrefs({ recorderSplitRatio: committed });
    },
    [applyLiveSplitStyle, isDraggingSplitter, updateTrackStudioPrefs],
  );

  const handleSplitterKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 0.05 : 0.02;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        updateTrackStudioPrefs({
          recorderSplitRatio: clampRecorderSplitRatio(effectiveVideoSplitRatio + step),
        });
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        updateTrackStudioPrefs({
          recorderSplitRatio: clampRecorderSplitRatio(effectiveVideoSplitRatio - step),
        });
      } else if (event.key === 'Home') {
        event.preventDefault();
        updateTrackStudioPrefs({ recorderSplitRatio: DEFAULT_RECORDER_SPLIT_RATIO });
      }
    },
    [effectiveVideoSplitRatio, updateTrackStudioPrefs],
  );


  const masterPeaks = useMemo(
    () =>
      computeMasterWaveformPeaks(
        audio.waveforms,
        job.stems,
        audio.guitarMode,
        audio.hasSplitGuitar,
        audio.mixState,
      ),
    [audio.waveforms, job.stems, audio.guitarMode, audio.hasSplitGuitar, audio.mixState],
  );

  const displayBpm = fixedBpm != null
    ? Math.round(fixedBpm * audio.playbackRate * 100) / 100
    : Math.round((job.median_bpm ?? 0) * audio.playbackRate);
  const downbeatRatios = useMemo(() => {
    if (audio.duration <= 0 || playbackBeats.length === 0) return undefined;
    const ratios: number[] = [];
    for (const beat of playbackBeats) {
      if (beat.isDownbeat && beat.time <= audio.duration) {
        ratios.push(beat.time / audio.duration);
      }
    }
    return ratios;
  }, [audio.duration, playbackBeats]);

  const visibleLoop = loopEnabled ? (draftLoop ?? effectiveLoopRange) : draftLoop;
  const trackDisplayMeta = useMemo(() => getTrackDisplayMetadata(job), [job]);
  const songPracticeSpec = useMemo(
    () => ({
      source: 'song' as const,
      category: 'songs' as const,
      itemId: `song:${job.id}`,
      title: trackDisplayMeta.title,
      subtitle: trackDisplayMeta.artist || undefined,
      workoutId: workoutContext?.workoutId,
      workoutName: workoutContext?.workoutName,
      route: '/track-extraction',
    }),
    [job.id, trackDisplayMeta.artist, trackDisplayMeta.title, workoutContext?.workoutId, workoutContext?.workoutName],
  );

  usePracticeActivityTracker({
    isActive: audio.isPlaying || recorder.status === 'recording',
    spec: songPracticeSpec,
    sessionKey: `${songPracticeSpec.itemId}:${workoutContext?.workoutId ?? 'standalone'}`,
    getMetrics: () => {
      const speedPct = Math.round(audio.playbackRate * 100);
      const baseBpm = fixedBpm ?? beatState.beatMap?.median_bpm ?? job.median_bpm;
      const effectiveBpm = baseBpm ? Math.round(baseBpm * audio.playbackRate) : undefined;
      const sectionDetail = chapterSelection.summaryLabel ?? resolvedSection?.label;
      const detailParts = [`${speedPct}% speed`];
      if (sectionDetail) detailParts.push(sectionDetail);
      if (isSyncedTabOpen) detailParts.push('Synced Tab');
      return {
        bpm: effectiveBpm,
        peakBpm: effectiveBpm,
        targetBpm: baseBpm ? Math.round(baseBpm) : undefined,
        speedPct,
        completedCycles: audio.loopPass > 1 ? audio.loopPass - 1 : undefined,
        usedGuitarInput: recorder.monitorGuitar || recorder.status === 'recording',
        usedLoop: loopEnabled,
        usedSpeedRamp: speedRampConfig.enabled,
        detail: detailParts.join(' · '),
      };
    },
  });
  const loopRatios = useMemo<readonly [number, number] | null>(() => {
    if (!visibleLoop || audio.duration <= 0) return null;
    return [visibleLoop.startTime / audio.duration, visibleLoop.endTime / audio.duration];
  }, [visibleLoop, audio.duration]);

  const commitViewWindow = useCallback((next: TimelineViewportWindow) => {
    setViewWindow((prev) =>
      Math.abs(prev.startRatio - next.startRatio) < VIEWPORT_SYNC_EPSILON &&
      Math.abs(prev.endRatio - next.endRatio) < VIEWPORT_SYNC_EPSILON
        ? prev
        : next,
    );
  }, []);

  const syncViewportWindow = useCallback((overrideZoom?: number) => {
    const viewport = scrollViewportRef.current;
    const activeZoom = overrideZoom ?? zoom;
    if (!viewport || activeZoom <= 1) {
      commitViewWindow(FULL_VIEW_WINDOW);
      return;
    }
    commitViewWindow(computeViewportWindow(viewport.scrollLeft, viewport.clientWidth, activeZoom));
  }, [commitViewWindow, zoom]);

  const handleViewportSync = useCallback(() => {
    if (viewportSyncRafRef.current !== null) return;
    viewportSyncRafRef.current = window.requestAnimationFrame(() => {
      viewportSyncRafRef.current = null;
      syncViewportWindow();
    });
  }, [syncViewportWindow]);

  useEffect(
    () => () => {
      if (viewportSyncRafRef.current !== null) {
        window.cancelAnimationFrame(viewportSyncRafRef.current);
        viewportSyncRafRef.current = null;
      }
    },
    [],
  );

  const handleToggleFollowPlayhead = useCallback(() => {
    updateTrackStudioPrefs({ followPlayhead: !followPlayhead });
  }, [followPlayhead, updateTrackStudioPrefs]);

  const handleToggleSnapToBars = useCallback(() => {
    updateTrackStudioPrefs({ snapToBars: !snapToBars });
  }, [snapToBars, updateTrackStudioPrefs]);

  const clearMarkerSelection = useCallback(() => {
    setMarkerSelectionState({ jobId: job.id, fromMarkerId: null, toMarkerId: null, sectionIds: [] });
  }, [job.id]);

  const handleClearLoopRange = useCallback(() => {
    sectionAppliedSourceRef.current = 'manual';
    lastPointARef.current = null;
    setLoopRange(null);
    setDraftLoop(null);
    setResolvedSection(null);
    clearChapterSelection();
    clearMarkerSelection();
  }, [clearChapterSelection, clearMarkerSelection]);

  // Apply deferred scrollLeft right after React updates the inner zoomed track width
  useEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    if (pendingScrollLeftRef.current !== null) {
      viewport.scrollLeft = pendingScrollLeftRef.current;
      pendingScrollLeftRef.current = null;
    } else if (zoom <= 1) {
      viewport.scrollLeft = 0;
    }
    commitViewWindow(computeViewportWindow(viewport.scrollLeft, viewport.clientWidth, zoom));
  }, [commitViewWindow, zoom]);

  // Auto-scroll smoothly when playing while zoomed in and Follow Playhead is enabled (zero React ticks)
  useEffect(() => {
    if (!audio.isPlaying || !followPlayhead || zoom <= 1.01 || audio.duration <= 0) return;
    return subscribeAudioTime((timeSec) => {
      const viewport = scrollViewportRef.current;
      if (!viewport || viewport.clientWidth <= 0) return;

      const vw = viewport.clientWidth;
      const contentWidth = vw * zoom;
      const playheadPx = (timeSec / audio.duration) * contentWidth;
      const leftEdge = viewport.scrollLeft;
      const rightEdge = leftEdge + vw;

      if (playheadPx < leftEdge + vw * 0.08 || playheadPx > rightEdge - vw * 0.14) {
        const targetScroll = Math.max(0, Math.min(contentWidth - vw, playheadPx - vw * 0.22));
        viewport.scrollLeft = targetScroll;
        commitViewWindow(computeViewportWindow(targetScroll, vw, zoom));
      }
    });
  }, [audio.isPlaying, followPlayhead, zoom, audio.duration, subscribeAudioTime, commitViewWindow]);

  const handleZoomChange = useCallback(
    (rawNextZoom: number, anchorPx?: number) => {
      const nextZoom = clampTimelineZoom(rawNextZoom);
      const viewport = scrollViewportRef.current;
      if (viewport && viewport.clientWidth > 0) {
        const vw = viewport.clientWidth;
        const currentRatio = audio.duration > 0 ? getAudioCurrentTime() / audio.duration : 0;
        const resolvedAnchor =
          anchorPx !== undefined
            ? anchorPx
            : audio.duration > 0
              ? Math.max(
                  0,
                  Math.min(vw, currentRatio * vw * zoom - viewport.scrollLeft),
                )
              : vw / 2;
        pendingScrollLeftRef.current = computeZoomedScrollLeft(
          viewport.scrollLeft,
          vw,
          zoom,
          nextZoom,
          resolvedAnchor,
        );
      } else {
        pendingScrollLeftRef.current = 0;
      }
      setZoom(nextZoom);
    },
    [zoom, audio.duration, getAudioCurrentTime],
  );

  const handleStepZoom = useCallback(
    (direction: 'in' | 'out') => {
      handleZoomChange(stepTimelineZoom(zoom, direction));
    },
    [zoom, handleZoomChange],
  );

  const handleZoomToLoop = useCallback(() => {
    if (!effectiveLoopRange || audio.duration <= 0) return;
    const viewport = scrollViewportRef.current;
    const vw = viewport?.clientWidth || 960;
    const target = computeSectionZoomTarget(
      effectiveLoopRange.startTime / audio.duration,
      effectiveLoopRange.endTime / audio.duration,
      vw,
    );
    pendingScrollLeftRef.current = target.scrollLeft;
    setZoom(target.zoom);
  }, [effectiveLoopRange, audio.duration]);

  const handleJumpToRatio = useCallback(
    (centerRatio: number) => {
      const viewport = scrollViewportRef.current;
      if (!viewport || zoom <= 1) return;
      const vw = viewport.clientWidth;
      const contentWidth = vw * zoom;
      const nextScroll = Math.max(0, Math.min(contentWidth - vw, centerRatio * contentWidth - vw / 2));
      viewport.scrollLeft = nextScroll;
      commitViewWindow(computeViewportWindow(nextScroll, vw, zoom));
    },
    [commitViewWindow, zoom],
  );

  const handleStemWheelNavigate = useCallback(
    (deltaX: number, deltaY: number, isZoomGesture: boolean, anchorRatio: number) => {
      const viewport = scrollViewportRef.current;
      if (!viewport) return;
      if (isZoomGesture) {
        const factor = deltaY < 0 ? 1.32 : 1 / 1.32;
        handleZoomChange(zoom * factor, anchorRatio * viewport.clientWidth);
        return;
      }
      if (zoom <= 1) return;
      const panDelta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
      viewport.scrollLeft += panDelta;
      syncViewportWindow();
    },
    [zoom, handleZoomChange, syncViewportWindow],
  );

  const handleToggleLoop = useCallback(() => {
    sectionAppliedSourceRef.current = 'manual';
    setLoopEnabled((prev) => {
      if (prev) {
        setDraftLoop(null);
        if (!markerDrivenLoopRange) {
          setLoopRange(null);
          clearChapterSelection();
        }
        return false;
      }
      return true;
    });
  }, [clearChapterSelection, markerDrivenLoopRange]);

  const handleCommitLoopRange = useCallback(
    (next: TrackLoopRange) => {
      sectionAppliedSourceRef.current = 'manual';
      clearChapterSelection();
      clearMarkerSelection();
      setResolvedSection(null);
      setLoopEnabled(true);
      setLoopRange(next);
      if (!audio.isPlaying) {
        const nowTime = getAudioCurrentTime();
        const isAlreadyInside = nowTime >= next.startTime - 0.05 && nowTime <= next.endTime - 0.05;
        if (!isAlreadyInside) {
          seekAudio(next.startTime);
        }
      }
    },
    [audio.isPlaying, clearChapterSelection, clearMarkerSelection, getAudioCurrentTime, seekAudio],
  );

  const handleChapterClick = useCallback(
    (chapterId: string, modifiers: { readonly multi: boolean; readonly range: boolean }) => {
      sectionAppliedSourceRef.current = 'manual';
      if (effectiveTimelineDuration <= 0) return;
      const nextSelection = toggleChapterSelection(
        songChapters,
        selectedChapterIds,
        chapterId,
        modifiers,
        chapterAnchorId,
      );
      const resolved = resolveSelectedChapterRanges(
        songChapters,
        nextSelection.selectedIds,
        effectiveTimelineDuration,
      );
      setChapterSelectState({
        contextKey: chapterContextKey,
        ids: nextSelection.selectedIds,
        anchorId: nextSelection.anchorId,
        selection: resolved,
      });
      clearMarkerSelection();
      setDraftLoop(null);
      setResolvedSection(null);

      if (resolved.segments.length === 0) {
        setLoopEnabled(false);
        setLoopRange(null);
        return;
      }

      const nextRange = resolved.isDisjoint
        ? resolved.boundingRange
        : (resolved.segments[0] ?? null);
      if (!nextRange) return;

      setLoopEnabled(true);
      setLoopRange(nextRange);

      const clickedChapter = songChapters.find((c) => c.id === chapterId);
      const currentNow = getAudioCurrentTime();
      const isPlayingInsideSelection =
        audio.isPlaying &&
        resolved.segments.some(
          (seg) => currentNow >= seg.startTime - 0.1 && currentNow <= seg.endTime - 0.05,
        );

      if (!modifiers.multi && !modifiers.range && clickedChapter) {
        seekAudio(clickedChapter.startTime);
      } else if (!isPlayingInsideSelection) {
        seekAudio(resolved.segments[0]!.startTime);
      }
    },
    [
      chapterContextKey,
      clearMarkerSelection,
      effectiveTimelineDuration,
      songChapters,
      selectedChapterIds,
      chapterAnchorId,
      getAudioCurrentTime,
      audio.isPlaying,
      seekAudio,
    ],
  );

  const applyResolvedSection = useCallback(
    (section: ResolvedSongSection) => {
      setResolvedSection(section);
      setLoopEnabled(true);
      setLoopRange(section.range);
      if (!audio.isPlaying) {
        seekAudio(section.range.startTime);
      }
      if (audio.duration > 0) {
        const key = `${section.label}:${section.range.startTime.toFixed(2)}:${section.range.endTime.toFixed(2)}`;
        sectionZoomKeyRef.current = key;
        const viewport = scrollViewportRef.current;
        const vw = viewport?.clientWidth || 960;
        const target = computeSectionZoomTarget(
          section.range.startTime / audio.duration,
          section.range.endTime / audio.duration,
          vw,
        );
        pendingScrollLeftRef.current = target.scrollLeft;
        setZoom(target.zoom);
      }
    },
    [audio.isPlaying, audio.duration, seekAudio],
  );

  const savedSectionAppliedRef = useRef(false);
  useEffect(() => {
    if (!initialSectionRange || initialAutoLoop === false || savedSectionAppliedRef.current) return;
    savedSectionAppliedRef.current = true;
    applyResolvedSection({
      label: initialSectionQuery ?? t('songs.savedSectionFallback'),
      range: initialSectionRange,
      source: 'marker',
    });
  }, [initialAutoLoop, initialSectionQuery, initialSectionRange, applyResolvedSection, t]);

  // If the section resolved while stems were still decoding (duration === 0), zoom & seek once decoded
  useEffect(() => {
    if (!resolvedSection || audio.duration <= 0) return;
    const key = `${resolvedSection.label}:${resolvedSection.range.startTime.toFixed(2)}:${resolvedSection.range.endTime.toFixed(2)}`;
    if (sectionZoomKeyRef.current === key) return;
    sectionZoomKeyRef.current = key;
    if (!audio.isPlaying && getAudioCurrentTime() <= 0.05) {
      seekAudio(resolvedSection.range.startTime);
    }
    const viewport = scrollViewportRef.current;
    const vw = viewport?.clientWidth || 960;
    const target = computeSectionZoomTarget(
      resolvedSection.range.startTime / audio.duration,
      resolvedSection.range.endTime / audio.duration,
      vw,
    );
    pendingScrollLeftRef.current = target.scrollLeft;
    setZoom(target.zoom);
  }, [resolvedSection, audio.duration, audio.isPlaying, getAudioCurrentTime, seekAudio]);

  // A delayed alignment may refine the initial estimate, but never take over
  // after the player has started, sought or chosen a different practice loop.
  useEffect(() => {
    if (initialSectionRange || !initialSectionQuery || initialAutoLoop === false ||
        audio.isPlaying || audio.duration <= 0 || sectionAppliedSourceRef.current === 'manual' ||
        sectionAppliedSourceRef.current === 'tab') return;
    const matched = selectedTab && correctedBars.length
      ? resolveSectionFromSyncedTab(
          initialSectionQuery, selectedTab.bars, correctedBars, audio.duration, savedTabOffsetSec,
        )
      : null;
    const leadPeaks =
      audio.waveforms['lead_guitar'] ?? audio.waveforms['guitar'] ?? audio.waveforms['rhythm_guitar'];
    if (!matched && autoTabMatch && !leadPeaks) return;
    const section = matched ?? estimateSongSectionFallback(
      initialSectionQuery, audio.duration, beatState.effectiveBeats, leadPeaks,
    );
    if (!section) return;
    const aligned = matched && matchedTimings?.length;
    const timer = window.setTimeout(() => {
      if (sectionAppliedSourceRef.current === 'manual' ||
          (!aligned && sectionAppliedSourceRef.current === 'fallback')) return;
      sectionAppliedSourceRef.current = aligned ? 'tab' : 'fallback';
      applyResolvedSection(section);
    }, !aligned && autoTabMatch ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [
    initialSectionRange, initialSectionQuery, initialAutoLoop, selectedTab, matchedTimings,
    audio.isPlaying, audio.duration, audio.waveforms, autoTabMatch, beatState.effectiveBeats,
    correctedBars, savedTabOffsetSec, applyResolvedSection,
  ]);

  const { forceResync: forceResyncTab } = tabAlignment;
  const handleForceResync = useCallback(() => {
    void forceResyncTab();
  }, [forceResyncTab]);

  const handleSongSeek = useCallback(
    (targetTime: number) => {
      sectionAppliedSourceRef.current = 'manual';
      if (chapterSelection.isDisjoint && loopEnabled) {
        const insideAny = chapterSelection.segments.some(
          (seg) => targetTime >= seg.startTime - 0.1 && targetTime <= seg.endTime + 0.1,
        );
        if (!insideAny) {
          clearChapterSelection();
          setLoopEnabled(false);
          setLoopRange(null);
        }
        seekAudio(targetTime);
        return;
      }
      const decision = resolveTrackSeekWithLoop(targetTime, loopEnabled, effectiveLoopRange);
      if (decision.nextLoopEnabled !== loopEnabled) {
        setLoopEnabled(decision.nextLoopEnabled);
        if (!decision.nextLoopEnabled) {
          clearChapterSelection();
        }
      }
      if (decision.nextLoopRange !== effectiveLoopRange) setLoopRange(decision.nextLoopRange);
      seekAudio(decision.startTime);
    },
    [
      seekAudio,
      loopEnabled,
      effectiveLoopRange,
      clearChapterSelection,
      chapterSelection.isDisjoint,
      chapterSelection.segments,
    ],
  );

  const handleSyncedTabSeekSong = useCallback(
    (targetTime: number) => {
      handleSongSeek(targetTime);
      if (zoom > 1.01 && audio.duration > 0) {
        const targetRatio = Math.max(0, Math.min(1, targetTime / audio.duration));
        if (targetRatio < viewWindow.startRatio || targetRatio > viewWindow.endRatio) {
          handleJumpToRatio(targetRatio);
        }
      }
    },
    [handleSongSeek, zoom, audio.duration, viewWindow.startRatio, viewWindow.endRatio, handleJumpToRatio],
  );

  const handleAddMarkerAtPlayhead = useCallback(() => {
    if (effectiveTimelineDuration <= 0) return;
    const nowTime = getAudioCurrentTime();
    const snapBeats = snapToBars ? playbackBeats : undefined;
    saveSongPracticeMap(job.id, (prev) => prev.markers.length >= MAX_MARKERS_PER_SONG ? prev : ({
      ...prev,
      markers: addSongMarkerAtTime(prev.markers, nowTime, effectiveTimelineDuration, {
        snapBeats,
      }).markers,
    }));
  }, [
    playbackBeats,
    effectiveTimelineDuration,
    getAudioCurrentTime,
    job.id,
    saveSongPracticeMap,
    snapToBars,
  ]);

  const handleJumpToMarker = useCallback(
    (markerId: string) => {
      sectionAppliedSourceRef.current = 'manual';
      const target = songPracticeMap.markers.find((m) => m.id === markerId);
      if (!target) return;
      if (effectiveLoopRange) {
        const ranges = chapterSelection.isDisjoint ? chapterSelection.segments : [effectiveLoopRange];
        const inside = ranges.some(range =>
          target.time >= range.startTime && target.time < range.endTime,
        );
        if (!inside) {
          setLoopEnabled(false);
          handleClearLoopRange();
          // Release before seeking so a playing source cannot wrap back into the old loop.
          seekAudio(target.time, null);
          return;
        }
      }
      seekAudio(target.time);
    },
    [chapterSelection, effectiveLoopRange, handleClearLoopRange, seekAudio, songPracticeMap.markers],
  );

  const handleMoveMarker = useCallback(
    (markerId: string, nextTimeSec: number) => {
      if (effectiveTimelineDuration <= 0 || songPracticeMap.markersLocked) return;
      const snapBeats = snapToBars ? playbackBeats : undefined;
      saveSongPracticeMap(job.id, (prev) => ({
        ...prev,
        markers: moveSongMarker(
          prev.markers,
          markerId,
          nextTimeSec,
          effectiveTimelineDuration,
          snapBeats,
        ),
      }));
    },
    [
      playbackBeats,
      effectiveTimelineDuration,
      job.id,
      saveSongPracticeMap,
      snapToBars,
      songPracticeMap.markersLocked,
    ],
  );

  const handleNudgeMarker = useCallback(
    (markerId: string, deltaBars: number) => {
      if (effectiveTimelineDuration <= 0 || songPracticeMap.markersLocked) return;
      saveSongPracticeMap(job.id, (prev) => ({
        ...prev,
        markers: nudgeSongMarkerByBars(
          prev.markers,
          markerId,
          deltaBars,
          effectiveTimelineDuration,
          playbackBeats,
        ),
      }));
    },
    [
      playbackBeats,
      effectiveTimelineDuration,
      job.id,
      saveSongPracticeMap,
      songPracticeMap.markersLocked,
    ],
  );

  const handleUpdateMarker = useCallback(
    (markerId: string, patch: { readonly label?: string; readonly color?: SongMarkerColor }) => {
      saveSongPracticeMap(job.id, (prev) => ({
        ...prev,
        markers: updateSongMarkerMeta(prev.markers, markerId, patch),
      }));
    },
    [job.id, saveSongPracticeMap],
  );

  const handleDeleteMarker = useCallback(
    (markerId: string) => {
      saveSongPracticeMap(job.id, (prev) => deleteSongMarker(prev, markerId));
      setMarkerSelectionState((prev) => {
        if (prev.jobId !== job.id) return prev;
        const removedSections = new Set(
          songPracticeMap.sections
            .filter((s) => s.startMarkerId === markerId || s.endMarkerId === markerId)
            .map((s) => s.id),
        );
        const nextSectionIds = prev.sectionIds.filter((id) => !removedSections.has(id));
        const touchesPair = prev.fromMarkerId === markerId || prev.toMarkerId === markerId;
        if (!touchesPair && nextSectionIds.length === prev.sectionIds.length) return prev;
        return {
          jobId: job.id,
          fromMarkerId: touchesPair ? null : prev.fromMarkerId,
          toMarkerId: touchesPair ? null : prev.toMarkerId,
          sectionIds: nextSectionIds,
        };
      });
    },
    [job.id, saveSongPracticeMap, songPracticeMap.sections],
  );

  const handleToggleMarkersLocked = useCallback(() => {
    saveSongPracticeMap(job.id, (prev) => ({
      ...prev,
      markersLocked: !prev.markersLocked,
    }));
  }, [job.id, saveSongPracticeMap]);

  const handleSelectMarkerRange = useCallback(
    (fromMarkerId: string | null, toMarkerId: string | null) => {
      sectionAppliedSourceRef.current = 'manual';
      clearChapterSelection();
      setResolvedSection(null);
      setLoopRange(null);
      setDraftLoop(null);
      setMarkerSelectionState({
        jobId: job.id,
        fromMarkerId,
        toMarkerId,
        sectionIds: [],
      });
      const resolved = resolveMarkerPairRange(
        songPracticeMap.markers,
        fromMarkerId,
        toMarkerId,
        effectiveTimelineDuration,
      );
      if (resolved) {
        setLoopEnabled(true);
        const nowTime = getAudioCurrentTime();
        if (nowTime < resolved.startTime - 0.05 || nowTime > resolved.endTime - 0.05) {
          seekAudio(resolved.startTime);
        }
      }
    },
    [
      clearChapterSelection,
      effectiveTimelineDuration,
      getAudioCurrentTime,
      job.id,
      seekAudio,
      songPracticeMap.markers,
    ],
  );

  const handleSaveSection = useCallback(
    (name: string) => {
      const fromId = markerSelection.fromMarkerId;
      const toId = markerSelection.toMarkerId;
      if (!fromId || !toId || fromId === toId) return;
      const preview = saveSongSection(
        songPracticeMap.sections,
        songPracticeMap.markers,
        fromId,
        toId,
        name,
      );
      if (!preview) return;
      const nextId = preview.created.id;
      saveSongPracticeMap(job.id, (prev) => {
        const result = saveSongSection(prev.sections, prev.markers, fromId, toId, name, nextId);
        return result ? { ...prev, sections: result.sections } : prev;
      });
      setMarkerSelectionState({
        jobId: job.id,
        fromMarkerId: preview.created.startMarkerId,
        toMarkerId: preview.created.endMarkerId,
        sectionIds: [nextId],
      });
      setLoopRange(null);
      setLoopEnabled(true);
    },
    [
      job.id,
      markerSelection.fromMarkerId,
      markerSelection.toMarkerId,
      saveSongPracticeMap,
      songPracticeMap.markers,
      songPracticeMap.sections,
    ],
  );

  const handleActivateSection = useCallback(
    (sectionId: string, options?: { readonly chain?: boolean }) => {
      sectionAppliedSourceRef.current = 'manual';
      const target = songPracticeMap.sections.find((s) => s.id === sectionId);
      if (!target || effectiveTimelineDuration <= 0) return;

      clearChapterSelection();
      setResolvedSection(null);
      setLoopRange(null);
      setDraftLoop(null);

      let nextSectionIds: string[];
      if (options?.chain && markerSelection.sectionIds.length > 0) {
        const already = markerSelection.sectionIds.includes(sectionId);
        nextSectionIds = already
          ? markerSelection.sectionIds.filter((id) => id !== sectionId)
          : [...markerSelection.sectionIds, sectionId];
        if (nextSectionIds.length === 0) nextSectionIds = [sectionId];
      } else {
        nextSectionIds = [sectionId];
      }

      const chained = resolveChainedSectionEndpoints(
        songPracticeMap.markers,
        songPracticeMap.sections,
        nextSectionIds,
        effectiveTimelineDuration,
      );

      setMarkerSelectionState({
        jobId: job.id,
        fromMarkerId: chained?.startMarkerId ?? target.startMarkerId,
        toMarkerId: chained?.endMarkerId ?? target.endMarkerId,
        sectionIds: nextSectionIds,
      });

      if (chained) {
        setLoopEnabled(true);
        const nowTime = getAudioCurrentTime();
        if (nowTime < chained.range.startTime || nowTime >= chained.range.endTime) {
          seekAudio(chained.range.startTime, chained.range);
        }
      }
    },
    [
      clearChapterSelection,
      effectiveTimelineDuration,
      getAudioCurrentTime,
      job.id,
      markerSelection.sectionIds,
      seekAudio,
      songPracticeMap.markers,
      songPracticeMap.sections,
    ],
  );

  const handleStepSection = useCallback(
    (direction: -1 | 1) => {
      const secs = songPracticeMap.sections;
      if (secs.length === 0) return;
      const currentId = markerSelection.sectionIds[0];
      const currentIdx = currentId ? secs.findIndex((s) => s.id === currentId) : -1;
      const nextIdx =
        currentIdx < 0
          ? direction > 0
            ? 0
            : secs.length - 1
          : (currentIdx + direction + secs.length) % secs.length;
      const next = secs[nextIdx];
      if (next) handleActivateSection(next.id);
    },
    [handleActivateSection, markerSelection.sectionIds, songPracticeMap.sections],
  );

  const handleRenameSection = useCallback(
    (sectionId: string, name: string) => {
      saveSongPracticeMap(job.id, (prev) => ({
        ...prev,
        sections: renameSongSection(prev.sections, sectionId, name),
      }));
    },
    [job.id, saveSongPracticeMap],
  );

  const handleUpdateSectionMastery = useCallback(
    (
      sectionId: string,
      patch: { readonly bestCleanSpeedPct?: number; readonly verifiedTakeAtIso?: string },
    ) => {
      const nowIso = new Date().toISOString();
      saveSongPracticeMap(job.id, (prev) => ({
        ...prev,
        sections: prev.sections.map((sec) =>
          sec.id === sectionId
            ? {
                ...sec,
                ...patch,
                updatedAt: nowIso,
              }
            : sec,
        ),
      }));
    },
    [job.id, saveSongPracticeMap],
  );

  const handleDeleteSection = useCallback(
    (sectionId: string) => {
      saveSongPracticeMap(job.id, (prev) => ({
        ...prev,
        sections: deleteSongSection(prev.sections, sectionId),
      }));
      setMarkerSelectionState((prev) => {
        if (prev.jobId !== job.id || !prev.sectionIds.includes(sectionId)) return prev;
        return {
          ...prev,
          sectionIds: prev.sectionIds.filter((id) => id !== sectionId),
        };
      });
    },
    [job.id, saveSongPracticeMap],
  );

  const handleExtendLeadInBar = useCallback(() => {
    const base = effectiveLoopRange;
    if (!base || effectiveTimelineDuration <= 0) return;
    const extended = extendLoopStartOneBarEarlier(
      base,
      effectiveTimelineDuration,
      playbackBeats,
    );
    if (extended) {
      setLoopEnabled(true);
      setLoopRange(extended);
    }
  }, [playbackBeats, effectiveLoopRange, effectiveTimelineDuration]);

  const handleScaleLoopLength = useCallback(
    (factor: 0.5 | 2) => {
      const base = effectiveLoopRange;
      if (!base || effectiveTimelineDuration <= 0) return;
      const scaled = scaleLoopLengthByFactor(
        base,
        factor,
        effectiveTimelineDuration,
        playbackBeats,
      );
      if (scaled) {
        setLoopEnabled(true);
        setLoopRange(scaled);
      }
    },
    [playbackBeats, effectiveLoopRange, effectiveTimelineDuration],
  );

  const handleResetTempAdjustment = useCallback(() => {
    setLoopRange(null);
    setDraftLoop(null);
  }, []);

  const handleImportMarkersFromTab = useCallback(
    (updater: (previous: SongPracticeMap) => SongPracticeMap) => saveSongPracticeMap(job.id, updater),
    [job.id, saveSongPracticeMap],
  );

  const handleSetLoopStart = useCallback(() => {
    if (audio.duration <= 0) return;
    const nowTime = getAudioCurrentTime();
    lastPointARef.current = { jobId: job.id, time: nowTime };
    const snapBeats = snapToBars ? playbackBeats : undefined;
    const endTarget =
      effectiveLoopRange && nowTime < effectiveLoopRange.endTime - 0.3
        ? effectiveLoopRange.endTime
        : Math.min(audio.duration, nowTime + QUICK_LOOP_SPAN_SEC);
    const next = normalizeTrackLoopRange(nowTime, endTarget, audio.duration, snapBeats);
    if (next) handleCommitLoopRange(next);
  }, [
    getAudioCurrentTime,
    audio.duration,
    playbackBeats,
    handleCommitLoopRange,
    effectiveLoopRange,
    job.id,
    snapToBars,
  ]);

  const handleSetLoopEnd = useCallback(() => {
    if (audio.duration <= 0) return;
    const nowTime = getAudioCurrentTime();
    const snapBeats = snapToBars ? playbackBeats : undefined;
    const rememberedA =
      lastPointARef.current && lastPointARef.current.jobId === job.id
        ? lastPointARef.current.time
        : null;
    const startTarget =
      effectiveLoopRange && nowTime > effectiveLoopRange.startTime + 0.3
        ? effectiveLoopRange.startTime
        : rememberedA !== null && nowTime > rememberedA + 0.3
          ? rememberedA
          : Math.max(0, nowTime - QUICK_LOOP_SPAN_SEC);
    const next = normalizeTrackLoopRange(startTarget, nowTime, audio.duration, snapBeats);
    if (next) handleCommitLoopRange(next);
  }, [
    getAudioCurrentTime,
    audio.duration,
    playbackBeats,
    handleCommitLoopRange,
    effectiveLoopRange,
    job.id,
    snapToBars,
  ]);

  const handleMetronomeSettingsChange = useCallback(
    (patch: Partial<SmartMetronomeSettings>) => {
      if (patch.soundType) {
        setMetronomeSound(patch.soundType, patch.accentSound);
      }
      if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
        updateTrackStudioPrefs({ smartMetronomeVolume: patch.volume });
      }
      const perSongPatch: TrackMixPresetPatch = {
        ...(typeof patch.enabled === 'boolean' ? { smartMetronomeEnabled: patch.enabled } : {}),
        ...(patch.subdivision !== undefined ? { smartMetronomeSubdivision: patch.subdivision } : {}),
        ...(typeof patch.accentDownbeat === 'boolean'
          ? { smartMetronomeAccentDownbeat: patch.accentDownbeat }
          : {}),
      };
      if (Object.keys(perSongPatch).length > 0) {
        scheduleMixPresetSave(perSongPatch, true);
      }
    },
    [scheduleMixPresetSave, setMetronomeSound, updateTrackStudioPrefs],
  );

  const { analyzeNow: analyzeBeatMapNow } = beatState;

  const handleAnalyzeBeats = useCallback(
    async (force = false) => {
      const detected = await analyzeBeatMapNow(force);
      if (detected && detected.beats.length > 0) {
        scheduleMixPresetSave({ smartMetronomeEnabled: true }, true);
      }
    },
    [analyzeBeatMapNow, scheduleMixPresetSave],
  );

  const handleWaveformSeek = useCallback(
    (ratio: number, snapToBar: boolean) => {
      const rawTime = ratio * audio.duration;
      const targetTime =
        snapToBar && playbackBeats.length > 0
          ? findNearestDownbeatTime(playbackBeats, rawTime)
          : rawTime;
      handleSongSeek(targetTime);
    },
    [audio.duration, playbackBeats, handleSongSeek],
  );

  useScreenShortcuts('mixer', audio.isLoading || audio.loadError ? undefined : audio.togglePlay);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (blocksAppShortcut(event)) return;
      if (event.key.toLowerCase() === 'l' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handleToggleLoop();
      } else if (event.key.toLowerCase() === 'm' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        handleAddMarkerAtPlayhead();
      } else if (
        /^[1-9]$/.test(event.key) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        numberedMarkers.length > 0
      ) {
        const targetMarker = numberedMarkers[Number(event.key) - 1];
        if (targetMarker) {
          event.preventDefault();
          handleJumpToMarker(targetMarker.id);
        }
      } else if (event.altKey && event.key === 'ArrowRight' && songPracticeMap.sections.length > 0) {
        event.preventDefault();
        handleStepSection(1);
      } else if (event.altKey && event.key === 'ArrowLeft' && songPracticeMap.sections.length > 0) {
        event.preventDefault();
        handleStepSection(-1);
      } else if (event.altKey && event.key === 'ArrowUp' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handlePitchSemitonesChange(audio.pitchSemitones + 1);
      } else if (event.altKey && event.key === 'ArrowDown' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handlePitchSemitonesChange(audio.pitchSemitones - 1);
      } else if ((event.key === '+' || event.key === '=') && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handleStepZoom('in');
      } else if (event.key === '-' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handleStepZoom('out');
      } else if (event.key === '0' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handleZoomChange(1);
      } else if (event.key === '[' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handlePlaybackRateChange(audio.playbackRate - (event.shiftKey ? 0.05 : 0.01));
      } else if (event.key === ']' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handlePlaybackRateChange(audio.playbackRate + (event.shiftKey ? 0.05 : 0.01));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    audio.pitchSemitones,
    audio.playbackRate,
    handleToggleLoop,
    handleAddMarkerAtPlayhead,
    handleJumpToMarker,
    handleStepSection,
    numberedMarkers,
    songPracticeMap.sections.length,
    handleStepZoom,
    handleZoomChange,
    handlePitchSemitonesChange,
    handlePlaybackRateChange,
  ]);

  const visibleStems = useMemo(() => {
    const filtered = job.stems.filter((stem) =>
      isStemActiveForGuitarMode(stem, audio.hasSplitGuitar, audio.guitarMode),
    );
    if (workspaceMode.instrument.preferredStemName === 'bass') {
      return [...filtered].sort((a, b) => {
        if (a.id === 'bass') return -1;
        if (b.id === 'bass') return 1;
        return 0;
      });
    }
    return filtered;
  }, [
    job.stems,
    audio.hasSplitGuitar,
    audio.guitarMode,
    workspaceMode.instrument.preferredStemName,
  ]);

  const hasAnySolo = visibleStems.some((stem) => audio.mixState[stem.id]?.isSolo);
  const artistAlbumLine = [displayMeta.artist, displayMeta.album].filter(Boolean).join(' · ');

  const songPanePct = Math.round((1 - effectiveVideoSplitRatio) * 100);
  const videoPanePct = 100 - songPanePct;
  const splitStyle = useMemo(
    () =>
      ({
        '--song-pane-fr': `${songPanePct}fr`,
        '--video-pane-fr': `${videoPanePct}fr`,
      }) as CSSProperties,
    [songPanePct, videoPanePct],
  );

  const isRecorderRecording = recorder.status === 'recording';
  const isRecorderBusy = isRecorderRecording || recorder.status === 'saving';

  const guitarModeOptions = useMemo(() => {
    const parts = job.stems.filter((stem) => stem.is_sub_stem);
    const partKey = parts.length === 1 ? getStemVisualMeta(parts[0]!).fullNameKey : undefined;
    return [
      { value: 'split' as const, label: t(partKey ?? 'songs.guitarModeSplit') },
      { value: 'combined' as const, label: t('songs.guitarModeCombined') },
    ];
  }, [job.stems, t]);

  const speedPct = Math.round(audio.playbackRate * 100);
  const defaultSpeedPct = Math.round(DEFAULT_SONG_PLAYBACK_RATE * 100);
  const speedSliderControl = (
    <div className={styles.masterVolumeControl}>
      <span className={styles.speedLeadingIcon} aria-hidden="true">
        <span className="material-symbols-outlined">speed</span>
      </span>
      <label htmlFor={speedSliderId} className={styles.masterVolumeLabel}>
        {t('common.speed')}
      </label>
      <input
        id={speedSliderId}
        type="range"
        min={Math.round(MIN_SONG_PLAYBACK_RATE * 100)}
        max={Math.round(MAX_SONG_PLAYBACK_RATE * 100)}
        step={1}
        value={speedPct}
        disabled={audio.isLoading}
        aria-valuetext={t('songs.speedValueText', { pct: speedPct })}
        className={`${styles.studioSlider} ${styles.transportSlider}`}
        style={
          {
            '--attr-min': Math.round(MIN_SONG_PLAYBACK_RATE * 100),
            '--attr-max': Math.round(MAX_SONG_PLAYBACK_RATE * 100),
            '--control-value': speedPct,
          } as CSSProperties
        }
        onChange={(e) => handlePlaybackRateChange(Number(e.target.value) / 100)}
      />
      <PercentLevelInput
        value={speedPct}
        min={Math.round(MIN_SONG_PLAYBACK_RATE * 100)}
        max={Math.round(MAX_SONG_PLAYBACK_RATE * 100)}
        defaultValue={defaultSpeedPct}
        disabled={audio.isLoading}
        ariaLabel={t('songs.speedPctAria')}
        onCommit={(pct) => handlePlaybackRateChange(pct / 100)}
        onReset={() => handlePlaybackRateChange(DEFAULT_SONG_PLAYBACK_RATE)}
        resetAriaLabel={t('songs.resetSpeedAria')}
        resetTitle={t('songs.resetSpeedTitle')}
      />
    </div>
  );

  const pitchControl = (
    <SongPitchControl
      semitones={audio.pitchSemitones}
      disabled={audio.isLoading}
      onChange={handlePitchSemitonesChange}
    />
  );

  const masterVolumePct = Math.round(audio.masterVolume * 100);
  const renderMasterVolume = (id: string, showAutoBalance = true) => (
    <div className={styles.masterVolumeControl}>
      <button
        type="button"
        className={styles.masterVolumeBtn}
        onClick={handleToggleMasterMute}
        aria-label={audio.masterVolume <= 0.001 ? t('songs.unmuteMaster') : t('songs.muteMaster')}
        title={audio.masterVolume <= 0.001 ? t('songs.unmuteSongTitle') : t('songs.muteSongTitle')}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {audio.masterVolume <= 0.001
            ? 'volume_off'
            : audio.masterVolume < 0.5
              ? 'volume_down'
              : 'volume_up'}
        </span>
      </button>
      <label htmlFor={id} className={styles.masterVolumeLabel}>
        {t('songs.songVol')}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={150}
        step={1}
        value={masterVolumePct}
        aria-valuetext={t('songs.percentValue', { pct: masterVolumePct })}
        className={`${styles.studioSlider} ${styles.transportSlider}`}
        style={
          {
            '--attr-min': 0,
            '--attr-max': 150,
            '--control-value': masterVolumePct,
          } as CSSProperties
        }
        onChange={(e) => handleMasterVolumeChange(Number(e.target.value) / 100)}
      />
      <PercentLevelInput
        value={masterVolumePct}
        min={0}
        max={150}
        defaultValue={100}
        isMuted={audio.masterVolume <= 0.001}
        ariaLabel={t('songs.songVolPctAria')}
        onCommit={(pct) => handleMasterVolumeChange(pct / 100)}
        onReset={() => handleMasterVolumeChange(1.0)}
        resetAriaLabel={t('songs.resetSongVolAria')}
      />
      {showAutoBalance && <button
        type="button"
        className={`${styles.autoBalanceBtn} ${
          autoBalanceEnabled ? styles.autoBalanceBtnActive : ''
        } ${autoBalance.isAdjusting ? styles.autoBalanceBtnAdjusting : ''}`}
        aria-pressed={autoBalanceEnabled}
        title={
          autoBalance.isAdjusting
            ? t('songs.adjustingLevel')
            : t('songs.autoBalance')
        }
        onClick={handleToggleAutoBalance}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          auto_fix_high
        </span>
        <span>{t('songs.autoBtn')}</span>
        <span className="sr-only">
          {t('songs.autoBalanceBtn').startsWith(t('songs.autoBtn'))
            ? t('songs.autoBalanceBtn').slice(t('songs.autoBtn').length)
            : ` — ${t('songs.autoBalanceBtn')}`}
        </span>
      </button>}
    </div>
  );
  const masterVolumeControl = renderMasterVolume(masterVolumeId);

  const practicingTab = isSyncedTabOpen && Boolean(selectedTab);
  const navigation = usePracticeNavigation({
    markers: numberedMarkers,
    sections: songPracticeMap.sections,
    selected: markerSelection.sectionIds,
    currentTime: audio.currentTime,
    duration: effectiveTimelineDuration,
    disabled: audio.isLoading || audio.duration <= 0,
    loopEnabled,
    onJump: handleJumpToMarker,
    onLoop: handleActivateSection,
  });
  const markerList = useMemo(
    () => navigation.rows.length ? <SyncedTabMarkerList nav={navigation} /> : null,
    [navigation],
  );

  const handleOpenTiming = useCallback(() => {
    sectionAppliedSourceRef.current = 'manual';
    if (audio.isPlaying) togglePlayAudio();
  }, [audio.isPlaying, togglePlayAudio]);

  const syncedTabPreviewNode = isSyncedTabOpen ? (
    <SyncedTabPreview
      navigation={markerList}
      candidates={tabCandidates}
      library={tabLibrary}
      selectedKey={selectedTabKey}
      autoMatchedKey={autoTabMatch?.candidate.key ?? null}
      activeSync={tabAlignment.activeSync}
      barTimings={correctedBars}
      pins={timingPins}
      onSavePins={saveTimingPins}
      onOpenTiming={handleOpenTiming}
      isPendingSync={tabAlignment.isPendingSync}
      syncError={tabAlignment.syncError}
      getCurrentTime={getAudioCurrentTime}
      subscribeTime={subscribeAudioTime}
      isPlaying={audio.isPlaying}
      songDuration={effectiveTimelineDuration}
      loopEnabled={loopEnabled}
      loopRange={visibleLoop}
      tabZoom={clampSyncedTabZoom(trackPrefs.syncedTabZoom)}
      scoreView={normalizeTabScoreView(trackPrefs.syncedTabScoreViewByJobId[job.id])}
      expanded={trackPrefs.syncedTabsExpanded}
      userOffsetSec={savedTabOffsetSec}
      onTabZoomChange={handleSyncedTabZoomChange}
      onScoreViewChange={handleSyncedTabScoreViewChange}
      onExpandedChange={handleSyncedTabExpandedChange}
      onUserOffsetSecChange={handleSyncedTabOffsetChange}
      onSelectKey={handleSelectSyncedTabKey}
      onForceResync={handleForceResync}
      onClearSyncError={tabAlignment.clearError}
      onSeekSong={handleSyncedTabSeekSong}
      onDraftLoopChange={setDraftLoop}
      onCommitLoopRange={handleCommitLoopRange}
      onClose={handleCloseSyncedTab}
    />
  ) : null;

  const timelineNode = (
    <TrackLoopTimeline
      currentTime={audio.currentTime}
      duration={audio.duration}
      getCurrentTime={getAudioCurrentTime}
      subscribeTime={subscribeAudioTime}
      disabled={audio.isLoading}
      countInState={audio.countInState}
      masterPeaks={masterPeaks}
      loopEnabled={loopEnabled}
      loopRange={visibleLoop}
      snapToBars={snapToBars}
      effectiveBeats={playbackBeats}
      downbeatRatios={downbeatRatios}
      chapters={songChapters}
      selectedChapterIds={selectedChapterIds}
      selectedChapterSegments={draftLoop ? EMPTY_LOOP_SEGMENTS : chapterSelection.segments}
      onChapterClick={handleChapterClick}
      zoom={zoom}
      viewWindow={viewWindow}
      followPlayhead={followPlayhead}
      scrollViewportRef={scrollViewportRef}
      onZoomChange={handleZoomChange}
      onStepZoom={handleStepZoom}
      onZoomToLoop={handleZoomToLoop}
      onToggleFollowPlayhead={handleToggleFollowPlayhead}
      onJumpToRatio={handleJumpToRatio}
      onViewportScroll={handleViewportSync}
      onViewportResize={handleViewportSync}
      onSeek={handleSongSeek}
      onDraftLoopChange={setDraftLoop}
      onCommitLoopRange={handleCommitLoopRange}
      markers={numberedMarkers}
      markersLocked={songPracticeMap.markersLocked}
      showMarkerMilliseconds={showMarkerMilliseconds}
      onMarkerJump={handleJumpToMarker}
      onMarkerMove={handleMoveMarker}
      onMarkerNudge={handleNudgeMarker}
    />
  );

  const hasModifiedMix =
    masterVolumePct !== 100 ||
    visibleStems.some((stem) => {
      const state = audio.mixState[stem.id] ?? DEFAULT_STEM_MIX_STATE;
      return Math.round(state.volume * 100) !== 100 || state.isMuted || state.isSolo;
    });

  const stemRackNode = (
    <Card className={styles.stemRack}>
      <div className={styles.stemRackHeader}>
        <span className={styles.stemRackTitle}>{t('songs.stemsHeading')}</span>
        <Button
          variant="secondary"
          size="sm"
          icon="restart_alt"
          disabled={!hasModifiedMix}
          title={t('songs.resetMixTitle')}
          onClick={handleResetMix}
        >
          {t('songs.resetMix')}
        </Button>
      </div>
      <ul
        ref={stemListRef}
        tabIndex={-1}
        className={styles.stemList}
        role="list"
        aria-label={t('songs.separatedTracksAria')}
      >
        {visibleStems.map((stem) => {
          const state = audio.mixState[stem.id] ?? DEFAULT_STEM_MIX_STATE;
          const isDimmed = state.isMuted || (hasAnySolo && !state.isSolo);
          return (
            <StemTrackRow
              key={stem.id}
              apiBaseUrl={apiBaseUrl}
              jobId={job.id}
              stem={stem}
              peaks={audio.waveforms[stem.id]}
              downbeatRatios={downbeatRatios}
              loopRatios={loopRatios}
              mixState={state}
              isDimmed={isDimmed}
              duration={audio.duration}
              getCurrentTime={getAudioCurrentTime}
              subscribeTime={subscribeAudioTime}
              viewStartRatio={viewWindow.startRatio}
              viewEndRatio={viewWindow.endRatio}
              onVolumeChange={handleStemVolumeChange}
              onToggleMute={handleToggleStemMute}
              onToggleSolo={handleToggleStemSolo}
              onResetStem={handleResetStem}
              onRequestDelete={canDeleteStems ? handleRequestDeleteStem : undefined}
              deleteDisabled={isRecorderOpen || isRecorderBusy}
              onSeekRatio={handleWaveformSeek}
              onWheelNavigate={handleStemWheelNavigate}
            />
          );
        })}
      </ul>
    </Card>
  );

  const mobileStemsHint =
    audio.masterVolume <= 0.001
      ? t('songs.mutedState')
      : t('songs.mobileStemsHint', {
          count: visibleStems.length,
          pct: Math.round(audio.masterVolume * 100),
        });
  const mobileLoopHint = [
    loopEnabled ? t('common.loop') : null,
    countInBars > 0 ? t('songs.countIn') : null,
    speedRampConfig.enabled ? t('ramp.label') : null,
    numberedMarkers.length > 0 ? t('songs.markersCountHint', { count: numberedMarkers.length }) : null,
  ]
    .filter(Boolean)
    .join(' · ') || undefined;

  const playStopButtons = (
    <>
      <Button
        variant="primary"
        size="sm"
        className={isPhone && !practicingTab ? styles.mobilePlayBtn : styles.playToggleBtn}
        icon={audio.isLoading ? 'progress_activity' : audio.isPlaying ? 'pause' : 'play_arrow'}
        disabled={audio.isLoading || Boolean(audio.loadError)}
        onClick={audio.togglePlay}
        title={
          audio.isLoading
            ? t(isPhone ? 'songs.loadingStemsAria' : 'songs.decodingStemsAria')
            : audio.countInState
              ? t(isPhone ? 'songs.countInBeatAria' : 'songs.countInCancelAria', {
                  beat: audio.countInState.currentBeat,
                  total: audio.countInState.beatsPerBar,
                })
              : audio.isPlaying
                ? t('songs.pauseAllStemsAria')
                : t('songs.playAllStemsAria')
        }
      >
        {audio.isLoading
          ? t(isPhone ? 'common.loading' : 'songs.decodingEllipsis')
          : audio.countInState
            ? isPhone
              ? `${audio.countInState.currentBeat}/${audio.countInState.beatsPerBar}`
              : t('songs.countInShort', {
                  beat: audio.countInState.currentBeat,
                  total: audio.countInState.beatsPerBar,
                })
            : audio.isPlaying
              ? t('common.pause')
              : t('common.play')}
      </Button>

      <Button
        variant="secondary"
        size="sm"
        icon="stop"
        disabled={
          audio.isLoading ||
          (!audio.isPlaying && !audio.countInState && audio.currentTime <= 0.01)
        }
        onClick={() => audio.stop()}
        aria-label={isPhone ? t('songs.stopPlaybackAria') : undefined}
        title={t('songs.stopPlaybackAria')}
      >
        {!isPhone && t('common.stop')}
      </Button>
    </>
  );
  const loopButton = (
    <Button
      variant={loopEnabled ? 'primary' : 'secondary'}
      size="sm"
      icon="repeat"
      disabled={audio.isLoading || audio.duration <= 0}
      aria-pressed={loopEnabled}
      aria-label={isPhone ? t('songs.toggleLoop') : undefined}
      onClick={handleToggleLoop}
    >
      {!isPhone && t('common.loop')}
    </Button>
  );
  const rampControl = (
    <SpeedRampControl
      config={speedRampConfig}
      state={speedRampState}
      bounds={SONG_SPEED_RAMP_BOUNDS}
      passNoun="loops"
      disabled={audio.isLoading || audio.duration <= 0}
      onChangeConfig={handleChangeSpeedRamp}
      onResetRamp={handleResetSpeedRamp}
    />
  );
  const practiceControls = practicingTab && (
    <SyncedTabPracticeControls
      nav={navigation}
      playStop={playStopButtons}
      loop={loopButton}
      manualRange={Boolean(draftLoop || loopRange || chapterDrivenLoopRange ||
        (markerDrivenLoopRange && markerSelection.sectionIds.length !== 1))}
      speed={speedSliderControl}
      speedPct={speedPct}
      ramp={rampControl}
      volume={masterVolumeControl}
      volumePct={masterVolumePct}
    />
  );

  const songWorkspace = isPhone ? (
    <div className={styles.workspaceMainPane}>
      {practiceControls}
      {practicingTab && syncedTabPreviewNode}
      <Card className={styles.controlsCard}>
        {!practicingTab && (
          <div className={styles.mobileTransportRow}>
            {playStopButtons}
            {loopButton}
            <Button
              variant={isSyncedTabOpen ? 'primary' : 'secondary'}
              size="sm"
              icon="library_music"
              disabled={audio.isLoading || audio.duration <= 0}
              aria-pressed={isSyncedTabOpen}
              title={t('songs.tabsToggleAria')}
              onClick={() => updateTrackStudioPrefs({ syncedTabsOpen: !isSyncedTabOpen })}
            >
              {t('nav.tabs')}
            </Button>
          </div>
        )}
        {!practicingTab && speedSliderControl}
        {pitchControl}
        {timelineNode}
      </Card>
      {!practicingTab && syncedTabPreviewNode}

      {/* Secondary controls cleanly grouped into disclosures */}
      <MobileDisclosure label={t('songs.stemsAndMix')} icon="tune" summaryHint={mobileStemsHint}>
        <div className={styles.mobileDisclosureStack}>
          {!practicingTab && masterVolumeControl}
          {audio.hasSplitGuitar && (
            <SegmentedControl<GuitarMixMode>
              ariaLabel={t('songs.guitarTrackModeAria')}
              value={audio.guitarMode}
              onChange={handleGuitarModeChange}
              options={guitarModeOptions}
            />
          )}
          {stemRackNode}
        </div>
      </MobileDisclosure>

      <MobileDisclosure
        label={t('songs.loopRampMarkers')}
        icon="repeat"
        summaryHint={mobileLoopHint}
      >
        <div className={styles.mobileDisclosureStack}>
          <div className={styles.mobileLoopActionsGrid}>
            <Button
              variant={countInBars > 0 ? 'primary' : 'secondary'}
              size="sm"
              icon="timer"
              disabled={audio.isLoading || audio.duration <= 0}
              aria-pressed={countInBars > 0}
              onClick={() => scheduleMixPresetSave({ countInEnabled: countInBars === 0 }, true)}
            >
              {countInBars > 0 ? t('songs.countInOn') : t('songs.countInOff')}
            </Button>
            {!practicingTab && rampControl}
          </div>
          {loopEnabled && (
            <SongLoopBar
              loopRange={visibleLoop}
              effectiveBeats={playbackBeats}
              isPlaying={audio.isPlaying}
              loopPass={audio.loopPass}
              snapToBars={snapToBars}
              selectedChaptersSummary={
                chapterSelection.summaryLabel || activeSavedSectionSummary || undefined
              }
              selectedSegmentCount={chapterSelection.segments.length}
              onToggleSnapToBars={handleToggleSnapToBars}
              onSetLoopStart={handleSetLoopStart}
              onSetLoopEnd={handleSetLoopEnd}
              onZoomToLoop={handleZoomToLoop}
              onClearLoopRange={handleClearLoopRange}
            />
          )}
          <SongMarkersPanel
            markers={numberedMarkers}
            sections={songPracticeMap.sections}
            markersLocked={songPracticeMap.markersLocked}
            showMarkerMilliseconds={showMarkerMilliseconds}
            duration={effectiveTimelineDuration}
            effectiveBeats={playbackBeats}
            loopEnabled={loopEnabled}
            activeFromMarkerId={markerSelection.fromMarkerId}
            activeToMarkerId={markerSelection.toMarkerId}
            selectedSectionIds={markerSelection.sectionIds}
            hasTempAdjustment={hasTempMarkerAdjustment}
            chapters={songChapters}
            tabSourceKey={selectedTabKey}
            tabSource={selectedTab ? [selectedTab.title, selectedTab.trackName].filter(Boolean).join(' · ') : ''}
            syncPending={tabAlignment.isPendingSync}
            disabled={audio.isLoading}
            onAddMarkerAtPlayhead={handleAddMarkerAtPlayhead}
            onJumpToMarker={handleJumpToMarker}
            onUpdateMarker={handleUpdateMarker}
            onNudgeMarker={handleNudgeMarker}
            onDeleteMarker={handleDeleteMarker}
            onToggleMarkersLocked={handleToggleMarkersLocked}
            onSelectMarkerRange={handleSelectMarkerRange}
            onToggleLoop={handleToggleLoop}
            onSaveSection={handleSaveSection}
            onActivateSection={handleActivateSection}
            onStepSection={handleStepSection}
            onRenameSection={handleRenameSection}
            onUpdateSectionMastery={handleUpdateSectionMastery}
            onDeleteSection={handleDeleteSection}
            onExtendLeadInBar={handleExtendLeadInBar}
            onScaleLoopLength={handleScaleLoopLength}
            onResetTempAdjustment={handleResetTempAdjustment}
            onImportFromTab={handleImportMarkersFromTab}
          />
        </div>
      </MobileDisclosure>

      <MobileDisclosure
        label={t('tools.metronome')}
        icon={<MetronomeIcon />}
        summaryHint={metronomeSettings.enabled ? t('common.on') : t('common.off')}
      >
        <SmartMetronomeBar
          beatMap={beatState.beatMap}
          duration={songDuration}
          fixed={fixed}
          onFixedChange={updateFixed}
          effectiveBeats={playbackBeats}
          getCurrentTime={getAudioCurrentTime}
          subscribeTime={subscribeAudioTime}
          isPlaying={audio.isPlaying && !audio.countInState}
          isLoadingBeatMap={beatState.isLoading}
          isAnalyzing={beatState.isAnalyzing}
          analysisError={beatState.error}
          settings={metronomeSettings}
          onSettingsChange={handleMetronomeSettingsChange}
          onAnalyze={handleAnalyzeBeats}
          onUpdateOverrides={beatState.updateOverrides}
          onResetOverrides={beatState.resetOverrides}
          onEditGrid={openGrid}
          editGridDisabled={gridDisabled}
        />
      </MobileDisclosure>
    </div>
  ) : (
    <div className={styles.workspaceMainPane}>
      <Card className={styles.controlsCard}>
        <div className={styles.transportTopRow}>
          <div className={styles.transportBtns}>
            {!practicingTab && playStopButtons}
            {!practicingTab && loopButton}
            <Button
              variant={countInBars > 0 ? 'primary' : 'secondary'}
              size="sm"
              icon="timer"
              disabled={audio.isLoading || audio.duration <= 0}
              aria-pressed={countInBars > 0}
              title={t('songs.countInGlobalTitle')}
              onClick={() => scheduleMixPresetSave({ countInEnabled: countInBars === 0 }, true)}
            >
              {t('songs.countIn')}
            </Button>

            <Button
              variant={isSyncedTabOpen ? 'primary' : 'secondary'}
              size="sm"
              icon="library_music"
              disabled={audio.isLoading || audio.duration <= 0}
              aria-pressed={isSyncedTabOpen}
              title={
                autoTabMatch
                  ? t('songs.syncedTabsMatchTitle', { title: autoTabMatch.candidate.title })
                  : t('songs.syncedTabsDefaultTitle')
              }
              onClick={() => updateTrackStudioPrefs({ syncedTabsOpen: !isSyncedTabOpen })}
            >
              {autoTabMatch ? t('songs.syncedTabsMatch') : t('songs.syncedTabs')}
            </Button>

            <Button
              variant={isRecorderRecording ? 'danger' : isRecorderOpen ? 'primary' : 'secondary'}
              size="sm"
              icon={
                isRecorderRecording
                  ? 'radio_button_checked'
                  : recorder.recordingMode === 'audio'
                    ? 'mic'
                    : 'videocam'
              }
              className="mono-tabular"
              style={{ minInlineSize: '6.6rem' }}
              disabled={audio.isLoading || isRecorderBusy}
              aria-expanded={isRecorderOpen}
              title={
                isRecorderOpen
                  ? t('songs.closeRecorderPanelTitle')
                  : t('songs.openRecorderPanelTitle')
              }
              onClick={handleToggleRecorderOpen}
            >
              {recorder.status === 'saving' ? (
                t('recordings.saving')
              ) : isRecorderRecording ? (
                <RecorderElapsedText
                  getElapsedSec={recorder.getElapsedSec}
                  subscribeElapsed={recorder.subscribeElapsed}
                  prefix={t('recorder.recPrefix')}
                />
              ) : (
                t('rig.recordBtn')
              )}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="graphic_eq"
              disabled={audio.isLoading || audio.duration <= 0}
              title={t('takeAnalysis.openBtnTitle')}
              onClick={() => setIsTakeAnalysisOpen(true)}
            >
              {t('takeAnalysis.analyzeBtn')}
            </Button>
          </div>
        </div>
      </Card>

      {practiceControls}
      {syncedTabPreviewNode}

      <Card className={styles.controlsCard}>
        <div className={styles.transportTopRow}>
          <div className={styles.transportRightGroup}>
            {!practicingTab && speedSliderControl}
            {!practicingTab && rampControl}
            {pitchControl}
            {!practicingTab && masterVolumeControl}

            {audio.hasSplitGuitar && (
              <SegmentedControl<GuitarMixMode>
                ariaLabel={t('songs.guitarTrackModeAria')}
                value={audio.guitarMode}
                onChange={handleGuitarModeChange}
                options={guitarModeOptions}
              />
            )}
          </div>

          {resolvedSection && (
            <Badge tone="accent">
              {t('songs.sectionBadge', { label: resolvedSection.label })}
              {resolvedSection.source === 'tab'
                ? t('songs.sectionSourceTab')
                : resolvedSection.source === 'stem-energy'
                  ? t('songs.sectionSourceStem')
                  : resolvedSection.source === 'structure-estimate'
                    ? t('songs.sectionSourceEst')
                    : ''}
            </Badge>
          )}
        </div>

        {timelineNode}

        {loopEnabled && (
          <SongLoopBar
            loopRange={visibleLoop}
            effectiveBeats={playbackBeats}
            isPlaying={audio.isPlaying}
            loopPass={audio.loopPass}
            snapToBars={snapToBars}
            selectedChaptersSummary={
              chapterSelection.summaryLabel || activeSavedSectionSummary || undefined
            }
            selectedSegmentCount={chapterSelection.segments.length}
            onToggleSnapToBars={handleToggleSnapToBars}
            onSetLoopStart={handleSetLoopStart}
            onSetLoopEnd={handleSetLoopEnd}
            onZoomToLoop={handleZoomToLoop}
            onClearLoopRange={handleClearLoopRange}
          />
        )}

        <SongMarkersPanel
          markers={numberedMarkers}
          sections={songPracticeMap.sections}
          markersLocked={songPracticeMap.markersLocked}
          showMarkerMilliseconds={showMarkerMilliseconds}
          duration={effectiveTimelineDuration}
          effectiveBeats={playbackBeats}
          loopEnabled={loopEnabled}
          activeFromMarkerId={markerSelection.fromMarkerId}
          activeToMarkerId={markerSelection.toMarkerId}
          selectedSectionIds={markerSelection.sectionIds}
          hasTempAdjustment={hasTempMarkerAdjustment}
          chapters={songChapters}
          tabSourceKey={selectedTabKey}
          tabSource={selectedTab ? [selectedTab.title, selectedTab.trackName].filter(Boolean).join(' · ') : ''}
          syncPending={tabAlignment.isPendingSync}
          disabled={audio.isLoading}
          onAddMarkerAtPlayhead={handleAddMarkerAtPlayhead}
          onJumpToMarker={handleJumpToMarker}
          onUpdateMarker={handleUpdateMarker}
          onNudgeMarker={handleNudgeMarker}
          onDeleteMarker={handleDeleteMarker}
          onToggleMarkersLocked={handleToggleMarkersLocked}
          onSelectMarkerRange={handleSelectMarkerRange}
          onToggleLoop={handleToggleLoop}
          onSaveSection={handleSaveSection}
          onActivateSection={handleActivateSection}
          onStepSection={handleStepSection}
          onRenameSection={handleRenameSection}
          onUpdateSectionMastery={handleUpdateSectionMastery}
          onDeleteSection={handleDeleteSection}
          onExtendLeadInBar={handleExtendLeadInBar}
          onScaleLoopLength={handleScaleLoopLength}
          onResetTempAdjustment={handleResetTempAdjustment}
          onImportFromTab={handleImportMarkersFromTab}
        />
      </Card>

      <SmartMetronomeBar
        beatMap={beatState.beatMap}
        duration={songDuration}
        fixed={fixed}
        onFixedChange={updateFixed}
        effectiveBeats={playbackBeats}
        getCurrentTime={getAudioCurrentTime}
        subscribeTime={subscribeAudioTime}
        isPlaying={audio.isPlaying && !audio.countInState}
        isLoadingBeatMap={beatState.isLoading}
        isAnalyzing={beatState.isAnalyzing}
        analysisError={beatState.error}
        settings={metronomeSettings}
        onSettingsChange={handleMetronomeSettingsChange}
        onAnalyze={handleAnalyzeBeats}
        onUpdateOverrides={beatState.updateOverrides}
        onResetOverrides={beatState.resetOverrides}
        onEditGrid={openGrid}
        editGridDisabled={gridDisabled}
      />

      {stemRackNode}
    </div>
  );

  return (
    <>
      {gridSession && beatState.beatMap && (
        <BeatGridEditor
          key={job.id}
          title={displayMeta.title}
          original={beatState.beatMap}
          job={job}
          apiBaseUrl={apiBaseUrl}
          audio={audio}
          practice={songPracticeMap}
          chapters={songChapters}
          start={gridSession.start}
          songVolume={renderMasterVolume(masterVolumeId + '-grid', false)}
          clickVolume={metronomeSettings.volume}
          onClickVolumeChange={volume => handleMetronomeSettingsChange({ volume })}
          onAudition={setAudition}
          onClose={(saved, stale) => {
            audio.stop(gridSession.start);
            audio.setPlaybackRate(gridSession.rate);
            setGridSession(null);
            setAudition(null);
            if (saved) beatState.acceptGrid(saved);
            else if (stale) beatState.reload();
          }}
        />
      )}
      <div
        className={styles.mixerHeader}
        onContextMenu={(event) => {
          if (!onContextMenuTrack) return;
          event.preventDefault();
          if (event.clientX === 0 && event.clientY === 0) {
            const rect = event.currentTarget.getBoundingClientRect();
            onContextMenuTrack(job, rect.left + 40, rect.bottom);
          }
        }}
        onPointerUp={(event) => {
          if (!onContextMenuTrack) return;
          if (event.button === 2 || (event.ctrlKey && event.button === 0)) {
            event.preventDefault();
            onContextMenuTrack(job, event.clientX, event.clientY);
          }
        }}
      >
        <div className={styles.mixerHero}>
          {onBackToLibrary && (
            <Button
              variant="secondary"
              size="sm"
              icon="arrow_back"
              onClick={() => guardAction(onBackToLibrary)}
            >
              {t('songs.backToSongs')}
            </Button>
          )}
          <TrackArtwork
            apiBaseUrl={apiBaseUrl}
            jobId={job.id}
            hasArtwork={job.has_artwork}
            cacheKey={job.updated_at}
            size={isPhone ? 'sm' : 'lg'}
          />
          <div className={styles.mixerTitleBlock}>
            {headingLevel === 'h2' ? (
              <h2 className={styles.mixerTitle}>{displayMeta.title}</h2>
            ) : (
              <h1 className={styles.mixerTitle}>{displayMeta.title}</h1>
            )}
            {artistAlbumLine && <p className={styles.mixerArtist}>{artistAlbumLine}</p>}
            <div className={styles.mixerMeta}>
              {!isPhone && (
                <>
                  <Badge tone="accent">{pipelineBadge(job.mode)}</Badge>
                  <Badge tone="neutral">{t('songs.tracksCount', { count: job.stems.length })}</Badge>
                  <Badge tone="neutral">{job.output_format.toUpperCase()}</Badge>
                  {audio.duration > 0 && <Badge tone="neutral">{formatTrackTime(audio.duration)}</Badge>}
                </>
              )}
              {displayBpm > 0 && (
                <Badge tone={Math.abs(audio.playbackRate - 1) > 0.005 ? 'accent' : 'neutral'}>
                  <span className={`${styles.bpmMetaBadge} mono-tabular`}>
                    {displayBpm} BPM
                  </span>
                </Badge>
              )}
              {audio.pitchSemitones !== 0 && (
                <Badge tone="accent">
                  <span className="mono-tabular">
                    {formatSemitoneShift(audio.pitchSemitones, t('songs.pitchUnit'))}
                  </span>
                </Badge>
              )}
              {isPhone && resolvedSection && (
                <Badge tone="accent">{resolvedSection.label}</Badge>
              )}
            </div>
          </div>
        </div>

        {(!getRuntimeCapabilities().isMobileNativeApp ||
          Boolean(onEditMetadata) ||
          Boolean(onOpenRigPicker)) && (
          <div className={styles.headerActions}>
            {onOpenRigPicker && (
              <Button
                variant={activeRigName ? 'primary' : 'secondary'}
                size="sm"
                icon="speaker"
                aria-haspopup="dialog"
                title={
                  activeRigName
                    ? t('songs.playRig', { name: activeRigName })
                    : t('songs.playRig', { name: t('songs.bypass') })
                }
                onClick={onOpenRigPicker}
              >
                {formatRigButtonLabel(activeRigName)}
              </Button>
            )}
            {onReseparateTrack && !getRuntimeCapabilities().isMobileNativeApp && (
              <Button
                variant="secondary"
                size="sm"
                icon="auto_awesome"
                aria-haspopup="dialog"
                onClick={() => onReseparateTrack(job)}
              >
                {t('songs.reseparateAction')}
              </Button>
            )}
            {onEditMetadata && (
              <Button
                variant="secondary"
                size="sm"
                icon="edit"
                onClick={() => onEditMetadata(job)}
              >
                {t('songs.editMetadata')}
              </Button>
            )}
            {!getRuntimeCapabilities().isMobileNativeApp && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="folder_open"
                  onClick={() => void revealDesktopDataDir(job.id)}
                >
                  {t('songs.openStemsFolder')}
                </Button>
                <a
                  href={downloadAllStemsUrl(apiBaseUrl, job.id)}
                  download
                  className={styles.secondaryActionLink}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    download
                  </span>
                  <span>{t('songs.exportZip')}</span>
                </a>
              </>
            )}
          </div>
        )}
      </div>

      {audio.loadError && (
        <div role="alert" className={styles.errorBox}>
          <span className="material-symbols-outlined" aria-hidden="true">
            error
          </span>
          <span>{audio.loadError}</span>
        </div>
      )}

      {!getRuntimeCapabilities().isMobileNativeApp &&
        job.stems.some((stem) => stem.id === 'bass') &&
        job.stems.some(
          (stem) =>
            stem.id === 'guitar' || stem.group === 'guitar' || stem.parent_stem === 'guitar',
        ) && (
        <CrossoverHintBanner
          mode={job.mode}
          diagnostics={job.diagnostics}
          dismissed={crossoverHintDismissed}
          upgradeTargetMode={quickUpgradeMode}
          onSeekToTime={(seconds) => audio.seek(seconds)}
          onUpgradeToUltra={
            supportsSixStemRoformer
              ? onQuickUpgradeToUltra
                ? () => onQuickUpgradeToUltra(job)
                : onReseparateTrack
                  ? () => onReseparateTrack(job)
                  : undefined
              : undefined
          }
          onDismiss={() => setCrossoverHintDismissed(true)}
        />
      )}

      {pendingStem && onDeleteStem && (
        <DeleteStemDialog
          label={pendingStemLabel}
          sizeBytes={pendingStem.size_bytes}
          onCancel={() => setPendingStemId(null)}
          onConfirm={async () => {
            const deletedId = pendingStem.id;
            const deletedLabel = pendingStemLabel;
            if (audio.isPlaying || audio.countInState) stopAudio(getAudioCurrentTime());
            await onDeleteStem(job.id, deletedId);
            handleResetStem(deletedId);
            setPendingStemId(null);
            showAppToast({
              tone: 'success',
              message: t('songs.deleteStemDeletedToast', { stem: deletedLabel }),
            });
            requestAnimationFrame(() => stemListRef.current?.focus({ preventScroll: true }));
          }}
        />
      )}

      <div
        ref={splitContainerRef}
        className={`${isRecorderOpen ? styles.workspaceSplit : styles.workspaceSingle} ${isDraggingSplitter ? styles.workspaceSplitDragging : ''}`}
        style={isRecorderOpen ? splitStyle : undefined}
      >
        {songWorkspace}

        {isRecorderOpen && (
          <>
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={t('songs.resizePanelsAria')}
              aria-valuemin={Math.round((1 - MAX_RECORDER_SPLIT_RATIO) * 100)}
              aria-valuemax={Math.round((1 - MIN_RECORDER_SPLIT_RATIO) * 100)}
              aria-valuenow={songPanePct}
              aria-valuetext={t('songs.resizePanelsValue', { songPct: songPanePct, videoPct: videoPanePct })}
              title={t('songs.resizePanelsTitle')}
              className={`${styles.workspaceSplitter} ${isDraggingSplitter ? styles.workspaceSplitterActive : ''}`}
              onPointerDown={handleSplitterPointerDown}
              onPointerMove={handleSplitterPointerMove}
              onPointerUp={handleSplitterPointerUp}
              onPointerCancel={handleSplitterPointerUp}
              onDoubleClick={() =>
                updateTrackStudioPrefs({ recorderSplitRatio: DEFAULT_RECORDER_SPLIT_RATIO })
              }
              onKeyDown={handleSplitterKeyDown}
            >
              <span className={styles.workspaceSplitterGrip} aria-hidden="true" />
            </div>

            <aside className={styles.workspaceVideoPane} aria-label={t('songs.recordingStudioAria')}>
              <VideoRecorderPanel
                recorder={recorder}
                hasBackingTrack
                layout="side"
                onClose={handleCloseRecorder}
                onAnalyzeTake={() => setIsTakeAnalysisOpen(true)}
              />
            </aside>
          </>
        )}
      </div>

      {isTakeAnalysisOpen && (
        <Suspense fallback={null}>
          <TakeAnalysisPanel
            open={isTakeAnalysisOpen}
            onClose={() => setIsTakeAnalysisOpen(false)}
            songTitle={displayMeta.title}
            capturedEnvelope={recorder.lastCapturedEnvelope ?? null}
            effectiveBeats={playbackBeats}
            tabBars={selectedTab?.bars ?? null}
            onLoopRange={handleLoopAnalyzedBars}
          />
        </Suspense>
      )}
    </>
  );
}

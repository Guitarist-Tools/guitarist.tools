import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { resolveSeekWithLoop, type TabLoopRange, type TabPos } from '../../audio/guitarSynth';
import { playStudy, type Cursor } from '../../audio/studyPlayer';
import { chordNeckFrets } from '../../domain/chordSequenceDraft';
import { getExerciseStats } from '../../domain/progress';
import type { SongWidgetConfig } from '../../domain/routineWidgets';
import { normalizeChordChartView } from '../../domain/exercisePrefs';
import type { Subdivision } from '../../domain/types';
import { buildVariationRows, createVariationPlan, withVariations, type VariationPlan } from '../../domain/studyVariations';
import { formatChordNote, formatFretTab } from '../../domain/chordCatalog';
import { makeMetronome, type Fraction, type MetronomeMaterial, type Pulse, type Study } from '../../domain/studies';
import { isBlankStudy } from '../../domain/studyModules';
import { rampBpmAt, secondsToRampTarget, studyRampProgress, withRampStart } from '../../domain/studyTempoRamp';
import { clickBars, resolveStudy, selectedTones, studyMeterAt, ticks, type StudyRange, type StudyTimeline } from '../../domain/studyTimeline';
import { resolveStudyBarCounter } from '../../domain/tabBars';
import type { TabBar } from '../../domain/tabModel';
import { resolveTabPlaybackRig } from '../../domain/tabPlaybackRig';
import type { TabPracticeSettings } from '../../domain/tabPractice';
import type { TabScoreView } from '../../domain/tabScoreView';
import { formatTuningSummary } from '../../domain/tuning';
import { useHarmonicAnalysis } from '../../hooks/useHarmonicAnalysis';
import { useIsPhone, useIsPhoneLandscape } from '../../hooks/useIsPhone';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { flushPracticeToDisk } from '../../state/practiceFlush';
import { usePractice } from '../../state/store';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { ExerciseNotes } from '../exercises/ExerciseNotes';
import { Fretboard } from '../fretboard/Fretboard';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { MetronomeIcon } from '../metronome/MetronomeControls';
import { MetronomeTempoControls } from '../metronome/MetronomeTempoControls';
import { Button, Card, Switch } from '../ui/Primitives';
import { SessionBpmTrendCard } from '../session/SessionBpmTrendCard';
import { SessionSongWidget } from '../session/SessionSongWidget';
import HarmonicReview from './HarmonicReview';
import { ProgressionChart } from './ProgressionChart';
import { VariationControls } from './VariationControls';
import { ChordTab } from './ChordTab';
import styles from './Study.module.css';
import { StudyMetronome } from './StudyMetronome';
import { StudyRampControls } from './StudyRampControls';
import { StudyTabScoreCard } from './StudyTabScoreCard';
import { useRoutineStudySave } from './useRoutineStudySave';
import { StudyTempo, StudyTempoReadout } from './StudyTempo';
import type { StudyTempoPresetConfig } from './StudySpeedControl';
import { MobileStudyControlsPanel, StudyContextActions, StudyReaderActions, StudyTempoTray, StudyToolbar } from './StudyToolbar';
import toolbarStyles from './StudyToolbar.module.css';
import mobilePrimitives from '../tabs/MobilePlaybackPrimitives.module.css';
import { tabReaderPulses } from './tabReaderPulses';
import {
  canUseDirectTabEngine,
  clampTabLoopRange,
  formatTabLoopSpan,
  toStudyBarRange,
  useStudyTabPlayback,
  type DirectTabPlaybackCursor,
} from './useStudyTabPlayback';

const EMPTY_MIDI_NOTES: readonly number[] = [];
const EMPTY_TAB_BARS: readonly TabBar[] = [];

function isInteractiveFieldTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = (target as HTMLInputElement).type;
  return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
}

export interface StudyPlayerControls { play: () => void; pause: () => void; stop: () => void }

function isInsideNestedDialog(target: EventTarget | null, container: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  const dialog = target.closest('dialog');
  if (!dialog) return false;
  return !(container instanceof Element && dialog.contains(container));
}
interface Props {
  /** Only My Tabs opts into standalone reader chrome. */
  readerTabId?: string;
  /** Shared per-tab practice persistence ID (used by routine Tab blocks without hiding Log BPM). */
  tabPracticeId?: string;
  /** Track ID key used for persisting `loopRangeByTrack` per part. */
  tabPracticeTrackId?: string;
  /** When true on a routine Tab block, launch at `bpm` instead of saved tab BPM. */
  useBlockTempo?: boolean;
  /** Optional key used solely to persist score view (`TAB | Staff | Both`) in `tabPracticeById`. */
  scoreViewTabId?: string;
  /** Direct Tab blocks use tab playback and practice tracking. */
  activitySource?: 'exercise' | 'tab';
  controlsRef?: React.Ref<StudyPlayerControls>;
  study: Study;
  bpm?: number;
  workoutContext?: WorkoutContext;
  preview?: boolean;
  /** The editor already has persistent TAB and variation switches in its harmony module. */
  editing?: boolean;
  showNotes?: boolean;
  shortcutScope?: 'study' | 'player';
  onEdit?: () => void;
  /** Only linked exercises in a routine can publish their practice settings. */
  onExerciseSaved?: (study: Study) => void;
  onPlayingChange?: (study?: Study) => void;
  onRunningChange?: (running: boolean) => void;
  onCreateExercise?: (range: StudyRange) => void;
  onMetronomeChange?: (pattern: MetronomeMaterial) => void;
}

export function PulseMark({ step }: { step: Pulse }) {
  return <>
    <b>{step.action === 'rest' ? '–' : step.action === 'tie' ? '⌒' :
      (step.accent ? '› ' : '') + (step.direction === 'up' ? '↑' : step.direction === 'down' ? '↓' : step.direction === 'mute' ? '×' : '●')}</b>
    <small>{step.duration.join('/')}</small>
  </>;
}

const pulseGlyphs = { 'displacement.hit': '●', 'displacement.rest': '–', 'tabs.tie': '⌒' };
interface GridStep {
  index: number;
  accent: boolean;
  mark: keyof typeof pulseGlyphs;
  pitch?: number;
}

// Follow the current bar of TAB or an evenly divided melodic rhythm.
function beatGrid(study: Study, timeline: StudyTimeline, bar: number, beats: number, unit: number): GridStep[] | undefined {
  const measure = timeline.tab?.bars[bar];
  if (measure && !study.rhythm && !study.melody && measure.stepsPerBar % beats === 0) {
    return measure.columns.map((column, index) => ({
      index, accent: column.notes.some(note => note.accent || note.heavyAccent),
      mark: column.notes.some(note => !note.tied) ? 'displacement.hit' : column.notes.length ? 'tabs.tie' : 'displacement.rest',
      pitch: undefined,
    }));
  }
  const steps = study.rhythm?.steps;
  if (!steps || !study.melody || measure) return;
  const length = ticks(steps[0]!.duration);
  if (ticks([1, unit]) % length || !steps.every(step => ticks(step.duration) === length)) return;
  return timeline.frames.filter(frame => frame.bar === bar && frame.pulse !== undefined).map(frame => {
    const step = steps[frame.pulse!]!;
    return {
      index: frame.pulse!, accent: !!frame.attack?.accent,
      mark: step.action === 'tie' ? 'tabs.tie' : 'displacement.rest',
      pitch: frame.attack && frame.pitches?.at(-1),
    };
  });
}

export function StudyPlayer(props: Props) {
  const { t } = useI18n();
  if (props.preview && isBlankStudy(props.study)) return <Card><p className={styles.note}>{t('study.empty')}</p></Card>;
  return <StudyTransport key={props.study.id} {...props} />;
}

function subdivisionFromBeat(beat: Fraction): Subdivision {
  if (beat[0] === 1 && beat[1] === 8) return 2;
  if (beat[0] === 1 && beat[1] === 12) return 3;
  if (beat[0] === 1 && beat[1] === 16) return 4;
  return 1;
}

function SongPreviewCard({ song }: { song: NonNullable<Study['song']> }) {
  const { t } = useI18n();
  const speedPct = Math.round(song.playbackRate * 100);
  return (
    <Card className={styles.stack}>
      <div className={styles.row}>
        <span className="material-symbols-outlined" aria-hidden="true">album</span>
        <strong>{song.songTitle || t('stats.source.song')}</strong>
        {song.artist && <span className={styles.note}>{song.artist}</span>}
      </div>
      {song.songTitle || song.trackJobId ? (
        <div className={styles.row}>
          {song.sectionQuery && <span className={styles.note}>{t('study.songSection')}: {song.sectionQuery}</span>}
          <span className={`${styles.note} mono-tabular`}>{speedPct}%</span>
          {song.autoLoop && <span className={styles.note}>{t('common.loop')}</span>}
          {song.autoCountIn && <span className={styles.note}>{t('songs.countIn')}</span>}
        </div>
      ) : (
        <p className={styles.note}>{t('study.songPreviewEmpty')}</p>
      )}
    </Card>
  );
}

function StudyTransport({ controlsRef, study: source, bpm, workoutContext, preview, editing, showNotes, shortcutScope, onEdit, onExerciseSaved, onPlayingChange, onRunningChange, onMetronomeChange, onCreateExercise, readerTabId, tabPracticeId, tabPracticeTrackId, useBlockTempo, scoreViewTabId, activitySource }: Props) {
  const { t } = useI18n();
  const { data, logBpm, setTabPractice, updateExercisePrefs } = usePractice();
  const { chartView } = data.exercisePrefs.chords;
  const practiceTabId = readerTabId ?? tabPracticeId;
  const isStandaloneReader = Boolean(readerTabId);
  const practiceSettings = practiceTabId ? data.tabPracticeById?.[practiceTabId]?.settings : undefined;
  const playbackRig = practiceSettings?.playbackRig ?? 'global';
  const trackLoopKey = tabPracticeTrackId ?? source.tab?.source?.trackId ?? 'default';
  const savedLoopRange = practiceTabId ? (practiceSettings?.loopRangeByTrack?.[trackLoopKey] ?? null) : null;
  const patchTabPractice = useCallback((patch: TabPracticeSettings, deferSave = false) => {
    if (!practiceTabId) return;
    const merged: Record<string, unknown> = { ...practiceSettings, ...patch };
    for (const [key, value] of Object.entries(merged)) {
      if (value === undefined) {
        delete merged[key];
      } else if (key === 'notes' && value === '') {
        delete merged[key];
      } else if (
        key === 'loopRangeByTrack' &&
        value &&
        typeof value === 'object' &&
        Object.keys(value as Record<string, unknown>).length === 0
      ) {
        delete merged[key];
      }
    }
    setTabPractice(practiceTabId, Object.keys(merged).length > 0 ? (merged as TabPracticeSettings) : null, deferSave);
  }, [practiceSettings, practiceTabId, setTabPractice]);
  const scoreViewKey = practiceTabId ?? scoreViewTabId ?? (source.tab ? source.id : undefined);
  const scoreViewSettings = scoreViewKey ? data.tabPracticeById?.[scoreViewKey]?.settings : undefined;
  const changeScoreView = useCallback((scoreView: TabScoreView) => {
    if (scoreViewKey) setTabPractice(scoreViewKey, { ...scoreViewSettings, scoreView });
  }, [scoreViewKey, scoreViewSettings, setTabPractice]);
  const readerScrollRef = useRef<((barIndex: number) => void) | null>(null);
  const [readerTick, setReaderTick] = useState<number>();
  const metronomePanelId = useId();
  const tempoTrayId = useId();
  const stickyHostRef = useRef<HTMLDivElement | null>(null);
  const metronomeButtonRef = useRef<HTMLButtonElement>(null);
  const tempoToggleBtnRef = useRef<HTMLButtonElement>(null);
  const loopButtonRef = useRef<HTMLButtonElement>(null);
  const restoreMetronomeFocus = useRef(false);
  const isStuck = useStickyStuckState(stickyHostRef);

  const [override, setOverride] = useState<number>();
  const [loop, setSessionLoop] = useState<boolean>();
  const [countInOverride, setCountInOverride] = useState<{ base: number; bars: number }>();
  const [countInOnLoopOverride, setCountInOnLoopOverride] = useState<boolean>();
  const [sessionLoopRange, setSessionLoopRange] = useState<TabLoopRange | null>(null);
  const [localRampEdit, setLocalRampEdit] = useState(false);
  const [analysis, setAnalysis] = useState(false);
  const [chordTabOverride, setChordTabOverride] = useState<boolean>();
  const [studyPlaying, setStudyPlaying] = useState<Study>();
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState<Cursor>();
  const [directCursor, setDirectCursor] = useState<DirectTabPlaybackCursor | null>(null);
  const [hybridSeekPos, setHybridSeekPos] = useState<TabPos | null>(null);
  const hybridBarRef = useRef<number | undefined>(undefined);
  const [selection, setSelection] = useState(0);
  const [paused, setPaused] = useState(false);
  const [metronomeExpanded, setMetronomeExpanded] = useState(Boolean(source.metronome && !onMetronomeChange));
  const isPhone = useIsPhone();
  const isPhoneLandscape = useIsPhoneLandscape();
  const isPortraitPhone = isPhone && !isPhoneLandscape;
  const isMetronomeOnly = Boolean(
    source.metronome && !source.tab && !source.harmony && !source.rhythm && !source.melody && !onMetronomeChange,
  );
  const [tempoExpandedOverride, setTempoExpandedOverride] = useState<boolean>();
  const tempoExpanded = tempoExpandedOverride ?? (!isPhone || isMetronomeOnly);
  const [portraitControlsOpen, setPortraitControlsOpen] = useState(false);
  const portraitDrawerId = useId();
  const portraitSurfaceRef = useRef<HTMLDivElement | null>(null);
  const portraitDrawerRef = useRef<HTMLDivElement | null>(null);
  const portraitControlsBtnRef = useRef<HTMLButtonElement | null>(null);
  const handleTogglePortraitControls = useCallback(() => {
    setPortraitControlsOpen((prev) => !prev);
  }, []);
  const [practiceOverride, setPracticeOverride] = useState<{ revision: string; pattern: MetronomeMaterial }>();
  const [rampStep, setRampStep] = useState(0);
  const [clickOverride, setClickOverride] = useState<boolean>();
  const [backingOverride, setBackingOverride] = useState<boolean>();
  const [songRunning, setSongRunning] = useState(false);
  const [justLogged, setJustLogged] = useState(false);
  const logTimerRef = useRef<number | null>(null);
  const songTransportRef = useRef<((playing: boolean) => void) | null>(null);
  const transport = useRef<ReturnType<typeof playStudy>>(undefined);
  const cycles = useRef(0);
  const priorPass = useRef(0);

  useEffect(() => () => {
    if (logTimerRef.current !== null) window.clearTimeout(logTimerRef.current);
  }, []);

  const study = studyPlaying ?? source;
  const hasPlayableSynth = Boolean(
    study.tab || study.harmony || study.rhythm || study.melody || study.metronome || clickOverride || study.click,
  );
  const isSongOnly = Boolean(study.song) && !hasPlayableSynth;
  const songWidgetConfig = useMemo<SongWidgetConfig | undefined>(() => {
    const s = study.song;
    if (!s) return undefined;
    return {
      type: 'song',
      trackJobId: s.trackJobId,
      strictTrackJobId: s.strictTrackJobId,
      songTitle: s.songTitle,
      artist: s.artist,
      sourceBpm: s.sourceBpm,
      playbackRate: s.playbackRate,
      sectionQuery: s.sectionQuery,
      sectionRange: s.sectionRange,
      autoLoop: s.autoLoop,
      autoCountIn: s.autoCountIn,
    };
  }, [study.song]);
  const showChart = !!study.harmony && study.views.includes('chart');
  const instrumentClef = study.instrument === 'bass' ? 'bass' : 'treble';
  const staff = showChart && chartView !== 'fingerings'
    ? chartView === 'grand' ? 'grand' : instrumentClef
    : undefined;
  useViewportClearanceMaxHeight({
    active: Boolean(staff) || (!isPortraitPhone && metronomeExpanded),
    scrollContainerRef: stickyHostRef,
    cssVarName: '--player-card-max-block-size',
    surfaceRef: stickyHostRef,
    stickyHostRef,
  });

  const activeLoopRange = sessionLoopRange ?? savedLoopRange;

  useViewportClearanceMaxHeight({
    active: isPortraitPhone && portraitControlsOpen,
    scrollContainerRef: portraitDrawerRef,
    surfaceRef: portraitSurfaceRef,
    stickyHostRef,
    gapPx: 16,
    dependencyKey: `${metronomeExpanded ? 'm1' : 'm0'}:${practiceTabId ? 'r1' : 'r0'}:${activeLoopRange ? 'l1' : 'l0'}`,
  });

  // Opening the pattern does not create a module, change the mix or switch playback engines.
  const practicePattern = practiceOverride?.revision === source.revision ? practiceOverride.pattern : undefined;
  const savedTabRamp = practiceTabId ? practiceSettings?.ramp : undefined;
  const hasActiveRamp = Boolean(savedTabRamp ?? practicePattern?.ramp ?? source.metronome?.ramp);
  const useDirectEngine = canUseDirectTabEngine(source, Boolean((source.metronome && !practiceTabId) || hasActiveRamp));
  const defaultPattern = useMemo<MetronomeMaterial>(() => ({
    ...makeMetronome(source.instrument, t('tools.metronome'), data.metronomeSound,
      practiceSettings?.metronome ? undefined : data.metronomeAccentSound),
    accent: useDirectEngine ? 'bar' : 'group',
    ...practiceSettings?.metronome,
    groupsByMeter: practiceSettings?.groupsByMeter,
    ...(savedTabRamp ? { ramp: savedTabRamp } : {}),
  }), [data.metronomeSound, data.metronomeAccentSound, practiceSettings?.groupsByMeter, practiceSettings?.metronome, savedTabRamp, source.instrument, t, useDirectEngine]);
  const setPracticePattern = useCallback(
    (next?: MetronomeMaterial) =>
      setPracticeOverride(next ? { revision: source.revision, pattern: next } : undefined),
    [source.revision],
  );

  const tab = study.tab;
  const showChordTab = chordTabOverride ?? !!source.harmony?.showChordTab;
  const [variationOverride, setVariationOverride] = useState<{ revision: string; cycles?: number }>();
  const [livePlan, setLivePlan] = useState<VariationPlan>();
  const harmony = study.harmony;
  const cyclesPerRow = variationOverride?.revision === study.revision
    ? variationOverride.cycles : harmony?.variationCycles;
  const variationsEnabled = Boolean(cyclesPerRow);
  const harmonySequence = harmony?.sequence;
  const harmonyVoicingOptions = harmony?.voicingOptions;
  const neck = harmonySequence && chordNeckFrets(data, harmonySequence.tuning);
  const handSpan = data.handSpan;
  const variationRows = useMemo(
    () => (variationsEnabled && harmonySequence ? buildVariationRows(harmonySequence, harmonyVoicingOptions, neck, handSpan) : undefined),
    [variationsEnabled, harmonySequence, harmonyVoicingOptions, neck, handSpan],
  );
  const prepared = useMemo(
    () => createVariationPlan(variationRows, cyclesPerRow),
    [variationRows, cyclesPerRow],
  );
  const plan = studyPlaying ? livePlan : prepared;
  const metronome = practicePattern ?? source.metronome ?? defaultPattern;
  const click = practiceSettings?.click ?? clickOverride ?? source.click;
  const backing = practiceSettings?.backing ?? backingOverride ?? source.backing;
  const blank = isBlankStudy(source);
  const empty = blank && clickOverride === undefined;
  // A routine's block tempo overrides the saved start, until a local ramp edit.
  const ramp = useMemo(() => {
    const saved = metronome.ramp;
    if (!saved) return;
    if (useBlockTempo && bpm !== undefined && bpm !== saved.startBpm && !localRampEdit) {
      return withRampStart(saved, bpm);
    }
    if (!practiceTabId && bpm !== undefined && saved === source.metronome?.ramp && bpm !== saved.startBpm) {
      return withRampStart(saved, bpm);
    }
    return saved;
  }, [metronome.ramp, bpm, localRampEdit, practiceTabId, source.metronome?.ramp, useBlockTempo]);
  const playbackPattern = useMemo(() => {
    if (!ramp || (!rampStep && ramp === metronome.ramp)) return metronome;
    return { ...metronome, ramp: { ...ramp, startBpm: rampBpmAt(ramp, rampStep) } };
  }, [metronome, ramp, rampStep]);
  const referenceBpm = Math.max(20, Math.min(400, Math.round(bpm ?? study.bpm)));
  const legacyReaderBpm =
    !useBlockTempo && practiceSettings?.speed && practiceSettings.speed !== 100
      ? Math.max(20, Math.min(400, Math.round(((practiceSettings.bpm ?? referenceBpm) * practiceSettings.speed) / 100)))
      : undefined;
  const persistedTabBpm = !useBlockTempo ? practiceSettings?.bpm : undefined;
  const launchTempo =
    playbackPattern.ramp?.startBpm ??
    (useBlockTempo
      ? (override ?? referenceBpm)
      : (legacyReaderBpm ?? persistedTabBpm ?? override ?? referenceBpm));
  const progress = playbackPattern.ramp && cursor && studyRampProgress(playbackPattern.ramp,
    cursor.pass, cursor.bar - cursor.timeline.bars[0]!.index, cursor.timeline.bars.length);
  const tempo = progress?.bpm ?? launchTempo;
  const clampedTempo = Math.max(20, Math.min(400, Math.round(tempo)));
  const effectiveTempo = clampedTempo;
  const speedPct = ramp ? 100 : Math.round((clampedTempo / referenceBpm) * 100);
  const looping = practiceSettings?.loop ?? loop ?? study.loop;
  const countInBars = practiceSettings?.countIn ??
    (countInOverride?.base === source.countIn ? countInOverride.bars : source.countIn);
  const exerciseSettings = useMemo(() => ({
    bpm: ramp?.startBpm ?? override ?? referenceBpm,
    metronome: ramp === metronome.ramp ? metronome : { ...metronome, ramp },
    click, backing, loop: looping, countIn: countInBars,
  }), [ramp, override, referenceBpm, metronome, click, backing, looping, countInBars]);
  const exerciseSave = useRoutineStudySave(source, defaultPattern, bpm, exerciseSettings, onExerciseSaved);
  const globalCountInOnLoopDefault = data.exercisePrefs?.tabPlayer?.countInOnLoopDefault ?? true;
  const persistedCountInOnLoop = practiceTabId
    ? practiceSettings?.countInOnLoop
    : scoreViewSettings?.countInOnLoop;
  const countInOnLoop =
    persistedCountInOnLoop ??
    countInOnLoopOverride ??
    (Boolean(tab) && globalCountInOnLoopDefault);
  const loopCountInActive = looping && countInBars > 0 && !ramp;

  const handleToggleCountInOnLoop = useCallback((next: boolean) => {
    if (ramp) return;
    if (practiceTabId) {
      patchTabPractice({ countInOnLoop: next });
    } else if (scoreViewKey && !editing) {
      setTabPractice(scoreViewKey, { ...(scoreViewSettings ?? {}), countInOnLoop: next });
    } else {
      setCountInOnLoopOverride(next);
    }
  }, [
    editing,
    patchTabPractice,
    practiceTabId,
    ramp,
    scoreViewKey,
    scoreViewSettings,
    setTabPractice,
  ]);

  const changeRamp = useCallback((next: MetronomeMaterial['ramp']) => {
    setRampStep(0);
    setLocalRampEdit(true);
    if (practiceTabId) {
      if (!next && ramp && practiceSettings?.bpm === undefined && !useBlockTempo) {
        patchTabPractice({ ramp: undefined, bpm: ramp.startBpm, speed: 100 });
      } else if (!next && ramp && useBlockTempo) {
        setOverride(ramp.startBpm);
        patchTabPractice({ ramp: undefined });
      } else {
        patchTabPractice({ ramp: next });
      }
      return;
    }
    if (!next && ramp) setOverride(ramp.startBpm);
    (onMetronomeChange ?? setPracticePattern)({ ...metronome, ramp: next });
  }, [onMetronomeChange, patchTabPractice, practiceSettings?.bpm, practiceTabId, setPracticePattern, metronome, ramp, useBlockTempo]);

  const changeTempo = useCallback((value: number) => {
    const next = Math.max(20, Math.min(ramp ? 399 : 400, Math.round(value)));
    if (ramp) changeRamp(withRampStart(ramp, next));
    else if (practiceTabId && !useBlockTempo) patchTabPractice({ bpm: next, speed: 100 });
    else setOverride(next);
  }, [patchTabPractice, practiceTabId, ramp, changeRamp, useBlockTempo]);

  const setLoop = useCallback((value: boolean) => {
    if (!practiceTabId) setSessionLoop(value);
    else if (value !== looping) patchTabPractice({ loop: value });
  }, [looping, patchTabPractice, practiceTabId]);

  const handleToggleCountIn = useCallback(() => {
    const bars = countInBars > 0 ? 0 : Math.max(1, source.countIn);
    if (practiceTabId) patchTabPractice({ countIn: bars });
    else setCountInOverride({ base: source.countIn, bars });
  }, [countInBars, patchTabPractice, practiceTabId, source.countIn]);

  // The exercise clock plays whole bars. Preserve the finer selection for direct TAB playback.
  const effectiveLoopRange = useMemo<TabLoopRange | null>(
    () => (looping && tab ? clampTabLoopRange(tab.bars, activeLoopRange, !useDirectEngine) : null),
    [activeLoopRange, looping, tab, useDirectEngine],
  );
  const bounded = useMemo<StudyRange | undefined>(
    () => (tab ? toStudyBarRange(tab.bars, effectiveLoopRange) : undefined),
    [effectiveLoopRange, tab],
  );

  const handleDirectEnded = useCallback(() => {
    onPlayingChange?.();
  }, [onPlayingChange]);

  const handleDirectError = useCallback(() => {
    setError(true);
    onPlayingChange?.();
  }, [onPlayingChange]);

  const handleDirectPassIncrement = useCallback((delta: number) => {
    cycles.current += delta;
  }, []);

  const handleLoopStateSync = useCallback((nextEnabled: boolean, nextRange: TabLoopRange | null) => {
    setLoop(nextEnabled);
    if (practiceTabId && !nextEnabled && nextRange === null) {
      setSessionLoopRange(null);
      return;
    }
    setSessionLoopRange(nextRange);
  }, [practiceTabId, setLoop]);

  // Direct playback needs written bar indices for every pulse, including a lead-in to a loop.
  const timelineRange = useDirectEngine ? undefined : bounded;
  const initial = useMemo(() => withVariations(study, resolveStudy(study, 0, timelineRange), prepared),
    [study, timelineRange, prepared]);
  const secondsToTarget = useMemo(() => playbackPattern.ramp &&
    secondsToRampTarget(study, initial.bars, playbackPattern.ramp, 100, looping),
  [study, initial.bars, playbackPattern.ramp, looping]);
  const readerPractice = useMemo(() => useDirectEngine ? {
    sourceBpm: source.tab?.bpm ?? source.bpm,
    quartersPerBeat: 4 * source.beat[0] / source.beat[1],
    countInBars,
    pulsesForBar: tabReaderPulses(initial, metronome),
  } : undefined, [countInBars, initial, metronome, source.beat, source.bpm, source.tab?.bpm, useDirectEngine]);

  const directTab = useStudyTabPlayback({
    enabled: useDirectEngine,
    bars: source.tab?.bars ?? EMPTY_TAB_BARS,
    instrument: source.instrument,
    capo: source.tab?.capo ?? 0,
    baseBpm: clampedTempo,
    speedRatio: 1,
    clickEnabled: click,
    countInBars,
    countInOnLoop,
    loopEnabled: looping,
    loopRange: effectiveLoopRange,
    pedalboard: practiceTabId ? resolveTabPlaybackRig(data, source.instrument, playbackRig) : data.pedalboard,
    metronomeSound: metronome.sound,
    metronomeAccentSound: metronome.accentSound,
    readerPractice,
    skipCountInOnSeek: Boolean(practiceTabId),
    backingEnabled: backing,
    onPracticeTick: useDirectEngine && metronomeExpanded ? setReaderTick : undefined,
    onPassIncrement: handleDirectPassIncrement,
    onCursorUpdate: setDirectCursor,
    onEnded: handleDirectEnded,
    onError: handleDirectError,
    onLoopStateSync: handleLoopStateSync,
  });

  const isPlaying = useDirectEngine ? directTab.isPlaying : Boolean(studyPlaying);
  const running = useDirectEngine ? directTab.isPlaying : Boolean(studyPlaying) && !paused;
  const combinedRunning = running || songRunning;
  const canStop = useDirectEngine ? directTab.isPlaying || directTab.hasCursor : Boolean(studyPlaying);
  const showBpmLogging = !preview && !isStandaloneReader;
  const bpmStats = useMemo(
    () => (showBpmLogging ? getExerciseStats(study.id, data.bpmLogs) : null),
    [showBpmLogging, study.id, data.bpmLogs],
  );
  const loggableBpm = isSongOnly && study.song?.sourceBpm
    ? Math.round(study.song.sourceBpm * study.song.playbackRate)
    : Math.round(effectiveTempo);

  const handleLogBpm = useCallback(() => {
    if (!showBpmLogging) return;
    logBpm(study.id, loggableBpm, subdivisionFromBeat(study.beat), study.title);
    setJustLogged(true);
    if (logTimerRef.current !== null) window.clearTimeout(logTimerRef.current);
    logTimerRef.current = window.setTimeout(() => {
      logTimerRef.current = null;
      setJustLogged(false);
    }, 1600);
  }, [logBpm, loggableBpm, showBpmLogging, study.beat, study.id, study.title]);

  const bpmLogControl = useMemo(
    () => showBpmLogging ? {
      bpm: loggableBpm,
      logged: justLogged,
      bestBpm: bpmStats?.bestBpm ?? null,
      onLog: handleLogBpm,
    } : undefined,
    [bpmStats?.bestBpm, handleLogBpm, justLogged, loggableBpm, showBpmLogging],
  );

  useEffect(() => {
    transport.current?.setMix({
      click,
      backing,
      metronome: playbackPattern,
      countIn: countInBars,
      countInOnLoop,
    });
  }, [click, backing, playbackPattern, countInBars, countInOnLoop]);

  useLayoutEffect(() => {
    if (!restoreMetronomeFocus.current) return;
    restoreMetronomeFocus.current = false;
    metronomeButtonRef.current?.focus({ preventScroll: true });
  }, [metronome, metronomeExpanded]);

  const capture = !preview && !!study.harmony && analysis;
  const { summary, read, reset, chord, stop: stopHarmonic, error: inputError, isListening } = useHarmonicAnalysis(capture && running);

  const finishStudyPlayback = useCallback(() => {
    transport.current?.stop();
    transport.current = undefined;
    setPaused(false);
    setRampStep(0);
    if (capture) stopHarmonic(performance.now());
    setLivePlan(undefined);
    setStudyPlaying(undefined);
    onPlayingChange?.();
    setCursor(undefined);
    setHybridSeekPos(null);
  }, [capture, onPlayingChange, stopHarmonic]);

  const stopAll = useCallback(() => {
    if (useDirectEngine) {
      directTab.stop();
      readerScrollRef.current?.(effectiveLoopRange?.startBar ?? 0);
      onPlayingChange?.();
      return;
    }
    finishStudyPlayback();
  }, [directTab, effectiveLoopRange, finishStudyPlayback, onPlayingChange, useDirectEngine]);

  useEffect(() => () => {
    transport.current?.stop();
    stopHarmonic(performance.now());
  }, [stopHarmonic]);

  const from = bounded?.from ?? 0;
  const to = bounded?.to ?? (tab?.bars.length ?? 1) - 1;

  // Stop clears the display cursor before the activity tracker flushes this run.
  const lastRampTempo = useRef(effectiveTempo);
  useEffect(() => {
    if (ramp && cursor && !cursor.count) lastRampTempo.current = effectiveTempo;
  }, [ramp, cursor, effectiveTempo]);

  const activityTabId = practiceTabId ?? scoreViewTabId;

  usePracticeActivityTracker({
    isActive: !isSongOnly && running && (useDirectEngine ? directCursor?.count === undefined && Boolean(directCursor) : cursor?.count === undefined && Boolean(cursor)),
    spec: preview || isSongOnly ? null : activitySource === 'tab' ? {
      itemId: activityTabId ?? study.id, title: study.title, source: 'tab', exerciseType: 'tab',
      instrument: study.instrument, route: activityTabId ? '/tabs?tab=' + encodeURIComponent(activityTabId) : '/tabs',
      category: 'tabs',
      ...workoutContext,
    } : {
      itemId: study.id, title: study.title, source: 'exercise', exerciseType: 'study',
      instrument: study.instrument, route: '/exercises?tab=' + study.id,
      category: study.tab || study.melody ? 'lead' : study.harmony ? 'chords' : study.scale ? 'fretboard' : 'rhythm',
      ...workoutContext,
    },
    sessionKey: [study.id, study.revision, workoutContext?.workoutId, launchTempo, from, to, looping, capture,
      ramp?.targetBpm, ramp?.stepBpm, ramp?.every, ramp?.unit].join(':'),
    getMetrics: () => ({
      bpm: ramp ? lastRampTempo.current : effectiveTempo, speedPct, usedLoop: looping, completedCycles: cycles.current,
      usedSpeedRamp: !!ramp,
      studyRevision: study.revision, usedGuitarInput: capture, harmonicSummary: capture ? read() : undefined,
    }),
    onSessionReset: () => { cycles.current = 0; reset(Boolean(transport.current) || directTab.isPlaying); },
  });

  const startStudyPlayback = useCallback(() => {
    if (isSongOnly) {
      songTransportRef.current?.(true);
      return;
    }
    if (blank && !metronome) return;
    songTransportRef.current?.(false);
    setError(false);
    if (useDirectEngine) {
      if (directTab.startOrResume()) onPlayingChange?.(source);
      return;
    }
    try {
      if (paused) {
        transport.current?.resume();
        setPaused(false);
        return;
      }
      priorPass.current = 0;
      const resolvedPedalboard = practiceTabId
        ? resolveTabPlaybackRig(data, source.instrument, playbackRig)
        : data.pedalboard;
      const studyAudioData = resolvedPedalboard === data.pedalboard ? data : { ...data, pedalboard: resolvedPedalboard };
      transport.current = playStudy({ ...source, bpm: effectiveTempo, countIn: countInBars, loop: looping, click, backing, metronome: playbackPattern }, bounded, studyAudioData, frame => {
        cycles.current += frame.pass - priorPass.current;
        priorPass.current = frame.pass;
        setCursor(prev => (
          prev &&
          prev.bar === frame.bar &&
          prev.step === frame.step &&
          prev.pulse === frame.pulse &&
          prev.beat === frame.beat &&
          prev.metronomeTick === frame.metronomeTick &&
          prev.chord === frame.chord &&
          prev.occurrence === frame.occurrence &&
          prev.timeline === frame.timeline &&
          prev.pass === frame.pass &&
          prev.count === frame.count &&
          prev.timeline.response === frame.timeline.response &&
          prev.notes === frame.notes
            ? prev
            : frame
        ));
      }, () => { cycles.current++; finishStudyPlayback(); }, capture ? chord : undefined, prepared ?? null, countInOnLoop);
      setLivePlan(prepared);
      setStudyPlaying(source);
      onPlayingChange?.(source);
    } catch {
      finishStudyPlayback();
      setError(true);
    }
  }, [backing, blank, bounded, capture, chord, click, countInBars, countInOnLoop, data, directTab, effectiveTempo, finishStudyPlayback, isSongOnly, looping, metronome, onPlayingChange, paused, playbackPattern, playbackRig, practiceTabId, prepared, source, useDirectEngine]);

  const pausePlayback = useCallback(() => {
    if (isSongOnly) {
      songTransportRef.current?.(false);
      return;
    }
    if (useDirectEngine) {
      directTab.pause();
      return;
    }
    if (!transport.current) return;
    transport.current.pause();
    if (capture) stopHarmonic(performance.now());
    setPaused(true);
  }, [capture, directTab, isSongOnly, stopHarmonic, useDirectEngine]);

  const handleRegisterSongTransport = useCallback((setter: ((playing: boolean) => void) | null) => {
    songTransportRef.current = setter;
  }, []);

  const handleSongPlayingChange = useCallback((playing: boolean) => {
    setSongRunning(playing);
    if (playing && !isSongOnly && running) {
      if (useDirectEngine) directTab.pause();
      else if (transport.current) {
        transport.current.pause();
        setPaused(true);
      }
    }
  }, [directTab, isSongOnly, running, useDirectEngine]);

  useImperativeHandle(
    controlsRef,
    () => ({ play: startStudyPlayback, pause: pausePlayback, stop: stopAll }),
    [pausePlayback, startStudyPlayback, stopAll],
  );

  const onRunningChangeRef = useRef(onRunningChange);
  const prevRunningRef = useRef(false);
  useEffect(() => {
    onRunningChangeRef.current = onRunningChange;
  }, [onRunningChange]);

  useEffect(() => {
    if (combinedRunning === prevRunningRef.current) return;
    prevRunningRef.current = combinedRunning;
    onRunningChangeRef.current?.(combinedRunning);
  }, [combinedRunning]);

  useEffect(() => () => {
    if (prevRunningRef.current) {
      prevRunningRef.current = false;
      onRunningChangeRef.current?.(false);
    }
  }, []);

  const handlePlayPause = useCallback(() => {
    if (running) pausePlayback();
    else startStudyPlayback();
  }, [pausePlayback, running, startStudyPlayback]);

  useScreenShortcuts(shortcutScope ?? 'study', handlePlayPause, !empty);

  const toggleMetronome = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    releasePointerFocus(event);
    setReaderTick(undefined);
    setMetronomeExpanded(prev => !prev);
  }, []);

  const toggleTempo = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    releasePointerFocus(event);
    setTempoExpandedOverride(prev => !(prev ?? (!isPhone || isMetronomeOnly)));
  }, [isMetronomeOnly, isPhone]);

  const closeTempoTray = useCallback(() => {
    setTempoExpandedOverride(false);
    tempoToggleBtnRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    hybridBarRef.current = cursor?.bar ?? hybridSeekPos?.bar;
  }, [cursor?.bar, hybridSeekPos?.bar]);

  const handleToggleLoop = useCallback(() => {
    if (looping) {
      setLoop(false);
      setSessionLoopRange(null);
      if (useDirectEngine) directTab.applyLoopChange(false, null);
      else if (studyPlaying) finishStudyPlayback();
      return;
    }
    if (savedLoopRange && tab && tab.bars.length > 0) {
      const restored = clampTabLoopRange(tab.bars, savedLoopRange, !useDirectEngine);
      setLoop(true);
      setSessionLoopRange(null);
      if (useDirectEngine) directTab.applyLoopChange(true, restored);
      else if (studyPlaying) finishStudyPlayback();
      return;
    }
    const preferredBar = useDirectEngine ? undefined : hybridBarRef.current;
    const nextRange = tab && tab.bars.length > 0 ? directTab.createDefaultLoop(preferredBar) : null;
    setLoop(true);
    setSessionLoopRange(nextRange);
    if (useDirectEngine) directTab.applyLoopChange(true, nextRange);
    else if (studyPlaying) finishStudyPlayback();
  }, [directTab, finishStudyPlayback, looping, savedLoopRange, setLoop, studyPlaying, tab, useDirectEngine]);

  const handleLoopRangeChange = useCallback((next: TabLoopRange) => {
    if (practiceTabId) {
      setSessionLoopRange(null);
      patchTabPractice({
        loop: true,
        loopRangeByTrack: {
          ...(practiceSettings?.loopRangeByTrack ?? {}),
          [trackLoopKey]: next,
        },
      });
    } else {
      setLoop(true);
      setSessionLoopRange(next);
    }
    if (useDirectEngine) {
      directTab.applyLoopChange(true, next);
    } else if (studyPlaying) {
      finishStudyPlayback();
    }
  }, [directTab, finishStudyPlayback, patchTabPractice, practiceSettings, practiceTabId, setLoop, studyPlaying, trackLoopKey, useDirectEngine]);

  const handleClearLoopRange = useCallback(() => {
    setSessionLoopRange(null);
    if (practiceTabId && practiceSettings?.loopRangeByTrack?.[trackLoopKey]) {
      const remaining = { ...practiceSettings.loopRangeByTrack };
      delete remaining[trackLoopKey];
      patchTabPractice({
        loopRangeByTrack: Object.keys(remaining).length > 0 ? remaining : undefined,
      });
    }
    if (useDirectEngine) {
      directTab.applyLoopChange(looping, null);
    } else if (studyPlaying) {
      finishStudyPlayback();
    }
  }, [directTab, finishStudyPlayback, looping, patchTabPractice, practiceSettings, practiceTabId, studyPlaying, trackLoopKey, useDirectEngine]);

  const handleJumpToPos = useCallback((pos: TabPos) => {
    if (useDirectEngine) {
      directTab.jumpToPos(pos);
      return;
    }
    const { startPos, nextLoopEnabled, nextLoopRange } = resolveSeekWithLoop(
      pos,
      looping,
      effectiveLoopRange,
    );
    if (studyPlaying) finishStudyPlayback();
    if (nextLoopEnabled !== looping) setLoop(nextLoopEnabled);
    if (practiceTabId && !nextLoopEnabled && nextLoopRange === null) {
      setSessionLoopRange(null);
    } else if (nextLoopRange !== effectiveLoopRange) {
      setSessionLoopRange(nextLoopRange);
    }
    setHybridSeekPos(startPos);
  }, [directTab, effectiveLoopRange, finishStudyPlayback, looping, practiceTabId, setLoop, studyPlaying, useDirectEngine]);

  const handleResetMetronome = useCallback(() => {
    restoreMetronomeFocus.current = true;
    setLocalRampEdit(false);
    if (!studyPlaying) setRampStep(0);
    setPracticePattern(undefined);
  }, [setPracticePattern, studyPlaying]);

  const handleResetTabPractice = useCallback(() => {
    if (!practiceTabId) return;
    restoreMetronomeFocus.current = true;
    setSessionLoopRange(null);
    setOverride(undefined);
    setCountInOnLoopOverride(undefined);
    setRampStep(0);
    setLocalRampEdit(false);
    const preserved: TabPracticeSettings = {};
    if (practiceSettings?.scoreView) preserved.scoreView = practiceSettings.scoreView;
    if (practiceSettings?.notes) preserved.notes = practiceSettings.notes;
    setTabPractice(practiceTabId, Object.keys(preserved).length > 0 ? preserved : null);
  }, [practiceSettings, practiceTabId, setTabPractice]);

  const handleVariationCyclesChange = useCallback(
    (cycles?: number) => setVariationOverride({ revision: study.revision, cycles }),
    [study.revision],
  );

  const handleVariationCommand = useCallback(
    (action: 'hold' | 'next') => setLivePlan(transport.current?.changeVariation(action)),
    [],
  );

  const changeReaderPattern = useCallback(({ sound, accentSound, note, accent, overrides, groupsByMeter }: MetronomeMaterial) => {
    patchTabPractice({ groupsByMeter, metronome: { sound, accentSound, note, accent, overrides } });
  }, [patchTabPractice]);
  const handleMetronomePatternChange = practiceTabId ? changeReaderPattern : onMetronomeChange ?? setPracticePattern;

  const timeline = cursor?.timeline ?? initial;
  const { scale, chords, tab: displayedTab } = timeline;
  const longChart = showChart && (chords.length > 6 || !!plan || showChordTab);
  const occurrence = cursor && timeline.occurrences[cursor.occurrence ?? 0];
  const selected = cursor?.chord ?? (!studyPlaying && selection < chords.length ? selection : 0);
  const activeChord = occurrence?.chord ?? chords[selected];
  const grip = longChart && !study.scale ? activeChord?.frets : null;
  const tuning = grip ? study.harmony!.sequence.tuning : study.tuning;
  const held = grip?.filter((fret): fret is number => fret !== null && fret > 0);
  const heldMin = held?.length ? Math.min(...held) : undefined;
  const heldMax = held?.length ? Math.max(...held) : undefined;
  const fretWindow: readonly [number, number] = useMemo(
    () => (heldMin !== undefined && heldMax !== undefined ? [heldMin, heldMax] : study.frets),
    [heldMin, heldMax, study.frets],
  );
  const focusFret = grip ? Math.round((fretWindow[0] + fretWindow[1]) / 2) : study.frets[0];
  const chordNow = activeChord?.chord;
  const scaleCollection = scale.collection;
  const hasScale = Boolean(study.scale);
  const accidentalStyle = study.scale?.settings.accidentalStyle;

  const noteName = useCallback((pitch: number) => {
    const pc = pitch % 12;
    return (hasScale ? scaleCollection.noteNameByPc.get(pc) : undefined)
      ?? formatChordNote(pc, accidentalStyle, chordNow);
  }, [accidentalStyle, chordNow, hasScale, scaleCollection]);

  const tones = useMemo(
    () => (chordNow && (!study.scale || study.tones.length) ? selectedTones(study, chordNow) : scaleCollection.pitchClasses),
    [chordNow, scaleCollection.pitchClasses, study],
  );
  const activeMidiNotes = cursor?.notes && cursor.notes.length > 0 ? cursor.notes : EMPTY_MIDI_NOTES;
  const rootPc = chordNow?.rootPc ?? scaleCollection.rootPc;
  const getFretboardNote = useCallback((string: number, fret: number, midi: number) => {
    const pc = midi % 12;
    if (grip ? grip[string] !== fret : !scale.allowed(string, fret) || !tones.includes(pc)) return null;
    const label = noteName(pc);
    return {
      label, title: label, variant: pc === rootPc ? ('root' as const) : ('scale' as const),
      isPentatonic: false, isChordTone: activeMidiNotes.includes(midi),
    };
  }, [activeMidiNotes, grip, noteName, rootPc, scale, tones]);

  const activeBarIndex = useDirectEngine
    ? (directCursor?.bar ?? from)
    : (cursor?.bar ?? hybridSeekPos?.bar ?? from);
  const bars = clickBars(timeline, metronome);
  const currentBar = bars.find(b => b.index === activeBarIndex) ?? bars[Math.max(0, activeBarIndex - from)];
  const meter =
    currentBar && currentBar.index === activeBarIndex
      ? currentBar.meter
      : displayedTab
        ? studyMeterAt(study, activeBarIndex)
        : (currentBar?.meter ?? study.meters[0]!);
  const beat = useDirectEngine ? (directCursor ? directCursor.beat : -1) : (cursor?.beat ?? -1);
  const countIn = useDirectEngine ? directCursor?.count : cursor?.count;
  const passCount = useDirectEngine ? (directCursor?.pass ?? 0) : (cursor?.pass ?? 0);

  const slots = useMemo(
    () => (study.views.includes('grid') ? beatGrid(study, timeline, activeBarIndex, meter.beats, meter.unit) : undefined),
    [activeBarIndex, meter.beats, meter.unit, study, timeline],
  );
  const perBeat = slots ? slots.length / meter.beats : 0;
  const markers = useMemo(() => {
    const set = new Set<number>();
    let position = 0;
    for (const group of meter.groups) { set.add(position); position += group; }
    return set;
  }, [meter.groups]);

  const metronomeButton = useMemo(
    () => !onMetronomeChange && (
      <button
        ref={metronomeButtonRef}
        type="button"
        className={`${toolbarStyles.tbBtn} ${toolbarStyles.patternButton}`}
        aria-label={t('tools.metronome')}
        title={t('metronome.pulsePattern')}
        aria-expanded={metronomeExpanded}
        aria-controls={metronomeExpanded ? metronomePanelId : undefined}
        onClick={toggleMetronome}
      >
        <MetronomeIcon />
        <span className="material-symbols-outlined" aria-hidden="true">
          {metronomeExpanded ? 'expand_less' : 'expand_more'}
        </span>
      </button>
    ),
    [metronomeExpanded, metronomePanelId, onMetronomeChange, t, toggleMetronome],
  );

  const hasBackingSource = Boolean(tab || study.harmony || study.rhythm || study.melody);
  const tempoDisabled = isPlaying && !useDirectEngine;
  const tempoInput = useMemo(
    () => (
      <MetronomeTempoControls
        bpm={clampedTempo}
        bounds={{ min: 20, max: ramp ? 399 : 400 }}
        disabled={tempoDisabled}
        onBpmChange={changeTempo}
        readout={<StudyTempo beat={study.beat} value={clampedTempo} disabled={tempoDisabled} onChange={changeTempo} />}
      />
    ),
    [changeTempo, clampedTempo, ramp, study.beat, tempoDisabled],
  );
  const inlineTempoField = useMemo(
    () => <StudyTempo beat={study.beat} value={clampedTempo} disabled={tempoDisabled} compact onChange={changeTempo} />,
    [changeTempo, clampedTempo, study.beat, tempoDisabled],
  );
  const tempoActions = useMemo(
    () => (
      <MetronomeTempoControls
        bpm={clampedTempo}
        bounds={{ min: 20, max: ramp ? 399 : 400 }}
        disabled={tempoDisabled}
        onBpmChange={changeTempo}
        hideReadout
      />
    ),
    [changeTempo, clampedTempo, ramp, tempoDisabled],
  );

  const handleCreateExerciseClick = useCallback(() => {
    onCreateExercise?.({ from, to });
  }, [from, onCreateExercise, to]);

  const mix = useMemo(
    () => onMetronomeChange ? undefined : {
      click, backing: hasBackingSource ? backing : undefined,
      onClickChange: practiceTabId ? (enabled: boolean) => patchTabPractice({ click: enabled }) : setClickOverride,
      onBackingChange: practiceTabId ? (enabled: boolean) => patchTabPractice({ backing: enabled }) : setBackingOverride,
    },
    [backing, click, hasBackingSource, onMetronomeChange, patchTabPractice, practiceTabId],
  );

  const commitReaderSpeed = useCallback(() => {
    void flushPracticeToDisk();
  }, []);

  const handlePlaybackRigChange = useCallback(
    (choice: typeof playbackRig) => patchTabPractice({ playbackRig: choice }),
    [patchTabPractice],
  );

  const readerControlsValue = useMemo(
    () => practiceTabId ? {
      playbackRig, savedRigs: data.savedRigs,
      onPlaybackRigChange: handlePlaybackRigChange,
      onSpeedCommit: commitReaderSpeed,
      onGoToStart: () => {
        readerScrollRef.current?.(0);
        handleJumpToPos({ bar: 0, step: 0 });
      },
    } : undefined,
    [commitReaderSpeed, data.savedRigs, handleJumpToPos, handlePlaybackRigChange, playbackRig, practiceTabId],
  );

  const tempoPresets = useMemo<StudyTempoPresetConfig | undefined>(
    () =>
      tab && !ramp
        ? {
            targetBpm: clampedTempo,
            referenceBpm,
            speedPct,
            disabled: tempoDisabled,
            onSelectBpm: changeTempo,
          }
        : undefined,
    [changeTempo, clampedTempo, ramp, referenceBpm, speedPct, tab, tempoDisabled],
  );

  const isSpeedModified = Boolean(tempoPresets && tempoPresets.targetBpm !== tempoPresets.referenceBpm);
  const tempoControlNode = useMemo(
    () => (
      <div className={toolbarStyles.tempoControl}>
        {inlineTempoField}
        <button
          ref={tempoToggleBtnRef}
          type="button"
          className={`${toolbarStyles.tbBtn} ${toolbarStyles.patternButton} ${
            isSpeedModified && !tempoExpanded ? toolbarStyles.tbBtnActive : ''
          }`}
          aria-label={isSpeedModified && tempoPresets ? `${t('common.tempo')} · ${tempoPresets.speedPct}%` : t('common.tempo')}
          title={t('tabPlayer.tempoAndSpeed')}
          aria-expanded={tempoExpanded}
          aria-controls={tempoExpanded ? tempoTrayId : undefined}
          onClick={toggleTempo}
        >
          {isSpeedModified && !tempoExpanded && tempoPresets && (
            <span className={`${toolbarStyles.tempoPctHint} mono-tabular`}>{tempoPresets.speedPct}%</span>
          )}
          <span className="material-symbols-outlined" aria-hidden="true">
            {tempoExpanded ? 'expand_less' : 'expand_more'}
          </span>
        </button>
      </div>
    ),
    [inlineTempoField, isSpeedModified, t, tempoExpanded, tempoPresets, tempoTrayId, toggleTempo],
  );

  const toolbarElement = useMemo(
    () => (
      <div data-study-toolbar="true" className={toolbarStyles.toolbarHost}>
        <StudyToolbar
          running={running}
          canStop={canStop}
          looping={looping}
          canToggleLoopLive={useDirectEngine}
          countInBars={countInBars}
          isPlaying={isPlaying}
          metronomeExpanded={metronomeExpanded}
          isPortraitPhone={isPortraitPhone}
          isPhoneLandscape={isPhoneLandscape}
          controlsOpen={portraitControlsOpen}
          controlsDrawerId={portraitDrawerId}
          controlsBtnRef={portraitControlsBtnRef}
          onToggleControls={handleTogglePortraitControls}
          tempoControl={isPortraitPhone ? undefined : tempoControlNode}
          tempoInput={tempoInput}
          tempoPresets={tempoPresets}
          metronomeButton={metronomeButton}
          bpmLog={bpmLogControl}
          mix={mix}
          readerControls={readerControlsValue}
          showCreateExercise={Boolean(onCreateExercise)}
          onPlayPause={handlePlayPause}
          onStop={stopAll}
          onToggleLoop={handleToggleLoop}
          onToggleCountIn={handleToggleCountIn}
          onCreateExerciseClick={onCreateExercise ? handleCreateExerciseClick : undefined}
          loopButtonRef={loopButtonRef}
        />
      </div>
    ),
    [
      bpmLogControl, canStop, countInBars,
      handleCreateExerciseClick, handlePlayPause, handleToggleCountIn, handleToggleLoop, handleTogglePortraitControls,
      isPhoneLandscape, isPlaying, isPortraitPhone, looping, metronomeButton, metronomeExpanded, mix, onCreateExercise,
      portraitControlsOpen, portraitDrawerId, readerControlsValue, running, stopAll,
      tempoControlNode, tempoInput, tempoPresets, useDirectEngine,
    ],
  );

  const tempoTrayElement = useMemo(
    () =>
      !isPortraitPhone && tempoExpanded ? (
        <StudyTempoTray
          id={tempoTrayId}
          tempoActions={tempoActions}
          tempoPresets={tempoPresets}
          bpmLog={bpmLogControl}
          onClose={closeTempoTray}
        />
      ) : null,
    [bpmLogControl, closeTempoTray, isPortraitPhone, tempoActions, tempoExpanded, tempoPresets, tempoTrayId],
  );

  const desktopReaderSecondary = useMemo(
    () =>
      !isPhone && practiceTabId ? (
        <StudyReaderActions
          playbackRig={playbackRig}
          savedRigs={data.savedRigs}
          onPlaybackRigChange={handlePlaybackRigChange}
          showCreateExercise={Boolean(onCreateExercise)}
          onCreateExerciseClick={onCreateExercise ? handleCreateExerciseClick : undefined}
        />
      ) : null,
    [data.savedRigs, handleCreateExerciseClick, handlePlaybackRigChange, isPhone, onCreateExercise, playbackRig, practiceTabId],
  );

  const showTab = study.views.includes('tab') && Boolean(displayedTab);
  const handleTabNotesChange = useCallback((next: string) => {
    patchTabPractice({ notes: next || undefined });
  }, [patchTabPractice]);
  const notes = useMemo(() => showNotes && (
    practiceTabId ? (
      <ExerciseNotes
        key={practiceTabId}
        exerciseId={practiceTabId}
        description={study.cues}
        inline={showTab}
        value={practiceSettings?.notes ?? ''}
        onChange={handleTabNotesChange}
      />
    ) : (
      <ExerciseNotes key={study.id} exerciseId={study.id} description={study.cues} inline={showTab} />
    )
  ), [handleTabNotesChange, practiceSettings?.notes, practiceTabId, showNotes, showTab, study.id, study.cues]);

  const activeLoopSpan = useMemo(
    () => (effectiveLoopRange && displayedTab ? formatTabLoopSpan(displayedTab.bars, effectiveLoopRange) : null),
    [displayedTab, effectiveLoopRange],
  );

  const barCounter = useMemo(
    () => resolveStudyBarCounter(displayedTab?.bars, timeline.bars, activeBarIndex),
    [activeBarIndex, displayedTab?.bars, timeline.bars],
  );
  const hybridActiveCursor = !useDirectEngine
    ? (cursor && cursor.step >= 0 ? { bar: cursor.bar, step: cursor.step } : hybridSeekPos)
    : null;

  if (isSongOnly && study.song && songWidgetConfig) {
    return (
      <div className={styles.stack}>
        {notes}
        {preview ? (
          <SongPreviewCard song={study.song} />
        ) : (
          <SessionSongWidget
            widget={songWidgetConfig}
            workoutContext={workoutContext}
            onPlayingChange={handleSongPlayingChange}
            onRegisterTransport={handleRegisterSongTransport}
          />
        )}
        {showBpmLogging && (
          <Card className={styles.row}>
            <Button
              variant="secondary"
              size="sm"
              icon={justLogged ? 'check' : 'bookmark_add'}
              title={bpmStats?.bestBpm ? `${t('metronome.logBpm', { bpm: loggableBpm })} (${bpmStats.bestBpm})` : undefined}
              onClick={handleLogBpm}
            >
              {justLogged ? t('metronome.logged') : t('metronome.logBpm', { bpm: loggableBpm })}
            </Button>
          </Card>
        )}
        {showBpmLogging && bpmStats && <SessionBpmTrendCard stats={bpmStats} />}
        {study.views.includes('fretboard') && (
          <Card className={styles.stack}>
            <div className={styles.row}>
              {study.scale && !chordNow && <strong>{scaleCollection.displayTitle}</strong>}
              <strong>{tones.map(noteName).join(' · ')}</strong>
              <span className={styles.note}>{formatTuningSummary(tuning, data.savedTunings)}</span>
            </div>
            <Fretboard
              tuning={tuning} numFrets={24} gaugeOffset={study.instrument === 'bass' ? 2 : 0}
              ariaLabel={t(study.instrument === 'bass' ? 'fretboard.bassAria' : 'fretboard.guitarAria')}
              leftHanded={data.leftHandedMode} activeFretWindow={fretWindow} focusFret={focusFret}
              getNote={getFretboardNote}
            />
          </Card>
        )}
      </div>
    );
  }

  if (empty) {
    return (
      <div className={styles.stack}>
        {notes}
        <Card className={styles.row}>
          <p className={styles.note}>{t('study.empty')}</p>
          {onEdit && <Button variant="secondary" size="sm" icon="add" onClick={onEdit}>{t('study.addModule')}</Button>}
          <Switch checked={false} ariaLabel={t('metronome.click')}
            offLabel={t('metronome.click')} onChange={() => {
              restoreMetronomeFocus.current = true;
              setClickOverride(true);
              if (isPortraitPhone) setPortraitControlsOpen(true);
              setMetronomeExpanded(true);
            }} />
        </Card>
      </div>
    );
  }

  const chartViewControl = showChart && (
    <label className={styles.chartView}>{t('study.chart')}
      <select value={chartView} onChange={e => updateExercisePrefs('chords', {
        chartView: normalizeChordChartView(e.target.value),
      })}>
        <option value="fingerings">{t('study.chartFingerings')}</option>
        <option value="staff">{t(instrumentClef === 'bass' ? 'study.chartBass' : 'study.chartTreble')}</option>
        <option value="grand">{t('study.chartGrand')}</option>
      </select>
    </label>
  );

  const variationControlsNode = harmony && (!editing || cyclesPerRow) ? (
    <VariationControls
      editing={editing}
      cycles={cyclesPerRow}
      disabled={isPlaying}
      plan={plan}
      onChange={handleVariationCyclesChange}
      iteration={occurrence?.iteration ?? 0}
      row={occurrence?.variation ?? 0}
      offset={timeline.offset}
      command={handleVariationCommand}
    />
  ) : null;

  const metronomePanelNode = (metronomeExpanded || (onMetronomeChange && source.metronome)) ? (
    <div
      id={metronomePanelId}
      data-metronome-panel={metronomeExpanded ? 'true' : undefined}
      className={!isPortraitPhone && metronomeExpanded ? styles.patternPanel : undefined}
    >
      <StudyMetronome study={study} value={metronome} meter={meter}
        activeTick={useDirectEngine ? (running && !countIn ? readerTick : undefined) : cursor?.metronomeTick}
        elapsedTicks={currentBar?.elapsedTicks} elapsedGroups={currentBar?.elapsedGroups}
        expanded={metronomeExpanded} onChange={handleMetronomePatternChange}>
        {!practiceTabId && practicePattern && (
          <Button variant="ghost" size="sm" icon="restart_alt"
            disabled={isPlaying && practicePattern.ramp !== source.metronome?.ramp}
            aria-label={t('common.reset') + ' · ' + t('tools.metronome')}
            onClick={handleResetMetronome}>{t('common.reset')}</Button>
        )}
      </StudyMetronome>
      {!onMetronomeChange && (
        <StudyRampControls
          ramp={ramp}
          bpm={clampedTempo}
          playing={isPlaying}
          completed={progress?.completed}
          secondsToTarget={secondsToTarget}
          onSeek={setRampStep}
          onChange={changeRamp}
          extraControls={Boolean(tab) && (
            <Switch
              checked={countInOnLoop}
              disabled={Boolean(ramp)}
              title={!loopCountInActive ? t('study.countInOnLoopHint') : undefined}
              ariaLabel={t('study.countInOnLoop')}
              onLabel={t('study.countInOnLoop')}
              offLabel={t('study.countInOnLoop')}
              onChange={handleToggleCountInOnLoop}
            />
          )}
          trailingActions={practiceTabId && (
            <Button
              variant="ghost"
              size="sm"
              icon="restart_alt"
              disabled={!practiceSettings || !Object.keys(practiceSettings).some(key => key !== 'scoreView' && key !== 'notes')}
              onClick={handleResetTabPractice}
            >
              {t('tabs.resetPractice')}
            </Button>
          )}
        />
      )}
    </div>
  ) : null;

  const activeLoopPillNode = activeLoopSpan ? (
    <div className={toolbarStyles.statusRight}>
      <span className={`${toolbarStyles.loopPill} mono-tabular`}>
        <span>{t('timeline.loopRangeBadge', { start: activeLoopSpan.from, end: activeLoopSpan.to })}</span>
        <button
          type="button"
          className={toolbarStyles.loopClearBtn}
          aria-label={t('study.clearRange')}
          title={t('study.clearRange')}
          onClick={() => {
            handleClearLoopRange();
            loopButtonRef.current?.focus();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </span>
    </div>
  ) : null;

  const statusStripContent = (
    <>
      <div className={toolbarStyles.statusLeft}>
        <strong className={toolbarStyles.meterBadge}>{meter.beats}/{meter.unit}</strong>
        {meter.groups.length > 1 && meter.groups.some(g => g > 1) && (
          <span className={styles.note}>{meter.groups.join('+')}</span>
        )}
        {barCounter.barCount > 1 && (
          <span className="mono-tabular">
            {t('syncedTab.barCounter', { bar: barCounter.current, total: barCounter.total })}
          </span>
        )}
        {countIn ? (
          <b>{t('songs.countIn')} · {countIn}</b>
        ) : (
          <div className={styles.beats}>
            {Array.from({ length: meter.beats }, (_, i) => (
              <span key={i} data-accent={markers.has(i)} data-active={beat === i}>{i + 1}</span>
            ))}
          </div>
        )}
        {isPlaying && <span className="mono-tabular">{t('harmonic.reps')} · {1 + passCount}</span>}
        {study.echo && <span>{t(timeline.response ? 'study.echoNow' : 'displacement.listen')}</span>}
      </div>
      {activeLoopPillNode}
    </>
  );

  const showPortraitDrawerVariations = isPortraitPhone && Boolean(variationControlsNode) && !cyclesPerRow;

  return (
    <div
      className={styles.stack}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (isInsideNestedDialog(event.target, event.currentTarget)) return;
        if (
          isPortraitPhone &&
          portraitControlsOpen &&
          stickyHostRef.current?.contains(event.target as Node)
        ) {
          if (
            (event.target instanceof Element && event.target.closest('[popover]:popover-open')) ||
            stickyHostRef.current.querySelector('[popover]:popover-open')
          ) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          setPortraitControlsOpen(false);
          portraitControlsBtnRef.current?.focus({ preventScroll: true });
          return;
        }
        if (
          !isPortraitPhone &&
          tempoExpanded &&
          tempoToggleBtnRef.current?.contains(event.target as Node)
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeTempoTray();
          return;
        }
        if (effectiveLoopRange && !isInteractiveFieldTarget(event.target)) {
          event.preventDefault();
          event.stopPropagation();
          handleClearLoopRange();
        }
      }}
    >
      {!showTab && notes}

      <div
        ref={stickyHostRef}
        data-study-sticky-host="true"
        className={`${toolbarStyles.stickyHost} ${isStuck ? toolbarStyles.stickyHostStuck : ''}`}
      >
        <Card className={[
          toolbarStyles.toolbarCard,
          longChart ? styles.progressionControls : '',
          staff ? styles.staffControls : '',
        ].filter(Boolean).join(' ')}>
          <div
            ref={portraitSurfaceRef}
            className={
              isPortraitPhone
                ? mobilePrimitives.portraitSurface
                : !isPhone
                  ? toolbarStyles.desktopControlSurface
                  : toolbarStyles.toolbarSurfaceContents
            }
          >
            {isPortraitPhone ? (
              <>
                {toolbarElement}

                {portraitControlsOpen && (
                  <div className={mobilePrimitives.drawerShell}>
                    <div
                      ref={portraitDrawerRef}
                      id={portraitDrawerId}
                      data-study-controls-drawer="true"
                      className={mobilePrimitives.drawerBody}
                    >
                      <MobileStudyControlsPanel
                        isPlaying={isPlaying}
                        exerciseSave={exerciseSave}
                        countInBars={countInBars}
                        tempoInput={tempoInput}
                        tempoPresets={tempoPresets}
                        metronomeButton={metronomeButton}
                        metronomePanel={metronomePanelNode}
                        bpmLog={bpmLogControl}
                        mix={mix}
                        readerControls={readerControlsValue}
                        showCreateExercise={Boolean(onCreateExercise)}
                        onToggleCountIn={handleToggleCountIn}
                        onCreateExerciseClick={onCreateExercise ? handleCreateExerciseClick : undefined}
                        showChordTab={Boolean(study.harmony && !editing)}
                        chordTabEnabled={showChordTab}
                        onChordTabChange={setChordTabOverride}
                        showHeatmap={Boolean(study.harmony) && !preview}
                        heatmapEnabled={analysis}
                        onHeatmapChange={setAnalysis}
                        chartViewControl={chartViewControl}
                        variationControls={showPortraitDrawerVariations ? variationControlsNode : undefined}
                      />
                    </div>
                  </div>
                )}

                <div className={toolbarStyles.statusStrip}>
                  {statusStripContent}
                  {!activeLoopSpan && meter.beats <= 6 && (
                    <StudyTempoReadout
                      beat={study.beat}
                      bpm={effectiveTempo}
                      className={`${toolbarStyles.mobileSpeedBpmReadout} ${toolbarStyles.portraitStatusBpm}`}
                    />
                  )}
                  {!showPortraitDrawerVariations && variationControlsNode}
                </div>
              </>
            ) : (
              <>
                <div className={isPhoneLandscape ? toolbarStyles.landscapeHeaderRow : toolbarStyles.desktopHeaderRow}>
                  {toolbarElement}
                  <div className={toolbarStyles.inlineStatus}>{statusStripContent}</div>
                </div>
                {(tempoTrayElement || desktopReaderSecondary || exerciseSave) && (
                  <div className={toolbarStyles.secondaryRow}>
                    {tempoTrayElement}
                    {desktopReaderSecondary}
                    {exerciseSave}
                  </div>
                )}
                {(Boolean(study.harmony && !editing) ||
                  (Boolean(study.harmony) && !preview) ||
                  (!isPhoneLandscape && !desktopReaderSecondary && Boolean(onCreateExercise)) ||
                  Boolean(variationControlsNode) ||
                  Boolean(chartViewControl)) && (
                  <StudyContextActions
                    isPlaying={isPlaying}
                    showCreateExercise={!isPhoneLandscape && !desktopReaderSecondary && Boolean(onCreateExercise)}
                    onCreateExerciseClick={onCreateExercise ? handleCreateExerciseClick : undefined}
                    showChordTab={Boolean(study.harmony && !editing)}
                    chordTabEnabled={showChordTab}
                    onChordTabChange={setChordTabOverride}
                    showHeatmap={Boolean(study.harmony) && !preview}
                    heatmapEnabled={analysis}
                    onHeatmapChange={setAnalysis}
                  >
                    {variationControlsNode}
                    {chartViewControl}
                  </StudyContextActions>
                )}
              </>
            )}
          </div>

          {!isPortraitPhone && metronomePanelNode}

          {error && <p role="alert">{t('displacement.audioError')}</p>}
          {capture && <p className={styles.note}>{inputError || (isListening ? t('rhythm.live') + ' · ' : '') + t('harmonic.estimate')}</p>}

          {longChart || staff ? (
            <ProgressionChart staff={staff}
              plan={plan} occurrence={cursor?.occurrence} study={study} timeline={timeline} selected={selected} onSelect={setSelection}
              pass={isPlaying ? passCount : undefined} range={bounded} looping={looping} leftHanded={Boolean(data.leftHandedMode)} />
          ) : showChart && (
            <div className={styles.chart}>
              {chords.map(({ symbol, frets, chord }, i) => (
                <button type="button" key={i} aria-pressed={selected === i} onClick={() => setSelection(i)}>
                  <b>{symbol}</b>
                  {chord.rootless && <>{' '}<small>{t('chords.editor.rootless')}</small></>}
                  {' '}<small>{study.harmony!.durations[i]!.join('/')}</small>
                  {frets && <>{' '}<small>{formatFretTab(frets)}</small></>}
                </button>
              ))}
            </div>
          )}

          {slots && Number.isInteger(perBeat) && perBeat > 0 ? (
            <div className={styles.pulseGrid} role="group" aria-label={t('study.grid')}
              style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc(${perBeat * (study.melody ? 1.6 : 1)}rem + 2px)), 1fr))` }}>
              {Array.from({ length: meter.beats }, (_, i) => (
                <div key={i} className={styles.pulseGroup} data-current={beat === i} data-pitched={Boolean(study.melody)}>
                  {slots.slice(i * perBeat, (i + 1) * perBeat).map((slot, j) => {
                    const note = slot.pitch === undefined ? undefined : noteName(slot.pitch);
                    const label = note ?? t(slot.mark);
                    return (
                      <span key={j} role="img" data-slot={i * perBeat + j} data-accent={slot.accent}
                        aria-label={slot.accent ? label + ' · ' + t('metronome.accent') : label}
                        data-active={beat === i && slot.index === (useDirectEngine ? directCursor?.step : (study.rhythm ? cursor?.pulse : cursor?.step))}>
                        {slot.accent && <b>›</b>}
                        {note ?? pulseGlyphs[slot.mark]}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : study.views.includes('grid') && (
            <div className={styles.cells}>
              {study.rhythm?.steps.map((step, i) => <span key={i} data-active={cursor?.pulse === i}><PulseMark step={step} /></span>)}
              {!study.rhythm && study.melody && timeline.frames.filter(f => f.attack).map((f, i) => (
                <span key={i} data-active={cursor?.notes === f.pitches}>{f.pitches?.length ? noteName(f.pitches.at(-1)!) : '–'}</span>
              ))}
            </div>
          )}
        </Card>
      </div>
      {study.views.includes('fretboard') && (
        <Card className={styles.stack}>
          <div className={styles.row}>
            {study.scale && !chordNow && <strong>{scaleCollection.displayTitle}</strong>}
            <strong>{tones.map(noteName).join(' · ')}</strong>
            <span className={styles.note}>{formatTuningSummary(tuning, data.savedTunings)}</span>
          </div>
          <Fretboard
            tuning={tuning} numFrets={24} gaugeOffset={study.instrument === 'bass' ? 2 : 0}
            ariaLabel={t(study.instrument === 'bass' ? 'fretboard.bassAria' : 'fretboard.guitarAria')}
            leftHanded={data.leftHandedMode} activeFretWindow={fretWindow} focusFret={focusFret}
            getNote={getFretboardNote}
          />
        </Card>
      )}

      {study.harmony && showChordTab && (
        <ChordTab
          study={study}
          timeline={timeline}
          playingBar={cursor?.bar}
          isPlaying={running}
          occurrence={cursor?.occurrence}
          countIn={Boolean(countIn)}
          selected={selected}
          tempo={effectiveTempo}
        />
      )}

      {showTab && displayedTab && (
        <StudyTabScoreCard
          tab={displayedTab}
          scoreView={scoreViewSettings?.scoreView}
          onScoreViewChange={scoreViewKey ? changeScoreView : undefined}
          bpm={effectiveTempo}
          activeCursor={hybridActiveCursor}
          subscribeCursor={useDirectEngine ? directTab.subscribeCursor : undefined}
          loopEnabled={looping}
          loopRange={effectiveLoopRange}
          isPlaying={running}
          readerScrollRef={practiceTabId ? readerScrollRef : undefined}
          headerTools={notes}
          onLoopRangeChange={handleLoopRangeChange}
          onJumpToPos={handleJumpToPos}
        />
      )}

      {showBpmLogging && bpmStats && <SessionBpmTrendCard stats={bpmStats} />}

      {study.song && songWidgetConfig && (
        preview ? (
          <SongPreviewCard song={study.song} />
        ) : (
          <SessionSongWidget
            widget={songWidgetConfig}
            workoutContext={workoutContext}
            onPlayingChange={handleSongPlayingChange}
            onRegisterTransport={handleRegisterSongTransport}
          />
        )
      )}

      {!isPlaying && summary && <HarmonicReview summary={summary} />}
    </div>
  );
}

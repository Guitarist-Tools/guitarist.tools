import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  getEffectiveBpmAtBar,
  type BendStyle,
  type BrushKind,
  type DynamicLevel,
  type FadeKind,
  type HarmonicKind,
  type LeftHandFinger,
  type PickStrokeKind,
  type RoadmapMarker,
  type SlideKind,
  type TabBar,
  type TabBeatType,
  type TremoloPickSpeed,
  type TripletFeel,
  type TupletDivision,
  type VibratoKind,
  type WhammyKind,
} from '../../domain/tabModel';
import {
  advanceSpeedRampOnPass,
  createInitialSpeedRampState,
  TAB_SPEED_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { TabMatchSession, type NoteMatchStatus } from '../../domain/tabMatcher';
import { resolveTabBarNumber } from '../../domain/tabBars';
import {
  autoFixArticulations,
  completeAndReduceBars,
  fixAllSafeIssues,
  fixBarOverlapsAndOverflows,
  fixSingleIssue,
  validateTabBars,
  validateTabScore,
  type TabScoreIssue,
} from '../../domain/tabValidation';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  chordEntryRhythm,
  clearNoteAtCursor,
  clearRange,
  cloneMeasure,
  deleteMeasure,
  duplicateMeasure,
  DURATION_OPTIONS,
  durationIdToSteps,
  insertMeasureAfter,
  moveCursor,
  normalizeSelectionRange,
  pasteMeasureAfter,
  replaceMeasureWithCopy,
  setBendSemitonesAtCursor,
  setDurationAtCursor,
  setDurationForRange,
  setFretAtCursor,
  setRestAtCursor,
  stepsToDurationId,
  summarizeSelection,
  toggleTechniqueAtCursor,
  toggleTechniqueForRange,
  toggleTieAtCursor,
  toggleTieForRange,
  updateMeasureMeta,
  type NoteDurationId,
  type TabCursor,
  type TabEditorTrack,
  type TabSelectionRange,
  type TabStepPos,
  type TabTechniqueId,
} from '../../domain/tabBuilder';
import {
  advanceCursorSteps,
  copyStepsToClipboard,
  cycleBarVolta,
  findBestTabPositionForMidi,
  pasteClipboardAtCursor,
  setBendStyleAtCursor,
  shiftNoteStringKeepPitch,
  toggleAccent,
  toggleBarRepeat,
  toggleDeadNoteAtCursor,
  toggleDottedNotes,
  toggleGhostNote,
  toggleHarmonic,
  toggleLetRing,
  toggleTripletNotes,
  type TabNoteClipboard,
} from '../../domain/tabAuthoringOps';
import {
  detectChordNameFromNotes,
  pasteEffectsOnlyAtCursor,
  rippleDeleteBeat,
  rippleInsertBeat,
  scaleSelectionDurations,
  setColumnBrush,
  setColumnDynamic,
  setColumnMeta,
  setColumnPickStroke,
  setNoteFade,
  setNoteFinger,
  setNoteSlideKind,
  setNoteTremoloPick,
  setNoteTuplet,
  setNoteVibratoKind,
  setNoteWhammy,
  smartTransposeNotes,
  toggleDoubleDottedNotes,
  toggleNoteFlag,
  toggleNoteTrill,
  toggleSmartLegato,
} from '../../domain/tabGp8Ops';
import type { InstrumentFamily } from '../../domain/modes/types';
import type { TabScoreView } from '../../domain/tabScoreView';
import {
  isPosInLoopRange,
  resolvePlayStartPos,
  TabPlaybackEngine,
  type BackingTabTrack,
  type TabLoopRange,
  type TabMetronomeConfig,
} from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { clampSyncedTabZoom, DEFAULT_SYNCED_TAB_ZOOM } from '../../domain/trackStudioPrefs';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { TabZoomControl } from '../tabs/TabZoomControl';
import { TabScoreViewControl } from '../tabs/TabScoreViewControl';
import { dismissAppToast, showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import { rebarScore, selectionMeter, wouldMoveSections, type SectionMode } from '../../domain/tabMeter';
import { MeterSectionDialog } from './TimeSignatureSelect';
import { useI18n, type TranslateFn } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { PedalboardModal } from '../tabs/PedalboardModal';
import { BarContextMenu, type BarContextMenuState } from './BarContextMenu';
import { applyBarEdit, type BarAnchors, type BarEdit } from './barHistory';
import { TabBuilderToolbar, type TabSectionAnchor } from './TabBuilderToolbar';
import {
  createTabLoopMetronomeConfig,
  preserveTabLoopMetronomeFlags,
  syncLiveLoopRangeChange,
} from '../tabs/tabMetronomeConfig';
import { clampTabLoopRange, createWholeTabLoopRange, isWholeTabLoopRange } from '../tabs/tabLoopKeyboard';
import { TabBuilderCanvas } from './TabBuilderCanvas';
import { useOpenShortcutHelp, useScreenShortcuts } from '../layout/shortcutHelpContext';
import { hasOpenModalDialog, isMacKeyboard, isPlainSpace } from '../../utils/keyboardShortcuts';
import { TabEffectsPopover } from './TabEffectsPopover';
import { TabRevoicePopover } from './TabRevoicePopover';
import { TabToolsPopover } from './TabToolsPopover';
import { TabValidationPopover } from './TabValidationPopover';
import { chordNeckFrets } from '../../domain/chordSequenceDraft';
import { formatFretTab, type ChordSpec, type Fret } from '../../domain/chordCatalog';
import { applyRevoicedGrip, hasRevoiceTarget } from '../../domain/tabRevoice';
import { TabCommandPalette, type TabPaletteCommand } from './TabCommandPalette';
import styles from './TabBuilder.module.css';

const TECH_LABEL_KEYS: Record<TabTechniqueId, TranslationKey> = {
  h: 'tabStrip.techHTitle',
  p: 'tabStrip.techPTitle',
  b: 'tabs.bend',
  s: 'tabs.slide',
  v: 'tabs.vib',
  pm: 'tabStrip.techPmTitle',
};

const BEND_STYLE_LABEL_KEYS: Record<BendStyle, TranslationKey> = {
  bend: 'tabs.bend',
  'bend-release': 'bend.curve.bendRel',
  'pre-bend': 'bend.curve.preBend',
  'pre-bend-release': 'tabs.bendPreReleaseLabel',
  hold: 'bend.curve.hold',
};

const HARMONIC_LABEL_KEYS: Record<HarmonicKind, TranslationKey> = {
  natural: 'tabCmd.harmNat',
  pinch: 'tabCmd.harmPinch',
  artificial: 'tabCmd.harmArt',
  tapped: 'tabCmd.harmTap',
  semi: 'tabCmd.harmSemi',
};

const FLAG_LABEL_KEYS: Record<'tapped' | 'staccato' | 'heavyAccent' | 'grace', TranslationKey> = {
  tapped: 'tabFx.tap',
  staccato: 'tabFx.staccato',
  heavyAccent: 'tabFx.marcato',
  grace: 'tabFx.grace',
};

const SLIDE_LABEL_KEYS: Record<SlideKind, TranslationKey> = {
  shift: 'tabFx.slideShift',
  legato: 'tabFx.slideLegato',
  'in-below': 'tabFx.slideInBelow',
  'in-above': 'tabFx.slideInAbove',
  'out-down': 'tabFx.slideOutDown',
  'out-up': 'tabFx.slideOutUp',
};

const VIBRATO_LABEL_KEYS: Record<VibratoKind, TranslationKey> = {
  standard: 'tabs.vib',
  wide: 'tabFx.wideVib',
};

const WHAMMY_LABEL_KEYS: Record<WhammyKind, TranslationKey> = {
  dive: 'tabFx.whammyDive',
  dip: 'tabFx.whammyDip',
  'pre-dive': 'tabFx.whammyPreDive',
  flutter: 'tabFx.whammyFlutter',
};

const FADE_LABEL_KEYS: Record<FadeKind, TranslationKey> = {
  in: 'tabFx.fadeIn',
  out: 'tabFx.fadeOut',
  swell: 'tabFx.swell',
};

const PICK_STROKE_LABEL_KEYS: Record<PickStrokeKind, TranslationKey> = {
  down: 'tabCmd.pickDown',
  up: 'tabCmd.pickUp',
};

const BRUSH_LABEL_KEYS: Record<BrushKind, TranslationKey> = {
  'brush-down': 'tabFx.brushDown',
  'brush-up': 'tabFx.brushUp',
  'arpeggio-down': 'tabFx.arpDown',
  'arpeggio-up': 'tabFx.arpUp',
  rasgueado: 'tabFx.rasgueado',
};

function describeCursorCell(
  bars: readonly TabBar[],
  pos: TabCursor,
  stringLabels: readonly string[],
  t: TranslateFn,
): string {
  const bar = bars[pos.barIndex];
  const barNum = bar?.barNumber ?? pos.barIndex + 1;
  const col = bar?.columns[pos.stepInBar];
  const note = col?.notes.find((n) => n.stringIndex === pos.stringIndex);
  const strLabel = stringLabels[pos.stringIndex] ?? String(pos.stringIndex + 1);
  if (note) {
    return t('tabMeasure.cellFretAria', {
      bar: barNum,
      step: pos.stepInBar + 1,
      string: strLabel,
      fret: note.fret,
    });
  }
  return t(col?.restDurationSteps ? 'tabMeasure.cellRestAria' : 'tabMeasure.cellEmptyAria', {
    bar: barNum,
    step: pos.stepInBar + 1,
    string: strLabel,
  });
}

export interface TabBuilderEditorProps {
  scoreView?: TabScoreView;
  onScoreViewChange?: (view: TabScoreView) => void;
  countInOnLoop?: boolean;
  onCountInOnLoopChange?: (enabled: boolean) => void;
  tabMeta?: {
    readonly tabId: string;
    readonly title: string;
    readonly artist?: string;
    readonly trackId: string;
    readonly trackName?: string;
  };
  bars: TabBar[];
  backingTracks?: BackingTabTrack[];
  allTracks?: readonly TabEditorTrack[];
  activeTrackInstrument?: InstrumentFamily;
  activeTrackMuted?: boolean;
  capo?: number;
  autoLetRing?: boolean;
  bpm: number;
  tuning?: GuitarTuningConfig;
  compact?: boolean | 'study';
  barAnchors?: BarAnchors;
  onChangeBars: (
    nextBars: TabBar[],
    score?: ReadonlyMap<string, TabBar[]>,
    anchors?: BarAnchors,
  ) => void;
  onChangeBpm: (nextBpm: number) => void;
  onChangeCapo?: (capo: number) => void;
  onChangeAutoLetRing?: (enabled: boolean) => void;
  onCreateExercise?: (selection: TabSelectionRange | null) => void;
}

const MAX_HISTORY = 60;
const DIGIT_BUFFER_MS = 480;

/**
 * Full Guitar-Pro-inspired interactive Tab Builder combining engraved 6-line keyboard/click
 * composition, zero-lag drag range selection for batch edits (durations, palm mute, techniques),
 * custom bar labels, undo/redo, and real 48 kHz dry DI + dual-mono stereo NAM playback.
 */
export function TabBuilderEditor(props: TabBuilderEditorProps) {
  // Switching parts resets the instrument, cursor and audio, but keeps the score history.
  const history = useScoreHistory();
  return <TrackEditor key={props.tabMeta?.trackId} {...props} history={history} />;
}

interface ScoreSnapshot extends BarEdit {
  score?: ReadonlyMap<string, TabBar[]>;
  trackId?: string;
  cursor: TabCursor;
  selection: TabSelectionRange | null;
}

function useScoreHistory() {
  return {
    undo: useState<ScoreSnapshot[]>([]),
    redo: useState<ScoreSnapshot[]>([]),
  };
}

function TrackEditor({
  history,
  compact,
  scoreView = 'tab',
  onScoreViewChange,
  countInOnLoop,
  onCountInOnLoopChange,
  tabMeta,
  bars,
  backingTracks,
  allTracks,
  activeTrackInstrument,
  activeTrackMuted = false,
  capo: capoProp,
  autoLetRing: autoLetRingProp,
  bpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  barAnchors,
  onChangeBars,
  onChangeBpm,
  onChangeCapo,
  onChangeAutoLetRing,
  onCreateExercise,
}: TabBuilderEditorProps & { history: ReturnType<typeof useScoreHistory> }) {
  const { t } = useI18n();
  const [localCapo, setLocalCapo] = useState(0);
  const [localAutoLetRing, setLocalAutoLetRing] = useState(false);
  const effectiveCapo = capoProp ?? localCapo;
  const effectiveAutoLetRing = autoLetRingProp ?? localAutoLetRing;
  const handleCapoChange = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(12, Math.round(next)));
      if (onChangeCapo) onChangeCapo(clamped);
      else setLocalCapo(clamped);
      showAppToast({
        tone: 'info',
        message: clamped > 0 ? t('tabs.capoSet', { fret: clamped }) : t('tabs.capoRemoved'),
      });
    },
    [onChangeCapo, t],
  );
  const handleAutoLetRingToggle = useCallback(() => {
    const next = !effectiveAutoLetRing;
    if (onChangeAutoLetRing) onChangeAutoLetRing(next);
    else setLocalAutoLetRing(next);
    showAppToast({
      tone: 'info',
      message: next ? t('tabs.autoLetRingEnabled') : t('tabs.autoLetRingDisabled'),
    });
  }, [effectiveAutoLetRing, onChangeAutoLetRing, t]);
  const { data, setPedalboard, setCountInEnabled, updateExercisePrefs } = usePractice();
  const tabPrefs = data.exercisePrefs.tabPlayer;
  const accidentalStyle = data.exercisePrefs.chords.accidentalStyle;
  const revoiceFretCount = useMemo(() => chordNeckFrets(data, tuning), [data, tuning]);
  const savedTunings = data.savedTunings;
  const tabZoom = clampSyncedTabZoom(data.trackStudio?.syncedTabZoom ?? DEFAULT_SYNCED_TAB_ZOOM);
  const { inputShortLabel } = getRuntimeCapabilities();
  const canvasId = useId();
  const engineRef = useRef<TabPlaybackEngine | null>(null);

  const [cursor, setCursor] = useState<TabCursor>(() => ({
    barIndex: 0,
    stepInBar: 0,
    stringIndex: Math.max(0, tuning.stringCount - 1),
  }));
  const [selection, setSelection] = useState<TabSelectionRange | null>(null);
  // Playback bounds must never become an implicit batch-edit selection.
  const [loopPhrase, setLoopPhrase] = useState<TabLoopRange | null>(null);
  const [editingLabelBarIndex, setEditingLabelBarIndex] = useState<number | null>(null);
  const [editingTempoBarIndex, setEditingTempoBarIndex] = useState<number | null>(null);
  const [revoiceOpenSignal, setRevoiceOpenSignal] = useState(0);
  const [annotationModalCursor, setAnnotationModalCursor] = useState<TabCursor | null>(null);
  const [annotationDraft, setAnnotationDraft] = useState('');
  const annotationInputRef = useRef<HTMLInputElement | null>(null);
  const annotationFocusRafRef = useRef<number | null>(null);
  const annotationFormId = useId();
  const annotationInputId = useId();
  const annotationHintId = useId();
  const shiftAnchorRef = useRef<TabStepPos | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const [activeDuration, setActiveDuration] = useState<NoteDurationId>('1/8');
  const [speedRatio, setSpeedRatio] = useState<number>(tabPrefs.speedRatio);
  const speedRampConfig = tabPrefs.speedRamp;
  const [speedRampState, setSpeedRampState] = useState<SpeedRampState>(() =>
    createInitialSpeedRampState(tabPrefs.speedRamp, TAB_SPEED_RAMP_BOUNDS),
  );
  const speedRampConfigRef = useRef(speedRampConfig);
  const speedRampStateRef = useRef(speedRampState);
  const lastRampIterationRef = useRef(0);
  const loopEnabledRef = useRef(tabPrefs.speedRamp.enabled);
  const matchAccuracyRef = useRef<number | null>(null);
  const updateExercisePrefsRef = useRef(updateExercisePrefs);
  const [volume, setVolume] = useState<number>(tabPrefs.playbackVolume);
  const autoAdvance = tabPrefs.autoAdvance;
  const [guitarInputEnabled, setGuitarInputEnabled] = useState<boolean>(false);
  const [matchEnabled, setMatchEnabled] = useState<boolean>(false);
  const [matchMap, setMatchMap] = useState<Record<string, NoteMatchStatus>>({});
  const [loopPass, setLoopPass] = useState<number>(1);
  const matchSessionRef = useRef(new TabMatchSession());
  const matchEnabledRef = useRef(false);
  const recentMatchMidiRef = useRef<{ midi: number; atMs: number } | null>(null);
  useEffect(() => {
    matchEnabledRef.current = matchEnabled;
  }, [matchEnabled]);

  useEffect(() => {
    speedRampConfigRef.current = speedRampConfig;
  }, [speedRampConfig]);

  useEffect(() => {
    speedRampStateRef.current = speedRampState;
  }, [speedRampState]);

  useEffect(() => {
    updateExercisePrefsRef.current = updateExercisePrefs;
  }, [updateExercisePrefs]);

  const resetMatchingState = useCallback(() => {
    matchSessionRef.current.reset();
    setMatchMap({});
    setLoopPass(1);
  }, []);
  const [noteClipboard, setNoteClipboard] = useState<TabNoteClipboard | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(tabPrefs.speedRamp.enabled);
  useEffect(() => {
    loopEnabledRef.current = loopEnabled;
  }, [loopEnabled]);
  const clearSelection = useCallback(() => {
    setSelection(null);
    shiftAnchorRef.current = null;
  }, []);
  const disableLoop = useCallback(() => {
    clearSelection();
    loopEnabledRef.current = false;
    setLoopEnabled(false);
    setLoopPhrase(null);
    engineRef.current?.setLoop(false, null);
  }, [clearSelection]);
  const [copiedBar, setCopiedBar] = useState<TabBar | null>(null);
  const [barMenuState, setBarMenuState] = useState<BarContextMenuState | null>(null);
  const barMenuSeqRef = useRef(0);
  const resolvedCountInOnLoop = countInOnLoop ?? tabPrefs.countInOnLoopDefault ?? true;
  const [metronome, setMetronome] = useState<TabMetronomeConfig>(() =>
    createTabLoopMetronomeConfig({
      enabled: tabPrefs.metronomeEnabled,
      beatsPerBar: tabPrefs.metronomeBeatsPerBar,
      countInEnabled: data.trackStudio.countInEnabled,
      savedCountInBeats: tabPrefs.metronomeCountInBeats,
      countInOnLoop: resolvedCountInOnLoop,
    }),
  );
  const handleMetronomeChange = useCallback(
    (next: TabMetronomeConfig) => {
      const preserved = preserveTabLoopMetronomeFlags(next, resolvedCountInOnLoop);
      setMetronome(preserved);
      updateExercisePrefs('tabPlayer', {
        metronomeEnabled: next.enabled,
        metronomeBeatsPerBar: next.beatsPerBar,
        metronomeCountInBeats: next.countInBeats,
      });
      if (preserved.countInOnLoop !== metronome.countInOnLoop) {
        onCountInOnLoopChange?.(Boolean(preserved.countInOnLoop));
      }
      const nextCountIn = next.countInBeats > 0;
      if (nextCountIn !== data.trackStudio.countInEnabled) {
        setCountInEnabled(nextCountIn);
      }
    },
    [
      data.trackStudio.countInEnabled,
      metronome.countInOnLoop,
      onCountInOnLoopChange,
      resolvedCountInOnLoop,
      setCountInEnabled,
      updateExercisePrefs,
    ],
  );
  const [countInStatus, setCountInStatus] = useState<{ beat: number; total: number } | null>(null);
  const playCursorRef = useRef<{ bar: number; step: number }>({ bar: 0, step: 0 });
  const playCursorListenersRef = useRef(new Set<(pos: { bar: number; step: number } | null) => void>());
  const barsRef = useRef(bars);
  const baseBpmRef = useRef(bpm);
  const isPlayingRef = useRef(isPlaying);
  const [hasNonZeroPlayCursor, setHasNonZeroPlayCursor] = useState(false);
  const [playingEffectiveBpm, setPlayingEffectiveBpm] = useState<number | null>(null);

  useEffect(() => {
    barsRef.current = bars;
    baseBpmRef.current = bpm;
    isPlayingRef.current = isPlaying;
  }, [bars, bpm, isPlaying]);

  const publishPlayCursor = useCallback((rawPos: { bar: number; step: number }) => {
    const curBars = barsRef.current;
    const clampedBar = curBars.length > 0 ? Math.max(0, Math.min(curBars.length - 1, rawPos.bar)) : 0;
    const maxStep = Math.max(0, (curBars[clampedBar]?.stepsPerBar ?? 16) - 1);
    const nextPos = {
      bar: clampedBar,
      step: Math.max(0, Math.min(maxStep, rawPos.step)),
    };
    playCursorRef.current = nextPos;
    playCursorListenersRef.current.forEach((fn) => fn(nextPos));
    const nonZero = nextPos.bar > 0 || nextPos.step > 0;
    setHasNonZeroPlayCursor((prev) => (prev === nonZero ? prev : nonZero));
    if (isPlayingRef.current) {
      const nextEff = getEffectiveBpmAtBar(curBars, baseBpmRef.current, nextPos.bar);
      setPlayingEffectiveBpm((prev) => (prev === nextEff ? prev : nextEff));
    }
  }, []);

  const subscribePlayCursor = useCallback(
    (listener: (pos: { bar: number; step: number } | null) => void) => {
      playCursorListenersRef.current.add(listener);
      listener(playCursorRef.current);
      return () => {
        playCursorListenersRef.current.delete(listener);
      };
    },
    [],
  );
  const [pedalboardOpen, setPedalboardOpen] = useState(false);
  const openShortcutHelp = useOpenShortcutHelp();
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [validationOpenSignal, setValidationOpenSignal] = useState(0);
  const handleInspectBarValidation = useCallback(() => {
    setValidationOpenSignal((n) => n + 1);
  }, []);
  const [namStatus, setNamStatus] = useState<{
    state: 'idle' | 'loading' | 'ready' | 'error';
    message?: string;
  }>({ state: 'idle' });
  const [statusMessage, setStatusMessage] = useState('');

  const [undoStack, setUndoStack] = history.undo;
  const [redoStack, setRedoStack] = history.redo;
  const deletion = useRef<{ bars: TabBar[]; barNumber: number } | null>(null);
  const digitBufRef = useRef<{ digit: number; atMs: number; key: string } | null>(null);

  const safeBarIdx = Math.max(0, Math.min(bars.length - 1, cursor.barIndex));
  const safeBar = bars[safeBarIdx] ?? null;
  const safeStep = safeBar ? Math.max(0, Math.min(safeBar.stepsPerBar - 1, cursor.stepInBar)) : 0;
  const safeString = Math.max(0, Math.min(tuning.stringCount - 1, cursor.stringIndex));
  const safeCursor = useMemo<TabCursor>(
    () => ({ barIndex: safeBarIdx, stepInBar: safeStep, stringIndex: safeString }),
    [safeBarIdx, safeStep, safeString],
  );

  const prevSyncedPhraseRef = useRef<TabLoopRange | null>(null);
  const safeSelection = useMemo(() => clampTabLoopRange(bars, selection), [bars, selection]);
  // The engine follows written repeats and alternate endings only with a null range.
  const clampedActiveLoop = loopEnabled ? clampTabLoopRange(bars, loopPhrase) : null;
  const activeStartBar = clampedActiveLoop?.startBar ?? -1;
  const activeStartStep = clampedActiveLoop?.startStep ?? -1;
  const activeEndBar = clampedActiveLoop?.endBar ?? -1;
  const activeEndStep = clampedActiveLoop?.endStep ?? -1;
  const activeLoopRange = useMemo<TabLoopRange | null>(
    () =>
      activeStartBar >= 0
        ? {
            startBar: activeStartBar,
            startStep: activeStartStep,
            endBar: activeEndBar,
            endStep: activeEndStep,
          }
        : null,
    [activeStartBar, activeStartStep, activeEndBar, activeEndStep],
  );
  const loopBounds = useMemo(
    () => loopEnabled ? activeLoopRange ?? createWholeTabLoopRange(bars) : null,
    [activeLoopRange, bars, loopEnabled],
  );

  const setPlaybackRange = useCallback((range: TabLoopRange | null, restart = false) => {
    const clamped = clampTabLoopRange(barsRef.current, range);
    const phrase = isWholeTabLoopRange(barsRef.current, clamped) ? null : clamped;
    prevSyncedPhraseRef.current = phrase;
    setLoopPhrase(phrase);
    const engine = engineRef.current;
    engine?.setLoop(true, phrase);
    if (isPlayingRef.current) {
      if (engine && phrase) {
        syncLiveLoopRangeChange({
          engine,
          currentCursor: playCursorRef.current,
          nextRange: phrase,
          onResetMatch: () => {
            matchSessionRef.current.reset();
            window.queueMicrotask(() => {
              setMatchMap({});
              setLoopPass(1);
            });
          },
          onPublishCursor: publishPlayCursor,
        });
      }
      return;
    }
    if (restart || (phrase && !isPosInLoopRange(playCursorRef.current, phrase))) {
      publishPlayCursor({ bar: phrase?.startBar ?? 0, step: phrase?.startStep ?? 0 });
    }
  }, [publishPlayCursor]);

  const enableLoop = useCallback((range: TabLoopRange | null) => {
    clearSelection();
    loopEnabledRef.current = true;
    setLoopEnabled(true);
    setPlaybackRange(range, range !== null);
  }, [clearSelection, setPlaybackRange]);

  const handleSelectionChange = useCallback((range: TabSelectionRange | null) => {
    setSelection(range);
    if (loopEnabledRef.current && range) setPlaybackRange(range);
  }, [setPlaybackRange]);

  const handleLoopBoundsChange = useCallback((range: TabLoopRange) => {
    clearSelection();
    setPlaybackRange(range);
  }, [clearSelection, setPlaybackRange]);

  const selectionSummary = useMemo(
    () => (safeSelection ? summarizeSelection(bars, safeSelection) : null),
    [bars, safeSelection],
  );

  const activeCol = safeBar?.columns[safeCursor.stepInBar] ?? null;
  const activeNote =
    activeCol?.notes.find((n) => n.stringIndex === safeCursor.stringIndex) ?? null;

  const displayedDuration = useMemo<NoteDurationId>(() => {
    if (!safeBar) return activeDuration;
    const rhythm = activeCol && chordEntryRhythm(activeCol, safeCursor.stringIndex);
    if (rhythm) return stepsToDurationId(rhythm.durationSteps, safeBar);
    if (activeCol?.restDurationSteps) return stepsToDurationId(activeCol.restDurationSteps, safeBar);
    return activeDuration;
  }, [activeCol, activeDuration, safeBar, safeCursor.stringIndex]);

  const effectiveBpm = useMemo(
    () =>
      isPlaying && playingEffectiveBpm !== null
        ? playingEffectiveBpm
        : getEffectiveBpmAtBar(bars, bpm, safeCursor.barIndex),
    [bars, bpm, isPlaying, playingEffectiveBpm, safeCursor.barIndex],
  );
  const hasAnyBarTempo = useMemo(
    () => bars.some((b) => typeof b.bpm === 'number' && b.bpm > 0),
    [bars],
  );

  const barValidation = useMemo(() => validateTabBars(bars, t), [bars, t]);
  const scoreValidation = useMemo(
    () => validateTabScore(bars, { tracks: allTracks, t }),
    [allTracks, bars, t],
  );

  // Global editor shortcuts for GP8 Command Palette (⌘E) and Check Score (F4)
  useEffect(() => {
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inTextField =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        if (!commandPaletteOpen && hasOpenModalDialog()) return;
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (e.key === 'F4' && !inTextField && !hasOpenModalDialog()) {
        e.preventDefault();
        handleInspectBarValidation();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [commandPaletteOpen, handleInspectBarValidation]);

  const sections = useMemo<TabSectionAnchor[]>(() => {
    const out: TabSectionAnchor[] = [];
    for (let i = 0; i < bars.length; i += 1) {
      const b = bars[i]!;
      if (b.section && b.section.trim().length > 0) {
        out.push({ barIndex: b.index, barNumber: b.barNumber ?? i + 1, label: b.section.trim() });
      }
    }
    return out;
  }, [bars]);

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
      if (annotationFocusRafRef.current !== null) {
        window.cancelAnimationFrame(annotationFocusRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!annotationModalCursor) return;
    const rafId = window.requestAnimationFrame(() => {
      const input = annotationInputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [annotationModalCursor]);

  const announceRampStep = useEffectEvent((value: number) => {
    setStatusMessage(t('tabs.rampSteppedStatus', { value }));
  });

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onColumnScheduled = (column, expectedOutputAtMs, iteration) => {
      if (!matchEnabledRef.current || column.notes.length === 0) return;
      matchSessionRef.current.scheduleTarget(column.id, expectedOutputAtMs, column.notes, iteration);
    };
    engine.onCursor = (bar, step, _column, iteration) => {
      publishPlayCursor({ bar, step });
      const prevPassAccuracy = matchEnabledRef.current ? matchAccuracyRef.current : null;
      if (matchEnabledRef.current) {
        const res = matchSessionRef.current.advanceCursor(iteration, performance.now());
        if (res.changed) {
          setMatchMap(res.visibleMap);
          setLoopPass(res.passNumber);
        }
      }
      if (
        loopEnabledRef.current &&
        speedRampConfigRef.current.enabled &&
        iteration > lastRampIterationRef.current
      ) {
        lastRampIterationRef.current = iteration;
        const rampRes = advanceSpeedRampOnPass(
          speedRampConfigRef.current,
          speedRampStateRef.current,
          TAB_SPEED_RAMP_BOUNDS,
          prevPassAccuracy,
        );
        speedRampStateRef.current = rampRes.state;
        setSpeedRampState(rampRes.state);
        if (rampRes.stepped) {
          const nextRatio = Math.max(0.25, Math.min(1.5, Math.round(rampRes.nextValue) / 100));
          setSpeedRatio(nextRatio);
          updateExercisePrefsRef.current('tabPlayer', { speedRatio: nextRatio });
          announceRampStep(rampRes.nextValue);
        }
      } else if (iteration < lastRampIterationRef.current) {
        lastRampIterationRef.current = iteration;
      }
    };
    engine.onCountInBeat = (beat, total, targetBar, targetStep) => {
      if (beat === 1 && targetBar !== undefined) {
        publishPlayCursor({ bar: targetBar, step: targetStep ?? 0 });
      }
      setCountInStatus(beat !== null ? { beat, total } : null);
    };
    engine.onEnded = () => {
      setIsPlaying(false);
      setPlayingEffectiveBpm(null);
      publishPlayCursor({ bar: 0, step: 0 });
      setCountInStatus(null);
    };
    engine.onError = (message) => {
      showAppToast({ tone: 'danger', message });
    };
    engine.onNamStatus = setNamStatus;
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [publishPlayCursor]);

  useEffect(() => {
    engineRef.current?.configure({
      bars,
      backingTracks,
      activeTrackInstrument,
      activeTrackMuted,
      capo: effectiveCapo,
      autoLetRing: effectiveAutoLetRing,
      baseBpm: bpm,
      speedRatio,
      pedalboard: data.pedalboard,
      volume,
      metronome,
      metronomeSound: data.metronomeSound,
      metronomeAccentSound: data.metronomeAccentSound,
      loopEnabled,
      loopRange: activeLoopRange,
    });
  }, [
    activeLoopRange,
    activeTrackInstrument,
    activeTrackMuted,
    backingTracks,
    bars,
    bpm,
    data.metronomeSound,
    data.metronomeAccentSound,
    data.pedalboard,
    effectiveAutoLetRing,
    effectiveCapo,
    loopEnabled,
    metronome,
    speedRatio,
    volume,
  ]);

  // Only re-sync live playback when structural edits (e.g. deleting bars) shrink an active phrase loop.
  useEffect(() => {
    const prev = prevSyncedPhraseRef.current;
    prevSyncedPhraseRef.current = activeLoopRange;
    const engine = engineRef.current;
    if (!engine || !isPlayingRef.current || !loopEnabled || !activeLoopRange || !prev) return;
    if (
      prev.startBar === activeLoopRange.startBar &&
      prev.startStep === activeLoopRange.startStep &&
      prev.endBar === activeLoopRange.endBar &&
      prev.endStep === activeLoopRange.endStep
    ) {
      return;
    }
    syncLiveLoopRangeChange({
      engine,
      currentCursor: playCursorRef.current,
      nextRange: activeLoopRange,
      onResetMatch: () => {
        matchSessionRef.current.reset();
        window.queueMicrotask(() => {
          setMatchMap({});
          setLoopPass(1);
        });
      },
      onPublishCursor: publishPlayCursor,
    });
  }, [activeLoopRange, loopEnabled, publishPlayCursor]);

  const snapshot = useCallback(
    (edit?: BarEdit): ScoreSnapshot => ({
      bars: edit?.bars ?? bars,
      at: edit?.at,
      restore: edit?.restore,
      score: allTracks && new Map(allTracks.map((track) => [track.id, track.bars])),
      trackId: tabMeta?.trackId,
      cursor: safeCursor,
      selection: safeSelection,
    }),
    [allTracks, bars, safeCursor, safeSelection, tabMeta?.trackId],
  );

  const commitBars = useCallback(
    (
      nextBars: TabBar[],
      announcement?: string,
      opts?: { score?: ReadonlyMap<string, TabBar[]>; at?: number },
    ) => {
      const { anchors, inverse } = applyBarEdit(bars, barAnchors, {
        bars: nextBars,
        at: opts?.at,
      });
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snapshot(inverse)]);
      setRedoStack([]);
      onChangeBars(nextBars, opts?.score, anchors);
      if (announcement) setStatusMessage(announcement);
    },
    [barAnchors, bars, onChangeBars, setRedoStack, setUndoStack, snapshot],
  );

  const moveInHistory = useCallback((redo: boolean) => {
    const [source, setSource] = redo ? history.redo : history.undo;
    const [, setTarget] = redo ? history.undo : history.redo;
    const target = source.at(-1);
    if (!target) return;
    const sameTrack = target.trackId === tabMeta?.trackId;
    const next = target.score?.get(tabMeta?.trackId ?? '') ?? target.bars;
    const { anchors, inverse } = applyBarEdit(bars, barAnchors, {
      bars: next,
      at: target.at,
      restore: target.restore,
    });
    setSource((prev) => prev.slice(0, -1));
    setTarget((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snapshot(inverse)]);
    if (isPlaying) {
      engineRef.current?.stop();
      isPlayingRef.current = false;
      setIsPlaying(false);
      setPlayingEffectiveBpm(null);
      setCountInStatus(null);
      resetMatchingState();
    }
    onChangeBars(next, target.score, anchors);
    barsRef.current = next;
    publishPlayCursor(playCursorRef.current);
    if (sameTrack) setCursor(target.cursor);
    const nextSelection = sameTrack ? target.selection : null;
    if (nextSelection) {
      setSelection(nextSelection);
      shiftAnchorRef.current = null;
    } else {
      clearSelection();
    }
    const affectedTrackName = !sameTrack
      ? allTracks?.find((track) => track.id === target.trackId)?.name
      : undefined;
    setStatusMessage(
      affectedTrackName
        ? redo
          ? t('tabs.redidChangeTrack', { track: affectedTrackName })
          : t('tabs.undidChangeTrack', { track: affectedTrackName })
        : redo
          ? t('tabs.redidChange')
          : t('tabs.undidChange'),
    );
  }, [allTracks, barAnchors, bars, clearSelection, history, isPlaying, onChangeBars, publishPlayCursor, resetMatchingState, snapshot, t, tabMeta?.trackId]);

  const handleUndo = useCallback(() => moveInHistory(false), [moveInHistory]);
  const handleRedo = useCallback(() => moveInHistory(true), [moveInHistory]);

  // Expire the action when its revision is superseded, including a meter change.
  const undoDeletion = useEffectEvent(handleUndo);
  const deletedBarLabel = useEffectEvent((barNumber: number) => t('tabs.deletedBar', { bar: barNumber }));
  const undoActionLabel = useEffectEvent(() => t('common.undo'));
  useEffect(() => {
    const pending = deletion.current;
    if (!pending || pending.bars !== bars) return;
    deletion.current = null;
    const id = showAppToast({
      tone: 'info',
      message: deletedBarLabel(pending.barNumber),
      action: { label: undoActionLabel(), onClick: () => undoDeletion() },
    });
    return () => dismissAppToast(id);
  }, [bars]);

  const handleTogglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      isPlayingRef.current = false;
      setIsPlaying(false);
      setPlayingEffectiveBpm(null);
      setCountInStatus(null);
    } else {
      resetMatchingState();
      const curBars = barsRef.current;
      const rawCur = playCursorRef.current;
      const clampedBar = curBars.length > 0 ? Math.max(0, Math.min(curBars.length - 1, rawCur.bar)) : 0;
      const clampedStep = Math.max(0, Math.min((curBars[clampedBar]?.stepsPerBar ?? 16) - 1, rawCur.step));
      const startPos = resolvePlayStartPos({ bar: clampedBar, step: clampedStep }, loopEnabled, activeLoopRange);
      isPlayingRef.current = true;
      publishPlayCursor(startPos);
      engine.setLoop(loopEnabled, activeLoopRange);
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [activeLoopRange, isPlaying, loopEnabled, publishPlayCursor, resetMatchingState]);
  // Embedded editors only own Space inside their canvas (e.g. Transcription).
  useScreenShortcuts('editor', compact ? undefined : handleTogglePlay);

  const handleSeekPlayCursor = useCallback(
    (pos: { bar: number; step: number }) => {
      if (bars.length === 0) return;
      const bar = Math.max(0, Math.min(bars.length - 1, pos.bar));
      const maxStep = Math.max(0, (bars[bar]?.stepsPerBar ?? 16) - 1);
      const step = Math.max(0, Math.min(maxStep, pos.step));
      const clampedPos = { bar, step };
      const startPos = resolvePlayStartPos(clampedPos, loopEnabled, activeLoopRange);
      publishPlayCursor(startPos);
      if (isPlaying && engineRef.current) {
        resetMatchingState();
        engineRef.current.setLoop(loopEnabled, activeLoopRange);
        engineRef.current.start(startPos, { skipCountIn: true });
      }
    },
    [activeLoopRange, bars, isPlaying, loopEnabled, publishPlayCursor, resetMatchingState],
  );

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    isPlayingRef.current = false;
    setIsPlaying(false);
    setPlayingEffectiveBpm(null);
    const stopPos =
      loopEnabledRef.current && activeLoopRange
        ? { bar: activeLoopRange.startBar, step: activeLoopRange.startStep }
        : { bar: 0, step: 0 };
    publishPlayCursor(stopPos);
    setCountInStatus(null);
    resetMatchingState();
    setCursor((prev) => ({ ...prev, barIndex: stopPos.bar, stepInBar: stopPos.step }));
  }, [activeLoopRange, publishPlayCursor, resetMatchingState]);

  const handleDuplicateBarAt = useCallback(
    (barIndex: number) => {
      const barNumber = resolveTabBarNumber(bars, barIndex);
      const next = duplicateMeasure(bars, barIndex);
      commitBars(next, t('tabs.duplicatedBarStatus', { bar: barNumber }), { at: barIndex + 1 });
      clearSelection();
      setCursor({
        barIndex: Math.min(next.length - 1, barIndex + 1),
        stepInBar: 0,
        stringIndex: safeCursor.stringIndex,
      });
    },
    [bars, clearSelection, commitBars, safeCursor.stringIndex, t],
  );

  const handleDeleteBarAt = useCallback(
    (barIndex: number) => {
      const barNumber = resolveTabBarNumber(bars, barIndex);
      const next = deleteMeasure(bars, barIndex);
      deletion.current = { bars: next, barNumber };
      commitBars(next, t('tabs.deletedBar', { bar: barNumber }), { at: barIndex });
      clearSelection();
      setCursor((c) => ({
        ...c,
        barIndex: Math.max(0, Math.min(next.length - 1, barIndex >= next.length ? next.length - 1 : barIndex)),
        stepInBar: 0,
      }));
    },
    [bars, clearSelection, commitBars, t],
  );

  const handleCopyBarAt = useCallback(
    (barIndex: number) => {
      const target = bars[barIndex];
      if (!target) return;
      const barNumber = resolveTabBarNumber(bars, barIndex);
      setCopiedBar(cloneMeasure(target, false));
      setStatusMessage(t('tabs.toastCopiedBar', { bar: barNumber }));
      showAppToast({ tone: 'info', message: t('tabs.toastCopiedBar', { bar: barNumber }) });
    },
    [bars, t],
  );

  const handlePasteBarAfter = useCallback(
    (barIndex: number) => {
      if (!copiedBar) return;
      const barNumber = resolveTabBarNumber(bars, barIndex);
      const next = pasteMeasureAfter(bars, barIndex, copiedBar);
      commitBars(next, t('tabs.pastedBarAfterStatus', { bar: barNumber }), { at: barIndex + 1 });
      clearSelection();
      setCursor({
        barIndex: Math.min(next.length - 1, barIndex + 1),
        stepInBar: 0,
        stringIndex: safeCursor.stringIndex,
      });
    },
    [bars, clearSelection, commitBars, copiedBar, safeCursor.stringIndex, t],
  );

  const handleReplaceBarWithCopy = useCallback(
    (barIndex: number) => {
      if (!copiedBar) return;
      const barNumber = resolveTabBarNumber(bars, barIndex);
      const next = replaceMeasureWithCopy(bars, barIndex, copiedBar);
      commitBars(next, t('tabs.replacedBarCopyStatus', { bar: barNumber }));
      clearSelection();
    },
    [bars, clearSelection, commitBars, copiedBar, t],
  );

  const handleInsertBarAfter = useCallback(
    (barIndex: number) => {
      const next = insertMeasureAfter(bars, barIndex);
      const insertedNumber = resolveTabBarNumber(next, barIndex + 1);
      commitBars(next, t('tabs.addedBarStatus', { bar: insertedNumber }), { at: barIndex + 1 });
      clearSelection();
      setCursor({
        barIndex: Math.min(next.length - 1, barIndex + 1),
        stepInBar: 0,
        stringIndex: safeCursor.stringIndex,
      });
    },
    [bars, clearSelection, commitBars, safeCursor.stringIndex, t],
  );

  const handleLoopBarAt = useCallback(
    (barIndex: number) => {
      const target = bars[barIndex];
      if (!target) return;
      enableLoop({
        startBar: barIndex,
        startStep: 0,
        endBar: barIndex,
        endStep: Math.max(0, target.stepsPerBar - 1),
      });
      setStatusMessage(t('tabs.loopingBarStatus', { bar: resolveTabBarNumber(bars, barIndex) }));
    },
    [bars, enableLoop, t],
  );

  const handleOpenBarContextMenu = useCallback(
    (barIndex: number, x: number, y: number) => {
      const bar = bars[barIndex];
      if (!bar) return;
      setCursor((c) => ({ ...c, barIndex }));
      barMenuSeqRef.current += 1;
      setBarMenuState({
        barIndex,
        barNumber: bar.barNumber ?? barIndex + 1,
        x,
        y,
        seq: barMenuSeqRef.current,
      });
    },
    [bars],
  );

  const applyFret = useCallback(
    (fret: number, waitForSecondDigit = false) => {
      clearSelection();
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      const next = setFretAtCursor(bars, safeCursor, fret, { fallback: activeDuration }, tuning);
      const strLabel = getTuningStringLabels(tuning)[safeCursor.stringIndex] ?? String(safeCursor.stringIndex + 1);
      commitBars(
        next,
        t('tabs.setFretStatus', { fret, bar: resolveTabBarNumber(bars, safeCursor.barIndex), string: strLabel }),
      );
      const placed = next[safeCursor.barIndex]?.columns[safeCursor.stepInBar]?.notes.find(
        (n) => n.stringIndex === safeCursor.stringIndex,
      );
      if (placed) engineRef.current?.previewNote(placed);

      const stepDelta = placed?.durationSteps;
      if (autoAdvance && stepDelta) {
        const doAdvance = () => {
          setCursor((c) => advanceCursorSteps(next, c, stepDelta));
        };
        if (waitForSecondDigit) {
          autoAdvanceTimerRef.current = window.setTimeout(() => {
            autoAdvanceTimerRef.current = null;
            doAdvance();
          }, DIGIT_BUFFER_MS + 20);
        } else {
          doAdvance();
        }
      }
    },
    [activeDuration, autoAdvance, bars, clearSelection, commitBars, safeCursor, t, tuning],
  );

  const handleEnterFret = useCallback(
    (fret: number) => {
      digitBufRef.current = null;
      applyFret(fret, false);
    },
    [applyFret],
  );

  const handleInsertRest = useCallback(() => {
    if (!safeBar) return;
    digitBufRef.current = null;
    const targetCursor: TabCursor = safeSelection
      ? {
          barIndex: safeSelection.startBar,
          stepInBar: safeSelection.startStep,
          stringIndex: safeCursor.stringIndex,
        }
      : safeCursor;
    const targetBar = bars[targetCursor.barIndex] ?? safeBar;
    const cleared = safeSelection ? clearRange(bars, safeSelection) : clearNoteAtCursor(bars, targetCursor);
    const next = setRestAtCursor(cleared, targetCursor, activeDuration);
    const nextBar = next[targetCursor.barIndex] ?? targetBar;
    const stepInBar = Math.min(
      nextBar.stepsPerBar - 1,
      Math.round((targetCursor.stepInBar * nextBar.stepsPerBar) / targetBar.stepsPerBar),
    );
    const rest = nextBar.columns[stepInBar]?.restDurationSteps;
    const changed = next.some((b, idx) => b !== bars[idx]);
    if (changed) {
      commitBars(
        next,
        t(
          rest
            ? 'tabs.insertedRestStatus'
            : safeSelection
              ? 'tabs.clearedSelectionStatus'
              : 'tabs.clearedNoteStatus',
        ),
      );
    }
    clearSelection();
    const stepDelta = rest ?? durationIdToSteps(activeDuration, nextBar);
    setCursor(advanceCursorSteps(next, { ...targetCursor, stepInBar }, stepDelta));
  }, [activeDuration, bars, clearSelection, commitBars, safeBar, safeCursor, safeSelection, t]);

  // Live guitar input: routes either to play-along note matching OR step-entry tab authoring
  const lastPitchRef = useRef<{ midi: number; atMs: number } | null>(null);
  const lastStampedAtRef = useRef(0);
  const latestEditorRef = useRef({ bars, safeCursor, activeDuration, tuning, commitBars, t });
  useEffect(() => {
    latestEditorRef.current = { bars, safeCursor, activeDuration, tuning, commitBars, t };
  });

  const livePitch = useLivePitch(guitarInputEnabled || matchEnabled, {
    onPitchSample: (midiNote, compensatedAtMs) => {
      if (matchEnabledRef.current) {
        recentMatchMidiRef.current = { midi: midiNote, atMs: compensatedAtMs };
        const res = matchSessionRef.current.recordPitch(midiNote, compensatedAtMs);
        if (res.changed) {
          setMatchMap(res.visibleMap);
        }
        return;
      }
      lastPitchRef.current = { midi: midiNote, atMs: compensatedAtMs };
    },
    onAudioFrame: (samples, sampleRate, compensatedAtMs) => {
      if (!matchEnabledRef.current) return;
      const res = matchSessionRef.current.recordSpectralFrame(samples, sampleRate, compensatedAtMs);
      if (res.changed) {
        setMatchMap(res.visibleMap);
      }
    },
    onPickOnset: (compensatedAtMs) => {
      if (matchEnabledRef.current) {
        const recent = recentMatchMidiRef.current;
        const validRecentMidi = recent && compensatedAtMs - recent.atMs < 260 ? recent.midi : null;
        const res = matchSessionRef.current.recordOnset(compensatedAtMs, validRecentMidi);
        if (res.changed) {
          setMatchMap(res.visibleMap);
        }
        return;
      }
      if (compensatedAtMs - lastStampedAtRef.current < 240) return;
      const sample = lastPitchRef.current;
      if (!sample || compensatedAtMs - sample.atMs > 280) return;
      const {
        bars: curBars,
        safeCursor: curPos,
        activeDuration: dur,
        tuning: tun,
        commitBars: commit,
        t: currentT,
      } = latestEditorRef.current;
      const mapped = findBestTabPositionForMidi(sample.midi, curPos.stringIndex, tun);
      if (!mapped) return;
      lastStampedAtRef.current = compensatedAtMs;
      const targetCursor: TabCursor = {
        barIndex: curPos.barIndex,
        stepInBar: curPos.stepInBar,
        stringIndex: mapped.stringIndex,
      };
      const nextBars = setFretAtCursor(curBars, targetCursor, mapped.fret, { fallback: dur }, tun);
      commit(nextBars, currentT('tabs.stampedFretStatus', { fret: mapped.fret }));
      const placed = nextBars[targetCursor.barIndex]?.columns[targetCursor.stepInBar]?.notes.find(
        (n) => n.stringIndex === mapped.stringIndex,
      );
      if (placed?.durationSteps) setCursor(advanceCursorSteps(nextBars, targetCursor, placed.durationSteps));
    },
  });

  const handleToggleMatch = useCallback(() => {
    setMatchEnabled((prev) => {
      const next = !prev;
      if (next) setGuitarInputEnabled(false);
      return next;
    });
    resetMatchingState();
  }, [resetMatchingState]);

  const handleToggleGuitarInput = useCallback(() => {
    setGuitarInputEnabled((prev) => {
      const next = !prev;
      if (next) {
        setMatchEnabled(false);
        resetMatchingState();
      }
      return next;
    });
  }, [resetMatchingState]);

  const handleSelectDuration = useCallback(
    (dur: NoteDurationId) => {
      setActiveDuration(dur);
      if (safeSelection) {
        commitBars(
          setDurationForRange(bars, safeSelection, dur),
          t('tabs.setSelectionDurationStatus', { duration: dur }),
        );
        return;
      }
      if (activeCol && (activeCol.notes.length > 0 || activeCol.restDurationSteps) && safeBar) {
        const prevSteps = safeBar.stepsPerBar;
        const nextBars = setDurationAtCursor(bars, safeCursor, dur);
        const nextBarSteps = nextBars[safeCursor.barIndex]?.stepsPerBar ?? prevSteps;
        if (nextBarSteps !== prevSteps) {
          setCursor((c) => ({
            ...c,
            stepInBar: Math.min(
              nextBarSteps - 1,
              Math.round((c.stepInBar * nextBarSteps) / Math.max(1, prevSteps)),
            ),
          }));
        }
        commitBars(nextBars, t('tabs.setDurationStatus', { duration: dur }));
      }
    },
    [activeCol, bars, commitBars, safeBar, safeCursor, safeSelection, t],
  );

  const handleToggleTechnique = useCallback(
    (tech: TabTechniqueId) => {
      if (tech === 'h') {
        commitBars(
          toggleSmartLegato(bars, safeCursor, safeSelection),
          t('tabs.toggledSmartLegatoStatus'),
        );
        return;
      }
      const techLabel = t(TECH_LABEL_KEYS[tech]);
      if (safeSelection) {
        commitBars(
          toggleTechniqueForRange(bars, safeSelection, tech),
          t('tabs.appliedTechSelectionStatus', { tech: techLabel }),
        );
        return;
      }
      commitBars(
        toggleTechniqueAtCursor(bars, safeCursor, tech),
        t('tabs.toggledTechStatus', { tech: techLabel }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetBendSemitones = useCallback(
    (semitones: number) => {
      commitBars(setBendSemitonesAtCursor(bars, safeCursor, semitones), t('tabs.setBendPitchStatus'));
    },
    [bars, commitBars, safeCursor, t],
  );

  const handleSetBendStyle = useCallback(
    (style: BendStyle) => {
      commitBars(
        setBendStyleAtCursor(bars, safeCursor, style),
        t('tabs.setBendStyleStatus', { style: t(BEND_STYLE_LABEL_KEYS[style]) }),
      );
    },
    [bars, commitBars, safeCursor, t],
  );

  const handleToggleDotted = useCallback(() => {
    commitBars(toggleDottedNotes(bars, safeCursor, safeSelection), t('tabs.toggledDottedStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleToggleTriplet = useCallback(() => {
    commitBars(toggleTripletNotes(bars, safeCursor, safeSelection), t('tabs.toggledTripletStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleToggleDeadNote = useCallback(() => {
    commitBars(
      toggleDeadNoteAtCursor(bars, safeCursor, activeDuration, tuning),
      t('tabs.toggledDeadNoteStatus'),
    );
  }, [activeDuration, bars, commitBars, safeCursor, t, tuning]);

  const handleToggleHarmonic = useCallback(
    (kind: HarmonicKind) => {
      commitBars(
        toggleHarmonic(bars, safeCursor, safeSelection, kind),
        t('tabs.toggledHarmonicStatus', { kind: t(HARMONIC_LABEL_KEYS[kind]) }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleToggleRepeatStart = useCallback(
    (barIndex: number) => {
      commitBars(
        toggleBarRepeat(bars, barIndex, 'start'),
        t('tabs.toggledRepeatStartStatus', { bar: resolveTabBarNumber(bars, barIndex) }),
      );
    },
    [bars, commitBars, t],
  );

  const handleToggleRepeatEnd = useCallback(
    (barIndex: number) => {
      commitBars(
        toggleBarRepeat(bars, barIndex, 'end'),
        t('tabs.updatedRepeatEndStatus', { bar: resolveTabBarNumber(bars, barIndex) }),
      );
    },
    [bars, commitBars, t],
  );

  const handleJumpToSection = useCallback((barIndex: number) => {
    clearSelection();
    setCursor((c) => ({ ...c, barIndex, stepInBar: 0 }));
  }, [clearSelection]);

  const handleToggleTie = useCallback(() => {
    if (safeSelection) {
      commitBars(toggleTieForRange(bars, safeSelection), t('tabs.toggledTieSelectionStatus'));
      return;
    }
    commitBars(toggleTieAtCursor(bars, safeCursor), t('tabs.toggledTieStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleClearSelectionOrNote = useCallback(() => {
    digitBufRef.current = null;
    if (safeSelection) {
      commitBars(clearRange(bars, safeSelection), t('tabs.clearedSelectionStatus'));
      return;
    }
    commitBars(clearNoteAtCursor(bars, safeCursor), t('tabs.clearedNoteStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleSelectCell = useCallback(
    (next: TabCursor, extendSelection: boolean) => {
      digitBufRef.current = null;
      if (extendSelection) {
        const anchor = shiftAnchorRef.current ?? {
          barIndex: safeCursor.barIndex,
          stepInBar: safeCursor.stepInBar,
        };
        shiftAnchorRef.current = anchor;
        handleSelectionChange(normalizeSelectionRange(anchor, { barIndex: next.barIndex, stepInBar: next.stepInBar }));
        setCursor(next);
        return;
      }
      clearSelection();
      setCursor(next);
    },
    [clearSelection, handleSelectionChange, safeCursor.barIndex, safeCursor.stepInBar],
  );

  const handleEditBarLabel = useCallback((barIndex: number) => {
    clearSelection();
    setCursor((c) => ({ ...c, barIndex, stepInBar: 0 }));
    setEditingLabelBarIndex(barIndex);
  }, [clearSelection]);

  const handleCommitBarLabel = useCallback(
    (barIndex: number, section: string) => {
      setEditingLabelBarIndex(null);
      if ((bars[barIndex]?.section ?? '') !== section) {
        commitBars(
          updateMeasureMeta(bars, barIndex, { section }),
          t('tabs.updatedBarLabelStatus', { bar: resolveTabBarNumber(bars, barIndex) }),
        );
      }
    },
    [bars, commitBars, t],
  );

  const handleCancelBarLabel = useCallback(() => {
    setEditingLabelBarIndex(null);
  }, []);

  const handleEditBarTempo = useCallback((barIndex: number) => {
    clearSelection();
    setEditingLabelBarIndex(null);
    setCursor((c) => ({ ...c, barIndex, stepInBar: 0 }));
    setEditingTempoBarIndex(barIndex);
  }, [clearSelection]);

  const handleCommitBarTempo = useCallback(
    (barIndex: number, nextBpm: number | undefined) => {
      setEditingTempoBarIndex(null);
      if (bars[barIndex]?.bpm !== nextBpm) {
        commitBars(
          updateMeasureMeta(bars, barIndex, { bpm: nextBpm }),
          nextBpm
            ? t('tabs.setBarTempoStatus', { bar: resolveTabBarNumber(bars, barIndex), bpm: nextBpm })
            : t('tabs.clearedBarTempoStatus', { bar: resolveTabBarNumber(bars, barIndex) }),
        );
      }
    },
    [bars, commitBars, t],
  );

  const handleCancelBarTempo = useCallback(() => {
    setEditingTempoBarIndex(null);
  }, []);

  const handleChangeToolbarBpm = useCallback(
    (nextBpm: number) => {
      const tempoBarIdx = isPlaying ? playCursorRef.current.bar : safeCursor.barIndex;
      const targetBar = bars[tempoBarIdx];
      // If the active bar sits inside a song with explicit bar-level tempos (e.g. Run to the Hills),
      // update the nearest active tempo mark so the change applies cleanly right here!
      if (targetBar && hasAnyBarTempo) {
        let tempoOwnerIdx = -1;
        for (let i = tempoBarIdx; i >= 0; i -= 1) {
          if (typeof bars[i]?.bpm === 'number' && bars[i]!.bpm! > 0) {
            tempoOwnerIdx = i;
            break;
          }
        }
        if (tempoOwnerIdx >= 0) {
          commitBars(
            updateMeasureMeta(bars, tempoOwnerIdx, { bpm: nextBpm }),
            t('tabs.setTempoStatus', { bpm: nextBpm }),
          );
          if (tempoOwnerIdx === 0 && bars.filter((b) => typeof b.bpm === 'number').length === 1) {
            onChangeBpm(nextBpm);
          }
          return;
        }
      }
      onChangeBpm(nextBpm);
    },
    [bars, commitBars, hasAnyBarTempo, isPlaying, onChangeBpm, safeCursor.barIndex, t],
  );

  const handleToggleGhostNote = useCallback(() => {
    commitBars(toggleGhostNote(bars, safeCursor, safeSelection), t('tabs.toggledGhostStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleToggleLetRing = useCallback(() => {
    commitBars(toggleLetRing(bars, safeCursor, safeSelection), t('tabs.toggledLetRingStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleToggleAccent = useCallback(() => {
    commitBars(toggleAccent(bars, safeCursor, safeSelection), t('tabs.toggledAccentStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleCycleVolta = useCallback(
    (barIndex: number) => {
      commitBars(cycleBarVolta(bars, barIndex), t('tabs.updatedVoltaStatus', { bar: resolveTabBarNumber(bars, barIndex) }));
    },
    [bars, commitBars, t],
  );

  const handleCutSelectionOrNote = useCallback(() => {
    const copied = copyStepsToClipboard(bars, safeCursor, safeSelection);
    if (!copied) return;
    setNoteClipboard(copied);
    const cleared = safeSelection ? clearRange(bars, safeSelection) : clearNoteAtCursor(bars, safeCursor);
    commitBars(cleared, t('tabs.toastCutSteps', { count: copied.steps.length }));
    showAppToast({ tone: 'info', message: t('tabs.toastCutSteps', { count: copied.steps.length }) });
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleSelectAllBars = useCallback(() => {
    if (bars.length === 0) return;
    handleSelectionChange(createWholeTabLoopRange(bars));
    const firstNum = resolveTabBarNumber(bars, 0);
    setStatusMessage(
      bars.length === 1
        ? t('tabs.barScopeSingle', { bar: firstNum })
        : t('study.rangeSelected', { from: firstNum, to: resolveTabBarNumber(bars, bars.length - 1) }),
    );
  }, [bars, handleSelectionChange, t]);

  // ─── Guitar Pro 8 Advanced Articulation, Bar & Repair Handlers ───
  const handleToggleDoubleDotted = useCallback(() => {
    commitBars(
      toggleDoubleDottedNotes(bars, safeCursor, safeSelection),
      t('tabs.toggledDoubleDottedStatus'),
    );
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleSetTuplet = useCallback(
    (tuplet: TupletDivision | undefined) => {
      commitBars(
        setNoteTuplet(bars, safeCursor, safeSelection, tuplet),
        t('tabs.updatedTupletStatus', { value: tuplet ?? t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleToggleFlag = useCallback(
    (flag: 'tapped' | 'staccato' | 'heavyAccent' | 'grace') => {
      commitBars(
        toggleNoteFlag(bars, safeCursor, safeSelection, flag),
        t('tabs.toggledFlagStatus', { flag: t(FLAG_LABEL_KEYS[flag]) }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetSlideKind = useCallback(
    (kind: SlideKind | undefined) => {
      commitBars(
        setNoteSlideKind(bars, safeCursor, safeSelection, kind),
        t('tabs.setSlideStatus', { value: kind ? t(SLIDE_LABEL_KEYS[kind]) : t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetVibratoKind = useCallback(
    (kind: VibratoKind | undefined) => {
      commitBars(
        setNoteVibratoKind(bars, safeCursor, safeSelection, kind),
        t('tabs.setVibratoStatus', { value: kind ? t(VIBRATO_LABEL_KEYS[kind]) : t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetWhammy = useCallback(
    (whammy: WhammyKind | undefined) => {
      commitBars(
        setNoteWhammy(bars, safeCursor, safeSelection, whammy),
        t('tabs.setWhammyStatus', { value: whammy ? t(WHAMMY_LABEL_KEYS[whammy]) : t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetTremoloPick = useCallback(
    (speed: TremoloPickSpeed | undefined) => {
      commitBars(
        setNoteTremoloPick(bars, safeCursor, safeSelection, speed),
        t('tabs.setTremoloStatus', { value: speed ?? t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleToggleTrill = useCallback(() => {
    commitBars(toggleNoteTrill(bars, safeCursor, safeSelection), t('tabs.toggledTrillStatus'));
  }, [bars, commitBars, safeCursor, safeSelection, t]);

  const handleSetFade = useCallback(
    (fade: FadeKind | undefined) => {
      commitBars(
        setNoteFade(bars, safeCursor, safeSelection, fade),
        t('tabs.setFadeStatus', { value: fade ? t(FADE_LABEL_KEYS[fade]) : t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetFinger = useCallback(
    (finger: LeftHandFinger | undefined) => {
      commitBars(
        setNoteFinger(bars, safeCursor, safeSelection, finger),
        t('tabs.setFingeringStatus', { value: finger ?? t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetDynamic = useCallback(
    (dyn: DynamicLevel | undefined) => {
      commitBars(
        setColumnDynamic(bars, safeCursor, safeSelection, dyn),
        t('tabs.setDynamicStatus', { value: dyn ?? t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetPickStroke = useCallback(
    (stroke: PickStrokeKind | undefined) => {
      commitBars(
        setColumnPickStroke(bars, safeCursor, safeSelection, stroke),
        t('tabs.setPickStrokeStatus', {
          value: stroke ? t(PICK_STROKE_LABEL_KEYS[stroke]) : t('common.off'),
        }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetBrush = useCallback(
    (brush: BrushKind | undefined) => {
      commitBars(
        setColumnBrush(bars, safeCursor, safeSelection, brush),
        t('tabs.setBrushStatus', { value: brush ? t(BRUSH_LABEL_KEYS[brush]) : t('common.off') }),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleSetHairpin = useCallback(
    (hairpin: 'cresc' | 'decresc' | undefined) => {
      commitBars(setColumnMeta(bars, safeCursor, { hairpin }), t('tabs.toggledHairpinStatus'));
    },
    [bars, commitBars, safeCursor, t],
  );

  const handleAutoDetectChord = useCallback(() => {
    const col = bars[safeCursor.barIndex]?.columns[safeCursor.stepInBar];
    if (!col) return;
    if (col.chordName) {
      commitBars(
        setColumnMeta(bars, safeCursor, { chordName: undefined }),
        t('tabs.clearedChordSymbolStatus'),
      );
      return;
    }
    const detected = detectChordNameFromNotes(col.notes);
    if (!detected) {
      showAppToast({ tone: 'info', message: t('tabs.toastChordNeedTwo') });
      return;
    }
    commitBars(setColumnMeta(bars, safeCursor, { chordName: detected }), t('tabs.toastChordDetected', { chord: detected }));
    showAppToast({ tone: 'success', message: t('tabs.toastChordDetected', { chord: detected }) });
  }, [bars, commitBars, safeCursor, t]);

  const handleApplyRevoice = useCallback(
    (nextSpec: ChordSpec, nextFrets: readonly Fret[], symbol: string) => {
      const nextBars = applyRevoicedGrip(
        bars,
        safeCursor,
        nextSpec,
        nextFrets,
        tuning,
        accidentalStyle,
      );
      commitBars(
        nextBars,
        t('tabRevoice.appliedStatus', { symbol, tab: formatFretTab(nextFrets) }),
      );
    },
    [accidentalStyle, bars, commitBars, safeCursor, t, tuning],
  );

  const handleAuditionChord = useCallback((pitches: readonly number[]) => {
    engineRef.current?.previewChord(pitches);
  }, []);

  const handleStopAudition = useCallback(() => {
    engineRef.current?.stopPreview();
  }, []);

  const canRevoice = useMemo(
    () => hasRevoiceTarget(safeBar, safeCursor.stepInBar),
    [safeBar, safeCursor.stepInBar],
  );

  const restoreCanvasFocus = useCallback(() => {
    if (annotationFocusRafRef.current !== null) {
      window.cancelAnimationFrame(annotationFocusRafRef.current);
    }
    annotationFocusRafRef.current = window.requestAnimationFrame(() => {
      annotationFocusRafRef.current = null;
      document.getElementById(canvasId)?.focus({ preventScroll: true });
    });
  }, [canvasId]);

  const handlePromptBeatAnnotation = useCallback(() => {
    const current = bars[safeCursor.barIndex]?.columns[safeCursor.stepInBar]?.annotation ?? '';
    setAnnotationDraft(current);
    setAnnotationModalCursor(safeCursor);
  }, [bars, safeCursor]);

  const handleCloseBeatAnnotationModal = useCallback(() => {
    setAnnotationModalCursor(null);
    restoreCanvasFocus();
  }, [restoreCanvasFocus]);

  const handleSaveBeatAnnotation = useCallback(() => {
    const targetCursor = annotationModalCursor;
    setAnnotationModalCursor(null);
    if (targetCursor) {
      const trimmed = annotationDraft.trim();
      commitBars(
        setColumnMeta(bars, targetCursor, { annotation: trimmed || undefined }),
        trimmed ? t('tabs.beatAnnotationSaved') : t('tabs.beatAnnotationCleared'),
      );
    }
    restoreCanvasFocus();
  }, [annotationDraft, annotationModalCursor, bars, commitBars, restoreCanvasFocus, t]);

  const handlePatchActiveBarMeta = useCallback(
    (patch: {
      anacrusis?: boolean;
      freeTime?: boolean;
      doubleBarline?: boolean;
      keySignature?: string | undefined;
      tripletFeel?: TripletFeel;
      roadmap?: RoadmapMarker | undefined;
      fermata?: boolean;
      tempoRamp?: 'rit' | 'accel' | undefined;
      repeatStart?: boolean;
      repeatEnd?: number | undefined;
      volta?: number | undefined;
    }) => {
      commitBars(
        updateMeasureMeta(bars, safeCursor.barIndex, patch),
        t('tabs.updatedBarPropsStatus', { bar: resolveTabBarNumber(bars, safeCursor.barIndex) }),
      );
    },
    [bars, commitBars, safeCursor.barIndex, t],
  );

  const wholeScore = useMemo(() => ({
    startBar: 0,
    endBar: Math.max(bars.length, ...(allTracks?.map(track => track.bars.length) ?? [])) - 1,
  }), [allTracks, bars.length]);
  const meterRange = useMemo(() =>
    safeSelection?.startBar === 0 && safeSelection.startStep === 0 &&
      safeSelection.endBar === bars.length - 1 && safeSelection.endStep === bars.at(-1)!.stepsPerBar - 1
      ? wholeScore
      : safeSelection ?? { startBar: safeBarIdx, endBar: safeBarIdx },
  [bars, safeBarIdx, safeSelection, wholeScore]);
  const activeMeter = selectionMeter(bars, meterRange);
  const mixed = allTracks?.some((track) => {
    if (meterRange.startBar >= track.bars.length) return false;
    return selectionMeter(track.bars, meterRange) !== activeMeter;
  });
  const timeSignatureScope = useMemo(() => {
    const startNum = bars[meterRange.startBar]?.barNumber ?? meterRange.startBar + 1;
    const endNum =
      meterRange.endBar < bars.length
        ? (bars[meterRange.endBar]?.barNumber ?? meterRange.endBar + 1)
        : meterRange.endBar + 1;
    return startNum === endNum
      ? t('tabs.barScopeSingle', { bar: startNum })
      : t('tabs.barScopeRange', { start: startNum, end: endNum });
  }, [bars, meterRange.endBar, meterRange.startBar, t]);

  const [pendingMeter, setPendingMeter] = useState<{ beats: number; beatType: TabBeatType } | null>(null);
  const changeMeter = useCallback((beats: number, beatType: TabBeatType, mode?: SectionMode | 'repair') => {
    const repair = mode === 'repair';
    const range = repair && !safeSelection ? wholeScore : meterRange;
    const tracks = allTracks?.map(track => track.bars) ?? [bars];
    if (!mode && wouldMoveSections(tracks, range, { beats, beatType })) {
      setPendingMeter({ beats, beatType });
      return;
    }
    const result = rebarScore(tracks, range, { beats, beatType, sectionMode: repair ? 'preserve' : mode }, repair);
    if (!result.ok) {
      showAppToast({ tone: 'danger', message: t(result.reason) });
      return;
    }
    const score = allTracks && new Map(allTracks.map((track, index) => [track.id, result.tracks[index]!]));
    const next = score?.get(tabMeta?.trackId ?? '') ?? result.tracks[0]!;
    const { startBar } = range;
    const endBar = result.endBar;
    if (isPlaying) handleStop();
    const trailing = Math.max(0, bars.length - range.endBar - 1);
    commitBars(
      next,
      repair
        ? t('tabs.arrangedBarsStatus')
        : t('tabs.setTimeSignatureStatus', { beats, beatType }),
      { score, at: Math.min(bars.length, next.length) - trailing },
    );
    if (repair) {
      showAppToast({ tone: 'success', message: t('tabs.arrangedBarsToast') });
    }
    if (safeSelection) {
      setSelection({ startBar, startStep: 0, endBar, endStep: next[endBar]!.stepsPerBar - 1 });
      shiftAnchorRef.current = null;
    } else {
      clearSelection();
    }
    setCursor(current => ({ ...current, barIndex: startBar, stepInBar: 0 }));
    barsRef.current = next;
    publishPlayCursor({ bar: startBar, step: 0 });
    digitBufRef.current = null;
    if (autoAdvanceTimerRef.current !== null) window.clearTimeout(autoAdvanceTimerRef.current);
  }, [allTracks, bars, clearSelection, commitBars, handleStop, isPlaying, meterRange, publishPlayCursor, safeSelection, t, tabMeta?.trackId, wholeScore]);

  const handleBarArranger = useCallback(() => {
    const first = bars[safeSelection?.startBar ?? 0];
    if (first) changeMeter(first.beats ?? 4, first.beatType ?? 4, 'repair');
  }, [bars, changeMeter, safeSelection]);

  const handleCompleteReduceBars = useCallback(() => {
    commitBars(completeAndReduceBars(bars), t('tabs.toastCompleteReduce'));
    showAppToast({ tone: 'success', message: t('tabs.toastCompleteReduce') });
  }, [bars, commitBars, t]);

  const handleTrimOverlaps = useCallback(
    (barIndex?: number) => {
      commitBars(
        fixBarOverlapsAndOverflows(bars, barIndex),
        t('tabs.toastTrimOverlaps'),
      );
      showAppToast({ tone: 'success', message: t('tabs.toastTrimOverlaps') });
    },
    [bars, commitBars, t],
  );

  const handleAutoFixArticulations = useCallback(() => {
    commitBars(autoFixArticulations(bars), t('tabs.toastAutoFixArt'));
    showAppToast({ tone: 'success', message: t('tabs.toastAutoFixArt') });
  }, [bars, commitBars, t]);

  const handleJumpToIssue = useCallback((issue: TabScoreIssue) => {
    clearSelection();
    setCursor((c) => ({
      barIndex: Math.max(0, Math.min(bars.length - 1, issue.barIndex)),
      stepInBar: issue.stepInBar ?? 0,
      stringIndex: issue.stringIndex ?? c.stringIndex,
    }));
  }, [bars.length, clearSelection]);

  const handleFixIssue = useCallback(
    (issue: TabScoreIssue) => {
      commitBars(
        fixSingleIssue(bars, issue),
        t('tabVal.fixedAnnouncement', { label: issue.fixLabel ?? issue.code }),
      );
    },
    [bars, commitBars, t],
  );

  const handleFixAllSafe = useCallback(() => {
    commitBars(fixAllSafeIssues(bars), t('tabs.toastFixAllSafe'));
    showAppToast({ tone: 'success', message: t('tabs.toastFixAllSafe') });
  }, [bars, commitBars, t]);

  const handleScaleDurations = useCallback(
    (factor: 2 | 0.5) => {
      commitBars(
        scaleSelectionDurations(bars, safeCursor, safeSelection, factor),
        t(factor === 2 ? 'tabs.scaledDoubledStatus' : 'tabs.scaledHalvedStatus'),
      );
    },
    [bars, commitBars, safeCursor, safeSelection, t],
  );

  const handleRippleInsertBeat = useCallback(() => {
    commitBars(rippleInsertBeat(bars, safeCursor), t('tabs.rippleInsertStatus'));
  }, [bars, commitBars, safeCursor, t]);

  const handleRippleDeleteBeat = useCallback(() => {
    commitBars(rippleDeleteBeat(bars, safeCursor), t('tabs.rippleDeleteStatus'));
  }, [bars, commitBars, safeCursor, t]);

  const handlePasteEffectsOnly = useCallback(() => {
    if (!noteClipboard) return;
    commitBars(pasteEffectsOnlyAtCursor(bars, safeCursor, noteClipboard), t('tabs.toastPasteFx'));
    showAppToast({ tone: 'info', message: t('tabs.toastPasteFx') });
  }, [bars, commitBars, noteClipboard, safeCursor, t]);

  const handleSmartTranspose = useCallback(
    (mode: 'chromatic' | 'diatonic', amount: number) => {
      commitBars(
        smartTransposeNotes(bars, safeCursor, safeSelection, {
          mode,
          amount,
          keySignature: safeBar?.keySignature ?? 'C',
          tuning,
        }),
        t('tabs.transposedStatus', {
          amount: amount > 0 ? `+${amount}` : String(amount),
          mode: t(
            mode === 'chromatic' ? 'tabs.transposeModeChromatic' : 'tabs.transposeModeDiatonic',
          ),
        }),
      );
    },
    [bars, commitBars, safeBar?.keySignature, safeCursor, safeSelection, t, tuning],
  );

  const paletteCommands = useMemo<TabPaletteCommand[]>(
    () => [
      { id: 'check-f4', category: t('tabCmd.cat.validation'), label: t('tabShortcuts.tools.check'), keywords: 'check score bar durations inspector validate errors warnings f4', shortcut: 'F4', run: handleInspectBarValidation },
      { id: 'fix-all', category: t('tabCmd.cat.validation'), label: t('tabCmd.fixAll'), keywords: 'fix all safe validation issues repair trim overlaps auto fix', run: handleFixAllSafe },
      { id: 'select-all-bars', category: t('tabCmd.cat.barTools'), label: t('tabs.selectAllBars'), keywords: 'select all bars measures', shortcut: isMacKeyboard ? '⌘A' : 'Ctrl+A', run: handleSelectAllBars },
      { id: 'bar-arranger', category: t('tabCmd.cat.barTools'), label: t('tabCmd.barArranger'), keywords: 'bar arranger reflow across barlines rebeam pack bars', run: handleBarArranger },
      { id: 'complete-reduce', category: t('tabCmd.cat.barTools'), label: t('tabCmd.completeReduce'), keywords: 'complete reduce bars with rests normalize capacity', run: handleCompleteReduceBars },
      { id: 'auto-fix-art', category: t('tabCmd.cat.validation'), label: t('tabCmd.autoFixArt'), keywords: 'auto fix inverted hammer pull dangling ties', run: handleAutoFixArticulations },
      { id: 'smart-hp', category: t('tabs.technique'), label: t('tabCmd.smartHp'), keywords: 'smart hammer-on pull-off legato', shortcut: 'H', run: () => handleToggleTechnique('h') },
      { id: 'tap', category: t('tabs.technique'), label: t('tabCmd.tap'), keywords: 'toggle tapping right hand tap', shortcut: 'T', run: () => handleToggleFlag('tapped') },
      { id: 'grace', category: t('tabs.technique'), label: t('tabCmd.grace'), keywords: 'toggle grace note ornament', shortcut: 'G', run: () => handleToggleFlag('grace') },
      { id: 'staccato', category: t('tabs.dynamics'), label: t('tabCmd.staccato'), keywords: 'toggle staccato short note', shortcut: '⇧S', run: () => handleToggleFlag('staccato') },
      { id: 'marcato', category: t('tabs.dynamics'), label: t('tabCmd.marcato'), keywords: 'toggle heavy accent marcato', shortcut: '⇧;', run: () => handleToggleFlag('heavyAccent') },
      { id: 'wide-vib', category: t('tabs.technique'), label: t('tabCmd.wideVib'), keywords: 'toggle wide vibrato', shortcut: '⇧V', run: () => handleSetVibratoKind('wide') },
      { id: 'trill', category: t('tabs.technique'), label: t('tabCmd.trill'), keywords: 'toggle trill frets', run: handleToggleTrill },
      { id: 'whammy-dive', category: t('tabCmd.cat.whammy'), label: t('tabCmd.whammyDive'), keywords: 'whammy bar dive', shortcut: '⇧B', run: () => handleSetWhammy('dive') },
      { id: 'whammy-dip', category: t('tabCmd.cat.whammy'), label: t('tabCmd.whammyDip'), keywords: 'whammy bar dip', run: () => handleSetWhammy('dip') },
      { id: 'whammy-predive', category: t('tabCmd.cat.whammy'), label: t('tabCmd.whammyPreDive'), keywords: 'whammy pre-dive', run: () => handleSetWhammy('pre-dive') },
      { id: 'whammy-flutter', category: t('tabCmd.cat.whammy'), label: t('tabCmd.whammyFlutter'), keywords: 'whammy flutter', run: () => handleSetWhammy('flutter') },
      { id: 'slide-legato', category: t('tabs.slide'), label: t('tabCmd.slideLegato'), keywords: 'legato slide connected', run: () => handleSetSlideKind('legato') },
      { id: 'slide-in-below', category: t('tabs.slide'), label: t('tabCmd.slideInBelow'), keywords: 'slide in from below', run: () => handleSetSlideKind('in-below') },
      { id: 'slide-in-above', category: t('tabs.slide'), label: t('tabCmd.slideInAbove'), keywords: 'slide in from above', run: () => handleSetSlideKind('in-above') },
      { id: 'slide-out-down', category: t('tabs.slide'), label: t('tabCmd.slideOutDown'), keywords: 'slide out downwards', run: () => handleSetSlideKind('out-down') },
      { id: 'slide-out-up', category: t('tabs.slide'), label: t('tabCmd.slideOutUp'), keywords: 'slide out upwards', run: () => handleSetSlideKind('out-up') },
      { id: 'harm-nat', category: t('tabCmd.cat.harmonics'), label: t('tabCmd.harmNat'), keywords: 'natural harmonic', shortcut: 'Y / N', run: () => handleToggleHarmonic('natural') },
      { id: 'harm-pinch', category: t('tabCmd.cat.harmonics'), label: t('tabCmd.harmPinch'), keywords: 'pinch harmonic ph', shortcut: 'K', run: () => handleToggleHarmonic('pinch') },
      { id: 'harm-art', category: t('tabCmd.cat.harmonics'), label: t('tabCmd.harmArt'), keywords: 'artificial harmonic ah', run: () => handleToggleHarmonic('artificial') },
      { id: 'harm-tap', category: t('tabCmd.cat.harmonics'), label: t('tabCmd.harmTap'), keywords: 'tapped harmonic th', run: () => handleToggleHarmonic('tapped') },
      { id: 'harm-semi', category: t('tabCmd.cat.harmonics'), label: t('tabCmd.harmSemi'), keywords: 'semi harmonic sh', run: () => handleToggleHarmonic('semi') },
      { id: 'pick-down', category: t('tabCmd.cat.rightHand'), label: t('tabCmd.pickDown'), keywords: 'pick downstroke', run: () => handleSetPickStroke('down') },
      { id: 'pick-up', category: t('tabCmd.cat.rightHand'), label: t('tabCmd.pickUp'), keywords: 'pick upstroke', run: () => handleSetPickStroke('up') },
      { id: 'brush-down', category: t('tabCmd.cat.strum'), label: t('tabCmd.brushDown'), keywords: 'brush down strum', run: () => handleSetBrush('brush-down') },
      { id: 'brush-up', category: t('tabCmd.cat.strum'), label: t('tabCmd.brushUp'), keywords: 'brush up strum', run: () => handleSetBrush('brush-up') },
      { id: 'arp-down', category: t('tabCmd.cat.strum'), label: t('tabCmd.arpDown'), keywords: 'arpeggio roll down', run: () => handleSetBrush('arpeggio-down') },
      { id: 'arp-up', category: t('tabCmd.cat.strum'), label: t('tabCmd.arpUp'), keywords: 'arpeggio roll up', run: () => handleSetBrush('arpeggio-up') },
      { id: 'rasg', category: t('tabCmd.cat.strum'), label: t('tabCmd.rasg'), keywords: 'rasgueado strum', run: () => handleSetBrush('rasgueado') },
      { id: 'trem-16', category: t('tabCmd.cat.rightHand'), label: t('tabCmd.trem16'), keywords: 'tremolo picking 1/16', run: () => handleSetTremoloPick('1/16') },
      { id: 'trem-32', category: t('tabCmd.cat.rightHand'), label: t('tabCmd.trem32'), keywords: 'tremolo picking 1/32', run: () => handleSetTremoloPick('1/32') },
      { id: 'fade-in', category: t('tabCmd.cat.envelope'), label: t('tabCmd.fadeIn'), keywords: 'fade in volume swell', run: () => handleSetFade('in') },
      { id: 'fade-out', category: t('tabCmd.cat.envelope'), label: t('tabCmd.fadeOut'), keywords: 'fade out', run: () => handleSetFade('out') },
      { id: 'fade-swell', category: t('tabCmd.cat.envelope'), label: t('tabCmd.fadeSwell'), keywords: 'volume swell', run: () => handleSetFade('swell') },
      { id: 'dur-32', category: t('tabs.rhythm'), label: t('tabCmd.dur32'), keywords: '32nd note 1/32', run: () => handleSelectDuration('1/32') },
      { id: 'dbl-dot', category: t('tabs.rhythm'), label: t('tabCmd.dblDot'), keywords: 'double-dotted note', shortcut: '⇧.', run: handleToggleDoubleDotted },
      { id: 'tup-5', category: t('tabs.rhythm'), label: t('tabCmd.tup5'), keywords: 'quintuplet tuplet 5', run: () => handleSetTuplet(5) },
      { id: 'tup-6', category: t('tabs.rhythm'), label: t('tabCmd.tup6'), keywords: 'sextuplet tuplet 6', run: () => handleSetTuplet(6) },
      { id: 'tup-7', category: t('tabs.rhythm'), label: t('tabCmd.tup7'), keywords: 'septuplet tuplet 7', run: () => handleSetTuplet(7) },
      { id: 'detect-chord', category: t('tabCmd.cat.chordText'), label: t('tabCmd.detectChord'), keywords: 'auto-detect clear chord symbol', shortcut: 'A', run: handleAutoDetectChord },
      { id: 'beat-ann', category: t('tabCmd.cat.chordText'), label: t('tabCmd.beatAnn'), keywords: 'edit beat annotation text', shortcut: '⇧T', run: handlePromptBeatAnnotation },
      { id: 'bar-label', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.barLabel'), keywords: 'edit bar section label', shortcut: '⇧M', run: () => handleEditBarLabel(safeCursor.barIndex) },
      { id: 'bar-tempo', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.barTempo'), keywords: 'edit bar tempo bpm', run: () => handleEditBarTempo(safeCursor.barIndex) },
      { id: 'seek-cursor', category: t('tabStrip.playbackTab'), label: t('tabCmd.seekCursor'), keywords: 'move playhead cursor', shortcut: 'Enter', run: () => { handleSeekPlayCursor({ bar: safeCursor.barIndex, step: safeCursor.stepInBar }); setStatusMessage(t('tabs.statusPlayheadMoved', { bar: safeBar?.barNumber ?? safeCursor.barIndex + 1, step: safeCursor.stepInBar + 1 })); } },
      { id: 'pickup', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.pickup'), keywords: 'pickup bar anacrusis', run: () => handlePatchActiveBarMeta({ anacrusis: !safeBar?.anacrusis }) },
      { id: 'free-time', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.freeTime'), keywords: 'free time measure', run: () => handlePatchActiveBarMeta({ freeTime: !safeBar?.freeTime }) },
      { id: 'dbl-bar', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.dblBar'), keywords: 'double barline', run: () => handlePatchActiveBarMeta({ doubleBarline: !safeBar?.doubleBarline }) },
      { id: 'fermata', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.fermata'), keywords: 'fermata hold', run: () => handlePatchActiveBarMeta({ fermata: !safeBar?.fermata }) },
      { id: 'swing-8', category: t('tabCmd.cat.barStructure'), label: t('tabCmd.swing8'), keywords: 'swing triplet feel 8th', run: () => handlePatchActiveBarMeta({ tripletFeel: safeBar?.tripletFeel === '8th' ? 'none' : '8th' }) },
      { id: 'auto-lr', category: t('songs.trackFallback'), label: t('tabCmd.autoLr'), keywords: 'auto let ring track', run: handleAutoLetRingToggle },
      { id: 'scale-2x', category: t('tabCmd.cat.transform'), label: t('tabCmd.scale2x'), keywords: 'double selection durations 2x', run: () => handleScaleDurations(2) },
      { id: 'scale-half', category: t('tabCmd.cat.transform'), label: t('tabCmd.scaleHalf'), keywords: 'halve selection durations', run: () => handleScaleDurations(0.5) },
      { id: 'ripple-ins', category: t('tabCmd.cat.transform'), label: t('tabCmd.rippleIns'), keywords: 'ripple insert empty beat', shortcut: 'Insert', run: handleRippleInsertBeat },
      { id: 'ripple-del', category: t('tabCmd.cat.transform'), label: t('tabCmd.rippleDel'), keywords: 'ripple delete beat', run: handleRippleDeleteBeat },
      { id: 'paste-fx', category: t('tabCmd.cat.transform'), label: t('tabCmd.pasteFx'), keywords: 'paste effects only keep pitches', run: handlePasteEffectsOnly },
      { id: 'trans-up-oct', category: t('chords.transpose.title'), label: t('tabCmd.transUpOct'), keywords: 'transpose octave +12 semitones', run: () => handleSmartTranspose('chromatic', 12) },
      { id: 'trans-dn-oct', category: t('chords.transpose.title'), label: t('tabCmd.transDnOct'), keywords: 'transpose octave -12 semitones', run: () => handleSmartTranspose('chromatic', -12) },
      { id: 'trans-dia-up', category: t('chords.transpose.title'), label: t('tabCmd.transDiaUp'), keywords: 'transpose diatonic scale degree up', run: () => handleSmartTranspose('diatonic', 1) },
      { id: 'trans-dia-dn', category: t('chords.transpose.title'), label: t('tabCmd.transDiaDn'), keywords: 'transpose diatonic scale degree down', run: () => handleSmartTranspose('diatonic', -1) },
    ],
    [
      handleAutoDetectChord,
      handleAutoFixArticulations,
      handleAutoLetRingToggle,
      handleBarArranger,
      handleCompleteReduceBars,
      handleEditBarLabel,
      handleEditBarTempo,
      handleFixAllSafe,
      handleInspectBarValidation,
      handlePasteEffectsOnly,
      handlePatchActiveBarMeta,
      handlePromptBeatAnnotation,
      handleRippleDeleteBeat,
      handleRippleInsertBeat,
      handleScaleDurations,
      handleSeekPlayCursor,
      handleSelectAllBars,
      handleSelectDuration,
      handleSetBrush,
      handleSetFade,
      handleSetPickStroke,
      handleSetSlideKind,
      handleSetTremoloPick,
      handleSetTuplet,
      handleSetVibratoKind,
      handleSetWhammy,
      handleSmartTranspose,
      handleToggleDoubleDotted,
      handleToggleFlag,
      handleToggleHarmonic,
      handleToggleTechnique,
      handleToggleTrill,
      safeBar?.anacrusis,
      safeBar?.barNumber,
      safeBar?.doubleBarline,
      safeBar?.fermata,
      safeCursor.barIndex,
      safeCursor.stepInBar,
      safeBar?.freeTime,
      safeBar?.tripletFeel,
      t,
    ],
  );

  const handleCanvasKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (
        e.target instanceof Element &&
        e.target !== e.currentTarget &&
        e.target.closest('button, input, textarea, select, a[href]')
      ) {
        return;
      }
      const key = e.key;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (mod && key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (mod && key.toLowerCase() === 'a') {
        e.preventDefault();
        handleSelectAllBars();
        return;
      }

      if (mod && key.toLowerCase() === 'x') {
        e.preventDefault();
        handleCutSelectionOrNote();
        return;
      }

      if (mod && key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateBarAt(safeCursor.barIndex);
        return;
      }

      if (mod && key === 'Enter') {
        e.preventDefault();
        handleInsertBarAfter(safeCursor.barIndex);
        return;
      }

      if (!mod && key === 'Insert') {
        e.preventDefault();
        handleRippleInsertBeat();
        return;
      }

      if (mod && key.toLowerCase() === 'c') {
        const copied = copyStepsToClipboard(bars, safeCursor, safeSelection);
        if (copied) {
          e.preventDefault();
          setNoteClipboard(copied);
          setStatusMessage(t('tabs.toastCopiedSteps', { count: copied.steps.length }));
          showAppToast({ tone: 'info', message: t('tabs.toastCopiedSteps', { count: copied.steps.length }) });
        }
        return;
      }

      if (mod && key.toLowerCase() === 'v' && noteClipboard) {
        e.preventDefault();
        commitBars(pasteClipboardAtCursor(bars, safeCursor, noteClipboard), t('tabs.pastedStepsStatus'));
        return;
      }

      if (key === 'Home' || key === 'End') {
        e.preventDefault();
        digitBufRef.current = null;
        clearSelection();
        const stringLabels = getTuningStringLabels(tuning);
        if (mod) {
          const targetBar = key === 'Home' ? 0 : Math.max(0, bars.length - 1);
          const targetStep =
            key === 'Home' ? 0 : Math.max(0, (bars[targetBar]?.stepsPerBar ?? 16) - 1);
          const nextPos: TabCursor = { ...safeCursor, barIndex: targetBar, stepInBar: targetStep };
          setCursor(nextPos);
          setStatusMessage(describeCursorCell(bars, nextPos, stringLabels, t));
        } else {
          const targetStep = key === 'Home' ? 0 : Math.max(0, (safeBar?.stepsPerBar ?? 16) - 1);
          const nextPos: TabCursor = { ...safeCursor, stepInBar: targetStep };
          setCursor(nextPos);
          setStatusMessage(describeCursorCell(bars, nextPos, stringLabels, t));
        }
        return;
      }

      // Unhandled app or browser commands must not enter notes or articulations.
      if (mod) return;

      if (key === 'Enter') {
        e.preventDefault();
        handleSeekPlayCursor({ bar: safeCursor.barIndex, step: safeCursor.stepInBar });
        setStatusMessage(
          t('tabs.statusPlayheadMoved', {
            bar: resolveTabBarNumber(bars, safeCursor.barIndex),
            step: safeCursor.stepInBar + 1,
          }),
        );
        return;
      }

      if (key === 'Escape' && (safeSelection || loopEnabledRef.current)) {
        e.preventDefault();
        e.stopPropagation();
        const fromLoopHandle = Boolean((e.target as HTMLElement | null)?.closest?.('[data-loop-handle]'));
        disableLoop();
        if (fromLoopHandle && typeof window !== 'undefined') {
          window.requestAnimationFrame(() => {
            document.getElementById(canvasId)?.focus({ preventScroll: true });
          });
        }
        return;
      }

      if (isPlainSpace(e.nativeEvent)) {
        e.preventDefault();
        if (!e.repeat) handleTogglePlay();
        return;
      }

      if (key === 'ArrowRight' || key === 'ArrowLeft') {
        e.preventDefault();
        digitBufRef.current = null;
        const delta = key === 'ArrowRight' ? 1 : -1;
        const nextCursor = moveCursor(bars, safeCursor, delta, 0, tuning.stringCount);
        if (e.shiftKey) {
          const anchor = shiftAnchorRef.current ?? {
            barIndex: safeCursor.barIndex,
            stepInBar: safeCursor.stepInBar,
          };
          shiftAnchorRef.current = anchor;
          handleSelectionChange(
            normalizeSelectionRange(anchor, {
              barIndex: nextCursor.barIndex,
              stepInBar: nextCursor.stepInBar,
            }),
          );
        } else {
          clearSelection();
        }
        setCursor(nextCursor);
        setStatusMessage(describeCursorCell(bars, nextCursor, getTuningStringLabels(tuning), t));
        return;
      }

      if (key === 'ArrowUp' || key === 'ArrowDown') {
        e.preventDefault();
        digitBufRef.current = null;
        // Alt+Shift+Up/Down: smart transpose selection or note by ±1 semitone (auto string re-voicing)
        if (e.altKey && e.shiftKey) {
          const deltaSemi = key === 'ArrowUp' ? 1 : -1;
          handleSmartTranspose('chromatic', deltaSemi);
          return;
        }
        // Alt+Up/Down: Guitar-Pro string shift preserving exact MIDI pitch
        if (e.altKey && !safeSelection) {
          const shifted = shiftNoteStringKeepPitch(
            bars,
            safeCursor,
            key === 'ArrowUp' ? -1 : 1,
            tuning,
          );
          if (shifted.moved) {
            commitBars(shifted.bars, t('tabs.shiftedStringStatus'));
            setCursor(shifted.cursor);
          }
          return;
        }
        clearSelection();
        const nextCursor = moveCursor(bars, safeCursor, 0, key === 'ArrowUp' ? -1 : 1, tuning.stringCount);
        setCursor(nextCursor);
        setStatusMessage(describeCursorCell(bars, nextCursor, getTuningStringLabels(tuning), t));
        return;
      }

      if (key === 'Tab') {
        e.preventDefault();
        digitBufRef.current = null;
        clearSelection();
        const delta = e.shiftKey ? -1 : 1;
        const nextCursor: TabCursor = {
          ...safeCursor,
          barIndex: Math.max(0, Math.min(bars.length - 1, safeCursor.barIndex + delta)),
          stepInBar: 0,
        };
        setCursor(nextCursor);
        setStatusMessage(describeCursorCell(bars, nextCursor, getTuningStringLabels(tuning), t));
        return;
      }

      if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        const digit = Number(key);
        const now = Date.now();
        const posKey = `${safeCursor.barIndex}:${safeCursor.stepInBar}:${safeCursor.stringIndex}`;
        const prev = digitBufRef.current;
        let finalFret = digit;
        let mightBeTwoDigit = false;
        if (prev && prev.key === posKey && now - prev.atMs <= DIGIT_BUFFER_MS) {
          const combined = prev.digit * 10 + digit;
          if (combined <= 24) {
            finalFret = combined;
            digitBufRef.current = null;
          } else {
            digitBufRef.current = { digit, atMs: now, key: posKey };
            mightBeTwoDigit = digit === 1 || digit === 2;
          }
        } else {
          digitBufRef.current = { digit, atMs: now, key: posKey };
          mightBeTwoDigit = digit === 1 || digit === 2;
        }
        applyFret(finalFret, mightBeTwoDigit);
        return;
      }

      if (key === '.') {
        e.preventDefault();
        handleToggleDotted();
        return;
      }
      if (key === '>' && e.shiftKey && e.code === 'Period') {
        e.preventDefault();
        handleToggleDoubleDotted();
        return;
      }

      if (key === '/') {
        e.preventDefault();
        commitBars(toggleTripletNotes(bars, safeCursor, safeSelection), t('tabs.toggledTripletStatus'));
        return;
      }

      if (key === '[') {
        e.preventDefault();
        commitBars(
          toggleBarRepeat(bars, safeCursor.barIndex, 'start'),
          t('tabs.toggledRepeatStartStatus', { bar: resolveTabBarNumber(bars, safeCursor.barIndex) }),
        );
        return;
      }

      if (key === ']') {
        e.preventDefault();
        commitBars(
          toggleBarRepeat(bars, safeCursor.barIndex, 'end'),
          t('tabs.updatedRepeatEndStatus', { bar: resolveTabBarNumber(bars, safeCursor.barIndex) }),
        );
        return;
      }

      if (key === 'Backspace' || key === 'Delete') {
        e.preventDefault();
        handleClearSelectionOrNote();
        return;
      }

      if (key === ';') {
        e.preventDefault();
        handleToggleAccent();
        return;
      }
      if (key === ':') {
        e.preventDefault();
        handleToggleFlag('heavyAccent');
        return;
      }

      const lower = key.toLowerCase();
      if (lower === 'm' && e.shiftKey) {
        e.preventDefault();
        handleEditBarLabel(safeCursor.barIndex);
        return;
      }
      if (lower === 't' && e.shiftKey) {
        e.preventDefault();
        handlePromptBeatAnnotation();
        return;
      }
      if (lower === 'b' && e.shiftKey) {
        e.preventDefault();
        handleSetWhammy('dive');
        return;
      }
      if (lower === 's' && e.shiftKey) {
        e.preventDefault();
        handleToggleFlag('staccato');
        return;
      }
      if (lower === 'v' && e.shiftKey) {
        e.preventDefault();
        handleSetVibratoKind('wide');
        return;
      }
      if (lower === 't') {
        e.preventDefault();
        handleToggleFlag('tapped');
        return;
      }
      if (lower === 'g') {
        e.preventDefault();
        handleToggleFlag('grace');
        return;
      }
      if (lower === 'a') {
        e.preventDefault();
        handleAutoDetectChord();
        return;
      }
      if (lower === 'x') {
        e.preventDefault();
        handleToggleDeadNote();
        return;
      }
      if (lower === 'o') {
        e.preventDefault();
        handleToggleGhostNote();
        return;
      }
      if (lower === 'i') {
        e.preventDefault();
        handleToggleLetRing();
        return;
      }
      if (lower === 'n' || lower === 'y') {
        e.preventDefault();
        handleToggleHarmonic('natural');
        return;
      }
      if (lower === 'k') {
        e.preventDefault();
        handleToggleHarmonic('pinch');
        return;
      }
      if (lower === 'r') {
        e.preventDefault();
        handleInsertRest();
        return;
      }
      const techMap: Record<string, TabTechniqueId> = {
        h: 'h',
        p: 'p',
        b: 'b',
        s: 's',
        v: 'v',
        m: 'pm',
      };
      if (techMap[lower]) {
        e.preventDefault();
        handleToggleTechnique(techMap[lower]!);
        return;
      }
      if (lower === 'l') {
        e.preventDefault();
        handleToggleTie();
        return;
      }
      if (key === '+' || key === '=' || key === '-') {
        e.preventDefault();
        const idx = DURATION_OPTIONS.findIndex((d) => d.id === displayedDuration);
        const nextIdx = Math.max(
          0,
          Math.min(DURATION_OPTIONS.length - 1, idx + (key === '-' ? -1 : 1)),
        );
        handleSelectDuration(DURATION_OPTIONS[nextIdx]!.id);
      }
    },
    [
      displayedDuration,
      applyFret,
      bars,
      canvasId,
      clearSelection,
      disableLoop,
      handleSelectionChange,
      commitBars,
      handleAutoDetectChord,
      handleClearSelectionOrNote,
      handleCutSelectionOrNote,
      handleDuplicateBarAt,
      handleEditBarLabel,
      handleInsertBarAfter,
      handlePromptBeatAnnotation,
      handleInsertRest,
      handleRedo,
      handleRippleInsertBeat,
      handleSeekPlayCursor,
      handleSelectAllBars,
      handleSelectDuration,
      handleSetVibratoKind,
      handleSetWhammy,
      handleSmartTranspose,
      handleToggleAccent,
      handleToggleDeadNote,
      handleToggleDotted,
      handleToggleDoubleDotted,
      handleToggleFlag,
      handleToggleGhostNote,
      handleToggleHarmonic,
      handleToggleLetRing,
      handleTogglePlay,
      handleToggleTechnique,
      handleToggleTie,
      handleUndo,
      noteClipboard,
      safeBar,
      safeCursor,
      safeSelection,
      t,
      tuning,
    ],
  );

  const handleToggleLoop = useCallback(() => {
    if (loopEnabledRef.current) {
      disableLoop();
      setStatusMessage(t('tabs.loopDisabledStatus'));
      return;
    }
    enableLoop(safeSelection);
    setStatusMessage(safeSelection
      ? t('tabs.loopEnabledRangeStatus', {
          startBar: resolveTabBarNumber(bars, safeSelection.startBar),
          startStep: safeSelection.startStep + 1,
          endBar: resolveTabBarNumber(bars, safeSelection.endBar),
          endStep: safeSelection.endStep + 1,
        })
      : t('tabs.loopEnabledStatus'));
  }, [bars, disableLoop, enableLoop, safeSelection, t]);

  const handleChangeSpeedRamp = useCallback(
    (next: SpeedRampConfig) => {
      const wasEnabled = speedRampConfigRef.current.enabled;
      const startChanged = next.startValue !== speedRampConfigRef.current.startValue;
      speedRampConfigRef.current = next;

      if (next.enabled && (!wasEnabled || startChanged)) {
        const fresh = createInitialSpeedRampState(next, TAB_SPEED_RAMP_BOUNDS);
        setSpeedRampState(fresh);
        speedRampStateRef.current = fresh;
        lastRampIterationRef.current = 0;
        const ratio = Math.max(0.25, Math.min(1.5, next.startValue / 100));
        setSpeedRatio(ratio);
        updateExercisePrefs('tabPlayer', { speedRamp: next, speedRatio: ratio });
        if (!loopEnabledRef.current) enableLoop(safeSelection);
      } else {
        updateExercisePrefs('tabPlayer', { speedRamp: next });
      }
    },
    [enableLoop, safeSelection, updateExercisePrefs],
  );

  const handleResetSpeedRamp = useCallback(() => {
    const fresh = createInitialSpeedRampState(speedRampConfigRef.current, TAB_SPEED_RAMP_BOUNDS);
    setSpeedRampState(fresh);
    speedRampStateRef.current = fresh;
    lastRampIterationRef.current = 0;
    const ratio = Math.max(0.25, Math.min(1.5, fresh.currentValue / 100));
    setSpeedRatio(ratio);
    updateExercisePrefs('tabPlayer', { speedRatio: ratio });
    setStatusMessage(t('tabs.rampResetStatus', { value: fresh.currentValue }));
  }, [t, updateExercisePrefs]);

  const matchEntries = Object.values(matchMap);
  const matchHitCount = matchEntries.filter((v) => v === 'hit').length;
  const matchTotalCount = matchEntries.length;
  const matchAccuracyPct =
    matchTotalCount > 0 ? Math.round((matchHitCount / matchTotalCount) * 100) : 0;
  useEffect(() => {
    matchAccuracyRef.current = matchTotalCount > 0 ? matchAccuracyPct : null;
  }, [matchAccuracyPct, matchTotalCount]);

  const tabPracticeSpec = useMemo(
    () =>
      tabMeta
        ? {
            source: 'tab' as const,
            category: 'tabs' as const,
            itemId: `tab:${tabMeta.tabId}:${tabMeta.trackId}`,
            title: tabMeta.title || t('tabs.untitledTab'),
            subtitle: [tabMeta.artist, tabMeta.trackName].filter(Boolean).join(' · ') || undefined,
            route: `/tabs?tab=${encodeURIComponent(tabMeta.tabId)}`,
          }
        : null,
    [t, tabMeta],
  );

  usePracticeActivityTracker({
    isActive: isPlaying || matchEnabled || guitarInputEnabled,
    spec: tabPracticeSpec,
    sessionKey: tabPracticeSpec?.itemId,
    getMetrics: () => {
      const speedPct = Math.round(speedRatio * 100);
      return {
        bpm: effectiveBpm,
        peakBpm: effectiveBpm,
        targetBpm: bpm,
        speedPct,
        accuracyPct: matchTotalCount > 0 ? matchAccuracyPct : undefined,
        hits: matchTotalCount > 0 ? matchHitCount : undefined,
        misses: matchTotalCount > 0 ? Math.max(0, matchTotalCount - matchHitCount) : undefined,
        attempts: matchTotalCount > 0 ? matchTotalCount : undefined,
        completedCycles: loopPass > 0 ? loopPass : undefined,
        usedGuitarInput: matchEnabled || guitarInputEnabled,
        usedLoop: loopEnabled,
        usedSpeedRamp: speedRampConfig.enabled,
        detail: `${speedPct}% speed (${effectiveBpm} BPM)${matchEnabled ? ' · Match' : ''}`,
      };
    },
  });

  return (
    <div className={styles.editor}>
      <TabBuilderToolbar
        isPlaying={isPlaying}
        canStop={
          isPlaying ||
          hasNonZeroPlayCursor ||
          countInStatus !== null ||
          safeCursor.barIndex > 0 ||
          safeCursor.stepInBar > 0
        }
        loopEnabled={loopEnabled}
        metronome={metronome}
        countInStatus={countInStatus}
        bpm={effectiveBpm}
        speedRatio={speedRatio}
        speedRampConfig={speedRampConfig}
        speedRampState={speedRampState}
        isBarTempoOverride={hasAnyBarTempo}
        volume={volume}
        sections={sections}
        activeDuration={displayedDuration}
        activeNote={activeNote}
        activeColumnPm={Boolean(activeCol?.isPalmMuted)}
        activeBar={safeBar}
        selection={safeSelection}
        selectionSummary={selectionSummary}
        autoAdvance={autoAdvance}
        guitarInputEnabled={guitarInputEnabled}
        guitarInputNoteLabel={guitarInputEnabled ? livePitch.noteName : null}
        matchEnabled={matchEnabled}
        matchConnecting={matchEnabled && livePitch.isConnecting}
        matchInputLabel={inputShortLabel}
        matchDriverLabel={matchEnabled ? livePitch.driverLabel : null}
        matchNoteLabel={matchEnabled ? livePitch.noteName : null}
        matchHitCount={matchHitCount}
        matchTotalCount={matchTotalCount}
        matchAccuracyPct={matchAccuracyPct}
        matchLoopPass={loopPass}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        canvasId={canvasId}
        onTogglePlay={handleTogglePlay}
        onStop={handleStop}
        onToggleLoop={handleToggleLoop}
        onToggleMatch={handleToggleMatch}
        onChangeMetronome={handleMetronomeChange}
        onChangeBpm={handleChangeToolbarBpm}
        onChangeSpeedRatio={(next) => {
          const clamped = Math.max(0.25, Math.min(1.5, Math.round(next * 100) / 100));
          setSpeedRatio(clamped);
          setSpeedRampState((prev) => ({
            ...prev,
            currentValue: Math.round(clamped * 100),
            reachedTarget: Math.round(clamped * 100) >= speedRampConfigRef.current.targetValue,
          }));
          updateExercisePrefs('tabPlayer', { speedRatio: clamped });
        }}
        onChangeSpeedRamp={handleChangeSpeedRamp}
        onResetSpeedRamp={handleResetSpeedRamp}
        onChangeVolume={setVolume}
        onJumpToSection={handleJumpToSection}
        timeSignature={mixed ? '' : activeMeter}
        timeSignatureScope={timeSignatureScope}
        onChangeTimeSig={changeMeter}
        onOpenPedalboard={() => setPedalboardOpen(true)}
        onSelectDuration={handleSelectDuration}
        onToggleDotted={handleToggleDotted}
        onToggleTriplet={handleToggleTriplet}
        onToggleTechnique={handleToggleTechnique}
        onSetBendSemitones={handleSetBendSemitones}
        onSetBendStyle={handleSetBendStyle}
        onToggleDeadNote={handleToggleDeadNote}
        onToggleGhostNote={handleToggleGhostNote}
        onToggleLetRing={handleToggleLetRing}
        onToggleAccent={handleToggleAccent}
        onToggleTie={handleToggleTie}
        onEnterFret={handleEnterFret}
        onInsertRest={handleInsertRest}
        onClearSelectionOrNote={handleClearSelectionOrNote}
        onToggleAutoAdvance={() =>
          updateExercisePrefs('tabPlayer', { autoAdvance: !autoAdvance })
        }
        onToggleGuitarInput={handleToggleGuitarInput}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onOpenShortcuts={openShortcutHelp}
        onUndo={handleUndo}
        onRedo={handleRedo}
        effectsMenuSlot={
          <TabEffectsPopover
            activeNote={activeNote}
            activeColumn={activeCol}
            activeDuration={displayedDuration}
            onToggleHarmonic={handleToggleHarmonic}
            onToggleFlag={handleToggleFlag}
            onSetSlideKind={handleSetSlideKind}
            onSetVibratoKind={handleSetVibratoKind}
            onSetWhammy={handleSetWhammy}
            onSetTremoloPick={handleSetTremoloPick}
            onToggleTrill={handleToggleTrill}
            onSetFade={handleSetFade}
            onSetFinger={handleSetFinger}
            onSetDynamic={handleSetDynamic}
            onSetPickStroke={handleSetPickStroke}
            onSetBrush={handleSetBrush}
            onSetHairpin={handleSetHairpin}
            onToggleDoubleDotted={handleToggleDoubleDotted}
            onSetTuplet={handleSetTuplet}
            onSelectDuration={handleSelectDuration}
          />
        }
        toolsMenuSlot={
          <TabToolsPopover
            activeBar={safeBar}
            activeColumn={activeCol}
            capo={effectiveCapo}
            autoLetRing={effectiveAutoLetRing}
            canPasteEffects={noteClipboard !== null}
            onPatchBarMeta={handlePatchActiveBarMeta}
            onChangeCapo={handleCapoChange}
            onToggleAutoLetRing={handleAutoLetRingToggle}
            onAutoDetectChord={handleAutoDetectChord}
            canRevoice={canRevoice}
            onOpenRevoice={() => setRevoiceOpenSignal((n) => n + 1)}
            onSetChordName={(chordName) =>
              commitBars(
                setColumnMeta(bars, safeCursor, { chordName }),
                t('tabs.updatedChordSymbolStatus'),
              )
            }
            onSetAnnotation={(annotation) =>
              commitBars(
                setColumnMeta(bars, safeCursor, { annotation }),
                t('tabs.beatAnnotationSaved'),
              )
            }
            onSetLyric={(lyric) =>
              commitBars(setColumnMeta(bars, safeCursor, { lyric }), t('tabs.updatedLyricStatus'))
            }
            onBarArranger={handleBarArranger}
            onCompleteReduceBars={handleCompleteReduceBars}
            onTrimOverlaps={() => handleTrimOverlaps()}
            onAutoFixArticulations={handleAutoFixArticulations}
            onScaleDurations={handleScaleDurations}
            onRippleInsertBeat={handleRippleInsertBeat}
            onRippleDeleteBeat={handleRippleDeleteBeat}
            onPasteEffectsOnly={handlePasteEffectsOnly}
            onTranspose={handleSmartTranspose}
          />
        }
        revoiceMenuSlot={
          <TabRevoicePopover
            bars={bars}
            cursor={safeCursor}
            tuning={tuning}
            fretCount={revoiceFretCount}
            handSpan={data.handSpan}
            accidentalStyle={accidentalStyle}
            leftHanded={data.leftHandedMode === true}
            openSignal={revoiceOpenSignal}
            onAuditionChord={handleAuditionChord}
            onStopAudition={handleStopAudition}
            onApplyRevoice={handleApplyRevoice}
          />
        }
        exerciseSlot={onCreateExercise && (
          <button type="button" className={styles.tbBtn} aria-haspopup="dialog"
            onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              onCreateExercise(safeSelection ?? activeLoopRange);
            }}>
            <span className="material-symbols-outlined" aria-hidden="true">add</span>
            {t('tabs.createExercise')}
          </button>
        )}
        mobileExerciseSlot={onCreateExercise && (
          <button
            type="button"
            className={styles.tbBtn}
            aria-haspopup="dialog"
            aria-label={t('tabs.createExercise')}
            title={t('tabs.createExercise')}
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onCreateExercise(safeSelection ?? activeLoopRange);
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">add</span>
            <span>{t('tabs.exerciseShort')}</span>
          </button>
        )}
        validationSlot={
          <TabValidationPopover
            report={scoreValidation}
            openSignal={validationOpenSignal}
            onJumpToIssue={handleJumpToIssue}
            onFixIssue={handleFixIssue}
            onFixAllSafe={handleFixAllSafe}
          />
        }
      />

      <div className={styles.canvasCard}>
        <div className={styles.canvasHeaderBar}>
          <span className={styles.canvasHeaderMeta}>
            <span>{formatTuningSummary(tuning, savedTunings)}</span>
            {effectiveCapo > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('studyTab.capo')} {effectiveCapo}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="mono-tabular">{t('syncedTab.barsCount', { count: bars.length })}</span>
          </span>
          <div className={styles.canvasHeaderControls}>
            {onScoreViewChange && <TabScoreViewControl value={scoreView} onChange={onScoreViewChange} />}
            <TabZoomControl compact className={styles.canvasHeaderZoom} />
          </div>
        </div>
        <TabBuilderCanvas
          studyLayout={compact === 'study'}
          scoreView={scoreView}
          capo={effectiveCapo}
          instrument={activeTrackInstrument}
          zoom={tabZoom}
          id={canvasId}
          bars={bars}
          baseBpm={bpm}
          tuning={tuning}
          cursor={safeCursor}
          selection={safeSelection}
          loopBounds={loopBounds}
          onLoopBoundsChange={handleLoopBoundsChange}
          playCursor={null}
          subscribePlayCursor={subscribePlayCursor}
          isPlaying={isPlaying}
          matchMap={matchEnabled ? matchMap : undefined}
          barValidations={barValidation.byIndex}
          editingLabelBarIndex={editingLabelBarIndex}
          editingTempoBarIndex={editingTempoBarIndex}
          onSelectCell={handleSelectCell}
          onSelectionChange={handleSelectionChange}
          onSeekPlayCursor={handleSeekPlayCursor}
          onEditBarLabel={handleEditBarLabel}
          onCommitBarLabel={handleCommitBarLabel}
          onCancelBarLabel={handleCancelBarLabel}
          onEditBarTempo={handleEditBarTempo}
          onCommitBarTempo={handleCommitBarTempo}
          onCancelBarTempo={handleCancelBarTempo}
          onBarContextMenu={handleOpenBarContextMenu}
          onInspectBarValidation={handleInspectBarValidation}
          onKeyDown={handleCanvasKeyDown}
        />
      </div>

      <BarContextMenu
        menuState={barMenuState}
        canPaste={copiedBar !== null}
        canDelete={bars.length > 1}
        onClose={() => setBarMenuState(null)}
        onInsertAfter={handleInsertBarAfter}
        onDuplicate={handleDuplicateBarAt}
        onCopy={handleCopyBarAt}
        onPasteAfter={handlePasteBarAfter}
        onReplaceWithCopy={handleReplaceBarWithCopy}
        onLoopBar={handleLoopBarAt}
        onToggleRepeatStart={handleToggleRepeatStart}
        onToggleRepeatEnd={handleToggleRepeatEnd}
        onCycleVolta={handleCycleVolta}
        onEditLabel={handleEditBarLabel}
        onEditTempo={handleEditBarTempo}
        onToggleAnacrusis={(idx) =>
          commitBars(
            updateMeasureMeta(bars, idx, { anacrusis: !bars[idx]?.anacrusis }),
            t('tabs.toggledAnacrusisStatus', { bar: resolveTabBarNumber(bars, idx) }),
          )
        }
        onToggleFreeTime={(idx) =>
          commitBars(
            updateMeasureMeta(bars, idx, { freeTime: !bars[idx]?.freeTime }),
            t('tabs.toggledFreeTimeStatus', { bar: resolveTabBarNumber(bars, idx) }),
          )
        }
        onToggleDoubleBarline={(idx) =>
          commitBars(
            updateMeasureMeta(bars, idx, { doubleBarline: !bars[idx]?.doubleBarline }),
            t('tabs.toggledDoubleBarlineStatus', { bar: resolveTabBarNumber(bars, idx) }),
          )
        }
        onTrimBarOverlaps={(idx) => handleTrimOverlaps(idx)}
        onDelete={handleDeleteBarAt}
      />

      <div className={styles.shortcutStrip}>
        <span>
          <kbd>{isMacKeyboard ? '⌘E' : 'Ctrl+E'}</kbd> {t('tabStrip.shortcutPaletteSuffix')} · <kbd>F4</kbd> {t('tabStrip.shortcutScoreCheck')}
        </span>
        <span>
          <kbd>H</kbd> {t('tabStrip.shortcutSmartHp')} · <kbd>T</kbd> {t('tabStrip.shortcutTap')} · <kbd>G</kbd> {t('tabStrip.shortcutGrace')} · <kbd>L</kbd> {t('tabs.tie')} · <kbd>;</kbd> {t('tabStrip.shortcutAccent')} · <kbd>A</kbd> {t('tabStrip.shortcutChord')}
        </span>
        <span>
          <kbd>{isMacKeyboard ? '⌥↑↓' : 'Alt+↑↓'}</kbd> {t('tabStrip.shortcutShiftString')} · <kbd>{isMacKeyboard ? '⇧⌥↑↓' : 'Shift+Alt+↑↓'}</kbd> {t('tabStrip.shortcutSmartTranspose')}
        </span>
        <span>
          <kbd>{t('tabStrip.shortcutRightClick')}</kbd> {t('tabStrip.shortcutStructure')} · <kbd>?</kbd> {t('tabStrip.shortcutAllShortcuts')}
        </span>
      </div>

      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      {pendingMeter && (
        <MeterSectionDialog
          meter={pendingMeter}
          scope={timeSignatureScope}
          onCancel={() => setPendingMeter(null)}
          onApply={mode => {
            setPendingMeter(null);
            changeMeter(pendingMeter.beats, pendingMeter.beatType, mode);
          }}
        />
      )}

      <ModalDialog
        open={annotationModalCursor !== null}
        title={t('tabs.beatAnnotationTitle')}
        onClose={handleCloseBeatAnnotationModal}
        footer={
          <>
            <Button variant="secondary" onClick={handleCloseBeatAnnotationModal}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form={annotationFormId} variant="primary" icon="check">
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form
          id={annotationFormId}
          className={styles.annotationForm}
          onSubmit={(e) => {
            e.preventDefault();
            handleSaveBeatAnnotation();
          }}
        >
          <label className={styles.annotationField} htmlFor={annotationInputId}>
            <span className={styles.annotationLabel}>{t('tabs.beatAnnotationLabel')}</span>
            <input
              id={annotationInputId}
              ref={annotationInputRef}
              type="text"
              autoFocus
              className={styles.annotationInput}
              value={annotationDraft}
              placeholder={t('tabs.beatAnnotationPlaceholder')}
              aria-describedby={annotationHintId}
              onChange={(e) => setAnnotationDraft(e.target.value)}
            />
          </label>
          <p id={annotationHintId} className={styles.annotationHint}>
            {t('tabs.beatAnnotationHint')}
          </p>
        </form>
      </ModalDialog>

      {commandPaletteOpen && (
        <TabCommandPalette
          open={commandPaletteOpen}
          commands={paletteCommands}
          onClose={() => setCommandPaletteOpen(false)}
        />
      )}

      {pedalboardOpen && (
        <PedalboardModal
          open={pedalboardOpen}
          board={data.pedalboard}
          namStatus={namStatus}
          auditionControls={{
            prepare: () => engineRef.current?.prepareAudio(),
            play: (sample, boardOverride) => engineRef.current?.auditionSample(sample, boardOverride),
            stop: () => engineRef.current?.stop(),
          }}
          onChange={setPedalboard}
          onAuditionClean={() => engineRef.current?.auditionCleanChord()}
          onAuditionRiff={() => engineRef.current?.auditionMetalRiff()}
          onClose={() => setPedalboardOpen(false)}
        />
      )}
    </div>
  );
}

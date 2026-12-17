import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import { getTuningStringLabels } from '../../domain/tuning';
import {
  BEND_INTERVALS,
  BEND_PRECISION_TOLERANCE_CENTS,
  BendIntonationTracker,
  formatBendStringFilterKey,
  getAvailableBendNoteOptions,
  isBendStringSelected,
  listBendCandidates,
  resolveNextBendPrompt,
  sanitizeBendStringFilterForMode,
  toggleBendStringInFilter,
  type BendEvaluationSnapshot,
  type BendIntervalId,
  type BendMode,
  type BendOrderMode,
  type BendPrecisionId,
  type BendPrompt,
  type BendStringFilter,
  type BendStringIndex,
} from '../../domain/bending';
import {
  BendCurveTracker,
  getBendCurveShapeSpec,
  type BendCurveShapeId,
  type BendCurveSnapshot,
} from '../../domain/bendCurve';
import { playBendReference, TargetPitchDrone } from '../../audio/bendReferenceAudio';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LivePitchReadoutLeaf, LiveSignalMeter } from '../exercises/LivePitchReadout';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { BendCurveCard } from './BendCurveCard';
import { CURVE_SHAPE_LABEL_KEYS } from './bendCurveLabels';
import { BendFretboardSvg } from './BendFretboardSvg';
import { BendMeterCard } from './BendMeterCard';
import styles from './BendingDrill.module.css';

const STRING_FILTERS: readonly { value: 'all' | BendStringIndex; label: string; unisonAllowed: boolean }[] = [
  { value: 'all', label: '', unisonAllowed: true },
  { value: 0, label: 'e (1)', unisonAllowed: false },
  { value: 1, label: 'B (2)', unisonAllowed: true },
  { value: 2, label: 'G (3)', unisonAllowed: true },
  { value: 3, label: 'D (4)', unisonAllowed: true },
];

const TRACE_MAX_POINTS = 48;

const INITIAL_EVAL: BendEvaluationSnapshot = {
  zone: 'idle',
  centsAboveBase: null,
  centsError: null,
  holdProgress: 0,
  justLocked: false,
  sawBendRamp: false,
  lockedErrorCents: null,
};

const INITIAL_CURVE_SNAP: BendCurveSnapshot = {
  status: 'ready',
  progress: 0,
  centsAboveBase: null,
  targetCentsNow: 0,
  errorCents: null,
  inCorridor: false,
  accuracyPct: 0,
  rmsErrorCents: null,
  avgSignedErrorCents: null,
  passed: false,
  justCompleted: false,
  samples: [],
};

interface SessionStats {
  completed: number;
  streak: number;
  bestStreak: number;
  errors: number[];
}

const EMPTY_STATS: SessionStats = {
  completed: 0,
  streak: 0,
  bestStreak: 0,
  errors: [],
};

export interface BendingDrillProps {
  readonly initialMode?: BendMode;
  readonly initialIntervalId?: BendIntervalId | 'mix';
  readonly initialStringFilter?: BendStringFilter;
  readonly initialPrecision?: BendPrecisionId;
  readonly initialAutoAdvance?: boolean;
  readonly initialOrderMode?: BendOrderMode;
  readonly initialStartMidi?: number | null;
  readonly initialEndMidi?: number | null;
  readonly initialCurveShape?: BendCurveShapeId;
  readonly initialCurveDurationMs?: number;
  /**
   * When `true` (default for standalone Exercises), every setting reads from and writes to
   * persisted `exercisePrefs.bending` so Web & Desktop sessions always restore your selections.
   * Routine session widgets pass `false` so block-specific presets don't overwrite standalone defaults.
   */
  readonly persistToPrefs?: boolean;
  readonly beginPreview?: () => AbortSignal;
  readonly workoutContext?: WorkoutContext;
}

function buildBendConfigKey(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: BendStringFilter;
  orderMode: BendOrderMode;
  startMidi: number | null;
  endMidi: number | null;
  tuningId: string;
}): string {
  return [
    opts.mode,
    opts.intervalId,
    formatBendStringFilterKey(opts.stringFilter),
    opts.orderMode,
    opts.startMidi ?? 'any',
    opts.endMidi ?? 'any',
    opts.tuningId,
  ].join('|');
}

/**
 * Interactive Guitar Bend Intonation Trainer supporting Regular Bends (¼, ½, Full, 1½, 2-step),
 * Unison Bends (½, Full, 1½), and continuous Bend Curve tracking with low-latency native/Web Audio
 * pitch tracking, multi-string selection, Start → End note range (Sequential or Random),
 * persisted cross-session preferences, and a target-pitch ear-training drone.
 */
export const BendingDrill = memo(function BendingDrill({
  initialMode,
  initialIntervalId,
  initialStringFilter,
  initialPrecision,
  initialAutoAdvance,
  initialOrderMode,
  initialStartMidi,
  initialEndMidi,
  initialCurveShape,
  initialCurveDurationMs,
  persistToPrefs = true,
  beginPreview,
  workoutContext,
}: BendingDrillProps = {}) {
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const { data, updateExercisePrefs } = usePractice();
  const saved = data.exercisePrefs.bending;
  const guitarTuning = data.guitarTuning;
  const stringLabels = useMemo(() => getTuningStringLabels(guitarTuning), [guitarTuning]);

  const resolvedInitMode: BendMode = initialMode ?? saved.mode;
  const resolvedInitInterval: BendIntervalId | 'mix' = initialIntervalId ?? saved.intervalId;
  const resolvedInitString: BendStringFilter = sanitizeBendStringFilterForMode(
    initialStringFilter ?? saved.stringFilter,
    resolvedInitMode,
  );
  const resolvedInitPrecision: BendPrecisionId = initialPrecision ?? saved.precision;
  const resolvedInitAutoAdvance: boolean =
    initialAutoAdvance !== undefined ? initialAutoAdvance : saved.autoAdvance;
  const resolvedInitOrder: BendOrderMode = initialOrderMode ?? saved.orderMode;
  const resolvedInitStart: number | null =
    initialStartMidi !== undefined ? initialStartMidi : saved.startMidi;
  const resolvedInitEnd: number | null =
    initialEndMidi !== undefined ? initialEndMidi : saved.endMidi;
  const resolvedInitCurveShape: BendCurveShapeId = initialCurveShape ?? saved.curveShape;
  const resolvedInitCurveDurationMs: number = initialCurveDurationMs ?? saved.curveDurationMs;

  // Local state is used when rendered inside a Routine Widget (`persistToPrefs === false`).
  // In standalone mode (`persistToPrefs === true`), settings read directly from `saved` so
  // both Web localStorage and async Desktop practice.json hydration always stay in sync.
  const [localMode, setLocalMode] = useState<BendMode>(resolvedInitMode);
  const [localIntervalId, setLocalIntervalId] = useState<BendIntervalId | 'mix'>(resolvedInitInterval);
  const [localStringFilter, setLocalStringFilter] = useState<BendStringFilter>(resolvedInitString);
  const [localPrecision, setLocalPrecision] = useState<BendPrecisionId>(resolvedInitPrecision);
  const [localAutoAdvance, setLocalAutoAdvance] = useState<boolean>(resolvedInitAutoAdvance);
  const [localOrderMode, setLocalOrderMode] = useState<BendOrderMode>(resolvedInitOrder);
  const [localStartMidi, setLocalStartMidi] = useState<number | null>(resolvedInitStart);
  const [localEndMidi, setLocalEndMidi] = useState<number | null>(resolvedInitEnd);
  const [localCurveShape, setLocalCurveShape] = useState<BendCurveShapeId>(resolvedInitCurveShape);
  const [localCurveDurationMs, setLocalCurveDurationMs] = useState<number>(resolvedInitCurveDurationMs);

  const mode: BendMode = persistToPrefs ? saved.mode : localMode;
  const intervalId: BendIntervalId | 'mix' = persistToPrefs ? saved.intervalId : localIntervalId;
  const stringFilter: BendStringFilter = sanitizeBendStringFilterForMode(
    persistToPrefs ? saved.stringFilter : localStringFilter,
    mode,
  );
  const precision: BendPrecisionId = persistToPrefs ? saved.precision : localPrecision;
  const autoAdvance: boolean = persistToPrefs ? saved.autoAdvance : localAutoAdvance;
  const orderMode: BendOrderMode = persistToPrefs ? saved.orderMode : localOrderMode;
  const startMidi: number | null = persistToPrefs ? saved.startMidi : localStartMidi;
  const endMidi: number | null = persistToPrefs ? saved.endMidi : localEndMidi;
  const curveShape: BendCurveShapeId = persistToPrefs ? saved.curveShape : localCurveShape;
  const curveDurationMs: number = persistToPrefs ? saved.curveDurationMs : localCurveDurationMs;

  const [listenEnabled, setListenEnabled] = useState(false);
  const [droneEnabled, setDroneEnabled] = useState(false);
  const [droneHelpOpen, setDroneHelpOpen] = useState(false);

  const tuningKey = guitarTuning.midiNotes.join(',');
  const activeConfigKey = buildBendConfigKey({
    mode,
    intervalId,
    stringFilter,
    orderMode,
    startMidi,
    endMidi,
    tuningId: tuningKey,
  });

  const [promptState, setPromptState] = useState<{
    readonly configKey: string;
    readonly prompt: BendPrompt;
    readonly sequenceIndex: number;
    readonly sequenceTotal: number;
  }>(() => {
    const initial = resolveNextBendPrompt({
      mode: resolvedInitMode,
      intervalId: resolvedInitInterval,
      stringFilter: resolvedInitString,
      orderMode: resolvedInitOrder,
      startMidi: resolvedInitStart,
      endMidi: resolvedInitEnd,
      sequenceIndex: 0,
      tuning: guitarTuning,
    });
    return {
      configKey: buildBendConfigKey({
        mode: resolvedInitMode,
        intervalId: resolvedInitInterval,
        stringFilter: resolvedInitString,
        orderMode: resolvedInitOrder,
        startMidi: resolvedInitStart,
        endMidi: resolvedInitEnd,
        tuningId: tuningKey,
      }),
      prompt: initial.prompt,
      sequenceIndex: initial.sequenceIndex,
      sequenceTotal: initial.sequenceTotal,
    };
  });

  // If external hydration (e.g., Desktop practice.json load or tuning change) alters the config,
  // derive a deterministic prompt for the hydrated settings immediately without setState-in-effect.
  const hydratedFallback = useMemo(() => {
    if (promptState.configKey === activeConfigKey) return null;
    const candidates = listBendCandidates({
      mode,
      intervalId,
      stringFilter,
      startMidi,
      endMidi,
      tuning: guitarTuning,
      deduplicateByPitch: orderMode === 'sequential',
    });
    if (candidates.length === 0) return null;
    return {
      prompt: candidates[0]!,
      sequenceIndex: 0,
      sequenceTotal: candidates.length,
    };
  }, [activeConfigKey, endMidi, guitarTuning, intervalId, mode, orderMode, promptState.configKey, startMidi, stringFilter]);

  const prompt = hydratedFallback?.prompt ?? promptState.prompt;
  const sequenceIndex = hydratedFallback?.sequenceIndex ?? promptState.sequenceIndex;
  const sequenceTotal = hydratedFallback?.sequenceTotal ?? promptState.sequenceTotal;

  const [evalSnap, setEvalSnap] = useState<BendEvaluationSnapshot>(INITIAL_EVAL);
  const [trace, setTrace] = useState<number[]>([]);
  const [stats, setStats] = useState<SessionStats>(EMPTY_STATS);
  const [announcement, setAnnouncement] = useState('');

  const toleranceCents = BEND_PRECISION_TOLERANCE_CENTS[precision];
  const trackerRef = useRef<BendIntonationTracker>(new BendIntonationTracker(prompt, toleranceCents));
  const curveTrackerRef = useRef<BendCurveTracker>(
    new BendCurveTracker(prompt, curveShape, toleranceCents, curveDurationMs),
  );
  const [curveSnap, setCurveSnap] = useState<BendCurveSnapshot>(INITIAL_CURVE_SNAP);
  const droneRef = useRef<TargetPitchDrone>(new TargetPitchDrone());
  const droneHelpPopoverRef = useRef<HTMLDivElement | null>(null);
  const autoNextTimerRef = useRef<number | null>(null);
  const curvePlayheadListenersRef = useRef(new Set<(progress: number) => void>());
  const latestCurveProgressRef = useRef(0);
  const lastCurveUiEmitMsRef = useRef(0);
  const lastCurveStatusRef = useRef(curveSnap.status);
  const lastEvalUiEmitMsRef = useRef(0);
  const lastEvalZoneRef = useRef(evalSnap.zone);
  const precisionSelectId = useId();
  const startNoteSelectId = useId();
  const endNoteSelectId = useId();
  const droneHelpId = useId();

  const noteOptions = useMemo(
    () =>
      getAvailableBendNoteOptions({
        mode,
        intervalId,
        stringFilter,
        tuning: guitarTuning,
      }),
    [guitarTuning, intervalId, mode, stringFilter],
  );

  // Sync accessible `aria-expanded` & fallback `popover="auto"` when `popover="hint"` is unsupported
  useEffect(() => {
    const el = droneHelpPopoverRef.current;
    if (!el) return;
    const probe = document.createElement('div');
    probe.setAttribute('popover', 'hint');
    const supportsHint = (probe as HTMLElement & { popover?: string }).popover === 'hint';

    const onBeforeToggle = (event: Event) => {
      const toggleEv = event as ToggleEvent;
      if (!supportsHint && toggleEv.newState === 'open') {
        el.setAttribute('popover', 'auto');
      }
    };
    const onToggle = (event: Event) => {
      const toggleEv = event as ToggleEvent;
      setDroneHelpOpen(toggleEv.newState === 'open');
    };
    el.addEventListener('beforetoggle', onBeforeToggle);
    el.addEventListener('toggle', onToggle);
    return () => {
      el.removeEventListener('beforetoggle', onBeforeToggle);
      el.removeEventListener('toggle', onToggle);
    };
  }, []);

  const clearAutoNext = useCallback(() => {
    if (autoNextTimerRef.current !== null) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
  }, []);

  const bendTelemetryRef = useRef({
    attempts: 0,
    misses: 0,
    curveAccuracies: [] as number[],
    missedBends: new Map<string, number>(),
  });

  const loadNewPrompt = useCallback(
    (opts: {
      nextMode: BendMode;
      nextInterval: BendIntervalId | 'mix';
      nextString: BendStringFilter;
      nextOrder: BendOrderMode;
      nextStartMidi: number | null;
      nextEndMidi: number | null;
      nextSeqIdx: number;
      prevId?: string;
    }) => {
      clearAutoNext();
      const resolved = resolveNextBendPrompt({
        mode: opts.nextMode,
        intervalId: opts.nextInterval,
        stringFilter: opts.nextString,
        orderMode: opts.nextOrder,
        startMidi: opts.nextStartMidi,
        endMidi: opts.nextEndMidi,
        sequenceIndex: opts.nextSeqIdx,
        tuning: guitarTuning,
        previousId: opts.prevId,
      });
      setPromptState({
        configKey: buildBendConfigKey({
          mode: opts.nextMode,
          intervalId: opts.nextInterval,
          stringFilter: opts.nextString,
          orderMode: opts.nextOrder,
          startMidi: opts.nextStartMidi,
          endMidi: opts.nextEndMidi,
          tuningId: tuningKey,
        }),
        prompt: resolved.prompt,
        sequenceIndex: resolved.sequenceIndex,
        sequenceTotal: resolved.sequenceTotal,
      });
      trackerRef.current.setPrompt(resolved.prompt, toleranceCents);
      curveTrackerRef.current.configure({
        prompt: resolved.prompt,
        toleranceCents,
        reset: true,
      });
      const resetSnap = curveTrackerRef.current.getSnapshot();
      lastCurveStatusRef.current = resetSnap.status;
      latestCurveProgressRef.current = resetSnap.progress;
      curvePlayheadListenersRef.current.forEach((fn) => fn(resetSnap.progress));
      setCurveSnap(resetSnap);
      lastEvalZoneRef.current = INITIAL_EVAL.zone;
      setEvalSnap(INITIAL_EVAL);
      setTrace([]);
    },
    [clearAutoNext, guitarTuning, toleranceCents, tuningKey],
  );

  // Sync imperative pitch/curve trackers whenever hydrated prompt, tolerance, shape, or duration updates
  useEffect(() => {
    trackerRef.current.setPrompt(prompt, toleranceCents);
    curveTrackerRef.current.configure({
      prompt,
      shapeId: curveShape,
      durationMs: curveDurationMs,
      toleranceCents,
      reset: false,
    });
  }, [curveDurationMs, curveShape, prompt, toleranceCents]);

  useEffect(() => {
    const drone = droneRef.current;
    if (droneEnabled) {
      void drone.start(prompt.targetMidiExact);
    } else {
      drone.stop();
    }
  }, [droneEnabled, prompt.targetMidiExact]);

  useEffect(() => {
    const drone = droneRef.current;
    return () => {
      clearAutoNext();
      drone.stop();
    };
  }, [clearAutoNext]);

  const handleModeChange = (nextMode: BendMode) => {
    const safeInterval =
      nextMode === 'unison' &&
      intervalId !== 'mix' &&
      !BEND_INTERVALS.find((b) => b.id === intervalId)?.supportedInUnison
        ? 'full'
        : intervalId;
    const safeString: BendStringFilter = sanitizeBendStringFilterForMode(stringFilter, nextMode);
    if (persistToPrefs) {
      updateExercisePrefs('bending', {
        mode: nextMode,
        intervalId: safeInterval,
        stringFilter: safeString,
      });
    } else {
      setLocalMode(nextMode);
      setLocalIntervalId(safeInterval);
      setLocalStringFilter(safeString);
    }
    loadNewPrompt({
      nextMode,
      nextInterval: safeInterval,
      nextString: safeString,
      nextOrder: orderMode,
      nextStartMidi: startMidi,
      nextEndMidi: endMidi,
      nextSeqIdx: 0,
      prevId: prompt.id,
    });
  };

  const handleIntervalChange = (nextInterval: BendIntervalId | 'mix') => {
    if (persistToPrefs) {
      updateExercisePrefs('bending', { intervalId: nextInterval });
    } else {
      setLocalIntervalId(nextInterval);
    }
    loadNewPrompt({
      nextMode: mode,
      nextInterval,
      nextString: stringFilter,
      nextOrder: orderMode,
      nextStartMidi: startMidi,
      nextEndMidi: endMidi,
      nextSeqIdx: 0,
      prevId: prompt.id,
    });
  };

  const handleStringChange = (clicked: 'all' | BendStringIndex) => {
    const nextString: BendStringFilter =
      clicked === 'all' ? 'all' : toggleBendStringInFilter(stringFilter, clicked, mode);
    if (persistToPrefs) {
      updateExercisePrefs('bending', { stringFilter: nextString });
    } else {
      setLocalStringFilter(nextString);
    }
    loadNewPrompt({
      nextMode: mode,
      nextInterval: intervalId,
      nextString,
      nextOrder: orderMode,
      nextStartMidi: startMidi,
      nextEndMidi: endMidi,
      nextSeqIdx: 0,
      prevId: prompt.id,
    });
  };

  const handleOrderChange = (nextOrder: BendOrderMode) => {
    if (persistToPrefs) {
      updateExercisePrefs('bending', { orderMode: nextOrder });
    } else {
      setLocalOrderMode(nextOrder);
    }
    loadNewPrompt({
      nextMode: mode,
      nextInterval: intervalId,
      nextString: stringFilter,
      nextOrder,
      nextStartMidi: startMidi,
      nextEndMidi: endMidi,
      nextSeqIdx: 0,
      prevId: prompt.id,
    });
  };

  const handleRangeChange = (nextStart: number | null, nextEnd: number | null) => {
    if (persistToPrefs) {
      updateExercisePrefs('bending', { startMidi: nextStart, endMidi: nextEnd });
    } else {
      setLocalStartMidi(nextStart);
      setLocalEndMidi(nextEnd);
    }
    loadNewPrompt({
      nextMode: mode,
      nextInterval: intervalId,
      nextString: stringFilter,
      nextOrder: orderMode,
      nextStartMidi: nextStart,
      nextEndMidi: nextEnd,
      nextSeqIdx: 0,
      prevId: prompt.id,
    });
  };

  const subscribeCurvePlayhead = useCallback((listener: (progress: number) => void) => {
    curvePlayheadListenersRef.current.add(listener);
    listener(latestCurveProgressRef.current);
    return () => {
      curvePlayheadListenersRef.current.delete(listener);
    };
  }, []);

  const syncResetCurveSnap = useCallback(() => {
    const snap = curveTrackerRef.current.getSnapshot();
    lastCurveStatusRef.current = snap.status;
    latestCurveProgressRef.current = snap.progress;
    curvePlayheadListenersRef.current.forEach((fn) => fn(snap.progress));
    setCurveSnap(snap);
  }, []);

  const handleNextPrompt = useCallback(() => {
    loadNewPrompt({
      nextMode: mode,
      nextInterval: intervalId,
      nextString: stringFilter,
      nextOrder: orderMode,
      nextStartMidi: startMidi,
      nextEndMidi: endMidi,
      nextSeqIdx: orderMode === 'sequential' ? sequenceIndex + 1 : 0,
      prevId: prompt.id,
    });
  }, [endMidi, intervalId, loadNewPrompt, mode, orderMode, prompt.id, sequenceIndex, startMidi, stringFilter]);

  const handleRetrySame = () => {
    clearAutoNext();
    trackerRef.current.reset();
    curveTrackerRef.current.reset();
    syncResetCurveSnap();
    lastEvalZoneRef.current = INITIAL_EVAL.zone;
    setEvalSnap(INITIAL_EVAL);
    setTrace([]);
  };

  const handleCurveShapeChange = (nextShape: BendCurveShapeId) => {
    clearAutoNext();
    if (persistToPrefs) {
      updateExercisePrefs('bending', { curveShape: nextShape });
    } else {
      setLocalCurveShape(nextShape);
    }
    curveTrackerRef.current.configure({ shapeId: nextShape, reset: true });
    syncResetCurveSnap();
  };

  const handleCurveDurationChange = (nextDurationMs: number) => {
    clearAutoNext();
    if (persistToPrefs) {
      updateExercisePrefs('bending', { curveDurationMs: nextDurationMs });
    } else {
      setLocalCurveDurationMs(nextDurationMs);
    }
    curveTrackerRef.current.configure({ durationMs: nextDurationMs, reset: true });
    syncResetCurveSnap();
  };

  const handleCurveCompletion = useCallback(
    (snap: BendCurveSnapshot) => {
      const err = snap.avgSignedErrorCents ?? 0;
      const tel = bendTelemetryRef.current;
      tel.attempts += 1;
      if (snap.accuracyPct > 0) {
        tel.curveAccuracies.push(snap.accuracyPct);
        if (tel.curveAccuracies.length > 120) tel.curveAccuracies.shift();
      }
      if (snap.passed) {
        setStats((prev) => {
          const nextStreak = prev.streak + 1;
          return {
            completed: prev.completed + 1,
            streak: nextStreak,
            bestStreak: Math.max(prev.bestStreak, nextStreak),
            errors: [...prev.errors.slice(-29), err],
          };
        });
        setAnnouncement(
          t('bend.curveNailedAnnouncement', {
            shape: t(CURVE_SHAPE_LABEL_KEYS[curveShape]),
            note: prompt.targetNoteName,
            pct: snap.accuracyPct,
          }),
        );
        if (autoAdvance) {
          clearAutoNext();
          autoNextTimerRef.current = window.setTimeout(() => {
            autoNextTimerRef.current = null;
            handleNextPrompt();
          }, 1350);
        }
      } else {
        tel.misses += 1;
        const label = `${prompt.interval.label} (${prompt.bendStringLabel})`;
        tel.missedBends.set(label, (tel.missedBends.get(label) ?? 0) + 1);
        setStats((prev) => ({
          ...prev,
          streak: 0,
          errors: snap.avgSignedErrorCents !== null ? [...prev.errors.slice(-29), err] : prev.errors,
        }));
        setAnnouncement(
          t('bend.curveRetryAnnouncement', { pct: snap.accuracyPct }),
        );
      }
    },
    [
      autoAdvance,
      clearAutoNext,
      curveShape,
      handleNextPrompt,
      prompt.interval.label,
      prompt.bendStringLabel,
      prompt.targetNoteName,
      t,
    ],
  );

  // Drive the curve sweep playhead imperatively at 60fps without re-rendering BendingDrill every frame
  useEffect(() => {
    if (mode !== 'curve' || curveSnap.status !== 'tracking') return;
    let rafId = 0;
    let cancelled = false;
    const isHidden = () => typeof document !== 'undefined' && document.hidden;
    const tick = () => {
      if (cancelled) return;
      const next = curveTrackerRef.current.advanceClock(performance.now());
      latestCurveProgressRef.current = next.progress;
      curvePlayheadListenersRef.current.forEach((fn) => fn(next.progress));
      if (next.justCompleted) {
        rafId = 0;
        lastCurveStatusRef.current = next.status;
        setCurveSnap(next);
        handleCurveCompletion(next);
        return;
      }
      if (next.status === 'tracking' && !isHidden()) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };
    const onVisibilityChange = () => {
      if (cancelled) return;
      if (isHidden()) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        tick();
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (!isHidden()) {
      rafId = window.requestAnimationFrame(tick);
    }
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [curveSnap.status, handleCurveCompletion, mode]);

  const pitch = useLivePitch(listenEnabled, {
    subscribeOnly: true,
    onPitchSample: (_midiNote, compensatedAtMs, frequencyHz) => {
      if (mode === 'curve') {
        const snap = curveTrackerRef.current.update(frequencyHz, compensatedAtMs);
        latestCurveProgressRef.current = snap.progress;
        curvePlayheadListenersRef.current.forEach((fn) => fn(snap.progress));
        const now = performance.now();
        const statusChanged = snap.status !== lastCurveStatusRef.current;
        if (snap.justCompleted || statusChanged || now - lastCurveUiEmitMsRef.current >= 50) {
          lastCurveStatusRef.current = snap.status;
          lastCurveUiEmitMsRef.current = now;
          setCurveSnap(snap);
        }
        if (snap.justCompleted) {
          handleCurveCompletion(snap);
        }
        return;
      }

      const snap = trackerRef.current.update(frequencyHz, compensatedAtMs);
      const now = performance.now();
      const zoneChanged = snap.zone !== lastEvalZoneRef.current;
      if (snap.justLocked || zoneChanged || now - lastEvalUiEmitMsRef.current >= 50) {
        lastEvalZoneRef.current = snap.zone;
        lastEvalUiEmitMsRef.current = now;
        setEvalSnap(snap);
        if (snap.centsAboveBase !== null) {
          setTrace((prev) => {
            const next = [...prev, snap.centsAboveBase!];
            return next.length > TRACE_MAX_POINTS ? next.slice(next.length - TRACE_MAX_POINTS) : next;
          });
        }
      }

      if (snap.justLocked) {
        const err = snap.lockedErrorCents ?? 0;
        const tel = bendTelemetryRef.current;
        tel.attempts += 1;
        if (Math.abs(err) >= Math.max(12, toleranceCents * 0.85)) {
          const label = `${prompt.interval.label} (${prompt.bendStringLabel})`;
          tel.missedBends.set(label, (tel.missedBends.get(label) ?? 0) + 1);
        }
        setStats((prev) => {
          const nextStreak = prev.streak + 1;
          return {
            completed: prev.completed + 1,
            streak: nextStreak,
            bestStreak: Math.max(prev.bestStreak, nextStreak),
            errors: [...prev.errors.slice(-29), err],
          };
        });
        setAnnouncement(
          t('bend.lockedAnnouncement', {
            interval: prompt.interval.label,
            note: prompt.targetNoteName,
            error: `${err >= 0 ? '+' : ''}${err.toFixed(1)}`,
          }),
        );
        if (autoAdvance) {
          clearAutoNext();
          autoNextTimerRef.current = window.setTimeout(() => {
            autoNextTimerRef.current = null;
            handleNextPrompt();
          }, 1150);
        }
      }
    },
  });

  const avgAbsError =
    stats.errors.length > 0
      ? stats.errors.reduce((sum, e) => sum + Math.abs(e), 0) / stats.errors.length
      : null;
  const avgSignedError =
    stats.errors.length > 0
      ? stats.errors.reduce((sum, e) => sum + e, 0) / stats.errors.length
      : 0;

  const bendSpec = useMemo(
    () => ({
      source: 'exercise' as const,
      category: 'lead' as const,
      itemId: `exercise:bending:${mode}`,
      title: 'Bending Studio',
      subtitle: mode === 'unison' ? 'Unison Bend' : mode === 'curve' ? 'Bend Curve' : 'Regular Bend',
      exerciseType: 'bending',
      workoutId: workoutContext?.workoutId,
      workoutName: workoutContext?.workoutName,
      route: '/exercises?tab=bending',
    }),
    [mode, workoutContext?.workoutId, workoutContext?.workoutName],
  );

  usePracticeActivityTracker({
    isActive: listenEnabled,
    spec: bendSpec,
    sessionKey: `${bendSpec.itemId}:${workoutContext?.workoutId ?? 'standalone'}`,
    onSessionReset: () => {
      bendTelemetryRef.current = {
        attempts: 0,
        misses: 0,
        curveAccuracies: [],
        missedBends: new Map<string, number>(),
      };
      setStats(EMPTY_STATS);
    },
    getMetrics: () => {
      const tel = bendTelemetryRef.current;
      const totalAttempts = Math.max(stats.completed, tel.attempts);
      const meanCurveAcc =
        tel.curveAccuracies.length > 0
          ? Math.round(
              (tel.curveAccuracies.reduce((s, v) => s + v, 0) / tel.curveAccuracies.length) * 10,
            ) / 10
          : curveSnap.accuracyPct > 0
            ? curveSnap.accuracyPct
            : undefined;
      return {
        hits: stats.completed > 0 ? stats.completed : undefined,
        misses: tel.misses > 0 ? tel.misses : undefined,
        attempts: totalAttempts > 0 ? totalAttempts : undefined,
        bestStreak: stats.bestStreak > 0 ? stats.bestStreak : undefined,
        avgPitchErrorCents: avgAbsError ?? undefined,
        avgSignedPitchErrorCents: stats.errors.length > 0 ? avgSignedError : undefined,
        accuracyPct:
          mode === 'curve'
            ? meanCurveAcc
            : avgAbsError !== null
              ? Math.max(
                  0,
                  Math.min(100, Math.round((1 - avgAbsError / Math.max(25, toleranceCents * 2)) * 100)),
                )
              : undefined,
        missedTargets: buildTopMissedTargets(tel.missedBends),
        usedGuitarInput: true,
        detail: `${intervalId === 'mix' ? 'Random Mix' : prompt.interval.label} · ${precision}`,
      };
    },
  });
  const tendencyLabel =
    stats.errors.length === 0
      ? '—'
      : Math.abs(avgSignedError) <= 3.5
        ? t('bend.deadCenter')
        : avgSignedError < 0
          ? t('bend.tendsFlat', { error: avgSignedError.toFixed(1) })
          : t('bend.tendsSharp', { error: avgSignedError.toFixed(1) });

  const { inputShortLabel } = getRuntimeCapabilities();
  const isConnected = listenEnabled && pitch.isListening;
  const hasConnectionError = listenEnabled && Boolean(pitch.error) && !pitch.isListening;

  const statusText = !listenEnabled
    ? t('bend.startToConnect', { input: inputShortLabel })
    : pitch.isConnecting
      ? t('bend.connecting', { input: inputShortLabel })
      : hasConnectionError
        ? pitch.error ?? t('bend.connectErrorFallback')
        : evalSnap.zone === 'locked'
          ? t('bend.lockedPitch', {
              error: `${(evalSnap.lockedErrorCents ?? 0) >= 0 ? '+' : ''}${(evalSnap.lockedErrorCents ?? 0).toFixed(1)}`,
            })
          : evalSnap.zone === 'in-tune'
            ? t('bend.holdSteadyPct', { pct: Math.round(evalSnap.holdProgress * 100) })
            : evalSnap.zone === 'sharp'
              ? t('bend.sharpEaseBack', { cents: Math.round(evalSnap.centsError ?? 0) })
              : evalSnap.zone === 'below'
                ? t('bend.flatPushUp', { cents: Math.round(evalSnap.centsError ?? 0) })
                : mode === 'unison'
                  ? t('bend.playUnisonPrompt', {
                      anchor: `${prompt.anchorStringLabel}-${prompt.anchorFret}`,
                      bend: `${prompt.bendStringLabel}-${prompt.bendFret}`,
                    })
                  : t('bend.pluckBendPrompt', {
                      bend: `${prompt.bendStringLabel}-${prompt.bendFret}`,
                      interval: prompt.interval.label,
                    });

  const toggleListen = () => {
    primeLivePitchAudioContext();
    if (hasConnectionError) {
      pitch.retry();
      return;
    }
    setListenEnabled((v) => !v);
    handleRetrySame();
  };

  return (
    <div className={styles.drill}>
      <Card className={styles.toolbarCard}>
        <div className={styles.topControlRow}>
          <SegmentedControl<BendMode>
            ariaLabel={t('exercises.tab.bending')}
            value={mode}
            onChange={handleModeChange}
            options={[
              { value: 'regular', label: t('bend.mode.regular') },
              { value: 'unison', label: t('bend.mode.unison') },
              { value: 'curve', label: t('bend.mode.curve') },
            ]}
          />

          <div className={styles.actionGroup}>
            <Button
              variant={hasConnectionError ? 'danger' : isConnected ? 'secondary' : 'primary'}
              size="sm"
              icon={isConnected ? 'graphic_eq' : 'mic'}
              className={`${styles.listenBtn} ${isConnected ? styles.activeToggleBtn : ''}`}
              aria-pressed={isConnected}
              onClick={toggleListen}
            >
              {pitch.isConnecting
                ? t('bend.connecting', { input: inputShortLabel })
                : hasConnectionError
                  ? t('bend.retryInput')
                  : isConnected
                    ? t('bend.listening', { input: inputShortLabel })
                    : t('bend.startListening')}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="volume_up"
              title={t('bend.hearTarget')}
              onClick={() => void playBendReference(prompt, beginPreview?.())}
            >
              {t('bend.hearTarget')}
            </Button>

            <div className={styles.droneCluster}>
              <Button
                variant="secondary"
                size="sm"
                icon="graphic_eq"
                className={`${styles.droneBtn} ${droneEnabled ? styles.activeToggleBtn : ''}`}
                aria-pressed={droneEnabled}
                title={t('bend.targetDrone')}
                onClick={() => setDroneEnabled((v) => !v)}
              >
                {droneEnabled
                  ? t('bend.droneActive', { note: prompt.targetNoteName })
                  : t('bend.targetDrone')}
              </Button>
              <button
                type="button"
                className={styles.helpTipBtn}
                aria-label={t('bend.droneHelpLabel')}
                aria-expanded={droneHelpOpen}
                popoverTarget={droneHelpId}
                {...({ interestfor: droneHelpId } as Record<string, string>)}
              >
                ?
              </button>
              <div
                ref={droneHelpPopoverRef}
                id={droneHelpId}
                role="tooltip"
                className={styles.helpTipPopover}
                {...({ popover: 'hint' } as Record<string, string>)}
              >
                {t('bend.droneHelp', { note: prompt.targetNoteName })}
              </div>
            </div>

            <Button
              variant="secondary"
              size="sm"
              icon="skip_next"
              onClick={handleNextPrompt}
            >
              {t('common.next')}
            </Button>
          </div>
        </div>

        <MobileDisclosure
          label={t('bend.options')}
          summaryHint={`${intervalId === 'mix' ? t('bend.randomMix') : prompt.interval.label} · ${precision}`}
          icon="tune"
        >
          <div className={styles.filterRow}>
            <div className={styles.chipCluster} role="group" aria-label={t('bend.distanceAria')}>
            {BEND_INTERVALS.map((spec) => {
              const unavailable = mode === 'unison' && !spec.supportedInUnison;
              return (
                <button
                  key={spec.id}
                  type="button"
                  disabled={unavailable}
                  title={unavailable ? t('bend.unisonUnavailableTitle') : undefined}
                  className={`${styles.chipBtn} ${intervalId === spec.id ? styles.chipBtnActive : ''}`}
                  aria-pressed={intervalId === spec.id}
                  onClick={() => handleIntervalChange(spec.id)}
                >
                  <span>{spec.label}</span>
                  <span className={`${styles.chipSub} mono-tabular`}>+{spec.cents}¢</span>
                </button>
              );
            })}
            <button
              type="button"
              className={`${styles.chipBtn} ${intervalId === 'mix' ? styles.chipBtnActive : ''}`}
              aria-pressed={intervalId === 'mix'}
              onClick={() => handleIntervalChange('mix')}
            >
              <span>{t('bend.randomMix')}</span>
            </button>
          </div>

          <div className={styles.secondaryFilters}>
            <div className={styles.chipCluster} role="group" aria-label={t('bend.allStrings')}>
              {STRING_FILTERS.map((sf) => {
                const unavailable = mode === 'unison' && !sf.unisonAllowed;
                const isSelected =
                  sf.value === 'all'
                    ? stringFilter === 'all'
                    : isBendStringSelected(stringFilter, sf.value);
                const label =
                  sf.value === 'all'
                    ? t('bend.allStrings')
                    : `${stringLabels[sf.value] ?? sf.label} (${sf.value + 1})`;
                return (
                  <button
                    key={String(sf.value)}
                    type="button"
                    disabled={unavailable}
                    className={`${styles.chipBtn} ${isSelected ? styles.chipBtnActive : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => handleStringChange(sf.value)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className={styles.precisionWrap}>
              <label htmlFor={precisionSelectId} className={styles.inlineLabel}>
                {t('bend.tolerance')}
              </label>
              <select
                id={precisionSelectId}
                className={styles.compactSelect}
                value={precision}
                onChange={(e) => {
                  const next = e.target.value as BendPrecisionId;
                  if (persistToPrefs) {
                    updateExercisePrefs('bending', { precision: next });
                  } else {
                    setLocalPrecision(next);
                  }
                }}
              >
                <option value="standard">{t('bend.toleranceStandard')}</option>
                <option value="studio">{t('bend.toleranceStudio')}</option>
              </select>
            </div>

            <button
              type="button"
              className={`${styles.chipBtn} ${autoAdvance ? styles.chipBtnActive : ''}`}
              aria-pressed={autoAdvance}
              onClick={() => {
                const next = !autoAdvance;
                if (persistToPrefs) {
                  updateExercisePrefs('bending', { autoAdvance: next });
                } else {
                  setLocalAutoAdvance(next);
                }
              }}
            >
              {t('bend.autoNext')}
            </button>
          </div>
        </div>

        <div className={styles.filterRow}>
          <div className={styles.rangeConfigRow}>
            <span className={styles.inlineLabel}>{t('bend.nextBend')}</span>
            <div
              className={styles.chipCluster}
              role="radiogroup"
              aria-label={t('bend.nextBend')}
              onKeyDown={radioNav.onKeyDown}
            >
              <button
                type="button"
                role="radio"
                tabIndex={orderMode === 'random' ? 0 : -1}
                aria-checked={orderMode === 'random'}
                className={`${styles.chipBtn} ${orderMode === 'random' ? styles.chipBtnActive : ''}`}
                onClick={() => handleOrderChange('random')}
              >
                {t('bend.random')}
              </button>
              <button
                type="button"
                role="radio"
                tabIndex={orderMode === 'sequential' ? 0 : -1}
                aria-checked={orderMode === 'sequential'}
                className={`${styles.chipBtn} ${orderMode === 'sequential' ? styles.chipBtnActive : ''}`}
                onClick={() => handleOrderChange('sequential')}
              >
                {t('bend.sequential')}
              </button>
            </div>

            <div className={styles.precisionWrap}>
              <label htmlFor={startNoteSelectId} className={styles.inlineLabel}>
                {t('bend.startNote')}
              </label>
              <select
                id={startNoteSelectId}
                className={styles.compactSelect}
                value={startMidi !== null ? String(startMidi) : ''}
                onChange={(e) =>
                  handleRangeChange(e.target.value ? Number(e.target.value) : null, endMidi)
                }
              >
                <option value="">{t('bend.anyLowest')}</option>
                {noteOptions.map((opt) => (
                  <option key={opt.midi} value={opt.midi}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.precisionWrap}>
              <label htmlFor={endNoteSelectId} className={styles.inlineLabel}>
                {t('bend.endNote')}
              </label>
              <select
                id={endNoteSelectId}
                className={styles.compactSelect}
                value={endMidi !== null ? String(endMidi) : ''}
                onChange={(e) =>
                  handleRangeChange(startMidi, e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">{t('bend.anyHighest')}</option>
                {noteOptions.map((opt) => (
                  <option key={opt.midi} value={opt.midi}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {orderMode === 'sequential' && sequenceTotal > 0 && (
              <Badge tone="accent">
                {t('bass.drill.stepCounter', { current: sequenceIndex + 1, total: sequenceTotal })}
              </Badge>
            )}
          </div>
        </div>
        </MobileDisclosure>

        <div className={styles.driverMetaRow}>
          {listenEnabled ? (
            <>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              {isConnected && (
                <LiveSignalMeter
                  subscribeReadout={pitch.subscribeReadout}
                  getReadout={pitch.getReadout}
                  fallbackLevel={pitch.inputLevel}
                  wrapClassName={styles.signalMeterWrap}
                  labelClassName={styles.signalLabel}
                  trackClassName={styles.signalTrack}
                  fillClassName={styles.signalFill}
                  label={t('common.signal')}
                />
              )}
              <LivePitchReadoutLeaf
                subscribeReadout={pitch.subscribeReadout}
                getReadout={pitch.getReadout}
                fallbackNoteName={pitch.noteName}
                fallbackFrequency={pitch.frequency}
                render={(readout) => (
                  <Badge
                    tone={readout.noteName ? 'info' : hasConnectionError ? 'danger' : 'neutral'}
                    className={`${styles.livePitchBadge} mono-tabular`}
                  >
                    {readout.noteName
                      ? `${readout.noteName} (${readout.frequency.toFixed(1)} Hz)`
                      : pitch.isConnecting
                        ? t('bend.connecting', { input: inputShortLabel })
                        : hasConnectionError
                          ? t('bend.inputDisconnected')
                          : t('bend.waitingGuitar')}
                  </Badge>
                )}
              />
              {pitch.devices.length > 1 && (
                <select
                  className={styles.compactSelect}
                  aria-label={t('drill.audioInputDeviceAria')}
                  value={pitch.selectedDeviceId}
                  onChange={(e) => pitch.selectDevice(e.target.value)}
                >
                  {pitch.devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              )}
              {pitch.channelOptions.length > 0 && (
                <select
                  className={styles.compactSelect}
                  aria-label={t('bend.audioChannelAria')}
                  value={pitch.channelMode}
                  onChange={(e) => pitch.setChannelMode(e.target.value)}
                >
                  {pitch.channelOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
              {pitch.canMonitor && (
                <ExerciseMonitorControl
                  enabled={pitch.monitorEnabled}
                  gain={pitch.monitorGain}
                  onToggle={pitch.setMonitorEnabled}
                  onChangeGain={pitch.setMonitorGain}
                />
              )}
            </>
          ) : (
            <Badge tone="neutral">{t('bend.audioIdle')}</Badge>
          )}
        </div>

        {listenEnabled && pitch.error && (
          <div className={styles.driverMetaRow} role="alert">
            <Badge tone="danger">{pitch.error}</Badge>
            <button type="button" className={styles.retryLinkBtn} onClick={pitch.retry}>
              {t('common.retry')}
            </button>
          </div>
        )}
      </Card>

      <div className={styles.arenaGrid}>
        <Card className={styles.promptCard}>
          <div className={styles.promptHeader}>
            <div>
              <span className={styles.promptKicker}>
                {prompt.mode === 'unison'
                  ? t('bend.unisonDoubleStop')
                  : prompt.mode === 'curve'
                    ? t('bend.mode.curve')
                    : t('bend.singleString')}{' '}
                · {prompt.interval.label} (+{prompt.targetCents}¢)
              </span>
              <h2 className={styles.promptTitle}>
                {prompt.mode === 'unison' ? (
                  <>
                    {t('bend.holdLabel')} <span className="mono-tabular">{prompt.anchorStringLabel}-{prompt.anchorFret}</span> + {t('bend.bendVerb')}{' '}
                    <span className="mono-tabular">{prompt.bendStringLabel}-{prompt.bendFret}</span> →{' '}
                    <span className={styles.targetAccent}>{prompt.targetNoteName}</span>
                  </>
                ) : (
                  <>
                    {t('bend.bendVerb')} <span className="mono-tabular">{prompt.bendStringLabel}-{prompt.bendFret}</span> ({prompt.baseNoteName}) →{' '}
                    <span className={styles.targetAccent}>{prompt.targetNoteName}</span>
                  </>
                )}
              </h2>
            </div>
            <button type="button" className={styles.retryLinkBtn} onClick={handleRetrySame}>
              {t('common.retry')}
            </button>
          </div>

          <BendFretboardSvg
            prompt={prompt}
            zone={
              mode === 'curve'
                ? curveSnap.status === 'complete' && curveSnap.passed
                  ? 'locked'
                  : curveSnap.inCorridor
                    ? 'in-tune'
                    : (curveSnap.errorCents ?? 0) > toleranceCents
                      ? 'sharp'
                      : curveSnap.status === 'tracking'
                        ? 'below'
                        : 'idle'
                : evalSnap.zone
            }
            tuning={guitarTuning}
            leftHanded={data.leftHandedMode === true}
          />

          <p className={styles.promptTip}>
            {prompt.mode === 'unison'
              ? t('bend.unisonTip', {
                  anchor: `${prompt.anchorStringLabel}-${prompt.anchorFret}`,
                  bend: `${prompt.bendStringLabel}-${prompt.bendFret}`,
                  string: prompt.bendStringLabel,
                  interval: prompt.interval.label.toLowerCase(),
                })
              : prompt.mode === 'curve'
                ? t('bend.curveTip', {
                    desc: getBendCurveShapeSpec(curveShape).description,
                    tol: toleranceCents,
                  })
                : t('bend.regularTip', {
                    desc: prompt.interval.description,
                    fret: prompt.bendFret,
                  })}
          </p>
        </Card>

        <Card className={styles.meterCard}>
          {mode === 'curve' ? (
            <BendCurveCard
              prompt={prompt}
              shapeId={curveShape}
              durationMs={curveDurationMs}
              toleranceCents={toleranceCents}
              snapshot={curveSnap}
              subscribePlayhead={subscribeCurvePlayhead}
              isListening={isConnected}
              announcement={announcement}
              onShapeChange={handleCurveShapeChange}
              onDurationChange={handleCurveDurationChange}
              onArmOrReset={handleRetrySame}
            />
          ) : (
            <BendMeterCard
              prompt={prompt}
              evalSnap={evalSnap}
              trace={trace}
              traceMaxPoints={TRACE_MAX_POINTS}
              toleranceCents={toleranceCents}
              statusText={statusText}
              announcement={announcement}
            />
          )}
        </Card>
      </div>

      <Card className={styles.statsCard}>
        <div className={styles.statsRow}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('bend.nailed')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>{stats.completed}</strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('bend.streak')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {stats.streak}{' '}
              <span className={styles.statSub}>({t('bend.best', { count: stats.bestStreak })})</span>
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('bend.avgError')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {avgAbsError !== null ? `±${avgAbsError.toFixed(1)}¢` : '—'}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('bend.tendency')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>{tendencyLabel}</strong>
          </div>
          <button
            type="button"
            className={styles.retryLinkBtn}
            onClick={() => setStats(EMPTY_STATS)}
            disabled={stats.completed === 0}
          >
            {t('bend.resetStats')}
          </button>
        </div>
      </Card>
    </div>
  );
});

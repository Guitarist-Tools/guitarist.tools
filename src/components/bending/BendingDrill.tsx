import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getTuningStringLabels } from '../../domain/tuning';
import {
  BEND_INTERVALS,
  BEND_PRECISION_TOLERANCE_CENTS,
  BendIntonationTracker,
  getAvailableBendNoteOptions,
  resolveNextBendPrompt,
  type BendEvaluationSnapshot,
  type BendIntervalId,
  type BendMode,
  type BendOrderMode,
  type BendPrecisionId,
  type BendPrompt,
  type BendStringFilter,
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
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Card, SegmentedControl } from '../ui/Primitives';
import { BendCurveCard } from './BendCurveCard';
import { BendFretboardSvg } from './BendFretboardSvg';
import { BendMeterCard } from './BendMeterCard';
import styles from './BendingDrill.module.css';

const STRING_FILTERS: readonly { value: BendStringFilter; label: string; unisonAllowed: boolean }[] = [
  { value: 'all', label: 'All Strings', unisonAllowed: true },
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
  readonly initialOrderMode?: BendOrderMode;
  readonly initialStartMidi?: number | null;
  readonly initialEndMidi?: number | null;
}

/**
 * Interactive Guitar Bend Intonation Trainer supporting Regular Bends (¼, ½, Full, 1½, 2-step)
 * and Unison Bends (½, Full, 1½) with low-latency native/Web Audio pitch tracking, configurable
 * Start → End note range (Sequential or Random), and a target-pitch ear-training drone.
 */
export function BendingDrill({
  initialMode,
  initialIntervalId,
  initialStringFilter,
  initialPrecision,
  initialOrderMode,
  initialStartMidi,
  initialEndMidi,
}: BendingDrillProps = {}) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const saved = data.exercisePrefs.bending;
  const guitarTuning = data.guitarTuning;
  const stringLabels = useMemo(() => getTuningStringLabels(guitarTuning), [guitarTuning]);

  const resolvedInitMode: BendMode = initialMode ?? saved.mode;
  const resolvedInitInterval: BendIntervalId | 'mix' = initialIntervalId ?? saved.intervalId;
  const resolvedInitString: BendStringFilter =
    resolvedInitMode === 'unison' && (initialStringFilter ?? saved.stringFilter) === 0
      ? 'all'
      : (initialStringFilter ?? saved.stringFilter);
  const resolvedInitPrecision: BendPrecisionId = initialPrecision ?? saved.precision;
  const resolvedInitOrder: BendOrderMode = initialOrderMode ?? saved.orderMode;
  const resolvedInitStart: number | null =
    initialStartMidi !== undefined ? initialStartMidi : saved.startMidi;
  const resolvedInitEnd: number | null =
    initialEndMidi !== undefined ? initialEndMidi : saved.endMidi;

  const [mode, setMode] = useState<BendMode>(resolvedInitMode);
  const [intervalId, setIntervalId] = useState<BendIntervalId | 'mix'>(resolvedInitInterval);
  const [stringFilter, setStringFilter] = useState<BendStringFilter>(resolvedInitString);
  const [precision, setPrecision] = useState<BendPrecisionId>(resolvedInitPrecision);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(saved.autoAdvance);
  const [orderMode, setOrderMode] = useState<BendOrderMode>(resolvedInitOrder);
  const [startMidi, setStartMidi] = useState<number | null>(resolvedInitStart);
  const [endMidi, setEndMidi] = useState<number | null>(resolvedInitEnd);
  const [listenEnabled, setListenEnabled] = useState(false);
  const [droneEnabled, setDroneEnabled] = useState(false);
  const [droneHelpOpen, setDroneHelpOpen] = useState(false);

  const initialAssignment = useMemo(
    () =>
      resolveNextBendPrompt({
        mode: resolvedInitMode,
        intervalId: resolvedInitInterval,
        stringFilter: resolvedInitString,
        orderMode: resolvedInitOrder,
        startMidi: resolvedInitStart,
        endMidi: resolvedInitEnd,
        sequenceIndex: 0,
        tuning: guitarTuning,
      }),
    // Only seed initial state on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [prompt, setPrompt] = useState<BendPrompt>(initialAssignment.prompt);
  const [sequenceIndex, setSequenceIndex] = useState<number>(initialAssignment.sequenceIndex);
  const [sequenceTotal, setSequenceTotal] = useState<number>(initialAssignment.sequenceTotal);
  const [evalSnap, setEvalSnap] = useState<BendEvaluationSnapshot>(INITIAL_EVAL);
  const [trace, setTrace] = useState<number[]>([]);
  const [curveShape, setCurveShape] = useState<BendCurveShapeId>('bend-release');
  const [curveDurationMs, setCurveDurationMs] = useState<number>(3000);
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
      setPrompt(resolved.prompt);
      setSequenceIndex(resolved.sequenceIndex);
      setSequenceTotal(resolved.sequenceTotal);
      trackerRef.current.setPrompt(resolved.prompt, toleranceCents);
      curveTrackerRef.current.configure({
        prompt: resolved.prompt,
        toleranceCents,
        reset: true,
      });
      setCurveSnap(curveTrackerRef.current.getSnapshot());
      setEvalSnap(INITIAL_EVAL);
      setTrace([]);
    },
    [clearAutoNext, guitarTuning, toleranceCents],
  );

  useEffect(() => {
    trackerRef.current.setTolerance(toleranceCents);
    curveTrackerRef.current.configure({ toleranceCents, reset: false });
  }, [toleranceCents]);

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
    const safeString: BendStringFilter = nextMode === 'unison' && stringFilter === 0 ? 'all' : stringFilter;
    setMode(nextMode);
    setIntervalId(safeInterval);
    setStringFilter(safeString);
    updateExercisePrefs('bending', {
      mode: nextMode,
      intervalId: safeInterval,
      stringFilter: safeString,
    });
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
    setIntervalId(nextInterval);
    updateExercisePrefs('bending', { intervalId: nextInterval });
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

  const handleStringChange = (nextString: BendStringFilter) => {
    setStringFilter(nextString);
    updateExercisePrefs('bending', { stringFilter: nextString });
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
    setOrderMode(nextOrder);
    updateExercisePrefs('bending', { orderMode: nextOrder });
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
    setStartMidi(nextStart);
    setEndMidi(nextEnd);
    updateExercisePrefs('bending', { startMidi: nextStart, endMidi: nextEnd });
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
    setCurveSnap(curveTrackerRef.current.getSnapshot());
    setEvalSnap(INITIAL_EVAL);
    setTrace([]);
  };

  const handleCurveShapeChange = (nextShape: BendCurveShapeId) => {
    clearAutoNext();
    setCurveShape(nextShape);
    curveTrackerRef.current.configure({ shapeId: nextShape, reset: true });
    setCurveSnap(curveTrackerRef.current.getSnapshot());
  };

  const handleCurveDurationChange = (nextDurationMs: number) => {
    clearAutoNext();
    setCurveDurationMs(nextDurationMs);
    curveTrackerRef.current.configure({ durationMs: nextDurationMs, reset: true });
    setCurveSnap(curveTrackerRef.current.getSnapshot());
  };

  const handleCurveCompletion = useCallback(
    (snap: BendCurveSnapshot) => {
      const err = snap.avgSignedErrorCents ?? 0;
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
          `Curve nailed: ${getBendCurveShapeSpec(curveShape).label} on ${prompt.targetNoteName}, ${snap.accuracyPct}% in corridor.`,
        );
        if (autoAdvance) {
          clearAutoNext();
          autoNextTimerRef.current = window.setTimeout(() => {
            autoNextTimerRef.current = null;
            handleNextPrompt();
          }, 1350);
        }
      } else {
        setStats((prev) => ({ ...prev, streak: 0 }));
        setAnnouncement(
          `Curve sweep finished at ${snap.accuracyPct}% in corridor. Try again to lock the contour.`,
        );
      }
    },
    [autoAdvance, clearAutoNext, curveShape, handleNextPrompt, prompt.targetNoteName],
  );

  // Keep the curve sweep playhead moving smoothly even during silence/note fade-out
  useEffect(() => {
    if (mode !== 'curve' || curveSnap.status !== 'tracking') return;
    let rafId = 0;
    const tick = () => {
      const next = curveTrackerRef.current.advanceClock(performance.now());
      setCurveSnap(next);
      if (next.justCompleted) {
        handleCurveCompletion(next);
        return;
      }
      if (next.status === 'tracking') {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [curveSnap.status, handleCurveCompletion, mode]);

  const pitch = useLivePitch(listenEnabled, {
    onPitchSample: (_midiNote, compensatedAtMs, frequencyHz) => {
      if (mode === 'curve') {
        const snap = curveTrackerRef.current.update(frequencyHz, compensatedAtMs);
        setCurveSnap(snap);
        if (snap.justCompleted) {
          handleCurveCompletion(snap);
        }
        return;
      }

      const snap = trackerRef.current.update(frequencyHz, compensatedAtMs);
      setEvalSnap(snap);

      if (snap.centsAboveBase !== null) {
        setTrace((prev) => {
          const next = [...prev, snap.centsAboveBase!];
          return next.length > TRACE_MAX_POINTS ? next.slice(next.length - TRACE_MAX_POINTS) : next;
        });
      }

      if (snap.justLocked) {
        const err = snap.lockedErrorCents ?? 0;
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
          `Locked in tune: ${prompt.interval.label} to ${prompt.targetNoteName}, ${err >= 0 ? '+' : ''}${err.toFixed(1)} cents.`,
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
  const tendencyLabel =
    stats.errors.length === 0
      ? '—'
      : Math.abs(avgSignedError) <= 3.5
        ? 'Dead Center'
        : avgSignedError < 0
          ? `Tends Flat (${avgSignedError.toFixed(1)}¢)`
          : `Tends Sharp (+${avgSignedError.toFixed(1)}¢)`;

  const { inputShortLabel } = getRuntimeCapabilities();
  const isConnected = listenEnabled && pitch.isListening;
  const hasConnectionError = listenEnabled && Boolean(pitch.error) && !pitch.isListening;

  const statusText = !listenEnabled
    ? `Click Start Listening to connect ${inputShortLabel}`
    : pitch.isConnecting
      ? `Connecting ${inputShortLabel}…`
      : hasConnectionError
        ? pitch.error ?? 'Could not connect guitar input'
        : evalSnap.zone === 'locked'
          ? `Nailed! (${(evalSnap.lockedErrorCents ?? 0) >= 0 ? '+' : ''}${(evalSnap.lockedErrorCents ?? 0).toFixed(1)}¢)`
          : evalSnap.zone === 'in-tune'
            ? `Hold steady… (${Math.round(evalSnap.holdProgress * 100)}%)`
            : evalSnap.zone === 'sharp'
              ? `Sharp +${Math.round(evalSnap.centsError ?? 0)}¢ — ease back`
              : evalSnap.zone === 'below'
                ? `Flat ${Math.round(evalSnap.centsError ?? 0)}¢ — push up`
                : mode === 'unison'
                  ? `Play ${prompt.anchorStringLabel}-${prompt.anchorFret} + bend ${prompt.bendStringLabel}-${prompt.bendFret}`
                  : `Pluck ${prompt.bendStringLabel}-${prompt.bendFret} and bend ${prompt.interval.label}`;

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
            <button
              type="button"
              className={`${styles.toolBtn} ${isConnected ? styles.toolBtnPrimary : ''}`}
              aria-pressed={isConnected}
              onClick={toggleListen}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {isConnected ? 'mic' : 'mic_off'}
              </span>
              <span>
                {pitch.isConnecting
                  ? t('bend.connecting', { input: inputShortLabel })
                  : hasConnectionError
                    ? t('bend.retryInput')
                    : isConnected
                      ? t('bend.listening', { input: inputShortLabel })
                      : t('bend.startListening')}
              </span>
            </button>

            <button
              type="button"
              className={styles.toolBtn}
              title={t('bend.hearTarget')}
              onClick={() => void playBendReference(prompt)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                volume_up
              </span>
              <span>{t('bend.hearTarget')}</span>
            </button>

            <div className={styles.droneCluster}>
              <button
                type="button"
                className={`${styles.toolBtn} ${droneEnabled ? styles.toolBtnActive : ''}`}
                aria-pressed={droneEnabled}
                title={t('bend.targetDrone')}
                onClick={() => setDroneEnabled((v) => !v)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  graphic_eq
                </span>
                <span>
                  {droneEnabled
                    ? t('bend.droneActive', { note: prompt.targetNoteName })
                    : t('bend.targetDrone')}
                </span>
              </button>
              <button
                type="button"
                className={styles.helpTipBtn}
                aria-label="What is Target Drone?"
                aria-expanded={droneHelpOpen}
                {...({
                  interestfor: droneHelpId,
                  popovertarget: droneHelpId,
                  popovertargetaction: 'show',
                } as Record<string, string>)}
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
                <strong>Target Pitch Drone</strong> plays a continuous reference note at your exact
                bend target ({prompt.targetNoteName}). Bend your string up until your guitar note
                blends smoothly with the tone and the out-of-tune wobble disappears.
              </div>
            </div>

            <button type="button" className={styles.toolBtn} onClick={handleNextPrompt}>
              <span className="material-symbols-outlined" aria-hidden="true">
                skip_next
              </span>
              <span>{t('common.next')}</span>
            </button>
          </div>
        </div>

        <div className={styles.filterRow}>
          <div className={styles.chipCluster} role="group" aria-label="Bend distance">
            {BEND_INTERVALS.map((spec) => {
              const unavailable = mode === 'unison' && !spec.supportedInUnison;
              return (
                <button
                  key={spec.id}
                  type="button"
                  disabled={unavailable}
                  title={unavailable ? 'Not available in Unison Bend mode' : undefined}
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
                const label =
                  sf.value === 'all'
                    ? t('bend.allStrings')
                    : `${stringLabels[sf.value] ?? sf.label} (${sf.value + 1})`;
                return (
                  <button
                    key={String(sf.value)}
                    type="button"
                    disabled={unavailable}
                    className={`${styles.chipBtn} ${stringFilter === sf.value ? styles.chipBtnActive : ''}`}
                    aria-pressed={stringFilter === sf.value}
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
                  setPrecision(next);
                  updateExercisePrefs('bending', { precision: next });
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
                setAutoAdvance(next);
                updateExercisePrefs('bending', { autoAdvance: next });
              }}
            >
              {t('bend.autoNext')}
            </button>
          </div>
        </div>

        <div className={styles.filterRow}>
          <div className={styles.rangeConfigRow}>
            <span className={styles.inlineLabel}>{t('bend.nextBend')}</span>
            <div className={styles.chipCluster} role="radiogroup" aria-label={t('bend.nextBend')}>
              <button
                type="button"
                role="radio"
                aria-checked={orderMode === 'random'}
                className={`${styles.chipBtn} ${orderMode === 'random' ? styles.chipBtnActive : ''}`}
                onClick={() => handleOrderChange('random')}
              >
                {t('bend.random')}
              </button>
              <button
                type="button"
                role="radio"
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
                Step {sequenceIndex + 1} / {sequenceTotal}
              </Badge>
            )}
          </div>
        </div>

        <div className={styles.driverMetaRow}>
          {listenEnabled ? (
            <>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              {isConnected && (
                <div className={styles.signalMeterWrap} title={t('common.signal')}>
                  <span className={styles.signalLabel}>{t('common.signal')}</span>
                  <div className={styles.signalTrack} aria-hidden="true">
                    <div
                      className={styles.signalFill}
                      style={{ inlineSize: `${Math.round(pitch.inputLevel * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              <Badge tone={pitch.noteName ? 'info' : hasConnectionError ? 'danger' : 'neutral'}>
                {pitch.noteName
                  ? `${pitch.noteName} (${pitch.frequency.toFixed(1)} Hz)`
                  : pitch.isConnecting
                    ? t('bend.connecting', { input: inputShortLabel })
                    : hasConnectionError
                      ? t('bend.inputDisconnected')
                      : t('bend.waitingGuitar')}
              </Badge>
              {pitch.devices.length > 1 && (
                <select
                  className={styles.compactSelect}
                  aria-label="Audio input device"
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
                  aria-label="Audio input channel"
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
              {pitch.error && (
                <>
                  <Badge tone="danger">{pitch.error}</Badge>
                  <button type="button" className={styles.retryLinkBtn} onClick={pitch.retry}>
                    Retry
                  </button>
                </>
              )}
            </>
          ) : (
            <Badge tone="neutral">{t('bend.audioIdle')}</Badge>
          )}
        </div>
      </Card>

      <div className={styles.arenaGrid}>
        <Card className={styles.promptCard}>
          <div className={styles.promptHeader}>
            <div>
              <span className={styles.promptKicker}>
                {prompt.mode === 'unison'
                  ? 'Unison Double-Stop Bend'
                  : prompt.mode === 'curve'
                    ? `Bend Curve · ${getBendCurveShapeSpec(curveShape).label}`
                    : 'Single-String Bend'}{' '}
                · {prompt.interval.label} (+{prompt.targetCents}¢)
              </span>
              <h2 className={styles.promptTitle}>
                {prompt.mode === 'unison' ? (
                  <>
                    Hold <span className="mono-tabular">{prompt.anchorStringLabel}-{prompt.anchorFret}</span> + Bend{' '}
                    <span className="mono-tabular">{prompt.bendStringLabel}-{prompt.bendFret}</span> →{' '}
                    <span className={styles.targetAccent}>{prompt.targetNoteName}</span>
                  </>
                ) : (
                  <>
                    Bend <span className="mono-tabular">{prompt.bendStringLabel}-{prompt.bendFret}</span> ({prompt.baseNoteName}) →{' '}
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
          />

          <p className={styles.promptTip}>
            {prompt.mode === 'unison'
              ? `Strike ${prompt.anchorStringLabel}-${prompt.anchorFret} and ${prompt.bendStringLabel}-${prompt.bendFret} together. Push the ${prompt.bendStringLabel} string up ${prompt.interval.label.toLowerCase()} until the acoustic beat wobble completely disappears.`
              : prompt.mode === 'curve'
                ? `${getBendCurveShapeSpec(curveShape).description} Keep your live trace inside the shaded ±${toleranceCents}¢ corridor.`
                : `${prompt.interval.description}. Reinforce with 2–3 fingers behind fret ${prompt.bendFret} and rotate from the wrist.`}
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
}

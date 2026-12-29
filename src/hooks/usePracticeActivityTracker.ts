import { createContext, useContext, useEffect, useRef, type RefObject } from 'react';
import { exerciseTab, type ExerciseDefinition } from '../domain/exerciseLibrary';
import type { InstrumentFamily } from '../domain/modes/types';
import {
  MIN_PRACTICE_CAPTURE_SEC,
  type PracticeActivityEntry,
  type PracticeActivityMetrics,
  type PracticeCategoryKey,
  type PracticeSourceKind,
} from '../domain/practiceActivity';
import { PracticeInstrumentContext } from '../state/practiceContext';
import { usePracticeActions } from '../state/store';

export type ExerciseActivityIdentity = Pick<ExerciseDefinition, 'id' | 'trainer' | 'title'>;
export const ExerciseIdentity = createContext<ExerciseActivityIdentity | undefined>(undefined);
export const SessionDiscardContext = createContext<RefObject<boolean> | null>(null);

export interface WorkoutContext {
  readonly workoutId: string;
  readonly workoutName: string;
}

export interface PracticeActivitySpec {
  source: PracticeSourceKind;
  category: PracticeCategoryKey;
  itemId: string;
  title: string;
  subtitle?: string;
  exerciseType?: string;
  instrument?: InstrumentFamily;
  workoutId?: string;
  workoutName?: string;
  route?: string;
}

export interface PracticeActivityTrackerOptions {
  /** True while the user is actively playing, listening with guitar input, or running the drill. */
  isActive: boolean;
  /** Descriptor for the item being practiced. Null disables capture. */
  spec: PracticeActivitySpec | null;
  /** Latest metrics snapshot read at periodic flushes, pause, item switch, and unmount. */
  getMetrics: () => PracticeActivityMetrics;
  /** Optional explicit boundary key; changing it flushes the previous run and starts a new entry. */
  sessionKey?: string;
  /**
   * Optional callback fired right after an outgoing session is flushed on `sessionKey` change
   * or when a long pause (`>= SESSION_GAP_RESET_MS`) starts a brand-new activity entry.
   */
  onSessionReset?: () => void;
}

/** Pause gap longer than 5 minutes starts a fresh activity entry upon resuming. */
export const SESSION_GAP_RESET_MS = 5 * 60 * 1000;
const PERIODIC_FLUSH_INTERVAL_SEC = 15;
const MAX_TICK_DELTA_SEC = 3;

export interface TrackerState {
  entryId: string | null;
  startedAtIso: string | null;
  activeSec: number;
  lastPausedAtMs: number | null;
  lastFlushedSec: number;
  sessionKey: string | null;
}

export function createTrackerState(): TrackerState {
  return {
    entryId: null,
    startedAtIso: null,
    activeSec: 0,
    lastPausedAtMs: null,
    lastFlushedSec: 0,
    sessionKey: null,
  };
}

/** Decides whether a run has enough real practice activity to be persisted. */
export function hasCapturablePractice(
  durationSec: number,
  metrics: PracticeActivityMetrics,
): boolean {
  if (durationSec >= MIN_PRACTICE_CAPTURE_SEC) return true;
  if (durationSec >= 1) {
    if ((metrics.attempts ?? 0) >= 3) return true;
    if ((metrics.hits ?? 0) >= 3) return true;
    if ((metrics.completedCycles ?? 0) >= 1) return true;
    if (metrics.harmonicSummary?.positions.some(({ tones }) => tones.length)) return true;
  }
  return false;
}

/** Builds a persisted PracticeActivityEntry if the accumulated session qualifies; otherwise null. */
export function buildTrackedActivityEntry(
  state: TrackerState,
  spec: PracticeActivitySpec | null,
  metrics: PracticeActivityMetrics,
  nowMs: number,
  defaultInstrument?: InstrumentFamily,
): PracticeActivityEntry | null {
  if (!spec || !state.entryId || !state.startedAtIso) return null;
  const roundedSec = Math.round(state.activeSec);
  if (!hasCapturablePractice(roundedSec, metrics)) return null;

  const instrument = spec.instrument ?? defaultInstrument;

  return {
    id: state.entryId,
    source: spec.source,
    category: spec.category,
    itemId: spec.itemId,
    title: spec.title,
    subtitle: spec.subtitle,
    exerciseType: spec.exerciseType,
    ...(instrument ? { instrument } : {}),
    workoutId: spec.workoutId,
    workoutName: spec.workoutName,
    route: spec.route,
    startedAtIso: state.startedAtIso,
    endedAtIso: new Date(nowMs).toISOString(),
    durationSec: Math.max(1, roundedSec),
    metrics,
  };
}

function makeActivityId(): string {
  return `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Keep built-in variant IDs intact. A duplicate has one history across edits,
 * even when the user changes the underlying pattern or position.
 */
export function identifyExercise(
  spec: PracticeActivitySpec | null, definition?: ExerciseActivityIdentity,
): PracticeActivitySpec | null {
  if (!definition || spec?.source !== 'exercise' || spec.exerciseType !== exerciseTab(definition.trainer)) return spec;
  if (definition.id === definition.trainer) {
    return definition.trainer === 'gallop-sync'
      ? { ...spec, subtitle: definition.title }
      : { ...spec, title: definition.title };
  }
  return {
    ...spec,
    title: definition.title,
    subtitle: definition.trainer === 'gallop-sync' ? spec.title : spec.subtitle,
    itemId: `exercise:${spec.exerciseType}:${definition.id}`,
    route: `/exercises?tab=${definition.id}`,
  };
}

/**
 * Automatically tracks active practice time and performance metrics for any exercise, tab, song,
 * or workout block. Flushes periodically while active, on pause, on item switch, and on unmount.
 */
export function usePracticeActivityTracker({
  isActive,
  spec: originalSpec,
  getMetrics,
  sessionKey,
  onSessionReset,
}: PracticeActivityTrackerOptions): void {
  const definition = useContext(ExerciseIdentity);
  const sessionDiscardedRef = useContext(SessionDiscardContext);
  const spec = identifyExercise(originalSpec, definition);
  const { upsertPracticeActivity } = usePracticeActions();
  const activeInstrument = useContext(PracticeInstrumentContext);

  const stateRef = useRef<TrackerState>(createTrackerState());
  const specRef = useRef<PracticeActivitySpec | null>(spec);
  const activeInstrumentRef = useRef<InstrumentFamily>(activeInstrument);
  const getMetricsRef = useRef(getMetrics);
  const upsertRef = useRef(upsertPracticeActivity);
  const onSessionResetRef = useRef(onSessionReset);
  const discardedRefHolder = useRef(sessionDiscardedRef);
  const lastTickMsRef = useRef<number | null>(null);

  // A copy shares one history, but each change to its musical material still starts a new run.
  const effectiveKey = originalSpec ? `${definition?.id ?? ''}:${sessionKey ?? originalSpec.itemId}` : null;

  // Include the last partial tick on a switch or pause. Never rewrite a
  // paused entry on a later unmount with a new end time or reset metrics.
  const updateActiveTime = (nowMs: number, flush: boolean) => {
    if (discardedRefHolder.current?.current) return;
    const lastTick = lastTickMsRef.current;
    if (lastTick === null) return;
    stateRef.current.activeSec += Math.min(MAX_TICK_DELTA_SEC, Math.max(0, (nowMs - lastTick) / 1000));
    lastTickMsRef.current = nowMs;
    if (!flush && stateRef.current.activeSec - stateRef.current.lastFlushedSec < PERIODIC_FLUSH_INTERVAL_SEC) return;

    const entry = buildTrackedActivityEntry(
      stateRef.current,
      specRef.current,
      getMetricsRef.current(),
      nowMs,
      activeInstrumentRef.current,
    );
    if (entry) {
      stateRef.current.lastFlushedSec = stateRef.current.activeSec;
      upsertRef.current(entry);
    }
  };

  // Detect item / sessionKey switches FIRST using the previous render's getMetricsRef,
  // flush the outgoing session intact, then notify caller to reset accumulators for the new session.
  useEffect(() => {
    const prevKey = stateRef.current.sessionKey;
    if (prevKey !== null && prevKey !== effectiveKey) {
      updateActiveTime(Date.now(), true);
      stateRef.current = createTrackerState();
      lastTickMsRef.current = null;
      onSessionResetRef.current?.();
    }
    specRef.current = spec;
    stateRef.current.sessionKey = effectiveKey;
  }, [effectiveKey, spec]);

  // Keep latest callbacks fresh AFTER any sessionKey-switch flush above
  useEffect(() => {
    activeInstrumentRef.current = activeInstrument;
    getMetricsRef.current = getMetrics;
    upsertRef.current = upsertPracticeActivity;
    onSessionResetRef.current = onSessionReset;
    discardedRefHolder.current = sessionDiscardedRef;
  }, [activeInstrument, getMetrics, upsertPracticeActivity, onSessionReset, sessionDiscardedRef]);

  // Handle active/paused transitions and 1-second active accumulation loop
  useEffect(() => {
    const nowMs = Date.now();

    if (!isActive || effectiveKey === null) {
      if (lastTickMsRef.current !== null) {
        stateRef.current.lastPausedAtMs = nowMs;
        updateActiveTime(nowMs, true);
      }
      lastTickMsRef.current = null;
      return;
    }

    // Starting or resuming an active practice stretch
    const st = stateRef.current;
    const gapExceeded =
      st.lastPausedAtMs !== null && nowMs - st.lastPausedAtMs >= SESSION_GAP_RESET_MS;
    if (!st.entryId || gapExceeded) {
      if (gapExceeded) {
        onSessionResetRef.current?.();
      }
      st.entryId = makeActivityId();
      st.startedAtIso = new Date(nowMs).toISOString();
      st.activeSec = 0;
      st.lastFlushedSec = 0;
    }
    st.lastPausedAtMs = null;
    lastTickMsRef.current = nowMs;

    const timer = window.setInterval(() => updateActiveTime(Date.now(), false), 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [isActive, effectiveKey]);

  // Flush cleanly on pagehide and unmount so no active practice is ever lost
  useEffect(() => {
    const handlePageHide = () => updateActiveTime(Date.now(), true);

    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      handlePageHide();
    };
  }, []);
}

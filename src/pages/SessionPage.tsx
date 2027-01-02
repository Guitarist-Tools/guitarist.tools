import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { InstrumentFamily } from '../domain/modes/types';
import type { Subdivision, Workout, WorkoutBlock } from '../domain/types';
import { SONG_MAP } from '../data/songs';
import { getExerciseStats, songToBlock } from '../domain/progress';
import {
  getWidgetBadgeLabel,
  hasDedicatedSessionWidget,
  resolveBlockWidget,
} from '../domain/routineWidgets';
import { shouldExitSessionViaHistory } from '../domain/sessionNav';
import { filterWorkoutsByInstrument, resolveActiveTodayWorkout } from '../domain/todayWorkout';
import { playTimerCompleteChime } from '../audio/chime';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { useI18n } from '../i18n/useI18n';
import { useNavigationGuard } from '../state/navigationGuard';
import { usePractice } from '../state/store';
import {
  SessionDiscardContext,
  usePracticeActivityTracker,
  type WorkoutContext,
} from '../hooks/usePracticeActivityTracker';
import { evaluateSessionPracticeState } from './sessionPracticeSignal';
import type { PracticeCategoryKey } from '../domain/practiceActivity';
import { useWakeLock } from '../state/useWakeLock';
import { Badge, Button, Card, ProgressBar } from '../components/ui/Primitives';
import { showAppToast } from '../components/ui/AppToast';
import { MetronomeDeck, type MetronomeTransportSetter } from '../components/metronome/MetronomeDeck';
import { SessionBpmTrendCard } from '../components/session/SessionBpmTrendCard';
import { SessionReferenceCard } from '../components/session/SessionReferenceCard';
import { SessionWidgetHost } from '../components/session/SessionWidgetHost';
import { SessionStudies, useSessionStudies } from '../components/session/sessionStudies';
import { parseAsciiTabToBars, type TabTrack } from '../domain/tabModel';
import { resolveBlockTabTuning } from '../domain/tuning';
import { releasePointerFocus } from '../utils/keyboardShortcuts';
import { scrollElementIntoHorizontalContainer } from '../utils/scrollIntoContainer';
import styles from './SessionPage.module.css';

function parseSessionStepParam(raw: string | null): number {
  const parsed = Number(raw ?? 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

function clampSessionStepIndex(stepIndex: number, blockCount: number): number {
  if (blockCount <= 0) return 0;
  const normalized = Number.isFinite(stepIndex) ? Math.floor(stepIndex) : 0;
  return Math.max(0, Math.min(blockCount - 1, normalized));
}

function formatClock(totalSeconds: number): string {
  const abs = Math.abs(totalSeconds);
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  const prefix = totalSeconds < 0 ? '+' : '';
  return `${prefix}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function mapBlockCategoryToPracticeCategory(category: WorkoutBlock['category']): PracticeCategoryKey {
  if (category === 'song-rhythm' || category === 'song-solo') return 'songs';
  if (category === 'rhythm' || category === 'picking' || category === 'gallop') return 'rhythm';
  if (category === 'bends' || category === 'legato') return 'lead';
  if (category === 'scale-caged') return 'fretboard';
  return 'workout';
}

/** Isolated 1 Hz countdown card so active audio/canvas widgets never re-render every second. */
function SessionBlockTimer({
  durationMin,
  isLastStep,
  timerRunning,
  onToggleRunning,
  onComplete,
}: {
  durationMin: number;
  isLastStep: boolean;
  timerRunning: boolean;
  onToggleRunning: (next: boolean) => void;
  onComplete: () => void;
}) {
  const { t } = useI18n();
  const initialSeconds = Math.round(durationMin * 60);
  const totalBlockSec = Math.max(60, initialSeconds);
  const [secondsLeft, setSecondsLeft] = useState(initialSeconds);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        const next = prev - 1;
        if (prev > 0 && next === 0) {
          playTimerCompleteChime();
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const timerPercent = Math.min(100, Math.max(0, ((totalBlockSec - secondsLeft) / totalBlockSec) * 100));

  return (
    <Card className={styles.timerCard}>
      <div className={styles.timerRow}>
        <div className={styles.clockWrap}>
          <span className={`${styles.clockDigits} mono-tabular ${secondsLeft <= 0 ? styles.clockDone : ''}`}>
            {formatClock(secondsLeft)}
          </span>
          <span className={styles.clockLabel}>
            {secondsLeft <= 0
              ? t('session.timeUp')
              : t('session.targetMin', { min: durationMin })}
          </span>
        </div>

        <div className={styles.timerBtns} data-testid="session-timer-actions">
          <Button
            variant="secondary"
            size="md"
            icon={timerRunning ? 'pause' : 'timer'}
            className={styles.timerPrimaryToggle}
            onClick={() => onToggleRunning(!timerRunning)}
          >
            <span className={styles.timerBtnLabel}>
              {timerRunning ? t('common.pause') : t('session.startTimer')}
            </span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            className={styles.timerCompactBtn}
            onClick={() => setSecondsLeft((s) => s + 60)}
          >
            +1m
          </Button>
          <Button
            variant="secondary"
            size="md"
            icon="replay"
            className={styles.timerCompactBtn}
            onClick={() => {
              setSecondsLeft(initialSeconds);
              onToggleRunning(false);
            }}
            aria-label={t('common.reset')}
          />
          <Button
            variant="primary"
            size="md"
            icon="check_circle"
            className={styles.timerCompleteBtn}
            onClick={() => {
              onToggleRunning(false);
              onComplete();
            }}
          >
            <span className={styles.timerBtnLabel}>
              {isLastStep ? t('session.finish') : t('session.doneAndNext')}
            </span>
          </Button>
        </div>
      </div>
      <ProgressBar
        percent={timerPercent}
        tone={secondsLeft <= 0 ? 'success' : 'accent'}
        label={t('session.timerProgressAria')}
      />
    </Card>
  );
}

interface BlockRunnerProps {
  block: WorkoutBlock;
  workoutContext: WorkoutContext;
  workoutInstrument: InstrumentFamily;
  isLastStep: boolean;
  onActivityStarted: () => void;
  onComplete: () => void;
}

function ActiveBlockRunner({
  block,
  workoutContext,
  workoutInstrument,
  isLastStep,
  onActivityStarted,
  onComplete,
}: BlockRunnerProps) {
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    rememberExerciseSubdivision,
    setMetronomeSound,
    updateSongProgress,
  } = usePractice();
  const [bpm, setBpm] = useState<number>(() => block.tabSourceBpm || block.useBlockTempo
    ? block.defaultBpm
    : data.lastBpmByExercise[block.exerciseId] ?? block.defaultBpm);
  const [subdivision, setSubdivision] = useState<Subdivision>(
    () => data.lastSubdivisionByExercise[block.exerciseId] ?? data.metronomeSubdivision ?? block.subdivision,
  );
  const [timerRunning, setTimerRunning] = useState(false);
  const transportSetterRef = useRef<MetronomeTransportSetter | null>(null);
  const registerTransport = useCallback((setter: MetronomeTransportSetter | null) => {
    transportSetterRef.current = setter;
  }, []);
  const handlePlayingChange = useCallback(
    (next: boolean) => {
      setTimerRunning(next);
      if (next) onActivityStarted();
    },
    [onActivityStarted],
  );
  const handleToggleTimerRunning = useCallback(
    (next: boolean) => {
      handlePlayingChange(next);
      transportSetterRef.current?.(next);
    },
    [handlePlayingChange],
  );

  const resolvedTuning = useMemo(
    () => resolveBlockTabTuning(block, data.guitarTuning, workoutInstrument),
    [block, data.guitarTuning, workoutInstrument],
  );
  const parsedBlockBars = useMemo(() => {
    if (block.tabBars && block.tabBars.length > 0) return block.tabBars;
    return block.tab ? parseAsciiTabToBars(block.tab, resolvedTuning) : [];
  }, [block.tab, block.tabBars, resolvedTuning]);

  const playableBlockTrack: TabTrack | null = useMemo(() => {
    if (parsedBlockBars.length === 0) return null;
    return {
      id: `session-track-${block.id}`,
      name: block.title,
      role: 'custom',
      bpm: block.tabSourceBpm ?? bpm,
      tuning: resolvedTuning,
      rawAscii: block.tab ?? '',
      bars: parsedBlockBars,
    };
  }, [block.id, block.tab, block.tabSourceBpm, block.title, bpm, parsedBlockBars, resolvedTuning]);

  const stats = useMemo(
    () => getExerciseStats(block.exerciseId, data.bpmLogs),
    [block.exerciseId, data.bpmLogs],
  );

  const handleBpmChange = (nextBpm: number) => {
    if (block.tabSourceBpm) {
      const minBpm = Math.max(30, block.tabSourceBpm * 0.25);
      const maxBpm = Math.min(300, block.tabSourceBpm * 1.5);
      setBpm(Math.max(minBpm, Math.min(maxBpm, nextBpm)));
    } else {
      setBpm(nextBpm);
      rememberExerciseBpm(block.exerciseId, nextBpm);
    }
  };

  const handleSavePersonalTab = (tabDraft: string) => {
    if (block.songId && block.songPart) {
      updateSongProgress(
        block.songId,
        block.songPart === 'rhythm' ? { rhythmTab: tabDraft } : { soloTab: tabDraft },
      );
    }
  };

  const usesWidget = hasDedicatedSessionWidget(block);

  const timerBlockSpec = useMemo(
    () => ({
      source: block.songId ? ('song' as const) : ('workout' as const),
      category: mapBlockCategoryToPracticeCategory(block.category),
      itemId: block.songId ? `song-block:${block.songId}:${block.songPart ?? 'rhythm'}` : `exercise:${block.exerciseId}`,
      title: block.title,
      subtitle: block.subtitle || workoutContext.workoutName,
      exerciseType: block.exerciseId,
      workoutId: workoutContext.workoutId,
      workoutName: workoutContext.workoutName,
      route: `/session/${encodeURIComponent(workoutContext.workoutId)}`,
    }),
    [block.category, block.exerciseId, block.songId, block.songPart, block.subtitle, block.title, workoutContext.workoutId, workoutContext.workoutName],
  );

  usePracticeActivityTracker({
    isActive: !usesWidget && timerRunning,
    spec: timerBlockSpec,
    sessionKey: `${workoutContext.workoutId}:${block.id}`,
    getMetrics: () => ({
      bpm,
      peakBpm: bpm,
      targetBpm: block.graduationBpm,
      detail: `${workoutContext.workoutName} · ${bpm} BPM`,
    }),
  });

  const referenceCard = (
    <SessionReferenceCard
      block={block}
      bpm={bpm}
      defaultGuitarTuning={data.guitarTuning}
      playableBlockTrack={playableBlockTrack}
      preferStaticTab={usesWidget}
      onBpmChange={handleBpmChange}
      onSavePersonalTab={handleSavePersonalTab}
    />
  );

  const metronomeDeck = (
    <MetronomeDeck
      key={block.id}
      bpm={bpm}
      subdivision={subdivision}
      beatsPerBar={block.beatsPerBar}
      soundType={data.metronomeSound}
      accentSound={data.metronomeAccentSound}
      enableSpaceShortcut={!playableBlockTrack}
      onBpmChange={handleBpmChange}
      onSubdivisionChange={(nextSub) => {
        setSubdivision(nextSub);
        rememberExerciseSubdivision(block.exerciseId, nextSub);
      }}
      onSoundChange={setMetronomeSound}
      onLogBpm={(loggedBpm, sub) => logBpm(block.exerciseId, loggedBpm, sub)}
      onPlayingChange={handlePlayingChange}
      onRegisterTransport={registerTransport}
      personalBestBpm={stats.bestBpm}
      graduationBpm={block.graduationBpm}
    />
  );

  const bpmTrendCard = <SessionBpmTrendCard stats={stats} targetBpm={block.graduationBpm} />;

  return (
    <>
      <SessionBlockTimer
        durationMin={block.durationMin}
        isLastStep={isLastStep}
        timerRunning={timerRunning}
        onToggleRunning={handleToggleTimerRunning}
        onComplete={onComplete}
      />

      {usesWidget ? (
        <>
          {referenceCard}
          <SessionWidgetHost
            block={block}
            workoutContext={workoutContext}
            onPlayingChange={handlePlayingChange}
            onRegisterTransport={registerTransport}
          />
        </>
      ) : playableBlockTrack ? (
        <div className={styles.tabSessionStack}>
          {referenceCard}
          <div className={styles.sessionToolsRow}>
            {metronomeDeck}
            {bpmTrendCard}
          </div>
        </div>
      ) : (
        <div className={styles.cockpitGrid}>
          <div className={styles.leftCol}>
            {metronomeDeck}
            {bpmTrendCard}
          </div>

          {referenceCard}
        </div>
      )}
    </>
  );
}

interface SessionStepStripProps {
  readonly blocks: readonly WorkoutBlock[];
  readonly activeIndex: number;
  readonly completedIds: ReadonlySet<string>;
  readonly onSelectStep: (index: number) => void;
  readonly stripRef?: Ref<HTMLElement>;
}

/** Step selector strip for multi-block workouts with non-color completed indicators. */
export function SessionStepStrip({
  blocks,
  activeIndex,
  completedIds,
  onSelectStep,
  stripRef,
}: SessionStepStripProps) {
  const { t } = useI18n();
  return (
    <nav ref={stripRef} className={styles.stepStrip} aria-label={t('session.workoutExercisesAria')}>
      {blocks.map((blk, idx) => {
        const isCurrent = idx === activeIndex;
        const isDone = completedIds.has(blk.id);
        return (
          <button
            key={blk.id}
            type="button"
            aria-current={isCurrent ? 'step' : undefined}
            className={`${styles.stepPill} ${isCurrent ? styles.stepCurrent : ''} ${isDone ? styles.stepDone : ''}`}
            onClick={(event) => {
              releasePointerFocus(event);
              onSelectStep(idx);
            }}
          >
            {isDone && (
              <span className={`material-symbols-outlined ${styles.stepDoneIcon}`} aria-hidden="true">
                check
              </span>
            )}
            <span className={`${styles.stepIndex} mono-tabular`}>{idx + 1}.</span>
            <span className={styles.stepTitle}>{blk.title}</span>
            {isDone && <span className="sr-only"> ({t('transcription.completed')})</span>}
          </button>
        );
      })}
    </nav>
  );
}

function SessionRunner({
  workout,
  initialStep,
}: {
  workout: Workout;
  initialStep: number;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data, recordSession, discardPracticeActivities } = usePractice();
  const { setGuard, guardAction } = useNavigationGuard();
  const wakeLock = useWakeLock({ defaultActive: true });
  const sessionStudies = useSessionStudies();

  const [stepIndex, setStepIndex] = useState(initialStep);
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set());
  const [practicedIds, setPracticedIds] = useState<Set<string>>(() => new Set());
  const [startedAtMs] = useState<number>(() => Date.now());
  const [finishedSummary, setFinishedSummary] = useState<{ elapsedMin: number; completedCount: number } | null>(null);
  const stepStripRef = useRef<HTMLElement | null>(null);
  const summaryHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const completedIdsRef = useRef<Set<string>>(completedIds);
  const practicedIdsRef = useRef<Set<string>>(practicedIds);
  const finishedSummaryRef = useRef(finishedSummary);
  const sessionSavedRef = useRef(false);
  const sessionDiscardedRef = useRef(false);

  useEffect(() => {
    completedIdsRef.current = completedIds;
  }, [completedIds]);

  useEffect(() => {
    practicedIdsRef.current = practicedIds;
  }, [practicedIds]);

  useEffect(() => {
    finishedSummaryRef.current = finishedSummary;
  }, [finishedSummary]);

  const { release: releaseWakeLock } = wakeLock;

  useEffect(() => {
    if (finishedSummary) {
      void releaseWakeLock();
      summaryHeadingRef.current?.focus();
    }
  }, [finishedSummary, releaseWakeLock]);

  const safeStepIndex = clampSessionStepIndex(stepIndex, workout.blocks.length);
  const activeBlock = workout.blocks[safeStepIndex]!;
  const activeBlockIdRef = useRef(activeBlock.id);
  useEffect(() => {
    activeBlockIdRef.current = activeBlock.id;
  }, [activeBlock.id]);

  const workoutInstrument: InstrumentFamily =
    workout.instrument ?? data.workspaceMode?.instrument ?? 'guitar';

  const markBlockPracticed = useCallback((blockId: string) => {
    setPracticedIds((prev) => {
      if (prev.has(blockId)) return prev;
      const next = new Set(prev);
      next.add(blockId);
      practicedIdsRef.current = next;
      return next;
    });
  }, []);

  // Track a monotonic fingerprint of matching workout activities since startedAtMs so
  // browsing other steps in SessionStepStrip never falsely marks unpracticed blocks.
  const sessionActivityFingerprint = useMemo(() => {
    const activities = data.practiceActivities ?? [];
    let count = 0;
    let totalSec = 0;
    let latestEndMs = 0;
    for (const entry of activities) {
      if (entry.workoutId !== workout.id) continue;
      const endMs = Date.parse(entry.endedAtIso);
      if (!Number.isFinite(endMs) || endMs < startedAtMs) continue;
      count += 1;
      totalSec += entry.durationSec;
      if (endMs > latestEndMs) latestEndMs = endMs;
    }
    return count > 0 ? `${count}:${totalSec}:${latestEndMs}` : '';
  }, [data.practiceActivities, startedAtMs, workout.id]);
  const lastActivityFingerprintRef = useRef('');

  useEffect(() => {
    if (
      sessionActivityFingerprint &&
      sessionActivityFingerprint !== lastActivityFingerprintRef.current
    ) {
      lastActivityFingerprintRef.current = sessionActivityFingerprint;
      markBlockPracticed(activeBlockIdRef.current);
    }
  }, [sessionActivityFingerprint, markBlockPracticed]);

  useEffect(() => {
    const strip = stepStripRef.current;
    const activePill = strip?.querySelector<HTMLElement>('[aria-current="step"]') ?? null;
    // Clear the trailing 1.25rem fade mask so the active step pill is never partially dimmed.
    scrollElementIntoHorizontalContainer(strip, activePill, 24);
  }, [safeStepIndex]);

  const workoutContext = useMemo<WorkoutContext>(
    () => ({ workoutId: workout.id, workoutName: workout.name }),
    [workout.id, workout.name],
  );

  const practiceAssessment = useMemo(
    () =>
      evaluateSessionPracticeState({
        workoutId: workout.id,
        startedAtMs,
        completedBlockIds: completedIds,
        activities: data.practiceActivities ?? [],
        bpmLogs: data.bpmLogs ?? [],
      }),
    [completedIds, data.bpmLogs, data.practiceActivities, startedAtMs, workout.id],
  );
  const latestAssessmentRef = useRef(practiceAssessment);
  useEffect(() => {
    latestAssessmentRef.current = practiceAssessment;
  }, [practiceAssessment]);

  const discardSessionProgress = useCallback(() => {
    sessionDiscardedRef.current = true;
    sessionSavedRef.current = true;
    const ids = latestAssessmentRef.current.sessionActivityIds;
    if (ids.length > 0) {
      discardPracticeActivities?.(ids);
    }
  }, [discardPracticeActivities]);

  const exitSession = useCallback(() => {
    if (shouldExitSessionViaHistory(window.history.state)) {
      navigate(-1);
    } else {
      navigate('/', { replace: true });
    }
  }, [navigate]);

  const savePartialSession = useCallback((): { saved: boolean; count: number } => {
    if (
      sessionSavedRef.current ||
      sessionDiscardedRef.current ||
      finishedSummaryRef.current !== null ||
      !latestAssessmentRef.current.hasMeaningfulPractice
    ) {
      return { saved: false, count: 0 };
    }
    const touched = new Set<string>([...completedIdsRef.current, ...practicedIdsRef.current]);
    if (touched.size === 0) {
      touched.add(activeBlockIdRef.current);
    }
    sessionSavedRef.current = true;
    const elapsedSec = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    recordSession({
      workoutId: workout.id,
      workoutName: workout.name,
      durationSec: elapsedSec,
      completedBlockIds: Array.from(touched),
      instrument: workout.instrument ?? data.workspaceMode?.instrument ?? 'guitar',
    });
    return { saved: true, count: touched.size };
  }, [
    data.workspaceMode?.instrument,
    recordSession,
    startedAtMs,
    workout.id,
    workout.instrument,
    workout.name,
  ]);

  const savePartialSessionRef = useRef(savePartialSession);
  const discardSessionProgressRef = useRef(discardSessionProgress);
  useEffect(() => {
    savePartialSessionRef.current = savePartialSession;
    discardSessionProgressRef.current = discardSessionProgress;
  }, [discardSessionProgress, savePartialSession]);

  // Auto-save meaningful partial session progress on tab close, refresh, or unmount.
  // Discard sub-threshold visits silently so brief checks/edits never pollute Statistics.
  useEffect(() => {
    // Reset refs on mount/remount so React StrictMode effect replay never leaves cleanup flags latched.
    sessionDiscardedRef.current = false;
    sessionSavedRef.current = false;
    const flushPartial = () => {
      if (
        sessionDiscardedRef.current ||
        sessionSavedRef.current ||
        finishedSummaryRef.current !== null
      ) {
        return;
      }
      if (!latestAssessmentRef.current.hasMeaningfulPractice) {
        discardSessionProgressRef.current();
        return;
      }
      savePartialSessionRef.current();
    };
    window.addEventListener('pagehide', flushPartial);
    return () => {
      window.removeEventListener('pagehide', flushPartial);
      flushPartial();
    };
  }, []);

  const touchedCount = useMemo(
    () => new Set([...completedIds, ...practicedIds]).size,
    [completedIds, practicedIds],
  );
  const displayBlockCount = Math.max(1, touchedCount);
  const hasInProgressSession =
    practiceAssessment.hasMeaningfulPractice && finishedSummary === null;
  useEffect(() => {
    if (!hasInProgressSession) {
      setGuard(null);
      return;
    }
    setGuard({
      isDirty: true,
      title: t('session.exitConfirmTitle'),
      message: `${displayBlockCount} / ${workout.blocks.length} ${t('common.exercises')} — ${workout.name}. ${t('session.exitConfirmBody')}`,
      keepLabel: t('common.cancel'),
      discardLabel: t('session.discardAndExit'),
      saveLabel: t('session.saveAndExit'),
      onSave: () => {
        const res = savePartialSession();
        setGuard(null);
        if (res.saved) {
          showAppToast({
            tone: 'success',
            message: t('session.progressSavedToast', {
              done: res.count,
              total: workout.blocks.length,
            }),
          });
        }
      },
      onDiscard: () => {
        discardSessionProgress();
        setGuard(null);
        showAppToast({
          tone: 'info',
          message: t('session.progressDiscardedToast'),
        });
      },
    });
    return () => setGuard(null);
  }, [
    discardSessionProgress,
    displayBlockCount,
    hasInProgressSession,
    savePartialSession,
    setGuard,
    t,
    workout.blocks.length,
    workout.name,
  ]);

  const handleCompleteAndNext = useCallback(() => {
    const nextDone = new Set(completedIds);
    nextDone.add(activeBlock.id);
    completedIdsRef.current = nextDone;
    setCompletedIds(nextDone);

    if (safeStepIndex < workout.blocks.length - 1) {
      setStepIndex(safeStepIndex + 1);
      return;
    }

    const allTouched = new Set<string>([...nextDone, ...practicedIdsRef.current]);
    const elapsedSec = Math.max(60, Math.round((Date.now() - startedAtMs) / 1000));
    if (!sessionSavedRef.current) {
      sessionSavedRef.current = true;
      recordSession({
        workoutId: workout.id,
        workoutName: workout.name,
        durationSec: elapsedSec,
        completedBlockIds: Array.from(allTouched),
        instrument: workout.instrument ?? data.workspaceMode?.instrument ?? 'guitar',
      });
    }
    setFinishedSummary({
      elapsedMin: Math.max(1, Math.round(elapsedSec / 60)),
      completedCount: allTouched.size,
    });
  }, [
    activeBlock.id,
    completedIds,
    data.workspaceMode?.instrument,
    recordSession,
    safeStepIndex,
    startedAtMs,
    workout.blocks.length,
    workout.id,
    workout.instrument,
    workout.name,
  ]);

  if (finishedSummary) {
    return (
      <Card className={styles.summaryCard}>
        <Badge tone="success">{t('session.complete')}</Badge>
        <h1 ref={summaryHeadingRef} tabIndex={-1} className={styles.summaryTitle}>{workout.name}</h1>
        <p className={styles.summarySub}>
          {finishedSummary.completedCount} / {workout.blocks.length} {t('common.exercises')} (~
          {finishedSummary.elapsedMin} {t('common.min')})
        </p>
        <div className={styles.summaryActions}>
          <Button variant="primary" size="md" icon="home" onClick={() => navigate('/')}>
            {t('session.backToToday')}
          </Button>
          <Button variant="secondary" size="md" icon="bar_chart" onClick={() => navigate('/statistics')}>
            {t('session.viewStats')}
          </Button>
        </div>
      </Card>
    );
  }

  const hasMultipleSteps = workout.blocks.length > 1;

  return (
    <SessionDiscardContext.Provider value={sessionDiscardedRef}>
      <div className={styles.page}>
      <header
        className={styles.topBar}
        data-has-steps={hasMultipleSteps ? 'true' : undefined}
        data-testid="session-header"
      >
        <div className={styles.topLeft}>
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_back"
            onClick={() => guardAction(exitSession)}
          >
            {t('session.exit')}
          </Button>
          <div className={hasMultipleSteps ? styles.headingWrapWithSteps : styles.headingWrap}>
            <div className={styles.workoutKicker}>{workout.name}</div>
            <h1 className={styles.blockHeading}>{activeBlock.title}</h1>
          </div>
        </div>

        <div className={styles.topRight}>
          <span className={styles.badgeDesktop}>
            <Badge tone="accent">{getWidgetBadgeLabel(resolveBlockWidget(activeBlock), activeBlock, t)}</Badge>
          </span>
          {hasMultipleSteps && (
            <span
              className={`${styles.stepCounterMobile} mono-tabular`}
              aria-label={t('session.stepOf', { current: safeStepIndex + 1, total: workout.blocks.length })}
            >
              {safeStepIndex + 1} / {workout.blocks.length}
            </span>
          )}
          {wakeLock.isSupported && (
            <Button
              variant={wakeLock.isActive ? 'primary' : 'secondary'}
              size="sm"
              icon={wakeLock.isActive ? 'visibility' : 'bedtime'}
              className={styles.wakeLockBtn}
              data-testid="session-wake-lock"
              onClick={wakeLock.toggle}
              aria-label={t('session.wakeLock')}
              aria-pressed={wakeLock.isActive}
              title={t('session.wakeLock')}
            >
              <span className={styles.wakeLabel}>{t('session.wakeLock')}</span>
            </Button>
          )}
        </div>

        {hasMultipleSteps && (
          <SessionStepStrip
            blocks={workout.blocks}
            activeIndex={safeStepIndex}
            completedIds={completedIds}
            onSelectStep={setStepIndex}
            stripRef={stepStripRef}
          />
        )}
      </header>

      <SessionStudies.Provider value={sessionStudies}>
        <ActiveBlockRunner
          key={`${safeStepIndex}:${activeBlock.id}`}
          block={activeBlock}
          workoutContext={workoutContext}
          workoutInstrument={workoutInstrument}
          isLastStep={safeStepIndex >= workout.blocks.length - 1}
          onActivityStarted={() => markBlockPracticed(activeBlock.id)}
          onComplete={handleCompleteAndNext}
        />
      </SessionStudies.Provider>
      </div>
    </SessionDiscardContext.Provider>
  );
}

function SessionSelection({
  workout,
  classicSongTitle,
  onSwitchToClassic,
  initialStep,
  keepWorkoutSnapshot,
}: {
  workout: Workout | null;
  classicSongTitle?: string | null;
  onSwitchToClassic: () => void;
  initialStep: number;
  keepWorkoutSnapshot: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const readyWorkout = workout && workout.blocks.length > 0 ? workout : null;
  const [snapshot, setSnapshot] = useState(() => keepWorkoutSnapshot ? readyWorkout : null);
  if (!snapshot && keepWorkoutSnapshot && readyWorkout) setSnapshot(readyWorkout);
  const runningWorkout = snapshot ?? readyWorkout;
  if (!runningWorkout) {
    if (classicSongTitle) {
      return (
        <Card>
          <h1>{t('session.classicSongTitle')}</h1>
          <p style={{ marginBlock: 'var(--space-3)', color: 'var(--text-secondary)' }}>
            {t('session.classicSongBody', { title: classicSongTitle })}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            <Button variant="primary" onClick={onSwitchToClassic}>
              {t('palette.switchClassic')}
            </Button>
            <Button variant="secondary" onClick={() => navigate('/')}>
              {t('session.backToToday')}
            </Button>
          </div>
        </Card>
      );
    }
    return (
      <Card>
        <h1>{t('session.notFound')}</h1>
        <p style={{ marginBlock: 'var(--space-3)', color: 'var(--text-secondary)' }}>
          {t('today.emptyTitle')}
        </p>
        <Button variant="primary" onClick={() => navigate('/')}>
          {t('session.backToToday')}
        </Button>
      </Card>
    );
  }

  return (
    <SessionRunner
      key={runningWorkout.id}
      workout={runningWorkout}
      initialStep={initialStep}
    />
  );
}

export default function SessionPage() {
  const { t } = useI18n();
  const { workoutId, songId, part } = useParams();
  const [searchParams] = useSearchParams();
  const { data, desktopReady, setPracticeProfile } = usePractice();
  const capabilities = getRuntimeCapabilities();
  const keepWorkoutSnapshot = capabilities.isDesktopApp && !capabilities.isMobileNativeApp && !songId;
  const classicSongTitle =
    songId && data.workspaceMode?.profile === 'advanced'
      ? (SONG_MAP.get(songId)?.title ?? null)
      : null;

  const workout: Workout | null = useMemo(() => {
    if (songId) {
      if (data.workspaceMode?.profile === 'advanced') return null;
      const song = SONG_MAP.get(songId);
      if (!song) return null;
      const songPart: 'rhythm' | 'solo' = part === 'solo' ? 'solo' : 'rhythm';
      const block = songToBlock(song, songPart, data.songProgress[song.id], 15);
      return {
        id: `song-${song.id}-${songPart}`,
        name: `${song.title} (${t(songPart === 'rhythm' ? 'session.partRhythm' : 'session.partSolo')})`,
        description: song.artist,
        blocks: [block],
        updatedAt: '',
      };
    }
    if (!workoutId || workoutId === 'daily') {
      return resolveActiveTodayWorkout(data);
    }
    return filterWorkoutsByInstrument(data.customWorkouts, data.workspaceMode?.instrument ?? 'guitar', data.workspaceMode?.profile)
      .find((w) => w.id === workoutId) ?? null;
  }, [workoutId, songId, part, data, t]);

  const initialStep = parseSessionStepParam(searchParams.get('step'));

  if (keepWorkoutSnapshot && !desktopReady) return null;

  return (
    <SessionSelection
      key={JSON.stringify([workoutId, songId, part, initialStep, data.workspaceMode])}
      workout={workout}
      classicSongTitle={classicSongTitle}
      onSwitchToClassic={() => setPracticeProfile('classic')}
      initialStep={initialStep}
      keepWorkoutSnapshot={keepWorkoutSnapshot || Boolean(workout?.blocks.some((b) => b.widget?.type === 'study'))}
    />
  );
}

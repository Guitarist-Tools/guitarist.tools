import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Subdivision, Workout, WorkoutBlock } from '../domain/types';
import { SONG_MAP } from '../data/songs';
import { getExerciseStats, songToBlock } from '../domain/progress';
import {
  getWidgetBadgeLabel,
  hasDedicatedSessionWidget,
  resolveBlockWidget,
} from '../domain/routineWidgets';
import { filterWorkoutsByInstrument, resolveActiveTodayWorkout } from '../domain/todayWorkout';
import { playTimerCompleteChime } from '../audio/chime';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { usePracticeActivityTracker, type WorkoutContext } from '../hooks/usePracticeActivityTracker';
import type { PracticeCategoryKey } from '../domain/practiceActivity';
import { useWakeLock } from '../state/useWakeLock';
import { Badge, Button, Card, ModalDialog, ProgressBar } from '../components/ui/Primitives';
import { BpmSparkline } from '../components/ui/BpmSparkline';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { SessionWidgetHost } from '../components/session/SessionWidgetHost';
import { TabPlayer } from '../components/tabs/TabPlayer';
import { parseAsciiTabToBars, type TabTrack } from '../domain/tabModel';
import { formatTuningSummary, normalizeGuitarTuning } from '../domain/tuning';
import styles from './SessionPage.module.css';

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

        <div className={styles.timerBtns}>
          <Button
            variant={timerRunning ? 'secondary' : 'primary'}
            size="md"
            icon={timerRunning ? 'pause' : 'timer'}
            onClick={() => onToggleRunning(!timerRunning)}
          >
            {timerRunning ? t('common.pause') : t('session.startTimer')}
          </Button>
          <Button variant="secondary" size="md" onClick={() => setSecondsLeft((s) => s + 60)}>
            +1m
          </Button>
          <Button
            variant="ghost"
            size="md"
            icon="replay"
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
            onClick={() => {
              onToggleRunning(false);
              onComplete();
            }}
          >
            {isLastStep ? t('session.finish') : t('session.doneAndNext')}
          </Button>
        </div>
      </div>
      <ProgressBar
        percent={timerPercent}
        tone={secondsLeft <= 0 ? 'success' : 'accent'}
        label="Exercise timer progress"
      />
    </Card>
  );
}

interface BlockRunnerProps {
  block: WorkoutBlock;
  workoutContext: WorkoutContext;
  isLastStep: boolean;
  onComplete: () => void;
}

function ActiveBlockRunner({ block, workoutContext, isLastStep, onComplete }: BlockRunnerProps) {
  const { t } = useI18n();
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
  const [timerRunning, setTimerRunning] = useState(true);
  const [isEditingTab, setIsEditingTab] = useState(false);
  const [tabDraft, setTabDraft] = useState(block.tab ?? '');

  const resolvedTuning = useMemo(() => normalizeGuitarTuning(block.tabTuning), [block.tabTuning]);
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

  const handleExportBlockPdf = useCallback(async () => {
    const { exportTabDocumentToPdf } = await import('../domain/pdf/exportTabPdf');
    await exportTabDocumentToPdf({
      title: block.title,
      subtitle: block.subtitle,
      tuning: formatTuningSummary(normalizeGuitarTuning(block.tabTuning ?? data.guitarTuning)),
      guitarTuning: normalizeGuitarTuning(block.tabTuning ?? data.guitarTuning),
      bpm,
      notes: block.cues,
      tracks: [{ name: block.title, bpm, bars: [], rawAscii: block.tab }],
    });
  }, [block.cues, block.subtitle, block.tab, block.tabTuning, block.title, bpm, data.guitarTuning]);

  const handleSavePersonalTab = () => {
    if (block.songId && block.songPart) {
      updateSongProgress(
        block.songId,
        block.songPart === 'rhythm' ? { rhythmTab: tabDraft } : { soloTab: tabDraft },
      );
    }
    setIsEditingTab(false);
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

  return (
    <>
      <SessionBlockTimer
        durationMin={block.durationMin}
        isLastStep={isLastStep}
        timerRunning={timerRunning}
        onToggleRunning={setTimerRunning}
        onComplete={onComplete}
      />

      {usesWidget ? (
        <>
          {block.cues.length > 0 && (
            <Card className={styles.refCard}>
              <h2 className={styles.refTitle}>{t('session.cuesTitle')}</h2>
              <ul className={styles.cueList}>
                {block.cues.map((cue, idx) => <li className={styles.cueItem} key={idx}>{cue}</li>)}
              </ul>
            </Card>
          )}
          <SessionWidgetHost block={block} workoutContext={workoutContext} />
        </>
      ) : (
        <div className={styles.cockpitGrid}>
        <div className={styles.leftCol}>
          <MetronomeDeck
            key={block.id}
            bpm={bpm}
            subdivision={subdivision}
            beatsPerBar={block.beatsPerBar}
            soundType={data.metronomeSound}
            enableSpaceShortcut={!playableBlockTrack}
            onBpmChange={handleBpmChange}
            onSubdivisionChange={(nextSub) => {
              setSubdivision(nextSub);
              rememberExerciseSubdivision(block.exerciseId, nextSub);
            }}
            onSoundChange={setMetronomeSound}
            onLogBpm={(loggedBpm, sub) => logBpm(block.exerciseId, loggedBpm, sub)}
            personalBestBpm={stats.bestBpm}
            graduationBpm={block.graduationBpm}
          />

          {stats.history.length >= 2 && (
            <Card className={styles.trendCard}>
              <div>
                <div className={styles.trendLabel}>
                  BPM Progression ({stats.logCount} {stats.logCount === 1 ? 'log' : 'logs'})
                </div>
                <div className={`${styles.trendSub} mono-tabular`}>
                  Best: {stats.bestBpm} BPM · Latest: {stats.latestBpm} BPM
                </div>
              </div>
              <BpmSparkline entries={stats.history} targetBpm={block.graduationBpm} />
            </Card>
          )}
        </div>

        <Card className={styles.refCard}>
          <div className={styles.refHead}>
            <div>
              <h2 className={styles.refTitle}>{t('session.cuesTitle')}</h2>
              {block.subtitle && <p className={styles.refSub}>{block.subtitle}</p>}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
              {!playableBlockTrack && block.tab && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="picture_as_pdf"
                  onClick={() => void handleExportBlockPdf()}
                >
                  {t('ui.exportPdf')}
                </Button>
              )}
              {block.songId && (
                <Button variant="secondary" size="sm" icon="edit_note" onClick={() => setIsEditingTab((v) => !v)}>
                  {isEditingTab ? t('common.cancel') : t(block.tab ? 'ui.editTab' : 'ui.pasteTab')}
                </Button>
              )}
            </div>
          </div>

          <ul className={styles.cueList}>
            {block.cues.map((cue, idx) => (
              <li key={idx} className={styles.cueItem}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  check_small
                </span>
                <span>{cue}</span>
              </li>
            ))}
          </ul>

          {isEditingTab ? (
            <div className={styles.tabEditor}>
              <textarea
                rows={9}
                className={styles.tabTextarea}
                aria-label={t('ui.personalTab')}
                value={tabDraft}
                onChange={(e) => setTabDraft(e.target.value)}
                placeholder={t('ui.pasteOffline')}
              />
              <div className={styles.tabEditorActions}>
                <Button variant="primary" size="sm" icon="save" onClick={handleSavePersonalTab}>
                  {t('common.save')}
                </Button>
              </div>
            </div>
          ) : playableBlockTrack ? (
            <TabPlayer
              key={playableBlockTrack.id}
              track={playableBlockTrack}
              songTitle={block.title}
              songSubtitle={block.subtitle}
              notes={block.cues}
              disableActivityTracking
              capo={block.tabCapo}
              practiceSpeed={block.tabSourceBpm ? {
                ratio: bpm / block.tabSourceBpm,
                onChange: (ratio) => handleBpmChange(ratio * playableBlockTrack.bpm),
              } : undefined}
              onUpdateTrack={() => {
                // Read-only inside active session runner; edit via Routine Builder or Tab Builder
              }}
            />
          ) : block.tab ? (
            <pre className={`${styles.tabBlock} mono-tabular`} tabIndex={0}>
              {block.tab}
            </pre>
          ) : block.songId ? (
            <div className={styles.emptyTabHint}>
              {t('ui.emptyTab')}
            </div>
          ) : null}

          {block.links && block.links.length > 0 && (
            <div className={styles.linksRow}>
              {block.links.map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.extLink}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    open_in_new
                  </span>
                  {link.label}
                </a>
              ))}
            </div>
          )}
        </Card>
        </div>
      )}
    </>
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
  const { data, recordSession } = usePractice();
  const wakeLock = useWakeLock();

  const [stepIndex, setStepIndex] = useState(initialStep);
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set());
  const [startedAtMs] = useState<number>(() => Date.now());
  const [finishedSummary, setFinishedSummary] = useState<{ elapsedMin: number; completedCount: number } | null>(null);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const stepStripRef = useRef<HTMLElement | null>(null);

  const safeStepIndex = Math.max(0, Math.min(workout.blocks.length - 1, stepIndex));
  const activeBlock = workout.blocks[safeStepIndex]!;

  useEffect(() => {
    const activePill = stepStripRef.current?.querySelector<HTMLElement>('[aria-current="step"]');
    activePill?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [safeStepIndex]);

  const workoutContext = useMemo<WorkoutContext>(
    () => ({ workoutId: workout.id, workoutName: workout.name }),
    [workout.id, workout.name],
  );

  const exitSession = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  const handleCompleteAndNext = useCallback(() => {
    const nextDone = new Set(completedIds);
    nextDone.add(activeBlock.id);
    setCompletedIds(nextDone);

    if (safeStepIndex < workout.blocks.length - 1) {
      setStepIndex(safeStepIndex + 1);
      return;
    }

    const elapsedSec = Math.max(60, Math.round((Date.now() - startedAtMs) / 1000));
    recordSession({
      workoutId: workout.id,
      workoutName: workout.name,
      durationSec: elapsedSec,
      completedBlockIds: Array.from(nextDone),
      instrument: workout.instrument ?? data.workspaceMode?.instrument ?? 'guitar',
    });
    setFinishedSummary({
      elapsedMin: Math.max(1, Math.round(elapsedSec / 60)),
      completedCount: nextDone.size,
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
        <h1 className={styles.summaryTitle}>{workout.name}</h1>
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
            onClick={() => {
              if (completedIds.size > 0) {
                setConfirmExitOpen(true);
              } else {
                exitSession();
              }
            }}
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
          {wakeLock.isSupported && (
            <Button
              variant={wakeLock.isActive ? 'primary' : 'secondary'}
              size="sm"
              icon={wakeLock.isActive ? 'visibility' : 'bedtime'}
              className={styles.wakeLockBtn}
              data-testid="session-wake-lock"
              onClick={wakeLock.toggle}
              aria-label={wakeLock.isActive ? t('session.screenAwake') : t('session.wakeLock')}
              title={t('session.wakeLock')}
            >
              <span className={styles.wakeLabel}>
                {wakeLock.isActive ? t('session.screenAwake') : t('session.wakeLock')}
              </span>
            </Button>
          )}
        </div>

        {hasMultipleSteps && (
          <nav ref={stepStripRef} className={styles.stepStrip} aria-label="Workout exercises">
            {workout.blocks.map((blk, idx) => {
              const isCurrent = idx === safeStepIndex;
              const isDone = completedIds.has(blk.id);
              return (
                <button
                  key={blk.id}
                  type="button"
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`${styles.stepPill} ${isCurrent ? styles.stepCurrent : ''} ${isDone ? styles.stepDone : ''}`}
                  onClick={() => setStepIndex(idx)}
                >
                  <span className={`${styles.stepIndex} mono-tabular`}>{idx + 1}.</span>
                  <span className={styles.stepTitle}>{blk.title}</span>
                </button>
              );
            })}
          </nav>
        )}
      </header>

      <ActiveBlockRunner
        key={`${safeStepIndex}:${activeBlock.id}`}
        block={activeBlock}
        workoutContext={workoutContext}
        isLastStep={safeStepIndex >= workout.blocks.length - 1}
        onComplete={handleCompleteAndNext}
      />

      <ModalDialog
        open={confirmExitOpen}
        title={t('session.exit')}
        onClose={() => setConfirmExitOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmExitOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmExitOpen(false);
                exitSession();
              }}
            >
              {t('session.exit')}
            </Button>
          </>
        }
      >
        <p className={styles.refSub}>
          {completedIds.size} / {workout.blocks.length} {t('common.exercises')} — {workout.name}
        </p>
      </ModalDialog>
    </div>
  );
}

function SessionSelection({
  workout,
  initialStep,
  keepWorkoutSnapshot,
}: {
  workout: Workout | null;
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
  const { workoutId, songId, part } = useParams();
  const [searchParams] = useSearchParams();
  const { data, desktopReady } = usePractice();
  const capabilities = getRuntimeCapabilities();
  const keepWorkoutSnapshot = capabilities.isDesktopApp && !capabilities.isMobileNativeApp && !songId;

  const workout: Workout | null = useMemo(() => {
    if (songId) {
      if (data.workspaceMode?.profile === 'advanced') return null;
      const song = SONG_MAP.get(songId);
      if (!song) return null;
      const songPart: 'rhythm' | 'solo' = part === 'solo' ? 'solo' : 'rhythm';
      const block = songToBlock(song, songPart, data.songProgress[song.id], 15);
      return {
        id: `song-${song.id}-${songPart}`,
        name: `${song.title} (${songPart === 'rhythm' ? 'Rhythm' : 'Solo'})`,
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
  }, [workoutId, songId, part, data]);

  const initialStep = Math.max(0, Number(searchParams.get('step') ?? 0) || 0);

  if (keepWorkoutSnapshot && !desktopReady) return null;

  return (
    <SessionSelection
      key={JSON.stringify([workoutId, songId, part, initialStep, data.workspaceMode])}
      workout={workout}
      initialStep={initialStep}
      keepWorkoutSnapshot={keepWorkoutSnapshot || Boolean(workout?.blocks.some((b) => b.widget?.type === 'study'))}
    />
  );
}

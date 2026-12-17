import { TrainerMetronome } from '../metronome/TrainerMetronome';
import type { MetronomeMaterial } from '../../domain/studies';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { isPlaybackSpace, releasePointerFocus } from '../../utils/keyboardShortcuts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsPhone } from '../../hooks/useIsPhone';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { formatSixteenthSlotLabel } from '../../domain/practiceActivity';
import { RhythmTelemetryAccumulator } from '../../domain/telemetryAccumulators';
import { getSharedAudioContext } from '../../audio/audioContext';
import type { TrainerPulsePosition } from '../../audio/trainerPulse';
import {
  scheduleCallResponseCycle,
  triggerCallGuitarChug,
  type ScheduledCallResponseTimings,
} from '../../audio/callResponseSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  CALL_RESPONSE_PASS_PCT,
  CALL_RESPONSE_PATTERNS,
  formatSixteenthSyllable,
  gradeCallResponseAttempt,
  pickNextCallResponsePattern,
  type CallResponseBars,
  type CallResponseDifficulty,
  type CallResponsePattern,
  type CallResponsePhase,
  type CallResponseRoundResult,
  type SlotGradeResult,
} from '../../domain/callResponseRhythm';
import {
  advanceSpeedRampOnPass,
  createInitialSpeedRampState,
  GALLOP_BPM_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LiveSignalMeter } from '../exercises/LivePitchReadout';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import styles from './CallResponseDrill.module.css';

interface SessionStats {
  readonly rounds: number;
  readonly passed: number;
  readonly streak: number;
  readonly bestStreak: number;
  readonly accuracies: readonly number[];
  readonly offsets: readonly number[];
}

const EMPTY_STATS: SessionStats = {
  rounds: 0,
  passed: 0,
  streak: 0,
  bestStreak: 0,
  accuracies: [],
  offsets: [],
};

/**
 * Call-and-Response Rhythm Trainer:
 * The studio plays a 1-bar or 2-bar rhythmic guitar motif (Count-In -> Call),
 * then listens via low-latency pick-onset detection (or Spacebar tap) during the Response window,
 * grading each hit's millisecond accuracy and tracking session timing tendencies.
 */
export function CallResponseDrill({ workoutContext }: { workoutContext?: WorkoutContext } = {}) {
  useScreenShortcuts('callResponse');
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const { data, updateExercisePrefs } = usePractice();
  const mode = useWorkspaceMode();
  const activeInstrument = mode.instrument.id;
  const { inputShortLabel } = getRuntimeCapabilities();
  const saved = data.exercisePrefs.callResponse;

  const difficulty = saved.difficulty;
  const bars = saved.bars;
  const bpm = saved.bpm;
  const clickEnabled = saved.clickEnabled;
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const [pulse, setPulse] = useState<TrainerPulsePosition>();
  const earMode = saved.earMode;
  const autoLoop = saved.autoLoop;
  const speedRampConfig = saved.speedRamp;
  const [listenEnabled, setListenEnabled] = useState<boolean>(false);

  const [rawPattern, setPattern] = useState<CallResponsePattern>(() =>
    pickNextCallResponsePattern(saved.difficulty, saved.bars),
  );
  const pattern = useMemo(() => {
    if (rawPattern.difficulty === difficulty && rawPattern.bars === bars) {
      return rawPattern;
    }
    return (
      CALL_RESPONSE_PATTERNS.find((p) => p.difficulty === difficulty && p.bars === bars) ??
      rawPattern
    );
  }, [rawPattern, difficulty, bars]);
  const [phase, setPhase] = useState<CallResponsePhase>('idle');
  const [activeSlot, setActiveSlot] = useState<number>(-1);
  const [countInBeat, setCountInBeat] = useState<number>(0);
  const lastBeatRef = useRef<number>(0);
  const lastSlotRef = useRef<number>(-1);

  const updateCountInBeat = useCallback((nextBeat: number) => {
    if (lastBeatRef.current === nextBeat) return;
    lastBeatRef.current = nextBeat;
    setCountInBeat(nextBeat);
  }, []);

  const updateActiveSlot = useCallback((nextSlot: number) => {
    if (lastSlotRef.current === nextSlot) return;
    lastSlotRef.current = nextSlot;
    setActiveSlot(nextSlot);
  }, []);
  const [liveOnsetSlots, setLiveOnsetSlots] = useState<readonly number[]>([]);
  const [roundResult, setRoundResult] = useState<CallResponseRoundResult | null>(null);
  const [stats, setStats] = useState<SessionStats>(EMPTY_STATS);
  const [announcement, setAnnouncement] = useState<string>('');

  const [speedRampState, setSpeedRampState] = useState<SpeedRampState>(() =>
    createInitialSpeedRampState(saved.speedRamp, GALLOP_BPM_RAMP_BOUNDS),
  );

  const speedRampConfigRef = useRef(speedRampConfig);
  const speedRampStateRef = useRef(speedRampState);
  useEffect(() => {
    speedRampConfigRef.current = speedRampConfig;
  }, [speedRampConfig]);
  const phaseRef = useRef<CallResponsePhase>('idle');
  const timingsRef = useRef<ScheduledCallResponseTimings | null>(null);
  useEffect(() => { timingsRef.current?.setClick(clickEnabled); }, [clickEnabled]);
  const responseOnsetsRef = useRef<number[]>([]);
  const lastOnsetAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const nextRoundTimerRef = useRef<number | null>(null);
  const runIdRef = useRef<number>(0);
  const isRunningRef = useRef<boolean>(false);
  const telemetryRef = useRef<RhythmTelemetryAccumulator>(new RhythmTelemetryAccumulator());
  const startRoundRef = useRef<(targetPattern: CallResponsePattern, targetBpm: number, includeCountIn: boolean) => void>(() => {});

  const stopSession = useCallback(() => {
    runIdRef.current += 1;
    isRunningRef.current = false;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (nextRoundTimerRef.current !== null) {
      window.clearTimeout(nextRoundTimerRef.current);
      nextRoundTimerRef.current = null;
    }
    timingsRef.current?.cancel();
    timingsRef.current = null;
    setPulse(undefined);
    responseOnsetsRef.current = [];
    phaseRef.current = 'idle';
    setPhase('idle');
    updateActiveSlot(-1);
    updateCountInBeat(0);
  }, [updateActiveSlot, updateCountInBeat]);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  const updateBpm = useCallback(
    (next: number) => {
      const clamped = Math.max(40, Math.min(240, Math.round(next)));
      updateExercisePrefs('callResponse', { bpm: clamped });
      setSpeedRampState((prev) => {
        const nextState = {
          ...prev,
          currentValue: clamped,
          reachedTarget: clamped >= speedRampConfigRef.current.targetValue,
        };
        speedRampStateRef.current = nextState;
        return nextState;
      });
    },
    [updateExercisePrefs],
  );

  const handleChangeSpeedRamp = useCallback(
    (next: SpeedRampConfig) => {
      const wasEnabled = speedRampConfigRef.current.enabled;
      const startChanged = next.startValue !== speedRampConfigRef.current.startValue;
      speedRampConfigRef.current = next;
      updateExercisePrefs('callResponse', { speedRamp: next });
      if (next.enabled && (!wasEnabled || startChanged)) {
        const fresh = createInitialSpeedRampState(next, GALLOP_BPM_RAMP_BOUNDS);
        setSpeedRampState(fresh);
        speedRampStateRef.current = fresh;
        updateBpm(next.startValue);
      }
    },
    [updateBpm, updateExercisePrefs],
  );

  const handleResetSpeedRamp = useCallback(() => {
    const fresh = createInitialSpeedRampState(speedRampConfigRef.current, GALLOP_BPM_RAMP_BOUNDS);
    setSpeedRampState(fresh);
    speedRampStateRef.current = fresh;
    updateBpm(fresh.currentValue);
  }, [updateBpm]);

  const registerHitOnset = useCallback((atPerfMs: number) => {
    const timings = timingsRef.current;
    if (!timings) return;
    const sixteenthMs = timings.sixteenthSec * 1000;
    const minGapMs = Math.max(45, sixteenthMs * 0.42);
    if (atPerfMs - lastOnsetAtRef.current < minGapMs) return;

    const leadAllowanceMs = Math.min(115, sixteenthMs * 0.8);
    const totalSlots = pattern.bars * 16;
    const responseEndPerfMs = timings.responseStartPerfMs + totalSlots * sixteenthMs + leadAllowanceMs;

    if (atPerfMs < timings.responseStartPerfMs - leadAllowanceMs || atPerfMs > responseEndPerfMs) {
      return;
    }

    lastOnsetAtRef.current = atPerfMs;
    responseOnsetsRef.current.push(atPerfMs);

    const approxSlot = Math.round((atPerfMs - timings.responseStartPerfMs) / sixteenthMs);
    if (approxSlot >= 0 && approxSlot < totalSlots) {
      setLiveOnsetSlots((prev) => (prev.includes(approxSlot) ? prev : [...prev, approxSlot]));
    }
  }, [pattern.bars]);

  const pitch = useLivePitch(listenEnabled, {
    subscribeOnly: true,
    onPickOnset: (compensatedAtMs) => {
      if (phaseRef.current === 'response' || phaseRef.current === 'call') {
        registerHitOnset(compensatedAtMs);
      }
    },
  });

  // Spacebar tap fallback during active Response phase
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isPlaybackSpace(e)) return;
      if (phaseRef.current === 'response' || phaseRef.current === 'call') {
        e.preventDefault();
        if (!e.repeat) registerHitOnset(performance.now());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [registerHitOnset]);

  const startRound = useCallback(
    (targetPattern: CallResponsePattern, targetBpm: number, includeCountIn: boolean) => {
      const ctx = getSharedAudioContext();
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      runIdRef.current += 1;
      const myRunId = runIdRef.current;
      isRunningRef.current = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (nextRoundTimerRef.current !== null) {
        window.clearTimeout(nextRoundTimerRef.current);
        nextRoundTimerRef.current = null;
      }

      responseOnsetsRef.current = [];
      lastOnsetAtRef.current = 0;
      setLiveOnsetSlots([]);
      setRoundResult(null);

      timingsRef.current?.cancel();
      const timings = scheduleCallResponseCycle({
        ctx,
        bpm: targetBpm,
        bars: targetPattern.bars,
        slots: targetPattern.slots,
        accentSlots: targetPattern.accentSlots,
        includeCountIn,
        clickEnabled,
        clickPattern, clickSound: clickPattern?.sound ?? data.metronomeSound,
        instrument: activeInstrument,
      });
      timingsRef.current = timings;

      const totalSlots = targetPattern.bars * 16;
      const beatSec = timings.sixteenthSec * 4;
      const tailGraceSec = Math.min(0.14, timings.sixteenthSec * 0.9);
      let nextPulse = 0;

      const tick = () => {
        if (runIdRef.current !== myRunId || !isRunningRef.current) return;
        const now = ctx.currentTime;
        // Draw scheduled subdivisions on the existing RAF, independent of sixteenth-note grading.
        if (nextPulse < timings.pulses.length && timings.pulses[nextPulse]!.time <= now) {
          while (nextPulse < timings.pulses.length && timings.pulses[nextPulse]!.time <= now) nextPulse++;
          setPulse(timings.pulses[nextPulse - 1]);
        }

        if (now < timings.callStartAudio) {
          if (phaseRef.current !== 'count-in') {
            phaseRef.current = 'count-in';
            setPhase('count-in');
          }
          const beatIdx = Math.max(1, Math.min(4, Math.floor((now - timings.countInStartAudio) / beatSec) + 1));
          updateCountInBeat(beatIdx);
          updateActiveSlot(-1);
        } else if (now < timings.responseStartAudio) {
          if (phaseRef.current !== 'call') {
            phaseRef.current = 'call';
            setPhase('call');
            updateCountInBeat(0);
          }
          const slot = Math.min(
            totalSlots - 1,
            Math.max(0, Math.floor((now - timings.callStartAudio) / timings.sixteenthSec)),
          );
          updateActiveSlot(slot);
        } else if (now < timings.responseEndAudio + tailGraceSec) {
          if (phaseRef.current !== 'response') {
            phaseRef.current = 'response';
            setPhase('response');
          }
          const slot = Math.min(
            totalSlots - 1,
            Math.max(0, Math.floor((now - timings.responseStartAudio) / timings.sixteenthSec)),
          );
          updateActiveSlot(slot);
        } else {
          // Response finished — grade the round!
          phaseRef.current = 'review';
          setPhase('review');
          setPulse(undefined);
          updateActiveSlot(-1);

          const result = gradeCallResponseAttempt({
            pattern: targetPattern,
            responseStartPerfMs: timings.responseStartPerfMs,
            bpm: targetBpm,
            detectedOnsetsMs: responseOnsetsRef.current,
          });
          setRoundResult(result);

          telemetryRef.current.noteBpm(targetBpm);
          for (const slotRes of result.slotResults) {
            const mappedGrade =
              slotRes.grade === 'perfect'
                ? 'tight'
                : slotRes.grade === 'good'
                  ? 'close'
                  : 'off';
            telemetryRef.current.recordHit({
              grade: mappedGrade,
              deltaMs: slotRes.deltaMs,
              slotLabel:
                mappedGrade === 'off' ? `Beat ${formatSixteenthSlotLabel(slotRes.slot)}` : undefined,
            });
          }

          setStats((prev) => {
            const nextStreak = result.passed ? prev.streak + 1 : 0;
            return {
              rounds: prev.rounds + 1,
              passed: prev.passed + (result.passed ? 1 : 0),
              streak: nextStreak,
              bestStreak: Math.max(prev.bestStreak, nextStreak),
              accuracies: [...prev.accuracies.slice(-29), result.accuracyPct],
              offsets:
                result.avgOffsetMs !== null
                  ? [...prev.offsets.slice(-29), result.avgOffsetMs]
                  : prev.offsets,
            };
          });

          let nextBpmForLoop = targetBpm;
          if (speedRampConfigRef.current.enabled) {
            const rampRes = advanceSpeedRampOnPass(
              speedRampConfigRef.current,
              speedRampStateRef.current,
              GALLOP_BPM_RAMP_BOUNDS,
              result.accuracyPct,
            );
            speedRampStateRef.current = rampRes.state;
            setSpeedRampState(rampRes.state);
            if (rampRes.stepped) {
              nextBpmForLoop = rampRes.nextValue;
              updateBpm(rampRes.nextValue);
            }
          }

          setAnnouncement(
            result.passed
              ? t('callResp.greatGrooveAnnouncement', {
                  pct: result.accuracyPct,
                  name: targetPattern.name,
                })
              : t('callResp.tryAgainAnnouncement', { pct: result.accuracyPct }),
          );

          if (autoLoop && isRunningRef.current) {
            nextRoundTimerRef.current = window.setTimeout(() => {
              if (runIdRef.current !== myRunId || !isRunningRef.current) return;
              const nextPat = result.passed
                ? pickNextCallResponsePattern(difficulty, bars, targetPattern.id)
                : targetPattern;
              setPattern(nextPat);
              startRoundRef.current(nextPat, nextBpmForLoop, false);
            }, 1500);
          } else {
            isRunningRef.current = false;
          }
          return;
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [activeInstrument, autoLoop, bars, clickEnabled, clickPattern, data.metronomeSound, difficulty, t, updateActiveSlot, updateBpm, updateCountInBeat],
  );

  useEffect(() => {
    startRoundRef.current = startRound;
  }, [startRound]);

  const handleToggleStart = () => {
    primeLivePitchAudioContext();
    if (phase !== 'idle') {
      stopSession();
      return;
    }
    if (!listenEnabled) {
      setListenEnabled(true);
    }
    startRound(pattern, bpm, true);
  };

  const handlePreviewCallOnly = () => {
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const sixteenthSec = (60 / bpm) / 4;
    const startAt = ctx.currentTime + 0.06;
    const accentSet = new Set(pattern.accentSlots);
    for (const slot of pattern.slots) {
      triggerCallGuitarChug(
        ctx,
        ctx.destination,
        startAt + slot * sixteenthSec,
        accentSet.has(slot),
        activeInstrument,
      );
    }
  };

  const handleDifficultyChange = (nextDiff: CallResponseDifficulty) => {
    stopSession();
    updateExercisePrefs('callResponse', { difficulty: nextDiff });
    const nextPat = pickNextCallResponsePattern(nextDiff, bars, pattern.id);
    setPattern(nextPat);
    setRoundResult(null);
  };

  const handleBarsChange = (nextBars: CallResponseBars) => {
    stopSession();
    updateExercisePrefs('callResponse', { bars: nextBars });
    const nextPat = pickNextCallResponsePattern(difficulty, nextBars, pattern.id);
    setPattern(nextPat);
    setRoundResult(null);
  };

  const handleNextPattern = () => {
    const wasRunning = phase !== 'idle';
    stopSession();
    const nextPat = pickNextCallResponsePattern(difficulty, bars, pattern.id);
    setPattern(nextPat);
    setRoundResult(null);
    if (wasRunning) {
      startRound(nextPat, bpm, true);
    }
  };

  const slotGradeMap = useMemo(() => {
    const map = new Map<number, SlotGradeResult>();
    if (roundResult) {
      for (const item of roundResult.slotResults) {
        map.set(item.slot, item);
      }
    }
    return map;
  }, [roundResult]);

  const targetSlotSet = useMemo(() => new Set(pattern.slots), [pattern.slots]);
  const accentSlotSet = useMemo(() => new Set(pattern.accentSlots), [pattern.accentSlots]);

  const isConnected = listenEnabled && pitch.isListening;
  const hideTargetsNow = earMode && phase !== 'review' && phase !== 'idle';

  const avgAccuracy =
    stats.accuracies.length > 0
      ? Math.round(stats.accuracies.reduce((s, a) => s + a, 0) / stats.accuracies.length)
      : null;
  const avgOffset =
    stats.offsets.length > 0
      ? stats.offsets.reduce((s, o) => s + o, 0) / stats.offsets.length
      : null;
  const tendencyLabel =
    avgOffset === null
      ? '—'
      : Math.abs(avgOffset) <= 8
        ? t('callResp.lockedIn')
        : avgOffset < 0
          ? `${avgOffset.toFixed(0)}ms`
          : `+${avgOffset.toFixed(0)}ms`;

  const barIndices = bars === 2 ? [0, 1] : [0];

  const callResponseSpec = useMemo(
    () => ({
      ...workoutContext,
      source: 'exercise' as const,
      category: 'rhythm' as const,
      itemId: `exercise:call-response:${difficulty}`,
      title: 'Call & Response Rhythm',
      subtitle: `${difficulty[0]!.toUpperCase()}${difficulty.slice(1)} · ${bars}-Bar`,
      exerciseType: 'call-response',
      route: '/exercises?tab=call-response',
    }),
    [workoutContext, difficulty, bars],
  );

  usePracticeActivityTracker({
    isActive: phase !== 'idle',
    spec: callResponseSpec,
    sessionKey: `${callResponseSpec.itemId}:${bars}`,
    onSessionReset: () => {
      telemetryRef.current.reset(0);
      setStats(EMPTY_STATS);
    },
    getMetrics: () => {
      const hitMetrics = telemetryRef.current.toMetrics(bpm);
      return {
        ...hitMetrics,
        accuracyPct: avgAccuracy ?? hitMetrics.accuracyPct,
        completedCycles: stats.rounds > 0 ? stats.rounds : undefined,
        bestStreak: stats.bestStreak > 0 ? stats.bestStreak : hitMetrics.bestStreak,
        avgTimingOffsetMs: hitMetrics.avgTimingOffsetMs ?? avgOffset ?? undefined,
        usedGuitarInput: isConnected,
        usedSpeedRamp: speedRampConfig.enabled,
        detail: `${difficulty} · ${bars} bar${bars === 2 ? 's' : ''}${earMode ? ' · Ear Mode' : ''}`,
      };
    },
  });

  return (
    <div className={styles.drill}>
      <Card className={styles.toolbarCard}>
        <div className={styles.topRow}>
          <div className={styles.leftControls}>
            <SegmentedControl<CallResponseDifficulty>
              ariaLabel={t('callResp.difficulty')}
              value={difficulty}
              onChange={handleDifficultyChange}
              options={[
                { value: 'beginner', label: t('callResp.beginner') },
                { value: 'intermediate', label: t('callResp.intermediate') },
                { value: 'advanced', label: t('callResp.advanced') },
              ]}
            />

            <SegmentedControl<'1' | '2'>
              ariaLabel={t('callResp.barLength')}
              value={bars === 2 ? '2' : '1'}
              onChange={(v) => handleBarsChange(v === '2' ? 2 : 1)}
              options={[
                { value: '1', label: t('callResp.oneBar') },
                { value: '2', label: t('callResp.twoBars') },
              ]}
            />
          </div>

          <div className={styles.actionGroup}>
            <Button
              variant={phase !== 'idle' ? 'danger' : 'primary'}
              size="sm"
              icon={phase !== 'idle' ? 'stop' : 'play_arrow'}
              className={styles.startBtn}
              onClick={event => {
                if (phase === 'idle') releasePointerFocus(event);
                handleToggleStart();
              }}
            >
              {phase !== 'idle' ? t('common.stop') : t('callResp.start')}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="volume_up"
              title={t('callResp.hearCall')}
              onClick={handlePreviewCallOnly}
            >
              {t('callResp.hearCall')}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="skip_next"
              onClick={handleNextPattern}
            >
              {t('callResp.nextMotif')}
            </Button>
          </div>
        </div>

        <MobileDisclosure
          label={t('callResp.options')}
          summaryHint={`♩ = ${t('drill.bpmUnit', { bpm })} · ${t(bars === 2 ? 'callResp.twoBars' : 'callResp.oneBar')}`}
          icon="tune"
        >
          <div className={styles.subRow}>
            <div className={styles.bpmCluster}>
            <span className={styles.fieldLabel}>{t('common.tempo')}</span>
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={t('rhythm.slower', { bpm: 5 })}
              onClick={() => updateBpm(bpm - 5)}
            >
              −5
            </button>
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={t('rhythm.slower', { bpm: 1 })}
              onClick={() => updateBpm(bpm - 1)}
            >
              −1
            </button>
            <span className={`${styles.bpmReadout} mono-tabular`}><span aria-hidden="true">♩ = </span>{t('drill.bpmUnit', { bpm })}</span>
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={t('rhythm.faster', { bpm: 1 })}
              onClick={() => updateBpm(bpm + 1)}
            >
              +1
            </button>
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={t('rhythm.faster', { bpm: 5 })}
              onClick={() => updateBpm(bpm + 5)}
            >
              +5
            </button>

            <SpeedRampControl
              config={speedRampConfig}
              state={speedRampState}
              bounds={GALLOP_BPM_RAMP_BOUNDS}
              passNoun="bars"
              supportsAccuracyGate
              onChangeConfig={handleChangeSpeedRamp}
              onResetRamp={handleResetSpeedRamp}
            />
          </div>

          <div className={styles.toggleCluster}>
            <button
              type="button"
              className={`${styles.chipBtn} ${clickEnabled ? styles.chipBtnActive : ''}`}
              aria-pressed={clickEnabled}
              onClick={() => updateExercisePrefs('callResponse', { clickEnabled: !clickEnabled })}
            >
              {t('callResp.clickPulse')}
            </button>
            <button
              type="button"
              className={`${styles.chipBtn} ${earMode ? styles.chipBtnActive : ''}`}
              aria-pressed={earMode}
              title={t('callResp.earMode')}
              onClick={() => updateExercisePrefs('callResponse', { earMode: !earMode })}
            >
              {t('callResp.earMode')}
            </button>
            <button
              type="button"
              className={`${styles.chipBtn} ${autoLoop ? styles.chipBtnActive : ''}`}
              aria-pressed={autoLoop}
              onClick={() => updateExercisePrefs('callResponse', { autoLoop: !autoLoop })}
            >
              {t('bend.autoNext')}
            </button>
          </div>
        </div>

        <div className={styles.inputRow}>
          <button
            type="button"
            className={`${styles.chipBtn} ${isConnected ? styles.chipBtnActive : ''}`}
            aria-pressed={isConnected}
            onClick={() => {
              primeLivePitchAudioContext();
              setListenEnabled((v) => !v);
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {isConnected ? 'mic' : 'mic_off'}
            </span>
            <span>
              {isConnected
                ? t('bend.listening', { input: inputShortLabel })
                : t('callResp.connectInput', { input: inputShortLabel })}
            </span>
          </button>

          {isConnected && (
            <LiveSignalMeter
              subscribeReadout={pitch.subscribeReadout}
              getReadout={pitch.getReadout}
              fallbackLevel={pitch.inputLevel}
              wrapClassName={styles.signalWrap}
              labelClassName={styles.signalLabel}
              trackClassName={styles.signalTrack}
              fillClassName={styles.signalFill}
              label={t('common.signal')}
            />
          )}

          {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}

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

          <span className={styles.tapHint}>{t('callResp.tip')}</span>
        </div>
        </MobileDisclosure>

        {isPhone && listenEnabled && !pitch.error && (
          <div className={styles.statusMetaRow}>
            <Badge tone={isConnected ? 'success' : 'neutral'}>
              {pitch.isConnecting
                ? t('bend.connecting', { input: inputShortLabel })
                : isConnected
                  ? t('bend.listening', { input: inputShortLabel })
                  : t('callResp.connectInput', { input: inputShortLabel })}
            </Badge>
            {isConnected && (
              <LiveSignalMeter
                subscribeReadout={pitch.subscribeReadout}
                getReadout={pitch.getReadout}
                fallbackLevel={pitch.inputLevel}
                wrapClassName={styles.signalWrap}
                labelClassName={styles.signalLabel}
                trackClassName={styles.signalTrack}
                fillClassName={styles.signalFill}
                label={t('common.signal')}
              />
            )}
          </div>
        )}

        {listenEnabled && pitch.error && (
          <div className={styles.statusMetaRow} role="alert">
            <Badge tone="danger">{pitch.error}</Badge>
            <Button variant="secondary" size="sm" onClick={pitch.retry}>
              {t('common.retry')}
            </Button>
          </div>
        )}
      </Card>

      <TrainerMetronome
        pattern={clickPattern}
        onChange={(next) => {
          setClickPattern(next);
          if (!clickEnabled) updateExercisePrefs('callResponse', { clickEnabled: true });
        }}
        onClear={() => setClickPattern(undefined)}
        beats={4}
        bar={pulse?.bar}
        tick={clickEnabled ? pulse?.tick : undefined}
        disabled={phase !== 'idle' && phase !== 'review'}
      />
      <Card className={styles.stageCard}>
        <div className={styles.stageHeader}>
          <div>
            <span className={styles.stageKicker}>
              {difficulty === 'beginner'
                ? t('callResp.beginner')
                : difficulty === 'intermediate'
                  ? t('callResp.intermediate')
                  : t('callResp.advanced')}{' '}
              · {bars === 1 ? t('callResp.oneBar') : t('callResp.twoBars')} ·{' '}
              {t('callResp.hitsCount', { count: pattern.slots.length })}
            </span>
            <h2 className={styles.stageTitle}>{pattern.name}</h2>
          </div>

          <div className={styles.phaseStepper} role="group" aria-label={t('exercises.tab.callResponse')}>
            <span className={`${styles.phasePill} ${phase === 'count-in' ? styles.phasePillActive : ''}`}>
              {phase === 'count-in' ? `${countInBeat}/4` : t('callResp.phase.countIn')}
            </span>
            <span className={`${styles.phasePill} ${phase === 'call' ? styles.phasePillCall : ''}`}>
              {t('callResp.phase.call')}
            </span>
            <span className={`${styles.phasePill} ${phase === 'response' ? styles.phasePillResponse : ''}`}>
              {t('callResp.phase.response')}
            </span>
            <span className={`${styles.phasePill} ${phase === 'review' ? styles.phasePillReview : ''}`}>
              {t('callResp.phase.grade')}
            </span>
          </div>
        </div>

        <div className={styles.gridStack}>
          {barIndices.map((barIdx) => (
            <div key={barIdx} className={styles.barRow}>
              <span className={`${styles.barLabel} mono-tabular`}>
                {t('callResp.barLabel', { n: barIdx + 1 })}
              </span>
              <div className={styles.slotGrid}>
                {Array.from({ length: 16 }, (_, localSlot) => {
                  const globalSlot = barIdx * 16 + localSlot;
                  const isTarget = targetSlotSet.has(globalSlot);
                  const isAccent = accentSlotSet.has(globalSlot);
                  const isCursor = activeSlot === globalSlot;
                  const isLiveHit = liveOnsetSlots.includes(globalSlot);
                  const gradeInfo = slotGradeMap.get(globalSlot);
                  const isBeatStart = localSlot % 4 === 0;

                  const cellClasses = [
                    styles.slotCell,
                    isBeatStart ? styles.slotBeatStart : '',
                    !hideTargetsNow && isTarget ? styles.slotTarget : '',
                    !hideTargetsNow && isAccent ? styles.slotAccent : '',
                    isCursor && phase === 'call' ? styles.slotCursorCall : '',
                    isCursor && phase === 'response' ? styles.slotCursorResp : '',
                    phase === 'response' && isLiveHit ? styles.slotLiveHit : '',
                    gradeInfo?.grade === 'perfect' ? styles.slotPerfect : '',
                    gradeInfo?.grade === 'good' ? styles.slotGood : '',
                    gradeInfo?.grade === 'early' || gradeInfo?.grade === 'late' ? styles.slotEarlyLate : '',
                    gradeInfo?.grade === 'miss' ? styles.slotMiss : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <div
                      key={globalSlot}
                      className={cellClasses}
                      title={
                        gradeInfo
                          ? `${gradeInfo.grade.toUpperCase()}${gradeInfo.deltaMs !== null ? ` (${gradeInfo.deltaMs > 0 ? '+' : ''}${gradeInfo.deltaMs}ms)` : ''}`
                          : undefined
                      }
                    >
                      <span className={`${styles.syllable} mono-tabular`}>
                        {formatSixteenthSyllable(localSlot)}
                      </span>
                      <span className={styles.hitDot} aria-hidden="true" />
                      <span className={`${styles.deltaTag} mono-tabular`}>
                        {gradeInfo
                          ? gradeInfo.grade === 'miss'
                            ? '×'
                            : `${(gradeInfo.deltaMs ?? 0) >= 0 ? '+' : ''}${gradeInfo.deltaMs ?? 0}`
                          : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className={styles.stageFooter}>
          {roundResult ? (
            <div className={styles.resultBanner}>
              <Badge tone={roundResult.passed ? 'success' : 'accent'}>
                {roundResult.passed
                  ? t('callResp.passed')
                  : t('callResp.needPct', { pct: CALL_RESPONSE_PASS_PCT })}{' '}
                · {roundResult.accuracyPct}%
              </Badge>
              <span className={`${styles.resultMeta} mono-tabular`}>
                {t('callResp.resultBreakdown', {
                  perfect: roundResult.perfectCount,
                  good: roundResult.goodCount,
                  off: roundResult.earlyLateCount,
                  miss: roundResult.missCount,
                })}
                {roundResult.extraHits > 0
                  ? t('callResp.resultExtra', { extra: roundResult.extraHits })
                  : ''}
              </span>
              {roundResult.avgOffsetMs !== null && (
                <span className={`${styles.resultOffset} mono-tabular`}>
                  {t('rhythm.avgLabel')} {roundResult.avgOffsetMs >= 0 ? '+' : ''}
                  {roundResult.avgOffsetMs}ms
                </span>
              )}
            </div>
          ) : (
            <p className={styles.feelHint}>{pattern.feelHint}</p>
          )}

          {phase === 'response' && (
            <button
              type="button"
              className={styles.tapPadBtn}
              onPointerDown={() => registerHitOnset(performance.now())}
              onClick={event => {
                if (event.detail === 0) registerHitOnset(performance.now());
              }}
            >
              {t('callResp.tapHit')}
            </button>
          )}
        </div>

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </Card>

      <Card className={styles.statsCard}>
        <div className={styles.statsRow}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('callResp.passed')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {stats.passed} <span className={styles.statSub}>/ {stats.rounds}</span>
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('bend.streak')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {stats.streak}{' '}
              <span className={styles.statSub}>({t('bend.best', { count: stats.bestStreak })})</span>
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('callResp.avgAccuracy')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {avgAccuracy !== null ? `${avgAccuracy}%` : '—'}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('callResp.timingTendency')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>{tendencyLabel}</strong>
          </div>
          <button
            type="button"
            className={styles.resetStatsBtn}
            onClick={() => setStats(EMPTY_STATS)}
            disabled={stats.rounds === 0}
          >
            {t('bend.resetStats')}
          </button>
        </div>
      </Card>
    </div>
  );
}

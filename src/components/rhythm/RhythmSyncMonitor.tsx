import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { fourBeatPattern, type TrainerPulsePosition } from '../../audio/trainerPulse';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { blocksAppShortcut } from '../../utils/keyboardShortcuts';
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { ExerciseIdentity, usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { formatSixteenthSlotLabel } from '../../domain/practiceActivity';
import { RhythmTelemetryAccumulator } from '../../domain/telemetryAccumulators';
import type { MetronomeSound } from '../../domain/types';
import {
  computeDebounceSec,
  computeMatchWindows,
  computeTimingStats,
  getRhythmBpmId,
  getRhythmPattern,
  isTargetSlot,
  matchAttackToTarget,
  RHYTHM_PATTERNS,
  type HitJudgment,
  type RhythmPatternId,
  type ScheduledTarget,
} from '../../domain/rhythm';
import { MetronomeEngine, type MetronomeStepInfo } from '../../audio/metronome';
import { getWebChannelOptions, type WebInputChannelMode } from '../../audio/channelSelection';
import { deriveAudioInputConfig } from '../../domain/dspConfig';
import { rhythmInput } from '../../audio/rhythmInput';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { getExerciseStats } from '../../domain/progress';
import {
  advanceSpeedRampOnPass,
  createInitialSpeedRampState,
  GALLOP_BPM_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import type { ClickSubdivision } from '../../audio/nativeRhythmBridge';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { RhythmSyncCanvas, type RhythmCanvasStateRef } from './RhythmSyncCanvas';
import { TimingTelemetryCard } from './TimingTelemetryCard';
import styles from './RhythmSyncMonitor.module.css';

const SOUNDS: readonly { value: MetronomeSound; labelKey: TranslationKey }[] = [
  { value: 'woodblock', labelKey: 'metronome.wood' },
  { value: 'synth', labelKey: 'metronome.click' },
  { value: 'cowbell', labelKey: 'metronome.bell' },
];

const CLICK_SUBDIVISIONS: readonly { value: ClickSubdivision; label: string }[] = [
  { value: '1/2', label: '1/2' },
  { value: '1/4', label: '1/4' },
  { value: '1/8', label: '1/8' },
  { value: '1/16', label: '1/16' },
];

const MAX_JUDGMENTS = 64;
const SLOTS_PER_BAR = 16;

interface RhythmSyncMonitorProps {
  initialPatternId?: RhythmPatternId;
  initialBpm?: number;
  workoutContext?: WorkoutContext;
}

/** Interactive guitar-to-metronome rhythm synchronization trainer (Gallop, Downpicking, 16ths). */
export function RhythmSyncMonitor({
  initialPatternId,
  initialBpm,
  workoutContext,
}: RhythmSyncMonitorProps) {
  useScreenShortcuts('metronome');
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    setMetronomeSound,
    setMetronomeSubdivision,
    updateExercisePrefs,
  } = usePractice();
  const savedGallop = data.exercisePrefs.gallop;
  const thresholdSliderId = useId();
  const thresholdHintId = useId();
  const latencySliderId = useId();
  const inputSnap = useSyncExternalStore(rhythmInput.subscribe, rhythmInput.getSnapshot);

  const [patternId, setPatternId] = useState<RhythmPatternId>(
    () => initialPatternId ?? savedGallop.patternId,
  );
  const [prevInitialPatternId, setPrevInitialPatternId] = useState(initialPatternId);
  if (initialPatternId !== prevInitialPatternId) {
    setPrevInitialPatternId(initialPatternId);
    if (initialPatternId) {
      setPatternId(initialPatternId);
    }
  }
  const pattern = getRhythmPattern(patternId);
  const definition = useContext(ExerciseIdentity);
  const bpmId = getRhythmBpmId(pattern, definition);

  const [bpm, setBpm] = useState<number>(
    () => initialBpm ?? data.lastBpmByExercise[bpmId] ?? pattern.defaultBpm,
  );
  const speedRampConfig = savedGallop.speedRamp;
  const [speedRampState, setSpeedRampState] = useState<SpeedRampState>(() =>
    createInitialSpeedRampState(savedGallop.speedRamp, GALLOP_BPM_RAMP_BOUNDS),
  );
  const speedRampConfigRef = useRef(speedRampConfig);
  const speedRampStateRef = useRef(speedRampState);
  useEffect(() => {
    speedRampConfigRef.current = speedRampConfig;
  }, [speedRampConfig]);
  const lastRampBarRef = useRef(0);
  const recentAccuracyRef = useRef<number | null>(null);
  const updateBpmRef = useRef<(next: number) => void>(() => {});
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const clickSubdivision = savedGallop.clickSubdivision;
  const clickLabel = clickPattern ? t('metronome.pulsePattern') : `${clickSubdivision} ${t('metronome.click')}`;
  const sound = clickPattern?.sound ?? data.metronomeSound;
  const [isPlaying, setIsPlaying] = useState(false);
  const [pulse, setPulse] = useState<TrainerPulsePosition>();
  const [activeSlot, setActiveSlot] = useState<number>(-1);
  const [slotGrades, setSlotGrades] = useState<Record<number, HitJudgment['grade']>>({});
  const [judgments, setJudgments] = useState<HitJudgment[]>([]);
  const [lastJudgment, setLastJudgment] = useState<HitJudgment | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const justLoggedTimerRef = useRef<number | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationCount, setCalibrationCount] = useState(0);
  const calibrationOffsetsRef = useRef<number[]>([]);
  const calibratingRef = useRef(false);
  const telemetryRef = useRef<RhythmTelemetryAccumulator>(new RhythmTelemetryAccumulator());

  const levelBarRef = useRef<HTMLDivElement | null>(null);
  const metronomeRef = useRef<MetronomeEngine | null>(null);
  const scheduledTargetsRef = useRef<ScheduledTarget[]>([]);
  const consumedTargetIdsRef = useRef<Set<number>>(new Set());
  const nextTargetIdRef = useRef(1);
  const patternRef = useRef(pattern);

  const canvasStateRef = useRef<RhythmCanvasStateRef>({
    isPlaying: false,
    bpm,
    barIndex: 0,
    barStartAudioTime: 0,
    barDurationSec: (60 / bpm) * 4,
    threshold: inputSnap.threshold,
    samples: [],
    markers: [],
    getCurrentAudioTime: () => metronomeRef.current?.getCurrentAudioTime() ?? 0,
  });

  useEffect(() => {
    patternRef.current = pattern;
  }, [pattern]);

  useEffect(() => {
    canvasStateRef.current.threshold = inputSnap.threshold;
  }, [inputSnap.threshold]);

  useEffect(() => {
    rhythmInput.setMinDebounceSec(computeDebounceSec(bpm));
    canvasStateRef.current.bpm = bpm;
    canvasStateRef.current.barDurationSec = (60 / bpm) * 4;
    metronomeRef.current?.setTempo(bpm);
  }, [bpm]);

  const activeInstrument = data.workspaceMode?.instrument ?? 'guitar';
  useEffect(() => {
    const dsp = deriveAudioInputConfig(activeInstrument, data.guitarTuning);
    rhythmInput.setOnsetProfile(dsp.onsetProfile);
  }, [activeInstrument, data.guitarTuning]);

  useEffect(() => {
    const engine = metronomeRef.current;
    if (!engine) return;
    if (clickSubdivision === '1/2') {
      engine.halfNoteClick = true;
      engine.setSubdivision(1);
    } else {
      engine.halfNoteClick = false;
      engine.setSubdivision(clickSubdivision === '1/16' ? 4 : clickSubdivision === '1/8' ? 2 : 1);
    }
  }, [clickSubdivision]);

  // The editor is only enabled on a stopped clock. Changing resolution mid-bar
  // would move the grading window even if the written tempo stayed the same.
  useEffect(() => {
    const engine = metronomeRef.current;
    if (!engine) return;
    engine.setStudioPattern(fourBeatPattern(clickPattern));
    engine.setSoundType(clickPattern?.sound ?? data.metronomeSound);
    engine.onTick = clickPattern ? ({ barIndex, studioTick }) => {
      if (studioTick !== undefined) setPulse({ bar: barIndex ?? 0, tick: studioTick });
    } : null;
  }, [clickPattern, data.metronomeSound]);

  // Mount persistent MetronomeEngine & audio-clock scheduler
  useEffect(() => {
    const slotTimers = new Set<number>();
    const clearSlotTimers = () => {
      for (const tid of slotTimers) {
        window.clearTimeout(tid);
      }
      slotTimers.clear();
    };
    const engine = new MetronomeEngine({
      tempo: bpm,
      beatsPerBar: 4,
      subdivision: clickSubdivision === '1/16' ? 4 : clickSubdivision === '1/8' ? 2 : 1,
      soundType: data.metronomeSound,
    });
    engine.halfNoteClick = clickSubdivision === '1/2';

    engine.onStep = (step: MetronomeStepInfo) => {
      const ticksPerSlot = step.ticksPerBeat / 4;
      if (step.tick % ticksPerSlot !== 0) return;
      const slotInBar = step.tick / ticksPerSlot;
      const curState = canvasStateRef.current;

      if (slotInBar === 0) {
        if (step.barIndex > lastRampBarRef.current && speedRampConfigRef.current.enabled) {
          lastRampBarRef.current = step.barIndex;
          const rampRes = advanceSpeedRampOnPass(
            speedRampConfigRef.current,
            speedRampStateRef.current,
            GALLOP_BPM_RAMP_BOUNDS,
            recentAccuracyRef.current,
          );
          speedRampStateRef.current = rampRes.state;
          setSpeedRampState(rampRes.state);
          if (rampRes.stepped) {
            updateBpmRef.current(rampRes.nextValue);
          }
        } else if (step.barIndex < lastRampBarRef.current) {
          lastRampBarRef.current = step.barIndex;
        }
        curState.barIndex = step.barIndex;
        curState.barStartAudioTime = step.audioTime;
        curState.barDurationSec = step.barDurationSec;
        curState.samples = curState.samples.filter((s) => step.barIndex - s.barIndex <= 1);
        curState.markers = curState.markers.filter((m) => step.barIndex - m.barIndex <= 1);
        scheduledTargetsRef.current = scheduledTargetsRef.current.filter(
          (t) => step.audioTime - t.audioTime < 3,
        );
        if (consumedTargetIdsRef.current.size > 64) {
          const liveIds = new Set(scheduledTargetsRef.current.map((t) => t.id));
          for (const id of consumedTargetIdsRef.current) {
            if (!liveIds.has(id)) consumedTargetIdsRef.current.delete(id);
          }
        }
      }

      if (isTargetSlot(patternRef.current, slotInBar)) {
        scheduledTargetsRef.current.push({
          id: nextTargetIdRef.current++,
          barIndex: step.barIndex,
          slotInBar,
          audioTime: step.audioTime,
        });
      }

      const delayMs = Math.max(0, (step.audioTime - engine.getCurrentAudioTime()) * 1000);
      const tid = window.setTimeout(() => {
        slotTimers.delete(tid);
        if (!engine.isPlaying) return;
        setActiveSlot(slotInBar);
        if (slotInBar === 0) {
          setSlotGrades({});
        }
      }, delayMs);
      slotTimers.add(tid);
    };
    engine.onStop = () => {
      clearSlotTimers();
      setIsPlaying(false);
      setPulse(undefined);
      setActiveSlot(-1);
      canvasStateRef.current.isPlaying = false;
    };

    metronomeRef.current = engine;
    return () => {
      engine.onStop = null;
      engine.stop();
      clearSlotTimers();
      metronomeRef.current = null;
      rhythmInput.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to 60fps guitar waveform envelope & pick-attack timestamps
  useEffect(() => {
    const unsubFrame = rhythmInput.onFrame((rms, _peak, audioTime) => {
      if (levelBarRef.current) {
        const pct = Math.min(100, Math.round((rms / 0.25) * 100));
        levelBarRef.current.style.inlineSize = `${pct}%`;
      }

      const cs = canvasStateRef.current;
      if (!cs.isPlaying || cs.barDurationSec <= 0) return;

      const elapsed = audioTime - cs.barStartAudioTime;
      const barDelta = Math.floor(elapsed / cs.barDurationSec);
      const frac = ((elapsed / cs.barDurationSec) % 1 + 1) % 1;
      cs.samples.push({
        barFraction: frac,
        rms,
        barIndex: cs.barIndex + Math.max(0, barDelta),
      });
      if (cs.samples.length > 480) {
        cs.samples.splice(0, cs.samples.length - 480);
      }
    });

    const unsubAttack = rhythmInput.onAttack((compensatedAudioTime, _strength, rawAudioTime) => {
      const cs = canvasStateRef.current;
      if (!cs.isPlaying || cs.barDurationSec <= 0) return;

      // Calibration mode: measure raw signed latency on quarter-note clicks and set median offset
      if (calibratingRef.current) {
        const beatSec = 60 / cs.bpm;
        const beatIndex = Math.round((rawAudioTime - cs.barStartAudioTime) / beatSec);
        const expectedBeatTime = cs.barStartAudioTime + beatIndex * beatSec;
        const rawOffsetMs = Math.round((rawAudioTime - expectedBeatTime) * 1000);
        if (Math.abs(rawOffsetMs) <= 180) {
          calibrationOffsetsRef.current.push(rawOffsetMs);
          const count = calibrationOffsetsRef.current.length;
          setCalibrationCount(count);
          if (count >= 8) {
            const sorted = [...calibrationOffsetsRef.current].sort((a, b) => a - b);
            const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
            rhythmInput.setLatencyMs(median);
            calibratingRef.current = false;
            setCalibrating(false);
            calibrationOffsetsRef.current = [];
          }
        }
        return;
      }

      const { maxLateSec, maxEarlySec } = computeMatchWindows(cs.bpm);
      const judgment = matchAttackToTarget(
        compensatedAudioTime,
        scheduledTargetsRef.current,
        consumedTargetIdsRef.current,
        maxLateSec,
        maxEarlySec,
      );

      const elapsed = compensatedAudioTime - cs.barStartAudioTime;
      const barFrac = ((elapsed / cs.barDurationSec) % 1 + 1) % 1;

      if (judgment) {
        consumedTargetIdsRef.current.add(judgment.targetId);
        cs.markers.push({
          barFraction: barFrac,
          barIndex: cs.barIndex,
          grade: judgment.grade,
          deltaMs: judgment.deltaMs,
        });
        setLastJudgment(judgment);
        setSlotGrades((prev) => ({ ...prev, [judgment.slotInBar]: judgment.grade }));
        setJudgments((prev) => [...prev.slice(-(MAX_JUDGMENTS - 1)), judgment]);
        telemetryRef.current.recordHit({
          grade: judgment.grade,
          deltaMs: judgment.deltaMs,
          slotLabel:
            judgment.grade === 'off' ? `Beat ${formatSixteenthSlotLabel(judgment.slotInBar)}` : undefined,
        });
      } else {
        cs.markers.push({
          barFraction: barFrac,
          barIndex: cs.barIndex,
          grade: 'off',
          deltaMs: null,
        });
      }
    });

    return () => {
      unsubFrame();
      unsubAttack();
    };
  }, []);

  const handleSelectPattern = (nextId: RhythmPatternId) => {
    const nextPattern = getRhythmPattern(nextId);
    setPatternId(nextId);
    if (bpmId === pattern.linkedExerciseId) updateExercisePrefs('gallop', { patternId: nextId });
    const nextBpm = data.lastBpmByExercise[getRhythmBpmId(nextPattern, definition)] ?? nextPattern.defaultBpm;
    setBpm(nextBpm);
    setJudgments([]);
    setLastJudgment(null);
    setSlotGrades({});
    scheduledTargetsRef.current = [];
    consumedTargetIdsRef.current.clear();
    canvasStateRef.current.markers = [];
  };

  const handleClickSubdivisionChange = (nextSub: ClickSubdivision) => {
    if (clickPattern) setClickPattern(undefined);
    updateExercisePrefs('gallop', { clickSubdivision: nextSub });
    if (nextSub === '1/4') setMetronomeSubdivision(1);
    else if (nextSub === '1/8') setMetronomeSubdivision(2);
    else if (nextSub === '1/16') setMetronomeSubdivision(4);
  };

  const togglePlay = useCallback(() => {
    const engine = metronomeRef.current;
    if (!engine) return;
    if (engine.isPlaying) {
      engine.stop();
    } else {
      scheduledTargetsRef.current = [];
      consumedTargetIdsRef.current.clear();
      canvasStateRef.current.samples = [];
      canvasStateRef.current.markers = [];
      const startAt = engine.start();
      telemetryRef.current.noteBpm(engine.tempo);
      lastRampBarRef.current = 0;
      canvasStateRef.current.barIndex = 0;
      canvasStateRef.current.barStartAudioTime = startAt;
      canvasStateRef.current.barDurationSec = (60 / engine.tempo) * 4;
      canvasStateRef.current.isPlaying = true;
      setIsPlaying(true);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || blocksAppShortcut(e)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'BUTTON') return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay]);

  const updateBpm = useCallback(
    (next: number) => {
      const clamped = Math.max(40, Math.min(240, Math.round(next)));
      setBpm(clamped);
      telemetryRef.current.noteBpm(clamped);
      setSpeedRampState((prev) => {
        const nextState = {
          ...prev,
          currentValue: clamped,
          reachedTarget: clamped >= speedRampConfigRef.current.targetValue,
        };
        speedRampStateRef.current = nextState;
        return nextState;
      });
      rememberExerciseBpm(bpmId, clamped);
    },
    [bpmId, rememberExerciseBpm],
  );

  useEffect(() => {
    updateBpmRef.current = updateBpm;
  }, [updateBpm]);

  const handleChangeSpeedRamp = useCallback(
    (next: SpeedRampConfig) => {
      const wasEnabled = speedRampConfigRef.current.enabled;
      const startChanged = next.startValue !== speedRampConfigRef.current.startValue;
      speedRampConfigRef.current = next;
      updateExercisePrefs('gallop', { speedRamp: next });
      if (next.enabled && (!wasEnabled || startChanged)) {
        const fresh = createInitialSpeedRampState(next, GALLOP_BPM_RAMP_BOUNDS);
        setSpeedRampState(fresh);
        speedRampStateRef.current = fresh;
        lastRampBarRef.current = canvasStateRef.current.barIndex;
        updateBpm(next.startValue);
      }
    },
    [updateBpm, updateExercisePrefs],
  );

  const handleResetSpeedRamp = useCallback(() => {
    const fresh = createInitialSpeedRampState(speedRampConfigRef.current, GALLOP_BPM_RAMP_BOUNDS);
    setSpeedRampState(fresh);
    speedRampStateRef.current = fresh;
    lastRampBarRef.current = canvasStateRef.current.barIndex;
    updateBpm(fresh.currentValue);
  }, [updateBpm]);

  useEffect(() => {
    return () => {
      if (justLoggedTimerRef.current !== null) {
        window.clearTimeout(justLoggedTimerRef.current);
        justLoggedTimerRef.current = null;
      }
    };
  }, []);

  const handleLogBpm = () => {
    const note = `${pattern.title} sync (${stats.onGridPercent}% on-grid)`;
    logBpm(bpmId, bpm, pattern.subdivision,
      bpmId === pattern.linkedExerciseId ? note : `${definition?.title} · ${note}`);
    setJustLogged(true);
    if (justLoggedTimerRef.current !== null) {
      window.clearTimeout(justLoggedTimerRef.current);
    }
    justLoggedTimerRef.current = window.setTimeout(() => {
      justLoggedTimerRef.current = null;
      setJustLogged(false);
    }, 1600);
  };

  const stats = computeTimingStats(judgments);
  useEffect(() => {
    recentAccuracyRef.current = judgments.length > 0 ? stats.onGridPercent : null;
  }, [judgments.length, stats.onGridPercent]);

  const rhythmSpec = useMemo(
    () => ({
      source: 'exercise' as const,
      category: 'rhythm' as const,
      itemId: `exercise:gallop-sync:${pattern.id}`,
      title: pattern.title,
      subtitle: 'Gallop & Rhythm Sync',
      exerciseType: 'gallop-sync',
      workoutId: workoutContext?.workoutId,
      workoutName: workoutContext?.workoutName,
      route: `/exercises?tab=gallop-sync&pattern=${pattern.id}`,
    }),
    [pattern.id, pattern.title, workoutContext?.workoutId, workoutContext?.workoutName],
  );

  usePracticeActivityTracker({
    isActive: isPlaying,
    spec: rhythmSpec,
    sessionKey: `${rhythmSpec.itemId}:${workoutContext?.workoutId ?? 'standalone'}`,
    onSessionReset: () => telemetryRef.current.reset(0),
    getMetrics: () => ({
      ...telemetryRef.current.toMetrics(bpm),
      targetBpm: pattern.graduationBpm,
      usedGuitarInput: inputSnap.status === 'connected',
      usedSpeedRamp: speedRampConfig.enabled,
      detail: `${bpm} BPM · ${clickLabel}`,
    }),
  });
  const exerciseStats = getExerciseStats(bpmId, data.bpmLogs);
  const isConnected = inputSnap.status === 'connected';
  const inputHint = isConnected
    ? [
        inputSnap.engineMode === 'worklet' ? 'AudioWorklet 2.7 ms' : 'Analyser',
        `${(inputSnap.sampleRate / 1000).toFixed(1)} kHz`,
        `${inputSnap.detectedChannelCount} ch`,
        ...(inputSnap.hardwareLatencyMs > 0 ? [`OS ~${inputSnap.hardwareLatencyMs} ms`] : []),
      ].join(' · ')
    : t('rhythm.connectHint');
  const gatePercent = Math.min(100, Math.round((inputSnap.threshold / 0.25) * 100));

  return (
    <div className={styles.wrapper}>
      <Card className={styles.patternCard}>
        <div className={styles.patternHeader}>
          <div>
            <div className={styles.badges}>
              <Badge tone="accent">{t('rhythm.liveBadge')}</Badge>
              <Badge tone="neutral">{t('rhythm.goalBpm', { bpm: pattern.graduationBpm })}</Badge>
              {exerciseStats.bestBpm && <Badge tone="success">{t('stats.kpi.pb')} {exerciseStats.bestBpm} BPM</Badge>}
            </div>
            <h2 className={styles.patternTitle}>{pattern.title}</h2>
            <p className={styles.patternSub}>{pattern.subtitle}</p>
          </div>

          <SegmentedControl<RhythmPatternId>
            ariaLabel={t('rhythm.pattern')}
            value={patternId}
            onChange={handleSelectPattern}
            options={RHYTHM_PATTERNS.map((p) => ({ value: p.id, label: p.shortLabel }))}
          />
        </div>
      </Card>

      <Card className={styles.scopeCard}>
        <div className={styles.scopeHeader}>
          <div>
            <h3 className={styles.cardHeading}>{t('rhythm.waveformTitle')}</h3>
            <p className={styles.cardHint}>{pattern.coachingTip}</p>
          </div>
          <div className={styles.legendRow}>
            <span className={styles.legendItem}>
              <span className={`${styles.dot} ${styles.dotTight}`} /> {t('rhythm.tight')}
            </span>
            <span className={styles.legendItem}>
              <span className={`${styles.dot} ${styles.dotClose}`} /> {t('rhythm.close')}
            </span>
            <span className={styles.legendItem}>
              <span className={`${styles.dot} ${styles.dotOff}`} /> {t('rhythm.offGrid')}
            </span>
          </div>
        </div>

        <RhythmSyncCanvas pattern={pattern} stateRef={canvasStateRef} isActive={isPlaying} />

        <div className={styles.stepGrid} role="group" aria-label={t('rhythm.meterStep')}>
          {Array.from({ length: SLOTS_PER_BAR }, (_, slot) => {
            const isTarget = isTargetSlot(pattern, slot);
            const isCurrent = isPlaying && activeSlot === slot;
            const grade = slotGrades[slot];
            const label = pattern.slotLabels[slot % 4] ?? '·';
            return (
              <div
                key={slot}
                className={[
                  styles.slotCell,
                  slot % 4 === 0 ? styles.slotBeatStart : '',
                  isTarget ? styles.slotTarget : styles.slotRest,
                  isCurrent ? styles.slotNow : '',
                  grade ? styles[`grade_${grade}`] : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <span className="mono-tabular">{label}</span>
              </div>
            );
          })}
        </div>
      </Card>

      <div className={styles.controlGrid}>
        <Card className={styles.controlCard}>
          <div className={styles.cardTop}>
            <div className={styles.cardHeadCopy}>
              <h3 className={styles.cardHeading}>{t('rhythm.guitarInput')}</h3>
              <p className={styles.cardHint} title={inputHint}>{inputHint}</p>
            </div>
            <Button
              variant={isConnected ? 'secondary' : 'primary'}
              size="sm"
              icon={isConnected ? 'mic_off' : 'mic'}
              onClick={() => (isConnected ? rhythmInput.disconnect() : void rhythmInput.connect())}
            >
              {inputSnap.status === 'connecting'
                ? t('common.loading')
                : isConnected
                  ? t('rhythm.disconnect')
                  : t('rhythm.enableMic')}
            </Button>
          </div>

          {inputSnap.error && (
            <div className={styles.errorBox} role="alert">
              {inputSnap.error}
            </div>
          )}

          <div className={styles.meterWrap}>
            <div className={styles.meterLabelRow}>
              <span>{t('rhythm.inputLevelVsGate')}</span>
              <span className="mono-tabular">{isConnected ? t('rhythm.live') : t('rhythm.idle')}</span>
            </div>
            <div className={styles.levelTrack} aria-hidden="true">
              <div ref={levelBarRef} className={styles.levelFill} />
              <div className={styles.gateMarker} style={{ insetInlineStart: `${gatePercent}%` }} />
            </div>
          </div>

          <MobileDisclosure
            label={t('rhythm.audioGate')}
            summaryHint={`${t('rig.live.gate')} ${Math.round(inputSnap.threshold * 1000)} · ${inputSnap.latencyMs > 0 ? '+' : ''}${inputSnap.latencyMs} ms`}
            icon="tune"
          >
            <div className={styles.mobileDisclosureStack}>
              <label className={styles.inlineField}>
                <span>{t('rhythm.inputDevice')}</span>
                <select
                  value={inputSnap.selectedDeviceId}
                  disabled={inputSnap.devices.length <= 1}
                  onChange={(e) => rhythmInput.selectDevice(e.target.value)}
                >
                  {inputSnap.devices.length === 0 ? (
                    <option value="">{t('rhythm.defaultInput')}</option>
                  ) : (
                    inputSnap.devices.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `${t('rig.live.input')} ${i + 1}`}
                      </option>
                    ))
                  )}
                </select>
              </label>

              {isConnected && inputSnap.detectedChannelCount >= 2 && (
                <label className={styles.inlineField}>
                  <span>{t('rhythm.channel')}</span>
                  <select
                    value={inputSnap.channelMode}
                    onChange={(e) => rhythmInput.setChannelMode(e.target.value as WebInputChannelMode)}
                  >
                    {getWebChannelOptions(inputSnap.detectedChannelCount).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className={styles.slidersRow}>
                <div className={styles.sliderField}>
                  <div className={styles.sliderTop}>
                    <label htmlFor={thresholdSliderId}>{t('rhythm.pickSensitivity')}</label>
                    <span className="mono-tabular">{Math.round(inputSnap.threshold * 1000)}</span>
                  </div>
                  <span id={thresholdHintId} className={styles.calHint}>{t('rhythm.lowerGate')}</span>
                  <input
                    id={thresholdSliderId}
                    type="range"
                    min={0.01}
                    max={0.22}
                    step={0.005}
                    value={inputSnap.threshold}
                    aria-describedby={thresholdHintId}
                    onChange={(e) => rhythmInput.setThreshold(Number(e.target.value))}
                  />
                </div>

                <div className={styles.sliderField}>
                  <div className={styles.sliderTop}>
                    <label htmlFor={latencySliderId}>{t('rhythm.latencyOffset')}</label>
                    <span className="mono-tabular">
                      {inputSnap.latencyMs > 0 ? '+' : ''}
                      {inputSnap.latencyMs} ms
                    </span>
                  </div>
                  <input
                    id={latencySliderId}
                    type="range"
                    min={-60}
                    max={160}
                    step={2}
                    value={inputSnap.latencyMs}
                    onChange={(e) => rhythmInput.setLatencyMs(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className={styles.calibrateRow}>
                <Button
                  variant={calibrating ? 'primary' : 'secondary'}
                  size="sm"
                  icon="tune"
                  disabled={!isConnected}
                  onClick={() => {
                    if (calibrating) {
                      calibratingRef.current = false;
                      setCalibrating(false);
                      calibrationOffsetsRef.current = [];
                      return;
                    }
                    calibrationOffsetsRef.current = [];
                    setCalibrationCount(0);
                    calibratingRef.current = true;
                    setCalibrating(true);
                    if (!isPlaying) togglePlay();
                  }}
                >
                  {calibrating ? `${calibrationCount}/8…` : t('rhythm.autoCalibrate')}
                </Button>
                <span className={styles.calHint}>{t('rhythm.latencyHint')}</span>
              </div>
            </div>
          </MobileDisclosure>
        </Card>

        <Card className={styles.controlCard}>
          <div className={styles.cardTop}>
            <div>
              <h3 className={styles.cardHeading}>{t('rhythm.metronomeLock')}</h3>
              <p className={styles.cardHint}>{t('rhythm.spacebarHint')}</p>
            </div>
            <div
              className={styles.soundChips}
              role="radiogroup"
              aria-label={t('tools.metronome')}
              onKeyDown={radioNav.onKeyDown}
            >
              {SOUNDS.map((s, idx) => {
                const checked = sound === s.value;
                return (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    tabIndex={radioNav.getTabIndex(checked, idx, SOUNDS.some((o) => o.value === sound))}
                    aria-checked={checked}
                    className={`${styles.soundChip} ${checked ? styles.soundChipActive : ''}`}
                    onClick={() => {
                      if (clickPattern) setClickPattern({ ...clickPattern, sound: s.value });
                      else setMetronomeSound(s.value);
                    }}
                  >
                    {t(s.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.bpmRow}>
            <div className={styles.nudgePair}>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.slower', { bpm: 5 })} onClick={() => updateBpm(bpm - 5)}>
                −5
              </button>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.slower', { bpm: 1 })} onClick={() => updateBpm(bpm - 1)}>
                −1
              </button>
            </div>

            <div className={styles.bpmReadout}>
              <span className={`${styles.bpmDigits} mono-tabular`}>{bpm}</span>
              <span className={styles.bpmUnit}>BPM</span>
            </div>

            <div className={styles.nudgePair}>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.faster', { bpm: 1 })} onClick={() => updateBpm(bpm + 1)}>
                +1
              </button>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.faster', { bpm: 5 })} onClick={() => updateBpm(bpm + 5)}>
                +5
              </button>
            </div>
          </div>

          <input
            type="range"
            min={40}
            max={240}
            value={bpm}
            onChange={(e) => updateBpm(Number(e.target.value))}
            aria-label={`${t('common.tempo')} (BPM)`}
          />

          <MobileDisclosure
            label={t('rhythm.clickSettings')}
            summaryHint={clickLabel}
            icon="speed"
          >
            <div className={styles.mobileDisclosureStack}>
              <div className={styles.calibrateRow}>
                <span className={styles.calHint}>{t('rhythm.skillLadder')}</span>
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

              <div className={styles.calibrateRow}>
                <span className={styles.calHint}>{t('rhythm.clickSubdivision')}</span>
                <div
                  className={styles.soundChips}
                  role="radiogroup"
                  aria-label={t('rhythm.clickSubdivision')}
                  onKeyDown={radioNav.onKeyDown}
                >
                  {CLICK_SUBDIVISIONS.map((sub, idx) => {
                    const checked = !clickPattern && clickSubdivision === sub.value;
                    return (
                      <button
                        key={sub.value}
                        type="button"
                        role="radio"
                        disabled={!!clickPattern && isPlaying}
                        tabIndex={radioNav.getTabIndex(checked, idx, !clickPattern && CLICK_SUBDIVISIONS.some((o) => o.value === clickSubdivision))}
                        aria-checked={checked}
                        className={`${styles.soundChip} ${checked ? styles.soundChipActive : ''}`}
                        onClick={() => handleClickSubdivisionChange(sub.value)}
                      >
                        {sub.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </MobileDisclosure>

          <TrainerMetronome beats={4} pattern={clickPattern} onChange={setClickPattern}
            onClear={() => setClickPattern(undefined)} disabled={isPlaying}
            initialNote={({ '1/2': 'half', '1/4': 'quarter', '1/8': 'eighth', '1/16': 'sixteenth' } as const)[clickSubdivision]}
            bar={pulse?.bar} tick={pulse?.tick} />
          <div className={styles.transportRow}>
            <Button
              variant="primary"
              size="md"
              icon={isPlaying ? 'stop' : 'play_arrow'}
              className={styles.startBtn}
              onClick={togglePlay}
            >
              {isPlaying ? t('common.stop') : t('common.start')}
            </Button>
            <Button
              variant={justLogged ? 'primary' : 'secondary'}
              size="md"
              icon={justLogged ? 'check' : 'bookmark_add'}
              className="mono-tabular"
              style={{ minInlineSize: '7.4rem' }}
              onClick={handleLogBpm}
            >
              {justLogged ? t('metronome.logged') : t('metronome.logBpm', { bpm })}
            </Button>
          </div>
        </Card>
      </div>

      <TimingTelemetryCard
        stats={stats}
        lastJudgment={lastJudgment}
        onReset={() => {
          setJudgments([]);
          setLastJudgment(null);
          setSlotGrades({});
          canvasStateRef.current.markers = [];
        }}
      />
    </div>
  );
}

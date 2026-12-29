import { GallopTempoControls } from './GallopTempoControls';
import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { MetronomeSoundPicker } from '../metronome/MetronomeControls';
import type { RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { fourBeatPattern, type TrainerPulsePosition } from '../../audio/trainerPulse';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { ExerciseIdentity, usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { GallopTelemetryTracker } from '../../domain/gallopTelemetry';
import type { FatigueDriftSnapshot } from '../../domain/telemetryAccumulators';
import {
  computeDebounceSec,
  computeMatchWindows,
  computeTimingStats,
  createEmptyTimingStats,
  getPatternSlotLabel,
  getPatternSlotsPerBar,
  getRhythmBpmId,
  getRhythmPattern,
  isTargetSlot,
  matchAttackToTarget,
  recordTimingHit,
  recordTimingMiss,
  type HitJudgment,
  type RhythmPatternId,
  type RhythmTimingStats,
  type ScheduledTarget,
} from '../../domain/rhythm';
import { MetronomeEngine, type MetronomeStepInfo } from '../../audio/metronome';
import { deriveAudioInputConfig } from '../../domain/dspConfig';
import { rhythmInput } from '../../audio/rhythmInput';
import { getSharedAudioContext } from '../../audio/audioContext';
import { OutputCues } from '../../audio/playbackClock';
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
import { Badge, Button, Card } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { RhythmPatternSelector } from './RhythmPatternSelector';
import { RhythmSyncCanvas, type RhythmCanvasStateRef } from './RhythmSyncCanvas';
import { TimingTelemetryCard } from './TimingTelemetryCard';
import styles from './RhythmSyncMonitor.module.css';

const CLICK_SUBDIVISIONS: readonly { value: ClickSubdivision; label: string }[] = [
  { value: '1/2', label: '1/2' },
  { value: '1/4', label: '1/4' },
  { value: '1/8', label: '1/8' },
  { value: '1/16', label: '1/16' },
];

const MAX_RECENT_JUDGMENTS = 32;

interface RhythmSyncMonitorProps {
  initialPatternId?: RhythmPatternId;
  initialBpm?: number;
  workoutContext?: WorkoutContext;
  onPlayingChange?: (playing: boolean) => void;
  onRegisterTransport?: RegisterMetronomeTransport;
}

/** Interactive guitar-to-metronome rhythm synchronization trainer (Gallop, Downpicking, 16ths). */
export function RhythmSyncMonitor({
  initialPatternId,
  initialBpm,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: RhythmSyncMonitorProps) {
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
  const webLatencySliderId = useId();
  const inputSnap = useSyncExternalStore(rhythmInput.subscribe, rhythmInput.getSnapshot);

  const onPlayingChangeRef = useRef(onPlayingChange);
  const suppressNextStopNotifyRef = useRef(false);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);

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
  const accentSound = clickPattern ? clickPattern.accentSound : data.metronomeAccentSound;
  const [isPlaying, setIsPlaying] = useState(false);
  const [pulse, setPulse] = useState<TrainerPulsePosition>();
  const [activeSlot, setActiveSlot] = useState<number>(-1);
  const [slotGrades, setSlotGrades] = useState<Record<number, HitJudgment['grade']>>({});
  const [sessionStats, setSessionStats] = useState<RhythmTimingStats>(createEmptyTimingStats);
  const [fatigueDrift, setFatigueDrift] = useState<FatigueDriftSnapshot | null>(null);
  const [recentJudgments, setRecentJudgments] = useState<HitJudgment[]>([]);
  const [hintThreshold, setHintThreshold] = useState<number | null>(null);
  const showThresholdHint = hintThreshold !== null && hintThreshold === inputSnap.threshold;
  const [justLogged, setJustLogged] = useState(false);
  const justLoggedTimerRef = useRef<number | null>(null);
  const telemetryRef = useRef<GallopTelemetryTracker>(new GallopTelemetryTracker());

  const metronomeRef = useRef<MetronomeEngine | null>(null);
  const scheduledTargetsRef = useRef<ScheduledTarget[]>([]);
  const consumedTargetIdsRef = useRef<Set<number>>(new Set());
  const missedTargetIdsRef = useRef<Set<number>>(new Set());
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
    getCurrentAudioTime: () => metronomeRef.current?.getOutputAudioTime() ?? 0,
  });

  useEffect(() => {
    patternRef.current = pattern;
    const patSlots = getPatternSlotsPerBar(pattern);
    telemetryRef.current.setSlotsPerBar(patSlots);
    rhythmInput.setMinDebounceSec(computeDebounceSec(bpm, patSlots));
  }, [bpm, pattern]);

  useEffect(() => {
    canvasStateRef.current.threshold = inputSnap.threshold;
    telemetryRef.current.resetThresholdHintWindow();
  }, [inputSnap.threshold]);

  useEffect(() => {
    rhythmInput.setMinDebounceSec(computeDebounceSec(bpm, getPatternSlotsPerBar(patternRef.current)));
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
    engine.setSoundType(sound, accentSound);
    engine.onTick = clickPattern
      ? ({ barIndex, studioTick }) => {
          if (studioTick !== undefined) setPulse({ bar: barIndex ?? 0, tick: studioTick });
        }
      : null;
  }, [clickPattern, sound, accentSound]);

  // Mount persistent MetronomeEngine & audio-clock scheduler
  useEffect(() => {
    const slots = new OutputCues();
    const engine = new MetronomeEngine({
      tempo: bpm,
      beatsPerBar: 4,
      subdivision: clickSubdivision === '1/16' ? 4 : clickSubdivision === '1/8' ? 2 : 1,
      soundType: sound,
      accentSound,
    });
    engine.halfNoteClick = clickSubdivision === '1/2';

    engine.onStep = (step: MetronomeStepInfo) => {
      const patSlots = getPatternSlotsPerBar(patternRef.current);
      const ticksPerSlot = step.ticksPerBeat / (patSlots / 4);
      if (step.tick % ticksPerSlot !== 0) return;
      const slotInBar = step.tick / ticksPerSlot;
      const curState = canvasStateRef.current;

      // Break the active streak once any scheduled target expires past the late window unplayed
      const { maxLateSec } = computeMatchWindows(curState.bpm, patSlots);
      const nowAudioTime = engine.getCurrentAudioTime();
      let missedAny = false;
      for (const target of scheduledTargetsRef.current) {
        if (
          !consumedTargetIdsRef.current.has(target.id) &&
          !missedTargetIdsRef.current.has(target.id) &&
          nowAudioTime - target.audioTime > maxLateSec
        ) {
          missedTargetIdsRef.current.add(target.id);
          telemetryRef.current.onTargetExpired(target);
          missedAny = true;
        }
      }
      if (missedAny) {
        setSessionStats(recordTimingMiss);
      }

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
        if (consumedTargetIdsRef.current.size > 64 || missedTargetIdsRef.current.size > 64) {
          const liveIds = new Set(scheduledTargetsRef.current.map((t) => t.id));
          for (const id of consumedTargetIdsRef.current) {
            if (!liveIds.has(id)) consumedTargetIdsRef.current.delete(id);
          }
          for (const id of missedTargetIdsRef.current) {
            if (!liveIds.has(id)) missedTargetIdsRef.current.delete(id);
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

      // The input matcher and this metronome share the same Web Audio clock.
      slots.schedule(getSharedAudioContext(), step.audioTime, () => {
        if (!engine.isPlaying) return;
        setActiveSlot(slotInBar);
        if (slotInBar === 0) {
          setSlotGrades({});
        }
      });
    };
    engine.onStop = () => {
      slots.clear();
      setIsPlaying(false);
      setPulse(undefined);
      setActiveSlot(-1);
      canvasStateRef.current.isPlaying = false;
      telemetryRef.current.onPauseOrStop();
      if (suppressNextStopNotifyRef.current) {
        suppressNextStopNotifyRef.current = false;
        return;
      }
      onPlayingChangeRef.current?.(false);
    };

    metronomeRef.current = engine;
    return () => {
      const wasPlaying = engine.isPlaying;
      engine.onStop = null;
      engine.stop();
      slots.clear();
      if (wasPlaying) {
        onPlayingChangeRef.current?.(false);
      }
      metronomeRef.current = null;
      rhythmInput.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to 60fps guitar waveform envelope & pick-attack timestamps
  useEffect(() => {
    const unsubFrame = rhythmInput.onFrame((rms, _peak, audioTime) => {
      const cs = canvasStateRef.current;
      if (!cs.isPlaying || cs.barDurationSec <= 0) return;

      const elapsed = audioTime - cs.barStartAudioTime;
      const barDelta = Math.floor(elapsed / cs.barDurationSec);
      const frac = (((elapsed / cs.barDurationSec) % 1) + 1) % 1;
      cs.samples.push({
        barFraction: frac,
        rms,
        barIndex: cs.barIndex + Math.max(0, barDelta),
      });
      if (cs.samples.length > 480) {
        cs.samples.splice(0, cs.samples.length - 480);
      }
    });

    const unsubAttack = rhythmInput.onAttack((compensatedAudioTime) => {
      const cs = canvasStateRef.current;
      if (!cs.isPlaying || cs.barDurationSec <= 0) return;

      const patSlots = getPatternSlotsPerBar(patternRef.current);
      const { maxLateSec, maxEarlySec } = computeMatchWindows(cs.bpm, patSlots);
      const judgment = matchAttackToTarget(
        compensatedAudioTime,
        scheduledTargetsRef.current,
        consumedTargetIdsRef.current,
        maxLateSec,
        maxEarlySec,
      );

      const elapsed = compensatedAudioTime - cs.barStartAudioTime;
      const barFrac = (((elapsed / cs.barDurationSec) % 1) + 1) % 1;

      if (judgment) {
        consumedTargetIdsRef.current.add(judgment.targetId);
        cs.markers.push({
          barFraction: barFrac,
          barIndex: cs.barIndex,
          grade: judgment.grade,
          deltaMs: judgment.deltaMs,
        });
        setSlotGrades((prev) => ({ ...prev, [judgment.slotInBar]: judgment.grade }));
        setSessionStats((prev) => recordTimingHit(prev, judgment));
        setRecentJudgments((prev) => [...prev.slice(-(MAX_RECENT_JUDGMENTS - 1)), judgment]);
        telemetryRef.current.onAttackMatched(judgment, cs.barDurationSec);
        setFatigueDrift(telemetryRef.current.getFatigueDrift());
        setHintThreshold(telemetryRef.current.shouldShowThresholdHint() ? cs.threshold : null);
      } else {
        // Flush targets that already passed maxLateSec before the next step tick so a
        // late dead-zone attack can be attributed once instead of double-penalized.
        for (const target of scheduledTargetsRef.current) {
          if (
            !consumedTargetIdsRef.current.has(target.id) &&
            !missedTargetIdsRef.current.has(target.id) &&
            compensatedAudioTime - target.audioTime > maxLateSec
          ) {
            missedTargetIdsRef.current.add(target.id);
            telemetryRef.current.onTargetExpired(target);
          }
        }
        const nearestSlot = Math.round(barFrac * patSlots) % patSlots;
        cs.markers.push({
          barFraction: barFrac,
          barIndex: cs.barIndex,
          grade: 'off',
          deltaMs: null,
        });
        setSessionStats(recordTimingMiss);
        telemetryRef.current.onStrayAttack(
          compensatedAudioTime,
          cs.barIndex,
          nearestSlot,
          isTargetSlot(patternRef.current, nearestSlot),
          cs.barDurationSec,
        );
        setFatigueDrift(telemetryRef.current.getFatigueDrift());
        setHintThreshold(telemetryRef.current.shouldShowThresholdHint() ? cs.threshold : null);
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
    const nextBpm =
      data.lastBpmByExercise[getRhythmBpmId(nextPattern, definition)] ?? nextPattern.defaultBpm;
    setBpm(nextBpm);
    setSessionStats(createEmptyTimingStats());
    setFatigueDrift(null);
    setRecentJudgments([]);
    setHintThreshold(null);
    setSlotGrades({});
    scheduledTargetsRef.current = [];
    consumedTargetIdsRef.current.clear();
    missedTargetIdsRef.current.clear();
    canvasStateRef.current.markers = [];
  };

  const handleClickSubdivisionChange = (nextSub: ClickSubdivision) => {
    if (clickPattern) setClickPattern(undefined);
    updateExercisePrefs('gallop', { clickSubdivision: nextSub });
    if (nextSub === '1/4') setMetronomeSubdivision(1);
    else if (nextSub === '1/8') setMetronomeSubdivision(2);
    else if (nextSub === '1/16') setMetronomeSubdivision(4);
  };

  const setPlayingState = useCallback((next: boolean, notifyParent: boolean) => {
    const engine = metronomeRef.current;
    if (!engine) return;
    if (next) {
      if (engine.isPlaying) return;
      scheduledTargetsRef.current = [];
      consumedTargetIdsRef.current.clear();
      missedTargetIdsRef.current.clear();
      canvasStateRef.current.samples = [];
      canvasStateRef.current.markers = [];
      const startAt = engine.start();
      if (!engine.isPlaying) return;
      telemetryRef.current.onPauseOrStop();
      telemetryRef.current.noteBpm(engine.tempo);
      lastRampBarRef.current = 0;
      canvasStateRef.current.barIndex = 0;
      canvasStateRef.current.barStartAudioTime = startAt;
      canvasStateRef.current.barDurationSec = (60 / engine.tempo) * 4;
      canvasStateRef.current.isPlaying = true;
      setIsPlaying(true);
      if (notifyParent) {
        onPlayingChangeRef.current?.(true);
      }
    } else {
      if (!engine.isPlaying) return;
      suppressNextStopNotifyRef.current = !notifyParent;
      engine.stop();
    }
  }, []);

  const togglePlay = useCallback(() => {
    const engine = metronomeRef.current;
    if (!engine) return;
    setPlayingState(!engine.isPlaying, true);
  }, [setPlayingState]);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => setPlayingState(next, false));
    return () => onRegisterTransport(null);
  }, [onRegisterTransport, setPlayingState]);

  useScreenShortcuts('metronome', togglePlay);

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
    const note = `${pattern.title} sync (${sessionStats.onGridPercent}% on-grid)`;
    logBpm(
      bpmId,
      bpm,
      pattern.subdivision,
      bpmId === pattern.linkedExerciseId ? note : `${definition?.title} · ${note}`,
    );
    setJustLogged(true);
    if (justLoggedTimerRef.current !== null) {
      window.clearTimeout(justLoggedTimerRef.current);
    }
    justLoggedTimerRef.current = window.setTimeout(() => {
      justLoggedTimerRef.current = null;
      setJustLogged(false);
    }, 1600);
  };

  const recentStats = useMemo(() => computeTimingStats(recentJudgments), [recentJudgments]);
  useEffect(() => {
    recentAccuracyRef.current = recentJudgments.length > 0 ? recentStats.onGridPercent : null;
  }, [recentJudgments.length, recentStats.onGridPercent]);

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
    onSessionReset: () => {
      telemetryRef.current.reset(0);
      setFatigueDrift(null);
      setHintThreshold(null);
    },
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

  const handleResetTiming = useCallback(() => {
    setSessionStats(createEmptyTimingStats());
    setFatigueDrift(null);
    setRecentJudgments([]);
    setHintThreshold(null);
    setSlotGrades({});
    // Mark already-past targets so pre-Reset expired slots cannot immediately break the next streak.
    const nowAudio = metronomeRef.current?.getCurrentAudioTime() ?? 0;
    for (const target of scheduledTargetsRef.current) {
      if (target.audioTime <= nowAudio) {
        missedTargetIdsRef.current.add(target.id);
      }
    }
    canvasStateRef.current.markers = [];
    telemetryRef.current.onPauseOrStop();
    telemetryRef.current.resetThresholdHintWindow();
  }, []);

  const timingCard = (
    <TimingTelemetryCard
      stats={sessionStats}
      onReset={handleResetTiming}
      thresholdHint={showThresholdHint}
      fatigueDrift={fatigueDrift}
    />
  );

  const metronomeCard = (
    <Card key="metronome" className={styles.controlCard}>
      <div className={styles.cardTop}>
        <div>
          <h3 className={styles.cardHeading}>{t('tools.metronome')}</h3>
          <p className={styles.cardHint}>{t('rhythm.spacebarHint')}</p>
        </div>
        <MetronomeSoundPicker value={sound} accentSound={accentSound} onChange={(next, accent) => {
          if (clickPattern) setClickPattern({ ...clickPattern, sound: next, accentSound: accent });
          else setMetronomeSound(next, accent);
        }} />
      </div>

      {inputSnap.error && (
        <div className={styles.errorBox} role="alert">
          {inputSnap.error}
        </div>
      )}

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
        <Button
          variant={isConnected ? 'secondary' : 'ghost'}
          size="md"
          icon={isConnected ? 'mic_off' : 'mic'}
          aria-label={isConnected ? t('rhythm.disconnect') : t('rhythm.enableMic')}
          title={isConnected ? t('rhythm.disconnect') : t('rhythm.enableMic')}
          onClick={() => (isConnected ? rhythmInput.disconnect() : void rhythmInput.connect())}
        >
          {inputSnap.status === 'connecting'
            ? t('common.loading')
            : isConnected
              ? t('rhythm.live')
              : t('rhythm.enableMic')}
        </Button>
        <GallopTempoControls bpm={bpm} onBpmChange={updateBpm} />
      </div>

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
                    tabIndex={radioNav.getTabIndex(
                      checked,
                      idx,
                      !clickPattern && CLICK_SUBDIVISIONS.some((o) => o.value === clickSubdivision),
                    )}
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

      <TrainerMetronome
        hideSound
        beats={4}
        pattern={clickPattern}
        onChange={setClickPattern}
        onClear={() => setClickPattern(undefined)}
        disabled={isPlaying}
        initialNote={
          ({ '1/2': 'half', '1/4': 'quarter', '1/8': 'eighth', '1/16': 'sixteenth' } as const)[
            clickSubdivision
          ]
        }
        bar={pulse?.bar}
        tick={pulse?.tick}
      />
    </Card>
  );

  return (
    <div className={styles.wrapper}>
      <Card className={styles.patternCard}>
        <div className={styles.patternHeader}>
          <RhythmPatternSelector value={patternId} onChange={handleSelectPattern} />
          <div className={styles.patternMeta}>
            <div className={styles.badges}>
              <Badge tone="neutral">{t('rhythm.goalBpm', { bpm: pattern.graduationBpm })}</Badge>
              {exerciseStats.bestBpm && (
                <Badge tone="success">
                  {t('stats.kpi.pb')} {exerciseStats.bestBpm} BPM
                </Badge>
              )}
            </div>
            <h2 className={styles.patternTitle}>{pattern.title}</h2>
            <p className={styles.patternSub}>{pattern.subtitle || '\u00A0'}</p>
          </div>
        </div>
      </Card>

      <Card className={styles.scopeCard}>
        <div className={styles.scopeHeader}>
          <div className={styles.scopeHeadCopy}>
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

        <div
          className={styles.stepGrid}
          data-slots={getPatternSlotsPerBar(pattern)}
          role="group"
          aria-label={t('rhythm.meterStep')}
        >
          {Array.from({ length: getPatternSlotsPerBar(pattern) }, (_, slot) => {
            const slotsPerBeat = getPatternSlotsPerBar(pattern) / 4;
            const isTarget = isTargetSlot(pattern, slot);
            const isCurrent = isPlaying && activeSlot === slot;
            const grade = slotGrades[slot];
            const label = getPatternSlotLabel(pattern, slot);
            return (
              <div
                key={slot}
                className={[
                  styles.slotCell,
                  slot % slotsPerBeat === 0 ? styles.slotBeatStart : '',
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

      {timingCard}

      {metronomeCard}

      <Card className={styles.controlCard}>
        <MobileDisclosure
          label={t('rhythm.wirelessTrimTitle')}
          summaryHint={`${inputSnap.latencyMs > 0 ? '+' : ''}${Math.round(inputSnap.latencyMs)} ms`}
          icon="tune"
        >
          <div className={styles.webCalBox}>
            <div className={styles.webCalHead}>
              <label htmlFor={webLatencySliderId} className={styles.cardHeading}>
                {t('rhythm.latencyOffset')}
              </label>
              <span className="mono-tabular" aria-hidden="true">
                {inputSnap.latencyMs > 0 ? '+' : ''}
                {Math.round(inputSnap.latencyMs)} ms
              </span>
            </div>
            <input
              id={webLatencySliderId}
              type="range"
              min={-80}
              max={180}
              step={1}
              value={Math.round(inputSnap.latencyMs)}
              aria-valuetext={`${Math.round(inputSnap.latencyMs)} ms`}
              className={styles.webCalSlider}
              onChange={(e) => rhythmInput.setLatencyMs(Number(e.target.value))}
            />
            <div className={styles.webCalLegend} aria-hidden="true">
              <span>← {t('rhythm.trimPoleLess')}</span>
              <span>0 ms</span>
              <span>{t('rhythm.trimPoleMore')} →</span>
            </div>
            <div className={styles.webCalNudgeGrid}>
              {([-5, -1, 1, 5] as const).map((delta) => (
                <Button
                  key={delta}
                  variant="secondary"
                  size="sm"
                  className="mono-tabular"
                  onClick={() => rhythmInput.setLatencyMs(Math.round(inputSnap.latencyMs) + delta)}
                >
                  {delta > 0 ? `+${delta} ms` : `${delta} ms`}
                </Button>
              ))}
              {inputSnap.latencyMs !== 0 && (
                <Button variant="ghost" size="sm" onClick={() => rhythmInput.setLatencyMs(0)}>
                  {t('common.reset')} (0 ms)
                </Button>
              )}
            </div>
          </div>
        </MobileDisclosure>
      </Card>
    </div>
  );
}

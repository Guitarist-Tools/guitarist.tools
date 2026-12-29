import { GallopTempoControls } from './GallopTempoControls';
import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { MetronomeSoundPicker } from '../metronome/MetronomeControls';
import type { RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { nativeRhythmPulses } from '../../audio/nativeRhythmPulses';
import { trainerPulses, type TrainerPulsePosition } from '../../audio/trainerPulse';
import { STUDIO_TICKS_PER_WHOLE } from '../../domain/studioMetronome';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { ExerciseIdentity, usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { deriveAudioInputConfig } from '../../domain/dspConfig';
import { GallopTelemetryTracker } from '../../domain/gallopTelemetry';
import type { FatigueDriftSnapshot } from '../../domain/telemetryAccumulators';
import type { MetronomeSound } from '../../domain/types';
import {
  BAR_CYCLE_PRESETS,
  computeMatchWindows,
  computeTimingStats,
  createEmptyTimingStats,
  getBarPhase,
  getPatternSlotLabel,
  getPatternSlotsPerBar,
  getRhythmBpmId,
  getRhythmPattern,
  isTargetSlot,
  matchAttackToTarget,
  recordTimingHit,
  recordTimingMiss,
  type BarPhaseInfo,
  type HitJudgment,
  type RhythmPatternId,
  type RhythmTimingStats,
  type ScheduledTarget,
} from '../../domain/rhythm';
import { resolveExerciseAudioDevices } from '../../audio/nativeAudioDeviceSync';
import { RHYTHM_BUFFER_OPTIONS } from '../../audio/nativeBufferDefaults';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import {
  hydrateNativeAudioPrefsFromDesktop,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  runNativeLoopbackTest,
  saveNativeAudioPrefs,
  setNativeMetronomeRunning,
  startNativeAudioEngine,
  stopNativeAudioEngine,
  subscribeNativeAudioEvents,
  subscribeNativeAudioPrefs,
  updateNativeAudioParams,
  type ClickSubdivision,
  type HalLatencyReport,
  type NativeStepEvent,
} from '../../audio/nativeRhythmBridge';
import { stopAllWebMetronomes } from '../../audio/metronome';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { usePractice } from '../../state/store';
import {
  advanceSpeedRampOnPass,
  createInitialSpeedRampState,
  GALLOP_BPM_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { getExerciseStats } from '../../domain/progress';
import { Badge, Button, Card } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { LatencyTestBench } from './LatencyTestBench';
import { RhythmPatternSelector } from './RhythmPatternSelector';
import { RhythmSyncCanvas, type RhythmCanvasStateRef } from './RhythmSyncCanvas';
import { TimingTelemetryCard } from './TimingTelemetryCard';
import styles from './RhythmSyncMonitor.module.css';

const CLICK_SUBDIVISIONS: readonly { value: ClickSubdivision; label: string; titleKey: TranslationKey }[] = [
  { value: '1/2', label: '1/2', titleKey: 'rhythm.subdivHalfTitle' },
  { value: '1/4', label: '1/4', titleKey: 'rhythm.subdivQuarterTitle' },
  { value: '1/8', label: '1/8', titleKey: 'rhythm.subdivEighthTitle' },
  { value: '1/16', label: '1/16', titleKey: 'rhythm.subdivSixteenthTitle' },
];

const SLOTS_PER_BAR = 16;
const TICKS_PER_SLOT = STUDIO_TICKS_PER_WHOLE / SLOTS_PER_BAR;
const MAX_RECENT_JUDGMENTS = 32;

/** Native Rust CoreAudio rhythm sync monitor using the global Rig Builder audio routing. */
export function NativeCoreAudioSync({
  initialPatternId,
  initialBpm,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: {
  initialPatternId?: RhythmPatternId;
  initialBpm?: number;
  workoutContext?: WorkoutContext;
  onPlayingChange?: (playing: boolean) => void;
  onRegisterTransport?: RegisterMetronomeTransport;
}) {
  const { t } = useI18n();
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    setMetronomeSound,
    setMetronomeSubdivision,
    updateExercisePrefs,
  } = usePractice();
  const savedGallop = data.exercisePrefs.gallop;
  const isPhone = useIsPhone();
  const radioNav = useRadioGroupKeyboard();
  const activeInstrument = data.workspaceMode?.instrument ?? 'guitar';
  const dspConfig = useMemo(
    () => deriveAudioInputConfig(activeInstrument, data.guitarTuning),
    [activeInstrument, data.guitarTuning],
  );
  const dspConfigRef = useRef(dspConfig);
  useEffect(() => {
    dspConfigRef.current = dspConfig;
  }, [dspConfig]);

  const onPlayingChangeRef = useRef(onPlayingChange);
  const pendingStartOnConnectRef = useRef(false);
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

  const [bufferFrames, setBufferFrames] = useState<number>(savedGallop.bufferFrames);
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const clickSubdivision = savedGallop.clickSubdivision;
  const clickLabel = clickPattern ? t('metronome.pulsePattern') : `${clickSubdivision} ${t('metronome.click')}`;
  const sound = clickPattern?.sound ?? data.metronomeSound;
  const accentSound = clickPattern ? clickPattern.accentSound : data.metronomeAccentSound;
  const clickPulses = useMemo(() => nativeRhythmPulses(clickPattern), [clickPattern]);
  // Positions are stable across bars, even when dotted pulses change state.
  const pulseGrid = useMemo(() => (clickPattern ? trainerPulses(clickPattern, 4, 0) : []), [clickPattern]);
  const threshold = savedGallop.threshold;
  const fineTrimMs = savedGallop.fineTrimMs;

  const [engineRunning, setEngineRunning] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [halReport, setHalReport] = useState<HalLatencyReport | null>(null);
  const [isClickVerifying, setIsClickVerifying] = useState(false);
  const [clickSamplesMs, setClickSamplesMs] = useState<number[]>([]);
  const isClickVerifyingRef = useRef(false);
  useEffect(() => {
    isClickVerifyingRef.current = isClickVerifying;
  }, [isClickVerifying]);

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
  const telemetryRef = useRef<GallopTelemetryTracker>(new GallopTelemetryTracker());
  const playBars = savedGallop.playBars;
  const restBars = savedGallop.restBars;
  const [barPhase, setBarPhase] = useState<BarPhaseInfo>({
    mode: 'play',
    barInPhase: 1,
    phaseLength: savedGallop.playBars,
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const [isConnecting, setIsConnecting] = useState(true);
  const [pulse, setPulse] = useState<TrainerPulsePosition>();
  const pulseTimers = useRef(new Set<number>());
  const [activeSlot, setActiveSlot] = useState<number>(-1);
  const [slotGrades, setSlotGrades] = useState<Record<number, HitJudgment['grade']>>({});
  const [sessionStats, setSessionStats] = useState<RhythmTimingStats>(createEmptyTimingStats);
  const [fatigueDrift, setFatigueDrift] = useState<FatigueDriftSnapshot | null>(null);
  const [recentJudgments, setRecentJudgments] = useState<HitJudgment[]>([]);
  const [hintThreshold, setHintThreshold] = useState<number | null>(null);
  const showThresholdHint = hintThreshold !== null && hintThreshold === threshold;
  const [justLogged, setJustLogged] = useState(false);
  const justLoggedTimerRef = useRef<number | null>(null);

  const mountedRef = useRef(true);
  const activeRouteRef = useRef({ inputDevice: '', outputDevice: '', channelMode: 'auto' });
  const liveParamsRef = useRef({
    bufferFrames,
    bpm,
    threshold,
    fineTrimMs,
    sound,
    accentSound,
    clickSubdivision,
    clickPulses,
  });
  useEffect(() => {
    liveParamsRef.current = {
      bufferFrames,
      bpm,
      threshold,
      fineTrimMs,
      sound,
      accentSound,
      clickSubdivision,
      clickPulses,
    };
  }, [accentSound, bpm, bufferFrames, clickPulses, clickSubdivision, fineTrimMs, sound, threshold]);

  const patternRef = useRef(pattern);
  const cycleRef = useRef({ playBars, restBars });
  const targetsRef = useRef<ScheduledTarget[]>([]);
  const scheduledBarsRef = useRef<Set<number>>(new Set());
  const consumedRef = useRef<Set<number>>(new Set());
  const missedTargetIdsRef = useRef<Set<number>>(new Set());
  const barGradesRef = useRef<Map<number, Record<number, HitJudgment['grade']>>>(new Map());
  const nextTargetIdRef = useRef(1);
  const lastAudioTimeRef = useRef(0);
  const lastPerfTimeRef = useRef(0);

  const canvasStateRef = useRef<RhythmCanvasStateRef>({
    isPlaying: false,
    isRestBar: false,
    bpm,
    barIndex: 0,
    barStartAudioTime: 0,
    barDurationSec: (60 / bpm) * 4,
    threshold,
    samples: [],
    markers: [],
    getCurrentAudioTime: () => {
      if (lastPerfTimeRef.current === 0) return lastAudioTimeRef.current;
      return lastAudioTimeRef.current + (performance.now() - lastPerfTimeRef.current) / 1000;
    },
  });

  useEffect(() => {
    canvasStateRef.current.threshold = threshold;
    telemetryRef.current.resetThresholdHintWindow();
  }, [threshold]);

  useEffect(() => {
    patternRef.current = pattern;
    telemetryRef.current.setSlotsPerBar(getPatternSlotsPerBar(pattern));
  }, [pattern]);

  useEffect(() => {
    cycleRef.current = { playBars, restBars };
    scheduledBarsRef.current.clear();
    targetsRef.current = [];
    missedTargetIdsRef.current.clear();
  }, [playBars, restBars]);

  useEffect(() => {
    if (engineRunning) {
      void updateNativeAudioParams({
        clickSubdivision,
        clickPulses,
        soundType: sound,
        accentSound: accentSound ?? sound,
        pitchWindowMs: dspConfig.pitchWindowMs,
        minPitchHz: dspConfig.minPitchHz,
        onsetProfile: dspConfig.onsetProfile,
      });
    }
  }, [accentSound, clickPulses, clickSubdivision, dspConfig, engineRunning, sound]);

  const clearPulseTimers = useCallback(() => {
    for (const timer of pulseTimers.current) window.clearTimeout(timer);
    pulseTimers.current.clear();
  }, []);

  // Keep the grading IPC at 16 steps per bar. Interpolate only the visual
  // subdivisions within this step, re-anchoring to every native timestamp.
  const showPulses = useEffectEvent((step: NativeStepEvent) => {
    clearPulseTimers();
    const start = step.slotInBar * TICKS_PER_SLOT;
    for (const { tick } of pulseGrid) {
      if (tick < start || tick >= start + TICKS_PER_SLOT) continue;
      if (tick === start) {
        setPulse({ bar: step.barIndex, tick });
        continue;
      }
      const delay = ((tick - start) * step.barDurationSec) / STUDIO_TICKS_PER_WHOLE;
      const timer = window.setTimeout(() => {
        pulseTimers.current.delete(timer);
        setPulse({ bar: step.barIndex, tick });
      }, delay * 1000);
      pulseTimers.current.add(timer);
    }
  });

  const resetBarClock = useCallback(() => {
    clearPulseTimers();
    setPulse(undefined);
    setActiveSlot(-1);
    setSlotGrades({});
    lastRampBarRef.current = 0;
    targetsRef.current = [];
    scheduledBarsRef.current.clear();
    consumedRef.current.clear();
    missedTargetIdsRef.current.clear();
    barGradesRef.current.clear();
    canvasStateRef.current.samples = [];
    canvasStateRef.current.markers = [];
    telemetryRef.current.onPauseOrStop();
  }, [clearPulseTimers]);

  const startCoreAudio = useCallback(
    async (opts: {
      inDev: string;
      outDev: string;
      buf: number;
      chMode: string;
      curBpm: number;
      gate: number;
      trim: number;
      snd: MetronomeSound;
      accentSound?: MetronomeSound;
      clickSub: ClickSubdivision;
      clickPulses: number[];
    }) => {
      setEngineError(null);
      setIsConnecting(true);
      stopAllWebMetronomes();
      try {
        const activeDsp = dspConfigRef.current;
        const audioPrefs = loadNativeAudioPrefs();
        const status = await startNativeAudioEngine({
          inputDevice: opts.inDev || null,
          outputDevice: opts.outDev || null,
          bufferFrames: opts.buf,
          channelMode: opts.chMode,
          bpm: opts.curBpm,
          threshold: opts.gate,
          soundType: opts.snd,
          accentSound: opts.accentSound ?? opts.snd,
          fineTrimMs: opts.trim,
          clickSubdivision: opts.clickSub,
          clickPulses: opts.clickPulses,
          pitchWindowMs: activeDsp.pitchWindowMs,
          minPitchHz: activeDsp.minPitchHz,
          onsetProfile: activeDsp.onsetProfile,
          monitorEnabled: audioPrefs.monitorEnabled,
          monitorGain: audioPrefs.monitorGain,
        });
        if (!mountedRef.current || !status) return;
        activeRouteRef.current = {
          inputDevice: opts.inDev,
          outputDevice: opts.outDev,
          channelMode: opts.chMode,
        };
        const shouldAutoStart = status.running && !status.metronomePlaying && pendingStartOnConnectRef.current;
        pendingStartOnConnectRef.current = false;
        const nextPlaying = shouldAutoStart ? true : status.metronomePlaying;
        const wasPlaying = canvasStateRef.current.isPlaying;
        setEngineRunning(status.running);
        setHalReport(status.hal ?? null);
        setIsPlaying(nextPlaying);
        canvasStateRef.current.isPlaying = nextPlaying;
        if (shouldAutoStart) {
          stopAllWebMetronomes();
          resetBarClock();
          void setNativeMetronomeRunning(true);
        } else if (!nextPlaying) {
          setActiveSlot(-1);
        }
        if (wasPlaying !== nextPlaying && !shouldAutoStart) {
          onPlayingChangeRef.current?.(nextPlaying);
        }
        const actualBuf = status.hal?.bufferFrames ?? opts.buf;
        if ((RHYTHM_BUFFER_OPTIONS as readonly number[]).includes(actualBuf)) {
          setBufferFrames(actualBuf);
          updateExercisePrefs('gallop', { bufferFrames: actualBuf });
        } else if ((RHYTHM_BUFFER_OPTIONS as readonly number[]).includes(opts.buf)) {
          setBufferFrames(opts.buf);
          updateExercisePrefs('gallop', { bufferFrames: opts.buf });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        pendingStartOnConnectRef.current = false;
        const wasPlaying = canvasStateRef.current.isPlaying;
        setEngineRunning(false);
        setIsPlaying(false);
        canvasStateRef.current.isPlaying = false;
        setActiveSlot(-1);
        if (wasPlaying) {
          onPlayingChangeRef.current?.(false);
        }
        setEngineError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) {
          setIsConnecting(false);
        }
      }
    },
    [resetBarClock, updateExercisePrefs],
  );

  // Auto-connect using the global audio I/O configured in Rig Builder
  useEffect(() => {
    mountedRef.current = true;
    const canvasState = canvasStateRef.current;
    let active = true;
    void Promise.all([
      hydrateNativeAudioPrefsFromDesktop().catch(() => loadNativeAudioPrefs()),
      listNativeAudioDevices(),
    ])
      .then(([hydratedPrefs, list]) => {
        if (!active) return;
        const prefs = hydratedPrefs ?? loadNativeAudioPrefs();
        const resolvedDevices = resolveExerciseAudioDevices(prefs, list);
        if (resolvedDevices.healPatch) {
          saveNativeAudioPrefs(resolvedDevices.healPatch);
        }
        const recIn = resolvedDevices.inputDevice ?? '';
        const recOut = resolvedDevices.outputDevice ?? '';
        const inMeta = list.inputs.find((d) => d.name === recIn);
        const bestCh =
          prefs.channelMode !== 'auto'
            ? prefs.channelMode
            : inMeta?.isFractal && inMeta.channels >= 3
              ? 'ch3-4'
              : 'auto';
        void startCoreAudio({
          inDev: recIn,
          outDev: recOut,
          buf: bufferFrames,
          chMode: bestCh,
          curBpm: bpm,
          gate: threshold,
          trim: fineTrimMs,
          snd: sound,
          accentSound,
          clickSub: clickSubdivision,
          clickPulses,
        });
      })
      .catch((err) => {
        if (!active) return;
        setIsConnecting(false);
        setEngineRunning(false);
        setEngineError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      active = false;
      mountedRef.current = false;
      if (canvasState.isPlaying) {
        onPlayingChangeRef.current?.(false);
      }
      void stopNativeAudioEngine().catch(() => {});
    };
    // Run once on mount to auto-connect using global Rig Builder audio settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stay in sync whenever global Rig Builder audio I/O or monitor preferences change
  useEffect(() => {
    return subscribeNativeAudioPrefs((prefs) => {
      const nextIn = prefs.inputDevice ?? '';
      const nextOut = prefs.outputDevice ?? '';
      const routeChanged =
        (nextIn !== '' && nextIn !== activeRouteRef.current.inputDevice) ||
        (nextOut !== '' && nextOut !== activeRouteRef.current.outputDevice);

      if (routeChanged) {
        void listNativeAudioDevices()
          .then((list) => {
            if (!mountedRef.current) return;
            const resolved = resolveExerciseAudioDevices(prefs, list);
            const recIn = resolved.inputDevice ?? '';
            const recOut = resolved.outputDevice ?? '';
            const inMeta = list.inputs.find((d) => d.name === recIn);
            const bestCh =
              prefs.channelMode !== 'auto'
                ? prefs.channelMode
                : inMeta?.isFractal && inMeta.channels >= 3
                  ? 'ch3-4'
                  : 'auto';
            const params = liveParamsRef.current;
            void startCoreAudio({
              inDev: recIn,
              outDev: recOut,
              buf: params.bufferFrames,
              chMode: bestCh,
              curBpm: params.bpm,
              gate: params.threshold,
              trim: params.fineTrimMs,
              snd: params.sound,
              accentSound: params.accentSound,
              clickSub: params.clickSubdivision,
              clickPulses: params.clickPulses,
            });
          })
          .catch(() => {});
        return;
      }

      activeRouteRef.current.channelMode = prefs.channelMode;
      void updateNativeAudioParams({
        channelMode: prefs.channelMode,
        monitorEnabled: prefs.monitorEnabled,
        monitorGain: prefs.monitorGain,
      }).catch(() => {});
    });
  }, [startCoreAudio]);

  // Subscribe to real-time Rust CoreAudio events
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void subscribeNativeAudioEvents({
      onFrame: (ev) => {
        lastAudioTimeRef.current = ev.audioTime;
        lastPerfTimeRef.current = performance.now();
        const cs = canvasStateRef.current;
        if (!cs.isPlaying || cs.barDurationSec <= 0) return;
        const elapsed = ev.audioTime - cs.barStartAudioTime;
        const frac = (((elapsed / cs.barDurationSec) % 1) + 1) % 1;
        cs.samples.push({ barFraction: frac, rms: ev.peak * 0.85, barIndex: cs.barIndex });
        if (cs.samples.length > 520) cs.samples.splice(0, cs.samples.length - 520);
      },
      onStep: (step) => {
        if (!canvasStateRef.current.isPlaying) return;
        showPulses(step);
        lastAudioTimeRef.current = step.audioTime;
        lastPerfTimeRef.current = performance.now();
        const cs = canvasStateRef.current;

        // Break the active streak once any scheduled PLAY target expires past the late window unplayed
        const patSlots = getPatternSlotsPerBar(patternRef.current);
        const { maxLateSec } = computeMatchWindows(cs.bpm, patSlots);
        let missedAny = false;
        for (const target of targetsRef.current) {
          if (
            !consumedRef.current.has(target.id) &&
            !missedTargetIdsRef.current.has(target.id) &&
            step.audioTime - target.audioTime > maxLateSec
          ) {
            missedTargetIdsRef.current.add(target.id);
            telemetryRef.current.onTargetExpired(target);
            missedAny = true;
          }
        }
        if (missedAny) {
          setSessionStats(recordTimingMiss);
        }

        // Pre-populate target slots ONLY for active PLAY bars (never grade hits during REST bars)
        const ensureBarScheduled = (bIndex: number, bStart: number, bDur: number) => {
          if (scheduledBarsRef.current.has(bIndex)) return;
          scheduledBarsRef.current.add(bIndex);
          const phase = getBarPhase(bIndex, cycleRef.current.playBars, cycleRef.current.restBars);
          if (phase.mode === 'rest') return;
          const slotDur = bDur / patSlots;
          for (let s = 0; s < patSlots; s++) {
            if (isTargetSlot(patternRef.current, s)) {
              targetsRef.current.push({
                id: nextTargetIdRef.current++,
                barIndex: bIndex,
                slotInBar: s,
                audioTime: bStart + s * slotDur,
              });
            }
          }
        };

        // A speed ramp takes effect on the device after the downbeat that
        // requested it. Move future targets to the new grid via bar fractions so
        // 12-slot triplet patterns and 16-slot patterns stay exact.
        if (cs.barDurationSec !== step.barDurationSec) {
          const stepBarPos = step.barIndex + step.slotInBar / SLOTS_PER_BAR;
          for (const target of targetsRef.current) {
            const targetBarPos = target.barIndex + target.slotInBar / patSlots;
            const aheadBars = targetBarPos - stepBarPos;
            if (aheadBars >= 0) {
              target.audioTime = step.audioTime + aheadBars * step.barDurationSec;
            }
          }
        }
        const curPhase = getBarPhase(step.barIndex, cycleRef.current.playBars, cycleRef.current.restBars);
        cs.barIndex = step.barIndex;
        cs.barStartAudioTime = step.barStartTime;
        cs.barDurationSec = step.barDurationSec;
        cs.isRestBar = curPhase.mode === 'rest';

        if (step.slotInBar === 0) {
          if (step.barIndex > lastRampBarRef.current && speedRampConfigRef.current.enabled) {
            const finishedBarIndex = step.barIndex - 1;
            const finishedPhase = getBarPhase(
              finishedBarIndex,
              cycleRef.current.playBars,
              cycleRef.current.restBars,
            );
            lastRampBarRef.current = step.barIndex;
            if (finishedPhase.mode === 'play') {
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
            }
          } else if (step.barIndex < lastRampBarRef.current) {
            lastRampBarRef.current = step.barIndex;
          }
          cs.samples = cs.samples.filter((s) => step.barIndex - s.barIndex <= 1);
          cs.markers = cs.markers.filter((m) => step.barIndex - m.barIndex <= 1);
          targetsRef.current = targetsRef.current.filter((t) => step.audioTime - t.audioTime < 3);
          for (const key of barGradesRef.current.keys()) {
            if (key < step.barIndex) barGradesRef.current.delete(key);
          }
          for (const b of scheduledBarsRef.current) {
            if (b < step.barIndex - 2) scheduledBarsRef.current.delete(b);
          }
          if (consumedRef.current.size > 64 || missedTargetIdsRef.current.size > 64) {
            const liveIds = new Set(targetsRef.current.map((t) => t.id));
            for (const id of consumedRef.current) {
              if (!liveIds.has(id)) consumedRef.current.delete(id);
            }
            for (const id of missedTargetIdsRef.current) {
              if (!liveIds.has(id)) missedTargetIdsRef.current.delete(id);
            }
          }
          setBarPhase(curPhase);
          setSlotGrades({ ...(barGradesRef.current.get(step.barIndex) ?? {}) });
        }

        ensureBarScheduled(step.barIndex, step.barStartTime, step.barDurationSec);
        ensureBarScheduled(
          step.barIndex + 1,
          step.barStartTime + step.barDurationSec,
          step.barDurationSec,
        );
        const displaySlot =
          patSlots === 12
            ? Math.min(11, Math.floor((step.slotInBar / SLOTS_PER_BAR) * 12))
            : step.slotInBar;
        setActiveSlot(displaySlot);
      },
      onAttack: (ev) => {
        const cs = canvasStateRef.current;
        if (!cs.isPlaying || cs.barDurationSec <= 0) return;

        const patSlots = getPatternSlotsPerBar(patternRef.current);
        const { maxLateSec, maxEarlySec } = computeMatchWindows(cs.bpm, patSlots);
        const judgment = matchAttackToTarget(
          ev.audioTime,
          targetsRef.current,
          consumedRef.current,
          maxLateSec,
          maxEarlySec,
        );
        const elapsed = ev.audioTime - cs.barStartAudioTime;
        const barFrac = (((elapsed / cs.barDurationSec) % 1) + 1) % 1;

        if (judgment) {
          if (isClickVerifyingRef.current) {
            setClickSamplesMs((prev) => {
              const next = [...prev, judgment.deltaMs];
              if (next.length >= 8) {
                isClickVerifyingRef.current = false;
                setIsClickVerifying(false);
              }
              return next.slice(0, 8);
            });
          }
          consumedRef.current.add(judgment.targetId);
          cs.markers.push({
            barFraction: barFrac,
            barIndex: judgment.barIndex,
            grade: judgment.grade,
            deltaMs: judgment.deltaMs,
          });
          const nextBarGrades = {
            ...(barGradesRef.current.get(judgment.barIndex) ?? {}),
            [judgment.slotInBar]: judgment.grade,
          };
          barGradesRef.current.set(judgment.barIndex, nextBarGrades);
          if (judgment.barIndex === cs.barIndex) {
            setSlotGrades(nextBarGrades);
          }
          setSessionStats((prev) => recordTimingHit(prev, judgment));
          setRecentJudgments((prev) => [...prev.slice(-(MAX_RECENT_JUDGMENTS - 1)), judgment]);
          telemetryRef.current.onAttackMatched(judgment, cs.barDurationSec);
          setFatigueDrift(telemetryRef.current.getFatigueDrift());
          setHintThreshold(telemetryRef.current.shouldShowThresholdHint() ? cs.threshold : null);
        } else if (!cs.isRestBar) {
          // Flush targets that already passed maxLateSec before the next step tick so a
          // late dead-zone attack is attributed once instead of double-penalized.
          for (const target of targetsRef.current) {
            if (
              !consumedRef.current.has(target.id) &&
              !missedTargetIdsRef.current.has(target.id) &&
              ev.audioTime - target.audioTime > maxLateSec
            ) {
              missedTargetIdsRef.current.add(target.id);
              telemetryRef.current.onTargetExpired(target);
            }
          }
          // Ignore stray noise or string muting during REST bars; break streak and log stray off-grid hits during PLAY bars
          const nearestSlot = Math.round(barFrac * patSlots) % patSlots;
          cs.markers.push({ barFraction: barFrac, barIndex: cs.barIndex, grade: 'off', deltaMs: null });
          setSessionStats(recordTimingMiss);
          telemetryRef.current.onStrayAttack(
            ev.audioTime,
            cs.barIndex,
            nearestSlot,
            isTargetSlot(patternRef.current, nearestSlot),
            cs.barDurationSec,
          );
          setFatigueDrift(telemetryRef.current.getFatigueDrift());
          setHintThreshold(telemetryRef.current.shouldShowThresholdHint() ? cs.threshold : null);
        }
      },
      onRecovered: (status) => {
        if (!mountedRef.current) return;
        const wasPlaying = canvasStateRef.current.isPlaying;
        resetBarClock();
        setEngineError(null);
        setEngineRunning(status.running);
        setHalReport(status.hal ?? null);
        setIsPlaying(status.metronomePlaying);
        canvasStateRef.current.isPlaying = status.metronomePlaying;
        if (wasPlaying !== status.metronomePlaying) {
          onPlayingChangeRef.current?.(status.metronomePlaying);
        }
        const actualBuf = status.hal?.bufferFrames;
        if (actualBuf && (RHYTHM_BUFFER_OPTIONS as readonly number[]).includes(actualBuf)) {
          setBufferFrames(actualBuf);
          updateExercisePrefs('gallop', { bufferFrames: actualBuf });
        }
      },
      onError: (message) => {
        if (!mountedRef.current) return;
        const wasPlaying = canvasStateRef.current.isPlaying;
        setEngineRunning(false);
        setIsPlaying(false);
        canvasStateRef.current.isPlaying = false;
        if (wasPlaying) {
          onPlayingChangeRef.current?.(false);
        }
        resetBarClock();
        setEngineError(message);
      },
    })
      .then((fn) => {
        if (cancelled) {
          fn();
          return;
        }
        cleanup = fn;
      })
      .catch(() => {
        // Ignore listener setup errors if unmounted or unavailable
      });

    return () => {
      cancelled = true;
      clearPulseTimers();
      cleanup?.();
    };
  }, [clearPulseTimers, resetBarClock, updateExercisePrefs]);

  const setPlayingState = useCallback(
    (next: boolean, notifyParent: boolean) => {
      if (isConnecting || !engineRunning) {
        if (!notifyParent) {
          pendingStartOnConnectRef.current = next && isConnecting;
        }
        return;
      }
      pendingStartOnConnectRef.current = false;
      if (canvasStateRef.current.isPlaying === next) return;
      if (next) {
        stopAllWebMetronomes();
      }
      setIsPlaying(next);
      canvasStateRef.current.isPlaying = next;
      if (notifyParent) {
        onPlayingChangeRef.current?.(next);
      }
      if (next) {
        resetBarClock();
        telemetryRef.current.noteBpm(liveParamsRef.current.bpm);
      } else {
        clearPulseTimers();
        setActiveSlot(-1);
        telemetryRef.current.onPauseOrStop();
      }
      void setNativeMetronomeRunning(next);
    },
    [clearPulseTimers, engineRunning, isConnecting, resetBarClock],
  );

  const togglePlay = useCallback(() => {
    setPlayingState(!canvasStateRef.current.isPlaying, true);
  }, [setPlayingState]);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => setPlayingState(next, false));
    return () => onRegisterTransport(null);
  }, [onRegisterTransport, setPlayingState]);

  useScreenShortcuts('metronome', togglePlay, engineRunning && !isConnecting);

  useEffect(() => {
    return () => {
      if (justLoggedTimerRef.current !== null) {
        window.clearTimeout(justLoggedTimerRef.current);
        justLoggedTimerRef.current = null;
      }
    };
  }, []);

  const updateBpm = useCallback(
    (next: number, trackTelemetry = true) => {
      const clamped = Math.max(40, Math.min(240, Math.round(next)));
      setBpm(clamped);
      if (trackTelemetry) {
        telemetryRef.current.noteBpm(clamped);
      }
      setSpeedRampState((prev) => {
        const nextState = {
          ...prev,
          currentValue: clamped,
          reachedTarget: clamped >= speedRampConfigRef.current.targetValue,
        };
        speedRampStateRef.current = nextState;
        return nextState;
      });
      canvasStateRef.current.bpm = clamped;
      if (trackTelemetry) rememberExerciseBpm(bpmId, clamped);
      void updateNativeAudioParams({ bpm: clamped });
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

  const handleSelectPattern = (nextId: RhythmPatternId) => {
    const nextPat = getRhythmPattern(nextId);
    setPatternId(nextId);
    if (bpmId === pattern.linkedExerciseId) updateExercisePrefs('gallop', { patternId: nextId });
    const nextBpm = data.lastBpmByExercise[getRhythmBpmId(nextPat, definition)] ?? nextPat.defaultBpm;
    updateBpm(nextBpm, false);
    setSessionStats(createEmptyTimingStats());
    setFatigueDrift(null);
    setRecentJudgments([]);
    setHintThreshold(null);
    setSlotGrades({});
    targetsRef.current = [];
    scheduledBarsRef.current.clear();
    consumedRef.current.clear();
    missedTargetIdsRef.current.clear();
    barGradesRef.current.clear();
    canvasStateRef.current.markers = [];
  };

  const handleClickSubdivisionChange = (nextSub: ClickSubdivision) => {
    if (clickPattern) setClickPattern(undefined);
    updateExercisePrefs('gallop', { clickSubdivision: nextSub });
    if (nextSub === '1/4') setMetronomeSubdivision(1);
    else if (nextSub === '1/8') setMetronomeSubdivision(2);
    else if (nextSub === '1/16') setMetronomeSubdivision(4);
  };

  const handleCycleChange = (nextPlayBars: number, nextRestBars: number) => {
    updateExercisePrefs('gallop', { playBars: nextPlayBars, restBars: nextRestBars });
  };

  const recentStats = useMemo(() => computeTimingStats(recentJudgments), [recentJudgments]);
  useEffect(() => {
    recentAccuracyRef.current = recentJudgments.length > 0 ? recentStats.onGridPercent : null;
  }, [recentJudgments.length, recentStats.onGridPercent]);

  const nativeRhythmSpec = useMemo(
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
    spec: nativeRhythmSpec,
    sessionKey: `${nativeRhythmSpec.itemId}:${workoutContext?.workoutId ?? 'standalone'}`,
    onSessionReset: () => {
      telemetryRef.current.reset(0);
      setFatigueDrift(null);
      setHintThreshold(null);
    },
    getMetrics: () => ({
      ...telemetryRef.current.toMetrics(bpm),
      targetBpm: pattern.graduationBpm,
      usedGuitarInput: engineRunning,
      usedSpeedRamp: speedRampConfig.enabled,
      detail: `${bpm} BPM · ${clickLabel}`,
    }),
  });
  const exerciseStats = getExerciseStats(bpmId, data.bpmLogs);

  const handleResetTiming = useCallback(() => {
    setSessionStats(createEmptyTimingStats());
    setFatigueDrift(null);
    setRecentJudgments([]);
    setHintThreshold(null);
    setSlotGrades({});
    // Mark all already-scheduled targets up to the current clock as missed/ignored so
    // pre-Reset expired slots cannot immediately break the next post-Reset streak.
    const nowAudio = canvasStateRef.current.getCurrentAudioTime();
    for (const target of targetsRef.current) {
      if (target.audioTime <= nowAudio) {
        missedTargetIdsRef.current.add(target.id);
      }
    }
    barGradesRef.current.clear();
    canvasStateRef.current.markers = [];
    telemetryRef.current.onPauseOrStop();
    telemetryRef.current.resetThresholdHintWindow();
  }, []);

  const handleChangeFineTrimMs = useCallback(
    (nextMs: number) => {
      const clamped = Math.round(Math.max(-100, Math.min(100, nextMs)) * 10) / 10;
      updateExercisePrefs('gallop', { fineTrimMs: clamped });
      if (engineRunning) {
        void updateNativeAudioParams({ fineTrimMs: clamped }).catch(() => {});
      }
    },
    [engineRunning, updateExercisePrefs],
  );

  const handleChangeBufferFrames = useCallback(
    (frames: number) => {
      setBufferFrames(frames);
      updateExercisePrefs('gallop', { bufferFrames: frames });
      const route = activeRouteRef.current;
      const params = liveParamsRef.current;
      void startCoreAudio({
        inDev: route.inputDevice,
        outDev: route.outputDevice,
        buf: frames,
        chMode: route.channelMode,
        curBpm: params.bpm,
        gate: params.threshold,
        trim: params.fineTrimMs,
        snd: params.sound,
        accentSound: params.accentSound,
        clickSub: params.clickSubdivision,
        clickPulses: params.clickPulses,
      });
    },
    [startCoreAudio, updateExercisePrefs],
  );

  const handleToggleClickVerify = useCallback(() => {
    setIsClickVerifying((prev) => {
      const next = !prev;
      isClickVerifyingRef.current = next;
      if (next) {
        setClickSamplesMs([]);
        if (!canvasStateRef.current.isPlaying) {
          setPlayingState(true, true);
        }
      }
      return next;
    });
  }, [setPlayingState]);

  const slotsPerBar = getPatternSlotsPerBar(pattern);
  const slotsPerBeat = slotsPerBar / 4;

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
          <p className={styles.cardHint}>{t('rhythm.clockHint')}</p>
        </div>
        <MetronomeSoundPicker value={sound} accentSound={accentSound} onChange={(next, accent) => {
          if (clickPattern) setClickPattern({ ...clickPattern, sound: next, accentSound: accent });
          else setMetronomeSound(next, accent);
        }} />
      </div>

      {engineError && (
        <div className={styles.errorBox} role="alert">
          {engineError}
        </div>
      )}

      <div className={styles.transportRow}>
        <Button
          variant="primary"
          size="md"
          icon={isPlaying ? 'stop' : 'play_arrow'}
          className={styles.startBtn}
          disabled={isConnecting || !engineRunning}
          onClick={togglePlay}
        >
          {t(isPlaying ? 'common.stop' : 'common.start')}
        </Button>
        <Button
          variant={justLogged ? 'primary' : 'secondary'}
          size="md"
          icon={justLogged ? 'check' : 'bookmark_add'}
          className="mono-tabular"
          style={{ minInlineSize: '7.4rem' }}
          onClick={() => {
            const note = `CoreAudio ${pattern.title} (${sessionStats.onGridPercent}% on-grid)`;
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
          }}
        >
          {justLogged ? t('metronome.logged') : t('metronome.logBpm', { bpm })}
        </Button>
        <GallopTempoControls bpm={bpm} onBpmChange={updateBpm} />
      </div>

      <MobileDisclosure
        label={t('rhythm.clickCycle')}
        summaryHint={`${clickLabel} · ${playBars}/${restBars}`}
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
                    title={t(sub.titleKey)}
                    className={`${styles.soundChip} ${checked ? styles.soundChipActive : ''}`}
                    onClick={() => handleClickSubdivisionChange(sub.value)}
                  >
                    {sub.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.calibrateRow}>
            <span className={styles.calHint}>{t('rhythm.playCycle')}</span>
            <div
              className={styles.soundChips}
              role="radiogroup"
              aria-label={t('rhythm.playCycle')}
              onKeyDown={radioNav.onKeyDown}
            >
              {BAR_CYCLE_PRESETS.map((preset, idx) => {
                const isSelected = playBars === preset.playBars && restBars === preset.restBars;
                const hasCycleChecked = BAR_CYCLE_PRESETS.some(
                  (p) => playBars === p.playBars && restBars === p.restBars,
                );
                return (
                  <button
                    key={preset.label}
                    type="button"
                    role="radio"
                    tabIndex={radioNav.getTabIndex(isSelected, idx, hasCycleChecked)}
                    aria-checked={isSelected}
                    className={`${styles.soundChip} ${isSelected ? styles.soundChipActive : ''}`}
                    onClick={() => handleCycleChange(preset.playBars, preset.restBars)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.cycleCustomRow}>
            <label className={styles.cycleSelect}>
              <span>{t('rhythm.playBars')}</span>
              <select
                value={playBars}
                onChange={(e) => handleCycleChange(Number(e.target.value), restBars)}
              >
                {[1, 2, 3, 4, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.cycleSelect}>
              <span>{t('rhythm.restBars')}</span>
              <select
                value={restBars}
                onChange={(e) => handleCycleChange(playBars, Number(e.target.value))}
              >
                {[0, 1, 2, 4].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? t('metronome.noAccent') : n}
                  </option>
                ))}
              </select>
            </label>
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
        bar={isPlaying ? pulse?.bar : 0}
        tick={isPlaying ? pulse?.tick : undefined}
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
                <Badge tone="accent">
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
            <div className={styles.badges}>
              <h3 className={styles.cardHeading}>{t('rhythm.waveformTitle')}</h3>
              <Badge
                className="mono-tabular"
                tone={!isPlaying ? 'neutral' : barPhase.mode === 'rest' ? 'info' : 'success'}
              >
                <span
                  style={
                    isPlaying && !isPhone
                      ? {
                          display: 'inline-block',
                          minInlineSize: '13.5rem',
                          textAlign: 'center',
                          whiteSpace: 'nowrap',
                        }
                      : { whiteSpace: 'nowrap' }
                  }
                >
                  {!isPlaying
                    ? 'IDLE'
                    : barPhase.mode === 'rest'
                      ? `REST · Bar ${barPhase.barInPhase}/${barPhase.phaseLength}${activeSlot >= Math.round(slotsPerBar * 0.75) ? ' · GET READY!' : ''}`
                      : restBars > 0
                        ? `PLAY · Bar ${barPhase.barInPhase}/${barPhase.phaseLength}`
                        : 'PLAYING'}
                </span>
              </Badge>
            </div>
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
          data-slots={slotsPerBar}
          role="group"
          aria-label={t('rhythm.meterStep')}
        >
          {Array.from({ length: slotsPerBar }, (_, slot) => {
            const isTarget = isTargetSlot(pattern, slot);
            const isCurrent = isPlaying && activeSlot === slot;
            const grade = slotGrades[slot];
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
                <span className="mono-tabular">{getPatternSlotLabel(pattern, slot)}</span>
              </div>
            );
          })}
        </div>
      </Card>

      {timingCard}

      {metronomeCard}

      <LatencyTestBench
        hal={halReport}
        bufferFrames={bufferFrames}
        fineTrimMs={fineTrimMs}
        isEngineRunning={engineRunning}
        isClickVerifying={isClickVerifying}
        clickSamplesMs={clickSamplesMs}
        onChangeBufferFrames={handleChangeBufferFrames}
        onChangeFineTrimMs={handleChangeFineTrimMs}
        onRunLoopback={runNativeLoopbackTest}
        onToggleClickVerify={handleToggleClickVerify}
      />
    </div>
  );
}

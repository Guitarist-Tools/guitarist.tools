import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { nativeRhythmPulses } from '../../audio/nativeRhythmPulses';
import { trainerPulses, type TrainerPulsePosition } from '../../audio/trainerPulse';
import { STUDIO_TICKS_PER_WHOLE } from '../../domain/studioMetronome';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { blocksAppShortcut } from '../../utils/keyboardShortcuts';
import { useCallback, useContext, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { ExerciseIdentity, usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { deriveAudioInputConfig } from '../../domain/dspConfig';
import { formatSixteenthSlotLabel } from '../../domain/practiceActivity';
import { RhythmTelemetryAccumulator } from '../../domain/telemetryAccumulators';
import type { MetronomeSound } from '../../domain/types';
import {
  BAR_CYCLE_PRESETS,
  computeMatchWindows,
  computeTimingStats,
  getBarPhase,
  getRhythmBpmId,
  getRhythmPattern,
  isTargetSlot,
  matchAttackToTarget,
  RHYTHM_PATTERNS,
  type BarPhaseInfo,
  type HitJudgment,
  type RhythmPatternId,
  type ScheduledTarget,
} from '../../domain/rhythm';
import { hasAdvancedAudioDevices } from '../../audio/audioDeviceFormatting';
import { RHYTHM_BUFFER_OPTIONS } from '../../audio/nativeBufferDefaults';
import { AudioDeviceSelectOptions } from '../audio/AudioDeviceSelectOptions';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import {
  clampMonitorGain,
  hydrateNativeAudioPrefsFromDesktop,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  runNativeLoopbackTest,
  saveNativeAudioPrefs,
  setNativeMetronomeRunning,
  startNativeAudioEngine,
  startRhythmDiagnostics,
  stopNativeAudioEngine,
  stopRhythmDiagnostics,
  subscribeNativeAudioEvents,
  subscribeNativeAudioPrefs,
  updateNativeAudioParams,
  type ClickSubdivision,
  type HalLatencyReport,
  type NativeAudioDeviceList,
  type NativeStepEvent,
  type RhythmDiagnosticSummary,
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
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { RhythmSyncCanvas, type RhythmCanvasStateRef } from './RhythmSyncCanvas';
import { TimingTelemetryCard } from './TimingTelemetryCard';
import { LatencyTestBench } from './LatencyTestBench';
import styles from './RhythmSyncMonitor.module.css';

const SOUNDS: readonly { value: MetronomeSound; labelKey: TranslationKey }[] = [
  { value: 'woodblock', labelKey: 'metronome.wood' },
  { value: 'synth', labelKey: 'metronome.click' },
  { value: 'cowbell', labelKey: 'metronome.bell' },
];

const CLICK_SUBDIVISIONS: readonly { value: ClickSubdivision; label: string; titleKey: TranslationKey }[] = [
  { value: '1/2', label: '1/2', titleKey: 'rhythm.subdivHalfTitle' },
  { value: '1/4', label: '1/4', titleKey: 'rhythm.subdivQuarterTitle' },
  { value: '1/8', label: '1/8', titleKey: 'rhythm.subdivEighthTitle' },
  { value: '1/16', label: '1/16', titleKey: 'rhythm.subdivSixteenthTitle' },
];

const SLOTS_PER_BAR = 16;
const TICKS_PER_SLOT = STUDIO_TICKS_PER_WHOLE / SLOTS_PER_BAR;
const MAX_JUDGMENTS = 64;

/** Native Rust CoreAudio rhythm sync monitor for near-zero-latency macOS desktop practice. */
export function NativeCoreAudioSync({
  initialPatternId,
  initialBpm,
  workoutContext,
}: {
  initialPatternId?: RhythmPatternId;
  initialBpm?: number;
  workoutContext?: WorkoutContext;
}) {
  useScreenShortcuts('metronome');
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
  const thresholdSliderId = useId();
  const thresholdHintId = useId();
  const endpointsLabelId = useId();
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

  const [devices, setDevices] = useState<NativeAudioDeviceList | null>(null);
  const [showAdvancedEndpoints, setShowAdvancedEndpoints] = useState(false);
  const [inputDevice, setInputDevice] = useState<string>('');
  const [outputDevice, setOutputDevice] = useState<string>('');
  const [bufferFrames, setBufferFrames] = useState<number>(savedGallop.bufferFrames);
  const [channelMode, setChannelMode] = useState<string>('auto');
  const [monitorEnabled, setMonitorEnabled] = useState<boolean>(
    () => loadNativeAudioPrefs().monitorEnabled,
  );
  const [monitorGain, setMonitorGain] = useState<number>(() => loadNativeAudioPrefs().monitorGain);
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const clickSubdivision = savedGallop.clickSubdivision;
  const clickLabel = clickPattern ? t('metronome.pulsePattern') : `${clickSubdivision} ${t('metronome.click')}`;
  const sound = clickPattern?.sound ?? data.metronomeSound;
  const clickPulses = useMemo(() => nativeRhythmPulses(clickPattern), [clickPattern]);
  // Positions are stable across bars, even when dotted pulses change state.
  const pulseGrid = useMemo(() => clickPattern ? trainerPulses(clickPattern, 4, 0) : [], [clickPattern]);
  const [threshold, setThreshold] = useState<number>(savedGallop.threshold);
  const [fineTrimMs, setFineTrimMs] = useState<number>(savedGallop.fineTrimMs);

  const [engineRunning, setEngineRunning] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [hal, setHal] = useState<HalLatencyReport | null>(null);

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
  const telemetryRef = useRef<RhythmTelemetryAccumulator>(new RhythmTelemetryAccumulator());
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
  const [judgments, setJudgments] = useState<HitJudgment[]>([]);
  const [lastJudgment, setLastJudgment] = useState<HitJudgment | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const justLoggedTimerRef = useRef<number | null>(null);

  const [isClickVerifying, setIsClickVerifying] = useState(false);
  const [clickSamplesMs, setClickSamplesMs] = useState<number[]>([]);
  const clickVerifyRef = useRef(false);
  const effectiveClickSubdivision: ClickSubdivision = isClickVerifying ? '1/4' : clickSubdivision;
  const effectiveClickPulses = useMemo(
    () => (isClickVerifying ? [] : clickPulses),
    [clickPulses, isClickVerifying],
  );

  const [diagRecording, setDiagRecording] = useState(false);
  const [diagCountdown, setDiagCountdown] = useState(0);
  const [diagSummary, setDiagSummary] = useState<RhythmDiagnosticSummary | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const diagTimerRef = useRef<number | null>(null);

  const mountedRef = useRef(true);
  const levelBarRef = useRef<HTMLDivElement | null>(null);
  const chBarRefs = useRef<(HTMLDivElement | null)[]>([null, null, null, null]);
  const patternRef = useRef(pattern);
  const cycleRef = useRef({ playBars, restBars });
  const targetsRef = useRef<ScheduledTarget[]>([]);
  const scheduledBarsRef = useRef<Set<number>>(new Set());
  const consumedRef = useRef<Set<number>>(new Set());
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
    patternRef.current = pattern;
  }, [pattern]);

  useEffect(() => {
    cycleRef.current = { playBars, restBars };
    scheduledBarsRef.current.clear();
    targetsRef.current = [];
  }, [playBars, restBars]);

  useEffect(() => {
    if (engineRunning) {
      void updateNativeAudioParams({
        clickSubdivision: effectiveClickSubdivision,
        clickPulses: effectiveClickPulses,
        soundType: sound,
        pitchWindowMs: dspConfig.pitchWindowMs,
        minPitchHz: dspConfig.minPitchHz,
        onsetProfile: dspConfig.onsetProfile,
      });
    }
  }, [dspConfig, effectiveClickPulses, effectiveClickSubdivision, engineRunning, sound]);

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
      const delay = (tick - start) * step.barDurationSec / STUDIO_TICKS_PER_WHOLE;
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
    barGradesRef.current.clear();
    canvasStateRef.current.samples = [];
    canvasStateRef.current.markers = [];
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
        setEngineRunning(status.running);
        setIsPlaying(status.metronomePlaying);
        canvasStateRef.current.isPlaying = status.metronomePlaying;
        if (!status.metronomePlaying) {
          setActiveSlot(-1);
        }
        setHal(status.hal);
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
        setEngineRunning(false);
        setIsPlaying(false);
        canvasStateRef.current.isPlaying = false;
        setActiveSlot(-1);
        setEngineError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) {
          setIsConnecting(false);
        }
      }
    },
    [updateExercisePrefs],
  );

  // Discover native audio devices & auto-connect to saved preference or any connected guitar interface/modeler
  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void Promise.all([
      hydrateNativeAudioPrefsFromDesktop().catch(() => loadNativeAudioPrefs()),
      listNativeAudioDevices(),
    ])
      .then(([hydratedPrefs, list]) => {
        if (!active) return;
        setDevices(list);
        const prefs = hydratedPrefs ?? loadNativeAudioPrefs();
        const hasSavedIn = prefs.inputDevice && list.inputs.some((d) => d.name === prefs.inputDevice);
        const hasSavedOut = prefs.outputDevice && list.outputs.some((d) => d.name === prefs.outputDevice);
        const recIn = (hasSavedIn ? prefs.inputDevice : null) ?? list.recommendedInput ?? list.inputs[0]?.name ?? '';
        const recOut = (hasSavedOut ? prefs.outputDevice : null) ?? list.recommendedOutput ?? list.outputs[0]?.name ?? '';
        const inMeta = list.inputs.find((d) => d.name === recIn);
        const bestCh =
          prefs.channelMode !== 'auto'
            ? prefs.channelMode
            : inMeta?.isFractal && inMeta.channels >= 3
              ? 'ch3-4'
              : 'auto';
        setInputDevice(recIn);
        setOutputDevice(recOut);
        setChannelMode(bestCh);
        setMonitorEnabled(prefs.monitorEnabled);
        setMonitorGain(prefs.monitorGain);
        void startCoreAudio({
          inDev: recIn,
          outDev: recOut,
          buf: bufferFrames,
          chMode: bestCh,
          curBpm: bpm,
          gate: threshold,
          trim: fineTrimMs,
          snd: sound,
          clickSub: effectiveClickSubdivision,
          clickPulses: effectiveClickPulses,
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
      void stopNativeAudioEngine().catch(() => {});
    };
    // Run once on mount to auto-connect Fractal AM4 / CoreAudio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return subscribeNativeAudioPrefs((prefs) => {
      setMonitorEnabled(prefs.monitorEnabled);
      setMonitorGain(prefs.monitorGain);
      void updateNativeAudioParams({
        monitorEnabled: prefs.monitorEnabled,
        monitorGain: prefs.monitorGain,
      }).catch(() => {});
    });
  }, []);

  // Subscribe to real-time Rust CoreAudio events
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void subscribeNativeAudioEvents({
      onFrame: (ev) => {
        lastAudioTimeRef.current = ev.audioTime;
        lastPerfTimeRef.current = performance.now();
        if (levelBarRef.current) {
          // Use peak level scaled for Dry DI readability (0.15 full-scale)
          const pct = Math.min(100, Math.round((ev.peak / 0.15) * 100));
          levelBarRef.current.style.inlineSize = `${pct}%`;
        }
        if (ev.channelPeaks) {
          for (let i = 0; i < 4; i++) {
            const el = chBarRefs.current[i];
            if (el) {
              const p = Math.min(100, Math.round(((ev.channelPeaks[i] ?? 0) / 0.18) * 100));
              el.style.inlineSize = `${p}%`;
            }
          }
        }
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

        // Pre-populate target slots ONLY for active PLAY bars (never grade hits during REST bars)
        const ensureBarScheduled = (bIndex: number, bStart: number, bDur: number) => {
          if (scheduledBarsRef.current.has(bIndex)) return;
          scheduledBarsRef.current.add(bIndex);
          const phase = getBarPhase(bIndex, cycleRef.current.playBars, cycleRef.current.restBars);
          if (phase.mode === 'rest') return;
          const slotDur = bDur / SLOTS_PER_BAR;
          for (let s = 0; s < SLOTS_PER_BAR; s++) {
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
        // requested it. Move future targets to the new grid without regrading
        // an already consumed slot or losing late hits on the previous one.
        if (cs.barDurationSec !== step.barDurationSec) {
          for (const target of targetsRef.current) {
            const ahead = (target.barIndex - step.barIndex) * SLOTS_PER_BAR + target.slotInBar - step.slotInBar;
            if (ahead >= 0) target.audioTime = step.audioTime + ahead * step.barDurationSec / SLOTS_PER_BAR;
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
          if (consumedRef.current.size > 64) {
            const liveIds = new Set(targetsRef.current.map((t) => t.id));
            for (const id of consumedRef.current) {
              if (!liveIds.has(id)) consumedRef.current.delete(id);
            }
          }
          setBarPhase(curPhase);
          setSlotGrades({ ...(barGradesRef.current.get(step.barIndex) ?? {}) });
        }

        ensureBarScheduled(step.barIndex, step.barStartTime, step.barDurationSec);
        ensureBarScheduled(step.barIndex + 1, step.barStartTime + step.barDurationSec, step.barDurationSec);
        setActiveSlot(step.slotInBar);
      },
      onAttack: (ev) => {
        const cs = canvasStateRef.current;
        if (!cs.isPlaying || cs.barDurationSec <= 0) return;

        if (clickVerifyRef.current) {
          const beatSec = 60 / cs.bpm;
          const beatIdx = Math.round((ev.audioTime - cs.barStartAudioTime) / beatSec);
          const expected = cs.barStartAudioTime + beatIdx * beatSec;
          const offsetMs = Math.round((ev.audioTime - expected) * 1000 * 10) / 10;
          if (Math.abs(offsetMs) <= 120) {
            setClickSamplesMs((prev) => {
              const next = [...prev, offsetMs];
              if (next.length >= 8) {
                clickVerifyRef.current = false;
                setIsClickVerifying(false);
              }
              return next;
            });
          }
          return;
        }

        const { maxLateSec, maxEarlySec } = computeMatchWindows(cs.bpm);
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
          setLastJudgment(judgment);
          if (judgment.barIndex === cs.barIndex) {
            setSlotGrades(nextBarGrades);
          }
          setJudgments((prev) => [...prev.slice(-(MAX_JUDGMENTS - 1)), judgment]);
          telemetryRef.current.recordHit({
            grade: judgment.grade,
            deltaMs: judgment.deltaMs,
            slotLabel:
              judgment.grade === 'off' ? `Beat ${formatSixteenthSlotLabel(judgment.slotInBar)}` : undefined,
          });
        } else if (!cs.isRestBar) {
          // Ignore stray noise or string muting during REST bars so accuracy & streaks stay pure
          cs.markers.push({ barFraction: barFrac, barIndex: cs.barIndex, grade: 'off', deltaMs: null });
        }
      },
      onRecovered: (status) => {
        if (!mountedRef.current) return;
        resetBarClock();
        setEngineError(null);
        setEngineRunning(status.running);
        setIsPlaying(status.metronomePlaying);
        canvasStateRef.current.isPlaying = status.metronomePlaying;
        setHal(status.hal);
        const actualBuf = status.hal?.bufferFrames;
        if (actualBuf && (RHYTHM_BUFFER_OPTIONS as readonly number[]).includes(actualBuf)) {
          setBufferFrames(actualBuf);
          updateExercisePrefs('gallop', { bufferFrames: actualBuf });
        }
      },
      onError: (message) => {
        if (!mountedRef.current) return;
        setEngineRunning(false);
        setIsPlaying(false);
        canvasStateRef.current.isPlaying = false;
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

  const togglePlay = useCallback(() => {
    if (isConnecting || !engineRunning) return;
    const next = !isPlaying;
    if (next) {
      stopAllWebMetronomes();
    }
    setIsPlaying(next);
    canvasStateRef.current.isPlaying = next;
    if (next) {
      resetBarClock();
    } else {
      clearPulseTimers();
      setActiveSlot(-1);
    }
    void setNativeMetronomeRunning(next);
  }, [clearPulseTimers, engineRunning, isConnecting, isPlaying, resetBarClock]);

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

  const handleStopDiagnostics = useCallback(async () => {
    if (diagTimerRef.current !== null) {
      window.clearInterval(diagTimerRef.current);
      diagTimerRef.current = null;
    }
    setDiagRecording(false);
    setDiagCountdown(0);
    try {
      const summary = await stopRhythmDiagnostics();
      if (!mountedRef.current) return;
      setDiagSummary(summary);
      setDiagError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setDiagError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleToggleDiagnostics = useCallback(async () => {
    if (diagRecording) {
      await handleStopDiagnostics();
      return;
    }
    setDiagError(null);
    setDiagSummary(null);
    try {
      if (!isPlaying) {
        togglePlay();
      }
      await startRhythmDiagnostics(patternId, 10);
      if (!mountedRef.current) {
        void stopRhythmDiagnostics().catch(() => {});
        return;
      }
      setDiagRecording(true);
      let remaining = 10;
      setDiagCountdown(remaining);
      if (diagTimerRef.current !== null) {
        window.clearInterval(diagTimerRef.current);
      }
      diagTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          void handleStopDiagnostics();
        } else {
          setDiagCountdown(remaining);
        }
      }, 1000);
    } catch (err) {
      if (!mountedRef.current) return;
      setDiagRecording(false);
      setDiagError(err instanceof Error ? err.message : String(err));
    }
  }, [diagRecording, handleStopDiagnostics, isPlaying, patternId, togglePlay]);

  useEffect(() => {
    return () => {
      if (diagTimerRef.current !== null) {
        window.clearInterval(diagTimerRef.current);
        diagTimerRef.current = null;
      }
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

  const handleRestartWith = (patch: { inDev?: string; outDev?: string; buf?: number; chMode?: string }) => {
    const nextIn = patch.inDev ?? inputDevice;
    const nextOut = patch.outDev ?? outputDevice;
    const nextBuf = patch.buf ?? bufferFrames;
    const nextCh = patch.chMode ?? channelMode;
    setInputDevice(nextIn);
    setOutputDevice(nextOut);
    setBufferFrames(nextBuf);
    setChannelMode(nextCh);
    void startCoreAudio({
      inDev: nextIn,
      outDev: nextOut,
      buf: nextBuf,
      chMode: nextCh,
      curBpm: bpm,
      gate: threshold,
      trim: fineTrimMs,
      snd: sound,
      clickSub: effectiveClickSubdivision,
      clickPulses: effectiveClickPulses,
    });
  };

  const handleSelectPattern = (nextId: RhythmPatternId) => {
    const nextPat = getRhythmPattern(nextId);
    setPatternId(nextId);
    if (bpmId === pattern.linkedExerciseId) updateExercisePrefs('gallop', { patternId: nextId });
    const nextBpm = data.lastBpmByExercise[getRhythmBpmId(nextPat, definition)] ?? nextPat.defaultBpm;
    updateBpm(nextBpm, false);
    setJudgments([]);
    setLastJudgment(null);
    setSlotGrades({});
    targetsRef.current = [];
    scheduledBarsRef.current.clear();
    consumedRef.current.clear();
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

  const stats = computeTimingStats(judgments);
  useEffect(() => {
    recentAccuracyRef.current = judgments.length > 0 ? stats.onGridPercent : null;
  }, [judgments.length, stats.onGridPercent]);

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
    onSessionReset: () => telemetryRef.current.reset(0),
    getMetrics: () => ({
      ...telemetryRef.current.toMetrics(bpm),
      targetBpm: pattern.graduationBpm,
      usedGuitarInput: engineRunning,
      usedSpeedRamp: speedRampConfig.enabled,
      detail: `${bpm} BPM · ${clickLabel}`,
    }),
  });
  const exerciseStats = getExerciseStats(bpmId, data.bpmLogs);
  const gatePercent = Math.min(100, Math.round((threshold / 0.15) * 100));

  return (
    <div className={styles.wrapper}>
      <Card className={styles.patternCard}>
        <div className={styles.patternHeader}>
          <div>
            <div className={styles.badges}>
              {!isPhone && (
                <Badge tone="success">
                  {hal?.driverBackend ?? devices?.driverBackend ?? t('rhythm.native')}
                </Badge>
              )}
              <Badge tone="neutral">{t('rhythm.goalBpm', { bpm: pattern.graduationBpm })}</Badge>
              {exerciseStats.bestBpm && <Badge tone="accent">{t('stats.kpi.pb')} {exerciseStats.bestBpm} BPM</Badge>}
            </div>
            <h2 className={styles.patternTitle}>{pattern.title}</h2>
            <p className={styles.patternSub}>{pattern.subtitle}</p>
          </div>
          <SegmentedControl<RhythmPatternId>
            ariaLabel={t('rhythm.pattern')}
            value={patternId}
            onChange={handleSelectPattern}
            options={RHYTHM_PATTERNS.map((p) => ({
              value: p.id,
              label: isPhone ? p.shortLabel.replace(/\s*\(.*\)$/, '') : p.shortLabel,
            }))}
          />
        </div>
      </Card>

      <Card className={styles.scopeCard}>
        <div className={styles.scopeHeader}>
          <div>
            <div className={styles.badges}>
              <h3 className={styles.cardHeading}>{t('rhythm.waveformTitle')}</h3>
              <Badge
                className="mono-tabular"
                tone={!isPlaying ? 'neutral' : barPhase.mode === 'rest' ? 'info' : 'success'}
              >
                <span
                  style={
                    isPlaying && !isPhone
                      ? { display: 'inline-block', minInlineSize: '13.5rem', textAlign: 'center', whiteSpace: 'nowrap' }
                      : { whiteSpace: 'nowrap' }
                  }
                >
                  {!isPlaying
                    ? 'IDLE'
                    : barPhase.mode === 'rest'
                      ? `REST · Bar ${barPhase.barInPhase}/${barPhase.phaseLength}${activeSlot >= 12 ? ' · GET READY!' : ''}`
                      : restBars > 0
                        ? `PLAY · Bar ${barPhase.barInPhase}/${barPhase.phaseLength}`
                        : 'PLAYING'}
                </span>
              </Badge>
            </div>
            <p className={styles.cardHint}>{pattern.coachingTip}</p>
          </div>
          <div className={styles.legendRow}>
            <span className={styles.legendItem}><span className={`${styles.dot} ${styles.dotTight}`} /> {t('rhythm.tight')}</span>
            <span className={styles.legendItem}><span className={`${styles.dot} ${styles.dotClose}`} /> {t('rhythm.close')}</span>
            <span className={styles.legendItem}><span className={`${styles.dot} ${styles.dotOff}`} /> {t('rhythm.offGrid')}</span>
          </div>
        </div>

        <RhythmSyncCanvas pattern={pattern} stateRef={canvasStateRef} isActive={isPlaying} />

        <div className={styles.stepGrid} role="group" aria-label={t('rhythm.meterStep')}>
          {Array.from({ length: SLOTS_PER_BAR }, (_, slot) => {
            const isTarget = isTargetSlot(pattern, slot);
            const isCurrent = isPlaying && activeSlot === slot;
            const grade = slotGrades[slot];
            return (
              <div
                key={slot}
                className={[
                  styles.slotCell,
                  slot % 4 === 0 ? styles.slotBeatStart : '',
                  isTarget ? styles.slotTarget : styles.slotRest,
                  isCurrent ? styles.slotNow : '',
                  grade ? styles[`grade_${grade}`] : '',
                ].filter(Boolean).join(' ')}
              >
                <span className="mono-tabular">{pattern.slotLabels[slot % 4] ?? '·'}</span>
              </div>
            );
          })}
        </div>
      </Card>

      <div className={styles.controlGrid}>
        <Card className={styles.controlCard}>
          <div className={styles.cardTop}>
            <div>
              <h3 className={styles.cardHeading}>{t('settings.audio.title')}</h3>
              <p className={styles.cardHint}>{t('rhythm.nativeSetup')}</p>
            </div>
            <Badge tone={isConnecting ? 'accent' : engineRunning ? 'success' : 'danger'}>
              {t(isConnecting ? 'ui.starting' : engineRunning ? 'rhythm.live' : 'rhythm.stopped')}
            </Badge>
          </div>

          {engineError && (
            <div className={styles.errorBox} role="alert">
              {engineError}
            </div>
          )}

          <div className={styles.meterWrap}>
            <div className={styles.meterLabelRow}>
              <span>{t('rhythm.inputLevelVsGate')}</span>
              <span className="mono-tabular">{Math.round(threshold * 1000)}</span>
            </div>
            <div className={styles.levelTrack} aria-hidden="true">
              <div ref={levelBarRef} className={styles.levelFill} />
              <div className={styles.gateMarker} style={{ insetInlineStart: `${gatePercent}%` }} />
            </div>
          </div>

          <MobileDisclosure
            label={t('rhythm.audioGate')}
            summaryHint={`${t('rig.live.gate')} ${Math.round(threshold * 1000)}`}
            icon="tune"
          >
            <div className={styles.mobileDisclosureStack}>
              {devices && (
                <>
                  <label className={styles.inlineField}>
                    <span>{t('rhythm.inputDevice')}</span>
                    <select
                      value={inputDevice}
                      onChange={(e) => {
                        saveNativeAudioPrefs({ inputDevice: e.target.value });
                        handleRestartWith({ inDev: e.target.value });
                      }}
                    >
                      <AudioDeviceSelectOptions
                        devices={devices.inputs}
                        selectedValue={inputDevice}
                        showAdvanced={showAdvancedEndpoints}
                      />
                    </select>
                  </label>

                  <label className={styles.inlineField}>
                    <span>{t('rhythm.outputDevice')}</span>
                    <select
                      value={outputDevice}
                      onChange={(e) => {
                        saveNativeAudioPrefs({ outputDevice: e.target.value });
                        handleRestartWith({ outDev: e.target.value });
                      }}
                    >
                      <AudioDeviceSelectOptions
                        devices={devices.outputs}
                        selectedValue={outputDevice}
                        showAdvanced={showAdvancedEndpoints}
                      />
                    </select>
                  </label>

                  {hasAdvancedAudioDevices(devices) && (
                    <div className={styles.inlineField}>
                      <span id={endpointsLabelId}>{t('rhythm.endpoints')}</span>
                      <Button
                        variant={showAdvancedEndpoints ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-pressed={showAdvancedEndpoints}
                        aria-describedby={endpointsLabelId}
                        onClick={() => setShowAdvancedEndpoints((v) => !v)}
                      >
                        {t(showAdvancedEndpoints ? 'rhythm.allAlsa' : 'rhythm.filtered')}
                      </Button>
                    </div>
                  )}
                </>
              )}

              <label className={styles.inlineField}>
                <span>{t('rhythm.channel')}</span>
                <select
                  value={channelMode}
                  onChange={(e) => {
                    setChannelMode(e.target.value);
                    saveNativeAudioPrefs({ channelMode: e.target.value });
                    void updateNativeAudioParams({ channelMode: e.target.value });
                  }}
                >
                  <option value="auto">{t('settings.audio.strongest')}</option>
                  <option value="ch1-2">{t('rig.live.channel', { n: '1–2' })} ({t('settings.audio.main')} / Hi-Z)</option>
                  <option value="ch3-4">{t('rig.live.channel', { n: '3–4' })} (Dry DI / Aux)</option>
                  <option value="ch5-6">{t('rig.live.channel', { n: '5–6' })} ({t('settings.audio.multi')})</option>
                  <option value="ch7-8">{t('rig.live.channel', { n: '7–8' })} (Helix / 8ch Dry DI)</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={`ch${n}`}>{t('rig.live.channel', { n })}</option>
                  ))}
                </select>
              </label>

              <div className={styles.inlineField}>
                <span>{t('rhythm.monitor')}</span>
                <ExerciseMonitorControl
                  enabled={monitorEnabled}
                  gain={monitorGain}
                  onToggle={(next) => {
                    setMonitorEnabled(next);
                    saveNativeAudioPrefs({ monitorEnabled: next });
                    void updateNativeAudioParams({ monitorEnabled: next });
                  }}
                  onChangeGain={(next) => {
                    const clamped = clampMonitorGain(next);
                    setMonitorGain(clamped);
                    saveNativeAudioPrefs({ monitorGain: clamped });
                    void updateNativeAudioParams({ monitorGain: clamped });
                  }}
                />
              </div>

              <div className={styles.channelMeters} role="group" aria-label={t('rhythm.levels')}>
                {[1, 2, 3, 4].map((n, idx) => (
                  <div key={n} className={styles.chMeterItem}>
                    <span className="mono-tabular">{t('rig.live.channel', { n })}</span>
                    <div className={styles.chTrack}>
                      <div
                        ref={(el) => {
                          chBarRefs.current[idx] = el;
                        }}
                        className={styles.chFill}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className={styles.sliderField}>
                <div className={styles.sliderTop}>
                  <label htmlFor={thresholdSliderId}>{t('rhythm.pickSensitivity')}</label>
                  <span className="mono-tabular">{Math.round(threshold * 1000)}</span>
                </div>
                <span id={thresholdHintId} className={styles.calHint}>{t('rhythm.lowerGate')}</span>
                <input
                  id={thresholdSliderId}
                  type="range"
                  min={0.003}
                  max={0.15}
                  step={0.002}
                  value={threshold}
                  aria-describedby={thresholdHintId}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setThreshold(v);
                    canvasStateRef.current.threshold = v;
                    updateExercisePrefs('gallop', { threshold: v });
                    void updateNativeAudioParams({ threshold: v });
                  }}
                />
              </div>
            </div>
          </MobileDisclosure>
        </Card>

        <Card className={styles.controlCard}>
          <div className={styles.cardTop}>
            <div>
              <h3 className={styles.cardHeading}>{t('rhythm.hwMetronomeLock')}</h3>
              <p className={styles.cardHint}>{t('rhythm.clockHint')}</p>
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
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.slower', { bpm: 5 })} onClick={() => updateBpm(bpm - 5)}>−5</button>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.slower', { bpm: 1 })} onClick={() => updateBpm(bpm - 1)}>−1</button>
            </div>
            <div className={styles.bpmReadout}>
              <span className={`${styles.bpmDigits} mono-tabular`}>{bpm}</span>
              <span className={styles.bpmUnit}>BPM</span>
            </div>
            <div className={styles.nudgePair}>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.faster', { bpm: 1 })} onClick={() => updateBpm(bpm + 1)}>+1</button>
              <button type="button" className={styles.nudgeBtn} aria-label={t('rhythm.faster', { bpm: 5 })} onClick={() => updateBpm(bpm + 5)}>+5</button>
            </div>
          </div>

          <input
            type="range"
            min={40}
            max={240}
            value={bpm}
            aria-label={`${t('common.tempo')} (BPM)`}
            onChange={(e) => updateBpm(Number(e.target.value))}
          />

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
                        tabIndex={radioNav.getTabIndex(checked, idx, !clickPattern && CLICK_SUBDIVISIONS.some((o) => o.value === clickSubdivision))}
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

          <TrainerMetronome beats={4} pattern={clickPattern} onChange={setClickPattern}
            onClear={() => setClickPattern(undefined)} disabled={isPlaying}
            initialNote={({ '1/2': 'half', '1/4': 'quarter', '1/8': 'eighth', '1/16': 'sixteenth' } as const)[clickSubdivision]}
            bar={isPlaying ? pulse?.bar : 0} tick={isPlaying ? pulse?.tick : undefined} />
          <div className={styles.transportStack}>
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
                  const note = `CoreAudio ${pattern.title} (${stats.onGridPercent}% on-grid)`;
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
                }}
              >
                {justLogged ? t('metronome.logged') : t('metronome.logBpm', { bpm })}
              </Button>
            </div>
            {!isPhone && (
              <div className={styles.diagActionRow}>
                <Button
                  variant={diagRecording ? 'danger' : 'ghost'}
                  size="sm"
                  icon={diagRecording ? 'stop_circle' : 'bug_report'}
                  className="mono-tabular"
                  disabled={isConnecting || !engineRunning}
                  onClick={() => void handleToggleDiagnostics()}
                >
                  {diagRecording ? `${t('common.stop')} (${diagCountdown} s)` : t('rhythm.captureDebug')}
                </Button>
              </div>
            )}
          </div>
          {diagError && (
            <div role="alert" className={styles.errorBox}>
              {diagError}
            </div>
          )}
          {diagSummary && (
            <div className={styles.cardHint} role="status" style={{ marginBlockStart: '0.5rem' }}>
              <strong>{t('rhythm.debugSaved')} ({diagSummary.durationSecs} s · {diagSummary.bpm} BPM)</strong>{' '}
              {diagSummary.attackCount} attacks · {diagSummary.stepCount} steps · Max Ch1–4:{' '}
              <span className="mono-tabular">
                {diagSummary.maxChannelPeaks.map((v) => v.toFixed(3)).join(' / ')}
              </span>{' '}
              · Max fastEnv{' '}
              <span className="mono-tabular">
                {diagSummary.maxFastEnv.toFixed(4)} / gate {diagSummary.threshold.toFixed(3)}
              </span>
            </div>
          )}
        </Card>
      </div>

      <TimingTelemetryCard
        stats={stats}
        lastJudgment={lastJudgment}
        onReset={() => {
          setJudgments([]);
          setLastJudgment(null);
          setSlotGrades({});
          barGradesRef.current.clear();
          canvasStateRef.current.markers = [];
        }}
      />

      <LatencyTestBench
        hal={hal}
        bufferFrames={bufferFrames}
        fineTrimMs={fineTrimMs}
        isEngineRunning={engineRunning}
        isClickVerifying={isClickVerifying}
        clickSamplesMs={clickSamplesMs}
        onChangeBufferFrames={(frames) => {
          handleRestartWith({ buf: frames });
        }}
        onChangeFineTrimMs={(ms) => {
          setFineTrimMs(ms);
          updateExercisePrefs('gallop', { fineTrimMs: ms });
          void updateNativeAudioParams({ fineTrimMs: ms });
        }}
        onRunLoopback={runNativeLoopbackTest}
        onToggleClickVerify={() => {
          if (isClickVerifying) {
            clickVerifyRef.current = false;
            setIsClickVerifying(false);
            return;
          }
          setClickSamplesMs([]);
          clickVerifyRef.current = true;
          setIsClickVerifying(true);
          if (!isPlaying) {
            void (async () => {
              if (engineRunning) {
                try {
                  await updateNativeAudioParams({ clickSubdivision: '1/4', clickPulses: [] });
                } catch {
                  // Continue even if native param sync fails; the effect retries on commit.
                }
              }
              if (mountedRef.current && clickVerifyRef.current) togglePlay();
            })();
          }
        }}
      />
    </div>
  );
}

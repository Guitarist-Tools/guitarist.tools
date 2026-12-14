import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { formatEighthSlotLabel } from '../../domain/practiceActivity';
import { RhythmTelemetryAccumulator } from '../../domain/telemetryAccumulators';
import { getSharedAudioContext } from '../../audio/audioContext';
import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { playTrainerPulses, trainerPulseDisplay, type TrainerPulsePosition } from '../../audio/trainerPulse';
import type { MetronomeMaterial } from '../../domain/studies';
import { triggerMetronomeClick } from '../../audio/clickSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  BARRE_CHORD_PROGRESSIONS,
  BARRE_CHORDS,
  DEFAULT_BARRE_CHORD_PROGRESSION_ID,
  getBarreChordProgression,
  type BarreChordId,
} from '../../domain/barreChords';
import { NOTES } from '../../domain/music';
import {
  advanceOpenChordCycle,
  DEFAULT_OPEN_CHORD_PROGRESSION_ID,
  evaluateChordVoicingAudioFrame,
  evaluatePlayedMidiAgainstVoicing,
  findPositionInWindowForMidi,
  getOpenChordProgression,
  getVoicingStringTargets,
  OPEN_CHORD_PROGRESSIONS,
  OPEN_CHORDS,
  resolveVoicingFretWindow,
  type ChordVoicingSpec,
  type OpenChordId,
} from '../../domain/openChords';
import {
  advanceSpeedRampOnPass,
  createDefaultBpmRampConfig,
  createInitialSpeedRampState,
  GALLOP_BPM_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import {
  computeStrumBarAccuracy,
  evaluateMissedStrumSlot,
  formatStrumPatternArrows,
  getCompletedStrumSlotIndex,
  getStrummingPattern,
  matchOnsetToStrumSlot,
  MUTED_FRETBOARD_VOICING,
  STRUM_SLOT_LABELS,
  STRUMMING_PATTERNS,
  type StrumAction,
  type StrumPracticeMode,
} from '../../domain/strummingPatterns';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { usePractice } from '../../state/store';
import { useI18n, type TranslateFn } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { OpenChordFretboard, type PlayedWrongNote } from './OpenChordFretboard';
import styles from './OpenChordProgressionsDrill.module.css';

export type StrumChordStyle = 'open' | 'barre';

const OPEN_CHORD_OPTIONS = Object.values(OPEN_CHORDS);
const BARRE_CHORD_OPTIONS = Object.values(BARRE_CHORDS);

const MIN_BPM = 40;
const MAX_BPM = 200;
const LOOKAHEAD_SEC = 0.1;
const SCHEDULER_INTERVAL_MS = 25;

function renderStrumArrow(action: StrumAction): string {
  if (action === 'D') return '↓';
  if (action === 'U') return '↑';
  if (action === 'X') return '×';
  return '·';
}

function describeStrumAction(action: StrumAction, t: TranslateFn): string {
  if (action === 'D') return t('drill.strumDown');
  if (action === 'U') return t('drill.strumUp');
  if (action === 'X') return t('drill.strumChuck');
  return t('drill.strumRest');
}

/**
 * Minimalistic Strumming Patterns exercise supporting three practice targets:
 * - Muted fretboard (pure right-hand strumming timing on damped strings)
 * - Single chord (hold one open or barre chord while focusing on strumming)
 * - Chord progression (cycle through open or barre progressions)
 * All modes include top 12 popular strumming patterns, real-time onset grading, and Auto-Speed Ramp.
 */
export function StrummingPatternsDrill({ workoutContext }: { workoutContext?: WorkoutContext } = {}) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const saved = data.exercisePrefs.strumming;
  const tuning = data.guitarTuning;
  const { inputShortLabel } = getRuntimeCapabilities();

  // Read selection directly from persisted exercisePrefs so Web localStorage and
  // Desktop async practice.json hydration always restore Muted / Single / Progression cleanly.
  const patternId = saved.patternId;
  const practiceMode: StrumPracticeMode = saved.practiceMode;
  const chordStyle: StrumChordStyle = saved.chordStyle;
  const singleChordId = saved.singleChordId;
  const progressionId = saved.progressionId;

  const [bpm, setBpm] = useState<number>(saved.bpm);
  const [rampStartBpm, setRampStartBpm] = useState<number>(saved.bpm);
  const [isRunning, setIsRunning] = useState<boolean>(false);

  const [chordIndex, setChordIndex] = useState<number>(0);
  const [activeSlot, setActiveSlot] = useState<number>(-1); // 0..7 while running, -1 stopped
  const [hitSlots, setHitSlots] = useState<ReadonlySet<number>>(() => new Set());
  const [missedSlots, setMissedSlots] = useState<ReadonlySet<number>>(() => new Set());
  const [extraSlots, setExtraSlots] = useState<ReadonlySet<number>>(() => new Set());
  const [chordStatus, setChordStatus] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [matchedStrings, setMatchedStrings] = useState<ReadonlySet<number>>(() => new Set());
  const [wrongNotes, setWrongNotes] = useState<readonly PlayedWrongNote[]>([]);
  const [completedCycles, setCompletedCycles] = useState<number>(0);
  const [lastBarAccuracy, setLastBarAccuracy] = useState<number | null>(null);

  const speedRampConfig = useMemo<SpeedRampConfig>(() => {
    const base = createDefaultBpmRampConfig(rampStartBpm, GALLOP_BPM_RAMP_BOUNDS);
    return {
      ...base,
      enabled: saved.autoRampEnabled,
      startValue: rampStartBpm,
      targetValue: Math.max(rampStartBpm, saved.rampTargetBpm),
      stepValue: saved.rampStepBpm,
      passesPerStep: saved.rampPassesPerStep,
      minAccuracyPct: saved.rampMinAccuracyPct,
    };
  }, [
    rampStartBpm,
    saved.autoRampEnabled,
    saved.rampTargetBpm,
    saved.rampStepBpm,
    saved.rampPassesPerStep,
    saved.rampMinAccuracyPct,
  ]);
  const [speedRampState, setSpeedRampState] = useState<SpeedRampState>(() =>
    createInitialSpeedRampState(speedRampConfig, GALLOP_BPM_RAMP_BOUNDS),
  );

  const pattern = useMemo(() => getStrummingPattern(patternId), [patternId]);
  const progressions = chordStyle === 'barre' ? BARRE_CHORD_PROGRESSIONS : OPEN_CHORD_PROGRESSIONS;

  const chordSequence = useMemo<readonly ChordVoicingSpec[]>(() => {
    if (practiceMode === 'muted') {
      return [MUTED_FRETBOARD_VOICING];
    }
    if (practiceMode === 'single') {
      if (chordStyle === 'barre') {
        return [BARRE_CHORDS[singleChordId as BarreChordId] ?? BARRE_CHORDS.F];
      }
      return [OPEN_CHORDS[singleChordId as OpenChordId] ?? OPEN_CHORDS.G];
    }
    if (chordStyle === 'barre') {
      const prog = getBarreChordProgression(progressionId);
      return prog.chords.map((id) => BARRE_CHORDS[id]);
    }
    const prog = getOpenChordProgression(progressionId);
    return prog.chords.map((id) => OPEN_CHORDS[id]);
  }, [chordStyle, practiceMode, progressionId, singleChordId]);

  const currentVoicing = chordSequence[chordIndex] ?? chordSequence[0]!;
  const nextVoicing =
    chordSequence[(chordIndex + 1) % chordSequence.length] ?? currentVoicing;

  const bpmRef = useRef(bpm);
  const [pulse, setPulse] = useState<TrainerPulsePosition>();
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const clickPatternRef = useRef(clickPattern);
  const soundRef = useRef(data.metronomeSound);
  const patternRef = useRef(pattern);
  const practiceModeRef = useRef(practiceMode);
  const chordSequenceRef = useRef(chordSequence);
  const chordIndexRef = useRef(chordIndex);
  const tuningRef = useRef(tuning);
  const speedRampConfigRef = useRef(speedRampConfig);
  const speedRampStateRef = useRef(speedRampState);

  const schedulerTimerRef = useRef<number | null>(null);
  const uiTimersRef = useRef<Set<number>>(new Set());
  const nextEighthTimeRef = useRef(0);
  const scheduledSlotRef = useRef(0); // 0..7
  const barSlotTimesMsRef = useRef<number[]>([]);
  const hitSlotsRef = useRef<Set<number>>(new Set());
  const missedSlotsRef = useRef<Set<number>>(new Set());
  const extraSlotsRef = useRef<Set<number>>(new Set());
  const passAccuraciesRef = useRef<number[]>([]);
  const sessionBarAccuraciesRef = useRef<number[]>([]);
  const telemetryRef = useRef<RhythmTelemetryAccumulator>(new RhythmTelemetryAccumulator());
  const sawGuitarInputRef = useRef(false);
  const hasAudioFramesRef = useRef(false);
  const lastAudioEvalMsRef = useRef(0);
  const chordSoundValidRef = useRef(false);
  const hasStartedFirstBarRef = useRef(false);

  useEffect(() => {
    bpmRef.current = bpm;
    clickPatternRef.current = clickPattern;
    soundRef.current = data.metronomeSound;
    patternRef.current = pattern;
    practiceModeRef.current = practiceMode;
    chordSequenceRef.current = chordSequence;
    chordIndexRef.current = chordIndex;
    tuningRef.current = tuning;
    speedRampConfigRef.current = speedRampConfig;
    speedRampStateRef.current = speedRampState;
  });

  const resetBarGrading = useCallback(() => {
    hitSlotsRef.current = new Set();
    missedSlotsRef.current = new Set();
    extraSlotsRef.current = new Set();
    chordSoundValidRef.current = false;
    setHitSlots(new Set());
    setMissedSlots(new Set());
    setExtraSlots(new Set());
    setChordStatus('idle');
    setMatchedStrings(new Set());
    setWrongNotes([]);
  }, []);

  const updateBpm = useCallback(
    (nextRaw: number) => {
      const clamped = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(nextRaw)));
      setBpm(clamped);
      bpmRef.current = clamped;
      telemetryRef.current.noteBpm(clamped);
      updateExercisePrefs('strumming', { bpm: clamped });
      setSpeedRampState((prev) => {
        const nextState: SpeedRampState = {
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
      setRampStartBpm(next.startValue);
      speedRampConfigRef.current = next;
      updateExercisePrefs('strumming', {
        autoRampEnabled: next.enabled,
        rampTargetBpm: next.targetValue,
        rampStepBpm: next.stepValue,
        rampPassesPerStep: next.passesPerStep,
        rampMinAccuracyPct: next.minAccuracyPct,
      });
      if (next.enabled && (!wasEnabled || startChanged)) {
        const fresh = createInitialSpeedRampState(next, GALLOP_BPM_RAMP_BOUNDS);
        setSpeedRampState(fresh);
        speedRampStateRef.current = fresh;
        updateBpm(next.startValue);
      }
    },
    [updateBpm, updateExercisePrefs],
  );

  const handleToggleAutoRamp = useCallback(() => {
    const cur = speedRampConfigRef.current;
    handleChangeSpeedRamp({
      ...cur,
      enabled: !cur.enabled,
      startValue: bpmRef.current,
      targetValue: Math.max(bpmRef.current + 15, cur.targetValue),
    });
  }, [handleChangeSpeedRamp]);

  const handleResetRamp = useCallback(() => {
    const fresh = createInitialSpeedRampState(speedRampConfigRef.current, GALLOP_BPM_RAMP_BOUNDS);
    setSpeedRampState(fresh);
    speedRampStateRef.current = fresh;
    updateBpm(speedRampConfigRef.current.startValue);
  }, [updateBpm]);

  const clearTimers = useCallback(() => {
    if (schedulerTimerRef.current !== null) {
      window.clearTimeout(schedulerTimerRef.current);
      schedulerTimerRef.current = null;
    }
    uiTimersRef.current.forEach((id) => window.clearTimeout(id));
    uiTimersRef.current.clear();
  }, []);

  const handleStop = useCallback(() => {
    clearTimers();
    setActiveSlot(-1);
    setIsRunning(false);
    setPulse(undefined);
    hasStartedFirstBarRef.current = false;
    resetBarGrading();
  }, [clearTimers, resetBarGrading]);

  const recordMissedSlotIfNeeded = useCallback((prevSlot: number | null) => {
    const missed = evaluateMissedStrumSlot(
      patternRef.current.slots,
      hitSlotsRef.current,
      prevSlot,
    );
    if (!missed) return;
    const nextMissed = new Set(missedSlotsRef.current);
    nextMissed.add(missed.slotIndex);
    missedSlotsRef.current = nextMissed;
    setMissedSlots(nextMissed);
    telemetryRef.current.recordHit({
      grade: 'off',
      slotLabel: missed.slotLabel,
    });
    if (practiceModeRef.current === 'muted') {
      setChordStatus('wrong');
    }
  }, []);

  const handleSlotEnter = useCallback(
    (slotIdx: number, barStartPerfMs: number, eighthMs: number) => {
      const prevSlot = getCompletedStrumSlotIndex(
        slotIdx,
        patternRef.current.slots.length,
        hasStartedFirstBarRef.current,
      );
      recordMissedSlotIfNeeded(prevSlot);

      // On wrapping back to slot 0 after bar 1, grade the finished bar and advance to next chord
      if (slotIdx === 0) {
        if (hasStartedFirstBarRef.current) {
          const acc = computeStrumBarAccuracy(
            patternRef.current,
            hitSlotsRef.current,
            extraSlotsRef.current,
          );
          setLastBarAccuracy(acc);
          passAccuraciesRef.current.push(acc);
          sessionBarAccuraciesRef.current.push(acc);
          if (sessionBarAccuraciesRef.current.length > 400) {
            sessionBarAccuraciesRef.current.shift();
          }

          const { nextIndex, completedCycle } = advanceOpenChordCycle(
            chordIndexRef.current,
            chordSequenceRef.current.length,
          );
          chordIndexRef.current = nextIndex;
          setChordIndex(nextIndex);
          resetBarGrading();

          if (completedCycle) {
            const avgAcc =
              passAccuraciesRef.current.length > 0
                ? Math.round(
                    passAccuraciesRef.current.reduce((s, v) => s + v, 0) /
                      passAccuraciesRef.current.length,
                  )
                : 100;
            passAccuraciesRef.current = [];
            setCompletedCycles((c) => c + 1);

            if (speedRampConfigRef.current.enabled) {
              const rampRes = advanceSpeedRampOnPass(
                speedRampConfigRef.current,
                speedRampStateRef.current,
                GALLOP_BPM_RAMP_BOUNDS,
                avgAcc,
              );
              speedRampStateRef.current = rampRes.state;
              setSpeedRampState(rampRes.state);
              if (rampRes.stepped) {
                updateBpm(rampRes.nextValue);
              }
            }
          }
        }
        hasStartedFirstBarRef.current = true;
        barSlotTimesMsRef.current = Array.from(
          { length: 8 },
          (_, k) => barStartPerfMs + k * eighthMs,
        );
      }

      setActiveSlot(slotIdx);
    },
    [recordMissedSlotIfNeeded, resetBarGrading, updateBpm],
  );

  // Lookahead Web Audio eighth-note scheduler (quarter-note metronome click on slots 0, 2, 4, 6)
  useEffect(() => {
    if (!isRunning) {
      clearTimers();
      return;
    }

    let cancelled = false;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const clickBus = ctx.createGain();
    clickBus.connect(ctx.destination);
    const showPulse = trainerPulseDisplay(uiTimersRef.current, setPulse, ctx);
    let clickBar = -1;
    scheduledSlotRef.current = 0;
    hasStartedFirstBarRef.current = false;
    nextEighthTimeRef.current = ctx.currentTime + 0.06;

    const tick = () => {
      if (cancelled) return;
      while (nextEighthTimeRef.current < ctx.currentTime + LOOKAHEAD_SEC) {
        const slotTime = nextEighthTimeRef.current;
        const slotIdx = scheduledSlotRef.current;
        const eighthSec = 30 / Math.max(MIN_BPM, bpmRef.current);
        const eighthMs = eighthSec * 1000;

        if (slotIdx === 0) clickBar++;
        if (clickPatternRef.current) {
          playTrainerPulses(ctx, clickBus, clickPatternRef.current, 4, slotTime,
            2 * eighthSec, slotIdx * 12, 12, clickBar, 0.4, showPulse);
        } else if (slotIdx % 2 === 0) {
          const isAccent = slotIdx === 0;
          triggerMetronomeClick(
            ctx,
            clickBus,
            slotTime,
            isAccent ? 0.62 : 0.4,
            soundRef.current,
            isAccent,
            true,
          );
        }

        const delayMs = Math.max(0, (slotTime - ctx.currentTime) * 1000);
        const barStartPerfMs = performance.now() + delayMs;
        const timerId = window.setTimeout(() => {
          uiTimersRef.current.delete(timerId);
          if (!cancelled) {
            handleSlotEnter(slotIdx, barStartPerfMs, eighthMs);
          }
        }, delayMs);
        uiTimersRef.current.add(timerId);

        nextEighthTimeRef.current += eighthSec;
        scheduledSlotRef.current = (scheduledSlotRef.current + 1) % 8;
      }
      schedulerTimerRef.current = window.setTimeout(tick, SCHEDULER_INTERVAL_MS);
    };

    tick();

    return () => {
      cancelled = true;
      clickBus.disconnect();
      clearTimers();
    };
  }, [clearTimers, handleSlotEnter, isRunning]);

  const pitch = useLivePitch(isRunning, {
    subscribeOnly: true,
    onPickOnset: (onsetMs) => {
      sawGuitarInputRef.current = true;
      const slotTimes = barSlotTimesMsRef.current;
      if (slotTimes.length !== 8) return;
      const eighthMs = (30 / Math.max(MIN_BPM, bpmRef.current)) * 1000;
      const match = matchOnsetToStrumSlot(
        onsetMs,
        slotTimes,
        patternRef.current.slots,
        eighthMs,
      );
      if (!match) return;

      const deltaMs = onsetMs - (slotTimes[match.slotIndex] ?? onsetMs);
      if (match.kind === 'hit') {
        const nextHits = new Set(hitSlotsRef.current);
        nextHits.add(match.slotIndex);
        hitSlotsRef.current = nextHits;
        setHitSlots(nextHits);
        telemetryRef.current.recordHit({
          grade: Math.abs(deltaMs) <= 28 ? 'tight' : 'close',
          deltaMs,
        });
        if (missedSlotsRef.current.has(match.slotIndex)) {
          const nextMissed = new Set(missedSlotsRef.current);
          nextMissed.delete(match.slotIndex);
          missedSlotsRef.current = nextMissed;
          setMissedSlots(nextMissed);
        }
        if (practiceModeRef.current === 'muted') {
          setChordStatus('correct');
        }
      } else {
        const nextExtras = new Set(extraSlotsRef.current);
        nextExtras.add(match.slotIndex);
        extraSlotsRef.current = nextExtras;
        setExtraSlots(nextExtras);
        telemetryRef.current.recordHit({
          grade: 'off',
          deltaMs,
          slotLabel: `Rest ${formatEighthSlotLabel(match.slotIndex)}`,
        });
        if (practiceModeRef.current === 'muted') {
          setChordStatus('wrong');
        }
      }
    },
    onAudioFrame: (samples, sampleRate, nowMs) => {
      hasAudioFramesRef.current = true;
      sawGuitarInputRef.current = true;
      if (practiceModeRef.current === 'muted') return;
      if (nowMs - lastAudioEvalMsRef.current < 65) return;
      lastAudioEvalMsRef.current = nowMs;

      const activeVoicing = chordSequenceRef.current[chordIndexRef.current];
      if (!activeVoicing) return;
      const res = evaluateChordVoicingAudioFrame(
        samples,
        sampleRate,
        activeVoicing,
        tuningRef.current,
      );
      if (res.status === 'idle') return;
      if (res.status === 'correct') {
        chordSoundValidRef.current = true;
        setMatchedStrings(
          new Set(
            getVoicingStringTargets(activeVoicing, tuningRef.current).map((t) => t.stringIndex),
          ),
        );
        setWrongNotes([]);
        setChordStatus('correct');
        return;
      }

      setMatchedStrings(new Set(res.matchedStrings));
      const win = resolveVoicingFretWindow(activeVoicing);
      const minFret = win.isOpenWindow ? 0 : win.startFret;
      const maxFret = win.frets[win.frets.length - 1] ?? 4;
      const mappedWrong: PlayedWrongNote[] = [];
      for (const pc of res.wrongPitchClasses.slice(0, 2)) {
        for (let midi = 40; midi <= 76; midi += 1) {
          if (((midi % 12) + 12) % 12 !== pc) continue;
          const pos = findPositionInWindowForMidi(midi, minFret, maxFret, tuningRef.current);
          if (pos) {
            mappedWrong.push({ ...pos, noteName: NOTES[pc] ?? '' });
            break;
          }
        }
      }
      setWrongNotes(mappedWrong);
      setChordStatus('wrong');
    },
    onPitchSample: (midiNote) => {
      sawGuitarInputRef.current = true;
      if (hasAudioFramesRef.current || practiceModeRef.current === 'muted') return;
      const activeVoicing = chordSequenceRef.current[chordIndexRef.current];
      if (!activeVoicing) return;
      const win = resolveVoicingFretWindow(activeVoicing);
      const minFret = win.isOpenWindow ? 0 : win.startFret;
      const maxFret = win.frets[win.frets.length - 1] ?? 4;
      const evalRes = evaluatePlayedMidiAgainstVoicing(
        midiNote,
        activeVoicing,
        minFret,
        maxFret,
        tuningRef.current,
      );
      if (evalRes.isChordTone) {
        chordSoundValidRef.current = true;
        setMatchedStrings((prev) => {
          const next = new Set(prev);
          for (const s of evalRes.matchingStrings) next.add(s);
          return next;
        });
        setWrongNotes([]);
        setChordStatus('correct');
      } else {
        setChordStatus('wrong');
        if (evalRes.openPosition) {
          setWrongNotes([
            {
              ...evalRes.openPosition,
              noteName: NOTES[evalRes.pitchClass] ?? '',
            },
          ]);
        }
      }
    },
  });

  const handleToggleStart = () => {
    if (isRunning) {
      handleStop();
      return;
    }
    primeLivePitchAudioContext();
    hasAudioFramesRef.current = false;
    passAccuraciesRef.current = [];
    telemetryRef.current.noteBpm(bpmRef.current);
    setChordIndex(0);
    chordIndexRef.current = 0;
    setLastBarAccuracy(null);
    resetBarGrading();
    if (speedRampConfig.enabled) {
      const fresh = createInitialSpeedRampState(speedRampConfig, GALLOP_BPM_RAMP_BOUNDS);
      setSpeedRampState(fresh);
      speedRampStateRef.current = fresh;
      updateBpm(speedRampConfig.startValue);
    }
    setIsRunning(true);
  };
  useScreenShortcuts('drill', handleToggleStart);

  const handleChangePracticeMode = (nextMode: StrumPracticeMode) => {
    if (nextMode === practiceMode) return;
    practiceModeRef.current = nextMode;
    setChordIndex(0);
    chordIndexRef.current = 0;
    setCompletedCycles(0);
    passAccuraciesRef.current = [];
    resetBarGrading();
    updateExercisePrefs('strumming', { practiceMode: nextMode });
  };

  const handleChangeChordStyle = (nextStyle: StrumChordStyle) => {
    if (nextStyle === chordStyle) return;
    const nextProgId =
      nextStyle === 'barre'
        ? DEFAULT_BARRE_CHORD_PROGRESSION_ID
        : DEFAULT_OPEN_CHORD_PROGRESSION_ID;
    const nextSingleId =
      nextStyle === 'barre'
        ? singleChordId in BARRE_CHORDS
          ? singleChordId
          : 'F'
        : singleChordId in OPEN_CHORDS
          ? singleChordId
          : 'G';
    setChordIndex(0);
    chordIndexRef.current = 0;
    setCompletedCycles(0);
    passAccuraciesRef.current = [];
    resetBarGrading();
    updateExercisePrefs('strumming', {
      chordStyle: nextStyle,
      progressionId: nextProgId,
      singleChordId: nextSingleId,
    });
  };

  const handleSelectSingleChord = (nextId: string) => {
    updateExercisePrefs('strumming', { singleChordId: nextId });
    setChordIndex(0);
    chordIndexRef.current = 0;
    setCompletedCycles(0);
    passAccuraciesRef.current = [];
    resetBarGrading();
  };

  const handleSelectPattern = (nextId: string) => {
    updateExercisePrefs('strumming', { patternId: nextId });
    resetBarGrading();
  };

  const handleSelectProgression = (nextId: string) => {
    updateExercisePrefs('strumming', { progressionId: nextId });
    setChordIndex(0);
    chordIndexRef.current = 0;
    setCompletedCycles(0);
    passAccuraciesRef.current = [];
    resetBarGrading();
  };

  const passNoun = practiceMode === 'progression' ? 'loops' : 'bars';
  const strumSpec = useMemo(
    () => ({
      ...workoutContext,
      source: 'exercise' as const,
      category: 'chords' as const,
      itemId: `exercise:strumming:${pattern.id}`,
      title: 'Strumming Patterns',
      subtitle: pattern.name,
      exerciseType: 'strumming',
      route: '/exercises?tab=strumming',
    }),
    [workoutContext, pattern.id, pattern.name],
  );

  usePracticeActivityTracker({
    isActive: isRunning,
    spec: strumSpec,
    sessionKey: `${strumSpec.itemId}:${practiceMode}:${chordStyle}:${singleChordId}:${progressionId}`,
    onSessionReset: () => {
      sessionBarAccuraciesRef.current = [];
      telemetryRef.current.reset(0);
      sawGuitarInputRef.current = false;
      setCompletedCycles(0);
    },
    getMetrics: () => {
      const hitMetrics = telemetryRef.current.toMetrics(bpm);
      const barAccs = sessionBarAccuraciesRef.current;
      const meanBarAcc =
        barAccs.length > 0
          ? Math.round((barAccs.reduce((s, a) => s + a, 0) / barAccs.length) * 10) / 10
          : lastBarAccuracy ?? hitMetrics.accuracyPct;
      return {
        ...hitMetrics,
        accuracyPct: meanBarAcc,
        completedCycles: completedCycles > 0 ? completedCycles : undefined,
        usedGuitarInput: sawGuitarInputRef.current || hasAudioFramesRef.current,
        usedSpeedRamp: speedRampConfig.enabled,
        detail: `${pattern.name} · ${practiceMode}`,
      };
    },
  });
  const chordStyleLowerLabel = t(chordStyle === 'barre' ? 'drill.styleBarreLower' : 'drill.styleOpenLower');
  const chordStyleLabel = t(chordStyle === 'barre' ? 'drill.styleBarre' : 'drill.styleOpen');
  const idleTargetSummary =
    practiceMode === 'muted'
      ? t('drill.strumMutedTarget')
      : practiceMode === 'single'
        ? `${currentVoicing.name} (${chordStyleLowerLabel})`
        : t('drill.strumChordsSuffix', { style: chordStyleLowerLabel });

  return (
    <section className={styles.stage} aria-label={t('drill.strumPracticeAria')}>
      {/* Minimalistic top control bar */}
      <div className={styles.controlBar}>
        <div className={styles.strumPickers}>
          <label className={styles.patternPicker}>
            <span className="sr-only">{t('drill.strumPatternLabel')}</span>
            <select
              value={patternId}
              onChange={(e) => handleSelectPattern(e.target.value)}
              aria-label={t('drill.strumPatternPopularAria')}
            >
              {STRUMMING_PATTERNS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.rank}. {p.name} · {formatStrumPatternArrows(p.slots)}
                </option>
              ))}
            </select>
          </label>

          {/* Muted / Single Chord / Progression practice target */}
          <div className={styles.beatsGroup} role="group" aria-label={t('drill.strumTargetAria')}>
            <button
              type="button"
              className={styles.beatPill}
              aria-pressed={practiceMode === 'muted'}
              onClick={() => handleChangePracticeMode('muted')}
              title={t('drill.strumModeMutedTitle')}
            >
              {t('drill.strumModeMuted')}
            </button>
            <button
              type="button"
              className={styles.beatPill}
              aria-pressed={practiceMode === 'single'}
              onClick={() => handleChangePracticeMode('single')}
              title={t('drill.strumModeSingleTitle')}
            >
              {t('drill.strumModeSingle')}
            </button>
            <button
              type="button"
              className={styles.beatPill}
              aria-pressed={practiceMode === 'progression'}
              onClick={() => handleChangePracticeMode('progression')}
              title={t('drill.strumModeProgTitle')}
            >
              {t('drill.strumModeProg')}
            </button>
          </div>

          {/* Open / Barre style + Single chord OR Progression selector (hidden in Muted mode) */}
          {practiceMode !== 'muted' && (
            <>
              <div className={styles.beatsGroup} role="group" aria-label={t('drill.chordStyleAria')}>
                <button
                  type="button"
                  className={styles.beatPill}
                  aria-pressed={chordStyle === 'open'}
                  onClick={() => handleChangeChordStyle('open')}
                >
                  {t('drill.styleOpen')}
                </button>
                <button
                  type="button"
                  className={styles.beatPill}
                  aria-pressed={chordStyle === 'barre'}
                  onClick={() => handleChangeChordStyle('barre')}
                >
                  {t('drill.styleBarre')}
                </button>
              </div>

              {practiceMode === 'single' ? (
                <label className={styles.singleChordPicker}>
                  <span className="sr-only">{t('drill.chordToHoldAria')}</span>
                  <select
                    value={singleChordId}
                    onChange={(e) => handleSelectSingleChord(e.target.value)}
                    aria-label={t('drill.chordToHoldAria')}
                  >
                    {chordStyle === 'barre'
                      ? BARRE_CHORD_OPTIONS.map((chord) => (
                          <option key={chord.id} value={chord.id}>
                            {chord.name} · {t('drill.fretShort', { fret: chord.baseFret })}
                          </option>
                        ))
                      : OPEN_CHORD_OPTIONS.map((chord) => (
                          <option key={chord.id} value={chord.id}>
                            {chord.name}
                          </option>
                        ))}
                  </select>
                </label>
              ) : (
                <label className={styles.progressionPickerCompact}>
                  <span className="sr-only">{t('drill.chordProgressionLabel')}</span>
                  <select
                    value={progressionId}
                    onChange={(e) => handleSelectProgression(e.target.value)}
                    aria-label={t('drill.chordProgressionLabel')}
                  >
                    {progressions.map((prog) => (
                      <option key={prog.id} value={prog.id}>
                        {prog.rank}. {prog.chords.join(' – ')}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        <div className={styles.transportGroup}>
          <Button
            variant={isRunning ? 'secondary' : 'primary'}
            size="sm"
            icon={isRunning ? 'stop' : 'play_arrow'}
            onClick={handleToggleStart}
          >
            {t(isRunning ? 'common.stop' : 'common.start')}
          </Button>

          <div className={styles.bpmControl} role="group" aria-label={t('drill.metronomeTempoAria')}>
            <button
              type="button"
              className={styles.stepBtn}
              onClick={() => updateBpm(bpm - 5)}
              aria-label={t('drill.decreaseTempo5')}
            >
              −
            </button>
            <span className={`${styles.bpmReadout} mono-tabular`}><span aria-hidden="true">♩ = </span>{t('drill.bpmUnit', { bpm })}</span>
            <button
              type="button"
              className={styles.stepBtn}
              onClick={() => updateBpm(bpm + 5)}
              aria-label={t('drill.increaseTempo5')}
            >
              +
            </button>
          </div>

          <button
            type="button"
            className={`${styles.autoRampToggle} ${speedRampConfig.enabled ? styles.autoRampToggleOn : ''}`}
            aria-pressed={speedRampConfig.enabled}
            onClick={handleToggleAutoRamp}
            title={t('drill.autoSpeedStrumTitle', {
              unit: t(passNoun === 'loops' ? 'ramp.loops' : 'ramp.bars'),
            })}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              trending_up
            </span>
            <span>{t('drill.autoSpeed')}</span>
          </button>

          <SpeedRampControl
            config={speedRampConfig}
            state={speedRampState}
            bounds={GALLOP_BPM_RAMP_BOUNDS}
            passNoun={passNoun}
            supportsAccuracyGate
            onChangeConfig={handleChangeSpeedRamp}
            onResetRamp={handleResetRamp}
          />
        </div>
      </div>

      {/* Focused Target Header + Cycle Strip */}
      <TrainerMetronome bar={pulse?.bar} pattern={clickPattern} onChange={setClickPattern}
        onClear={() => setClickPattern(undefined)}
        beats={4} tick={pulse?.tick} />
      <div className={styles.chordHeader}>
        <div className={styles.chordIdentity}>
          <span
            className={[
              styles.activeChordTitle,
              chordStatus === 'correct' ? styles.chordTitleCorrect : '',
              chordStatus === 'wrong' ? styles.chordTitleWrong : '',
            ]
              .filter(Boolean)
              .join(' ')}
            aria-live="polite"
          >
            {practiceMode === 'muted' ? t('drill.strumModeMuted') : currentVoicing.name}
          </span>
          {practiceMode === 'progression' ? (
            <span className={styles.nextChordHint}>
              {t('drill.nextLabel')}: <strong>{nextVoicing.name}</strong>
            </span>
          ) : practiceMode === 'single' ? (
            <span className={styles.nextChordHint}>
              {t('drill.holdChordHint', { style: chordStyleLabel })}
            </span>
          ) : (
            <span className={styles.nextChordHint}>{t('drill.rightHandFocus')}</span>
          )}
          <span
            className={`${styles.accuracyPill} mono-tabular`}
            style={{
              minInlineSize: '3.2rem',
              textAlign: 'center',
              visibility: lastBarAccuracy !== null ? 'visible' : 'hidden',
            }}
            aria-hidden={lastBarAccuracy === null}
          >
            {lastBarAccuracy !== null ? `${lastBarAccuracy}%` : '—'}
          </span>
        </div>

        {practiceMode === 'progression' ? (
          <div className={styles.cycleStrip} role="list" aria-label={t('drill.cycleAria')}>
            {chordSequence.map((v, idx) => {
              const isActive = idx === chordIndex;
              return (
                <span key={`${v.id}-${idx}`} className={styles.cycleEntry} role="listitem">
                  <button
                    type="button"
                    className={[
                      styles.cycleChip,
                      isActive ? styles.cycleChipActive : '',
                      isActive && chordStatus === 'correct' ? styles.cycleChipCorrect : '',
                      isActive && chordStatus === 'wrong' ? styles.cycleChipWrong : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => {
                      setChordIndex(idx);
                      chordIndexRef.current = idx;
                      resetBarGrading();
                    }}
                  >
                    {v.name}
                  </button>
                  {idx < chordSequence.length - 1 && (
                    <span className={styles.cycleArrow} aria-hidden="true">
                      →
                    </span>
                  )}
                </span>
              );
            })}
            <span className={styles.cycleLoopIcon} aria-hidden="true">
              ↻
            </span>
            <span
              className={`${styles.cycleCount} mono-tabular`}
              style={{ visibility: completedCycles > 0 ? 'visible' : 'hidden' }}
              aria-hidden={completedCycles === 0}
            >
              {`· ${t(completedCycles === 1 ? 'drill.cycleSingular' : 'drill.cyclePlural', {
                count: completedCycles,
              })}`}
            </span>
          </div>
        ) : (
          <div className={styles.cycleStrip}>
            <span
              className={`${styles.cycleCount} mono-tabular`}
              style={{
                visibility: completedCycles > 0 ? 'visible' : 'hidden',
              }}
              aria-hidden={completedCycles === 0}
            >
              {`${completedCycles} ${t(completedCycles === 1 ? 'drill.barUnitSingular' : 'drill.barUnitPlural')}`}
            </span>
          </div>
        )}
      </div>

      {/* 8-Slot Strumming Pattern Lane (1 & 2 & 3 & 4 &) */}
      <div className={styles.strumLane} role="group" aria-label={t('drill.strumLaneAria', { name: pattern.name })}>
        {pattern.slots.map((action, idx) => {
          const isNow = isRunning && activeSlot === idx;
          const isHit = hitSlots.has(idx);
          const isMissed = missedSlots.has(idx);
          const isExtra = extraSlots.has(idx);
          const isRest = action === '-';

          return (
            <div
              key={idx}
              className={[
                styles.strumSlot,
                isRest ? styles.strumSlotRest : '',
                isNow ? styles.strumSlotActive : '',
                isHit ? styles.strumSlotHit : '',
                isMissed || isExtra ? styles.strumSlotWrong : '',
              ]
                .filter(Boolean)
                .join(' ')}
              title={t('drill.strumBeatTitle', {
                slot: STRUM_SLOT_LABELS[idx] ?? '',
                action: describeStrumAction(action, t),
              })}
            >
              <span className={`${styles.strumBeatLabel} mono-tabular`}>
                {STRUM_SLOT_LABELS[idx]}
              </span>
              <span className={styles.strumArrowGlyph}>{renderStrumArrow(action)}</span>
            </div>
          );
        })}
      </div>

      {/* Compact Live Fretboard (Muted Strings, Open Chord, or Movable Barre) */}
      <OpenChordFretboard
        voicing={currentVoicing}
        tuning={tuning}
        status={chordStatus}
        matchedStrings={matchedStrings}
        wrongNotes={wrongNotes}
        compact
        leftHanded={data.leftHandedMode === true}
      />

      {/* Quiet single-line input footer */}
      <div className={styles.footerRow}>
        <span className={styles.inputStatus}>
          <span
            className={`${styles.inputDot} ${pitch.isListening ? styles.inputDotLive : ''}`}
            aria-hidden="true"
          />
          {pitch.error ? (
            <span className={styles.errorText} role="alert">{pitch.error}</span>
          ) : isRunning ? (
            pitch.isConnecting ? (
              t('bend.connecting', { input: inputShortLabel })
            ) : (
              `${pitch.driverLabel ?? t('bend.listening', { input: inputShortLabel })} · ${pattern.name}`
            )
          ) : (
            t('drill.pressStartStrum', { name: pattern.name, target: idleTargetSummary })
          )}
        </span>

        {pitch.devices.length > 1 && (
          <select
            className={styles.deviceSelect}
            value={pitch.selectedDeviceId}
            onChange={(e) => pitch.selectDevice(e.target.value)}
            aria-label={t('drill.audioInputDeviceAria')}
          >
            {pitch.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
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
      </div>
    </section>
  );
}

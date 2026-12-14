import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import { getSharedAudioContext } from '../../audio/audioContext';
import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { playTrainerPulses, trainerPulseDisplay, type TrainerPulsePosition } from '../../audio/trainerPulse';
import type { MetronomeMaterial } from '../../domain/studies';
import { triggerMetronomeClick } from '../../audio/clickSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  BARRE_CHORD_PROGRESSIONS,
  BARRE_CHORDS,
  getBarreChordProgression,
} from '../../domain/barreChords';
import { NOTES } from '../../domain/music';
import {
  advanceOpenChordCycle,
  evaluateChordVoicingAudioFrame,
  evaluatePlayedMidiAgainstVoicing,
  findPositionInWindowForMidi,
  getOpenChordProgression,
  getVoicingStringTargets,
  OPEN_CHORD_PROGRESSIONS,
  OPEN_CHORDS,
  resolveVoicingFretWindow,
  type ChordVoicingSpec,
} from '../../domain/openChords';
import {
  advanceSpeedRampOnPass,
  createDefaultBpmRampConfig,
  createInitialSpeedRampState,
  GALLOP_BPM_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { usePractice } from '../../state/store';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { OpenChordFretboard, type PlayedWrongNote } from './OpenChordFretboard';
import styles from './OpenChordProgressionsDrill.module.css';

export type ChordExerciseMode = 'open' | 'barre';

export interface OpenChordProgressionsDrillProps {
  /** Selects either open-position chords (`open`) or movable E/A-shape barre chords (`barre`). */
  readonly mode?: ChordExerciseMode;
  readonly workoutContext?: WorkoutContext;
}

const BEATS_PER_CHORD_OPTIONS = [1, 2, 4] as const;
const MIN_BPM = 40;
const MAX_BPM = 200;
const LOOKAHEAD_SEC = 0.1;
const SCHEDULER_INTERVAL_MS = 25;

/**
 * Minimalistic Chord Progressions trainer shared cleanly by both Open Chords and Barre Chords:
 * - Top 16 progressions ordered by popularity
 * - Movable or open-position fretboard with real-time polyphonic + pitch green/red feedback
 * - Metronome loop that advances on beat when each chord is played cleanly and cycles endlessly
 * - One-click Auto Speed toggle + SpeedRampControl popover for incremental BPM speedup
 */
export function OpenChordProgressionsDrill({ mode = 'open', workoutContext }: OpenChordProgressionsDrillProps) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const prefsKey = mode === 'barre' ? 'barreChords' : 'openChords';
  const saved = mode === 'barre' ? data.exercisePrefs.barreChords : data.exercisePrefs.openChords;
  const tuning = data.guitarTuning;
  const { inputShortLabel } = getRuntimeCapabilities();

  const progressions = mode === 'barre' ? BARRE_CHORD_PROGRESSIONS : OPEN_CHORD_PROGRESSIONS;

  const progressionId = saved.progressionId;
  const beatsPerChord = saved.beatsPerChord;
  const [bpm, setBpm] = useState<number>(saved.bpm);
  const [rampStartBpm, setRampStartBpm] = useState<number>(saved.bpm);
  const [isRunning, setIsRunning] = useState<boolean>(false);

  const [chordIndex, setChordIndex] = useState<number>(0);
  const [activeBeat, setActiveBeat] = useState<number>(0);
  const [chordStatus, setChordStatus] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [matchedStrings, setMatchedStrings] = useState<ReadonlySet<number>>(() => new Set());
  const [wrongNotes, setWrongNotes] = useState<readonly PlayedWrongNote[]>([]);
  const [completedCycles, setCompletedCycles] = useState<number>(0);
  const [detectedNoteLabel, setDetectedNoteLabel] = useState<string | null>(null);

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

  const chordSequence = useMemo<readonly ChordVoicingSpec[]>(() => {
    if (mode === 'barre') {
      return getBarreChordProgression(progressionId).chords.map((id) => BARRE_CHORDS[id]);
    }
    return getOpenChordProgression(progressionId).chords.map((id) => OPEN_CHORDS[id]);
  }, [mode, progressionId]);

  const currentVoicing = chordSequence[chordIndex] ?? chordSequence[0]!;
  const nextVoicing =
    chordSequence[(chordIndex + 1) % chordSequence.length] ?? currentVoicing;

  const bpmRef = useRef(bpm);
  const beatsPerChordRef = useRef(beatsPerChord);
  const [pulse, setPulse] = useState<TrainerPulsePosition>();
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const clickPatternRef = useRef(clickPattern);
  const soundRef = useRef(data.metronomeSound);
  const chordSequenceRef = useRef(chordSequence);
  const chordIndexRef = useRef(chordIndex);
  const chordMatchedRef = useRef(false);
  const chordWrongSeenRef = useRef(false);
  const tuningRef = useRef(tuning);
  const speedRampConfigRef = useRef(speedRampConfig);
  const speedRampStateRef = useRef(speedRampState);
  const hasAudioFramesRef = useRef(false);
  const lastAudioEvalMsRef = useRef(0);
  const desktopPitchHitsRef = useRef<Set<number>>(new Set());
  const desktopGoodStreakRef = useRef(0);
  const lastWrongClearAtRef = useRef(0);

  const schedulerTimerRef = useRef<number | null>(null);
  const uiTimersRef = useRef<Set<number>>(new Set());
  const nextBeatTimeRef = useRef(0);
  const scheduledBeatRef = useRef(0);

  useEffect(() => {
    bpmRef.current = bpm;
    beatsPerChordRef.current = beatsPerChord;
    clickPatternRef.current = clickPattern;
    soundRef.current = data.metronomeSound;
    chordSequenceRef.current = chordSequence;
    chordIndexRef.current = chordIndex;
    tuningRef.current = tuning;
    speedRampConfigRef.current = speedRampConfig;
    speedRampStateRef.current = speedRampState;
  });

  const resetChordAttempt = useCallback(() => {
    chordMatchedRef.current = false;
    chordWrongSeenRef.current = false;
    desktopPitchHitsRef.current.clear();
    desktopGoodStreakRef.current = 0;
    setChordStatus('idle');
    setMatchedStrings(new Set());
    setWrongNotes([]);
  }, []);

  const chordTelemetryRef = useRef({
    hits: 0,
    misses: 0,
    streak: 0,
    bestStreak: 0,
    peakBpm: 0,
    seenFirstBeat: false,
    sawGuitarInput: false,
    missedChords: new Map<string, number>(),
  });

  const resetChordTelemetry = useCallback((initialBpm = 0) => {
    chordTelemetryRef.current = {
      hits: 0,
      misses: 0,
      streak: 0,
      bestStreak: 0,
      peakBpm: initialBpm,
      seenFirstBeat: false,
      sawGuitarInput: false,
      missedChords: new Map<string, number>(),
    };
  }, []);

  const updateBpm = useCallback(
    (nextRaw: number) => {
      const clamped = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(nextRaw)));
      setBpm(clamped);
      bpmRef.current = clamped;
      if (clamped > chordTelemetryRef.current.peakBpm) {
        chordTelemetryRef.current.peakBpm = clamped;
      }
      updateExercisePrefs(prefsKey, { bpm: clamped });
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
    [prefsKey, updateExercisePrefs],
  );

  const handleChangeSpeedRamp = useCallback(
    (next: SpeedRampConfig) => {
      const wasEnabled = speedRampConfigRef.current.enabled;
      const startChanged = next.startValue !== speedRampConfigRef.current.startValue;
      setRampStartBpm(next.startValue);
      speedRampConfigRef.current = next;
      updateExercisePrefs(prefsKey, {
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
    [prefsKey, updateBpm, updateExercisePrefs],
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

  const clearMetronomeTimers = useCallback(() => {
    if (schedulerTimerRef.current !== null) {
      window.clearTimeout(schedulerTimerRef.current);
      schedulerTimerRef.current = null;
    }
    uiTimersRef.current.forEach((id) => window.clearTimeout(id));
    uiTimersRef.current.clear();
  }, []);

  const handleStop = useCallback(() => {
    clearMetronomeTimers();
    setActiveBeat(0);
    setIsRunning(false);
    setPulse(undefined);
    resetChordAttempt();
  }, [clearMetronomeTimers, resetChordAttempt]);

  const handleBeatBoundary = useCallback(
    (beatInChord: number) => {
      setActiveBeat(beatInChord);
      if (beatInChord === 1) {
        const tel = chordTelemetryRef.current;
        if (bpmRef.current > tel.peakBpm) tel.peakBpm = bpmRef.current;
        if (chordMatchedRef.current) {
          tel.seenFirstBeat = true;
          tel.hits += 1;
          tel.streak += 1;
          if (tel.streak > tel.bestStreak) tel.bestStreak = tel.streak;
          const seq = chordSequenceRef.current;
          const { nextIndex, completedCycle } = advanceOpenChordCycle(
            chordIndexRef.current,
            seq.length,
          );
          chordIndexRef.current = nextIndex;
          setChordIndex(nextIndex);
          resetChordAttempt();

          if (completedCycle) {
            setCompletedCycles((c) => c + 1);
            if (speedRampConfigRef.current.enabled) {
              const rampRes = advanceSpeedRampOnPass(
                speedRampConfigRef.current,
                speedRampStateRef.current,
                GALLOP_BPM_RAMP_BOUNDS,
                100,
              );
              speedRampStateRef.current = rampRes.state;
              setSpeedRampState(rampRes.state);
              if (rampRes.stepped) {
                updateBpm(rampRes.nextValue);
              }
            }
          }
        } else if (tel.seenFirstBeat) {
          tel.misses += 1;
          tel.streak = 0;
          const activeChord = chordSequenceRef.current[chordIndexRef.current];
          if (activeChord) {
            const label = activeChord.id;
            tel.missedChords.set(label, (tel.missedChords.get(label) ?? 0) + 1);
          }
          if (chordWrongSeenRef.current) {
            chordWrongSeenRef.current = false;
          }
        } else {
          tel.seenFirstBeat = true;
          if (chordWrongSeenRef.current) {
            chordWrongSeenRef.current = false;
          }
        }
      }
    },
    [resetChordAttempt, updateBpm],
  );

  useEffect(() => {
    if (!isRunning) {
      clearMetronomeTimers();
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
    scheduledBeatRef.current = 0;
    nextBeatTimeRef.current = ctx.currentTime + 0.06;

    const tick = () => {
      if (cancelled) return;
      while (nextBeatTimeRef.current < ctx.currentTime + LOOKAHEAD_SEC) {
        const beatTime = nextBeatTimeRef.current;
        const totalBeats = beatsPerChordRef.current;
        const beatNum = (scheduledBeatRef.current % totalBeats) + 1;
        const isAccent = beatNum === 1;

        const beatDurationSec = 60 / Math.max(MIN_BPM, bpmRef.current);
        if (isAccent) clickBar++;
        if (clickPatternRef.current) {
          playTrainerPulses(ctx, clickBus, clickPatternRef.current, totalBeats, beatTime,
            beatDurationSec, (beatNum - 1) * 24, 24, clickBar, 0.4, showPulse);
        } else {
          triggerMetronomeClick(ctx, clickBus, beatTime, isAccent ? 0.62 : 0.4, soundRef.current, isAccent, true);
        }

        const delayMs = Math.max(0, (beatTime - ctx.currentTime) * 1000);
        const timerId = window.setTimeout(() => {
          uiTimersRef.current.delete(timerId);
          if (!cancelled) {
            handleBeatBoundary(beatNum);
          }
        }, delayMs);
        uiTimersRef.current.add(timerId);

        nextBeatTimeRef.current += beatDurationSec;
        scheduledBeatRef.current = (scheduledBeatRef.current + 1) % totalBeats;
      }
      schedulerTimerRef.current = window.setTimeout(tick, SCHEDULER_INTERVAL_MS);
    };

    tick();

    return () => {
      cancelled = true;
      clickBus.disconnect();
      clearMetronomeTimers();
    };
  }, [clearMetronomeTimers, handleBeatBoundary, isRunning]);

  const pitch = useLivePitch(isRunning, {
    subscribeOnly: true,
    onAudioFrame: (samples, sampleRate, nowMs) => {
      hasAudioFramesRef.current = true;
      chordTelemetryRef.current.sawGuitarInput = true;
      if (nowMs - lastAudioEvalMsRef.current < 55) return;
      lastAudioEvalMsRef.current = nowMs;
      if (chordMatchedRef.current) return;

      const activeVoicing = chordSequenceRef.current[chordIndexRef.current];
      if (!activeVoicing) return;
      const result = evaluateChordVoicingAudioFrame(
        samples,
        sampleRate,
        activeVoicing,
        tuningRef.current,
      );

      if (result.status === 'idle') {
        if (nowMs - lastWrongClearAtRef.current > 450 && chordWrongSeenRef.current) {
          setWrongNotes([]);
        }
        return;
      }

      if (result.status === 'correct') {
        chordMatchedRef.current = true;
        chordWrongSeenRef.current = false;
        const allStrings = new Set(
          getVoicingStringTargets(activeVoicing, tuningRef.current).map((t) => t.stringIndex),
        );
        setMatchedStrings(allStrings);
        setWrongNotes([]);
        setChordStatus('correct');
        return;
      }

      chordWrongSeenRef.current = true;
      lastWrongClearAtRef.current = nowMs;
      setMatchedStrings(new Set(result.matchedStrings));
      const win = resolveVoicingFretWindow(activeVoicing);
      const minFret = win.isOpenWindow ? 0 : win.startFret;
      const maxFret = win.frets[win.frets.length - 1] ?? 4;
      const mappedWrong: PlayedWrongNote[] = [];
      for (const pc of result.wrongPitchClasses.slice(0, 2)) {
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
    onPitchSample: (midiNote, nowMs) => {
      chordTelemetryRef.current.sawGuitarInput = true;
      const pc = ((Math.round(midiNote) % 12) + 12) % 12;
      setDetectedNoteLabel(NOTES[pc] ?? null);
      if (chordMatchedRef.current) return;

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

      if (!hasAudioFramesRef.current) {
        if (evalRes.isChordTone) {
          desktopGoodStreakRef.current += 1;
          desktopPitchHitsRef.current.add(evalRes.pitchClass);
          setMatchedStrings((prev) => {
            const next = new Set(prev);
            for (const s of evalRes.matchingStrings) next.add(s);
            return next;
          });
          setWrongNotes([]);

          const neededPcs = Math.min(2, activeVoicing.pitchClasses.length);
          if (
            desktopPitchHitsRef.current.size >= neededPcs ||
            desktopGoodStreakRef.current >= 4
          ) {
            chordMatchedRef.current = true;
            chordWrongSeenRef.current = false;
            const allStrings = new Set(
              getVoicingStringTargets(activeVoicing, tuningRef.current).map((t) => t.stringIndex),
            );
            setMatchedStrings(allStrings);
            setChordStatus('correct');
          }
        } else {
          desktopGoodStreakRef.current = 0;
          chordWrongSeenRef.current = true;
          lastWrongClearAtRef.current = nowMs;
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
      } else if (!evalRes.isChordTone && evalRes.openPosition) {
        setWrongNotes([
          {
            ...evalRes.openPosition,
            noteName: NOTES[evalRes.pitchClass] ?? '',
          },
        ]);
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
    setChordIndex(0);
    chordIndexRef.current = 0;
    resetChordAttempt();
    chordTelemetryRef.current.seenFirstBeat = false;
    if (speedRampConfig.enabled) {
      const fresh = createInitialSpeedRampState(speedRampConfig, GALLOP_BPM_RAMP_BOUNDS);
      setSpeedRampState(fresh);
      speedRampStateRef.current = fresh;
      updateBpm(speedRampConfig.startValue);
    }
    setIsRunning(true);
  };
  useScreenShortcuts('drill', handleToggleStart);

  const handleSelectProgression = (nextId: string) => {
    updateExercisePrefs(prefsKey, { progressionId: nextId });
    setChordIndex(0);
    chordIndexRef.current = 0;
    setCompletedCycles(0);
    resetChordAttempt();
    chordTelemetryRef.current.seenFirstBeat = false;
  };

  const handleChangeBeatsPerChord = (nextBeats: 1 | 2 | 4) => {
    beatsPerChordRef.current = nextBeats;
    updateExercisePrefs(prefsKey, { beatsPerChord: nextBeats });
  };

  const activeProgression =
    mode === 'barre'
      ? getBarreChordProgression(progressionId)
      : getOpenChordProgression(progressionId);

  const chordSpec = useMemo(
    () => ({
      ...workoutContext,
      source: 'exercise' as const,
      category: 'chords' as const,
      itemId: `exercise:${mode === 'barre' ? 'barre-chords' : 'open-chords'}:${progressionId}`,
      title: mode === 'barre' ? 'Barre Chord Progressions' : 'Open Chord Progressions',
      subtitle: activeProgression.chords.join(' – '),
      exerciseType: mode === 'barre' ? 'barre-chords' : 'open-chords',
      route: `/exercises?tab=${mode === 'barre' ? 'barre-chords' : 'open-chords'}`,
    }),
    [workoutContext, mode, progressionId, activeProgression.chords],
  );

  usePracticeActivityTracker({
    isActive: isRunning,
    spec: chordSpec,
    sessionKey: `${chordSpec.itemId}:${beatsPerChord}`,
    onSessionReset: () => {
      resetChordTelemetry(0);
      setCompletedCycles(0);
    },
    getMetrics: () => {
      const tel = chordTelemetryRef.current;
      const attempts = tel.hits + tel.misses;
      return {
        bpm,
        peakBpm: Math.max(tel.peakBpm, bpm),
        accuracyPct: attempts > 0 ? Math.round((tel.hits / attempts) * 100) : undefined,
        hits: tel.hits > 0 ? tel.hits : undefined,
        misses: tel.misses > 0 ? tel.misses : undefined,
        attempts: attempts > 0 ? attempts : undefined,
        bestStreak: tel.bestStreak > 0 ? tel.bestStreak : undefined,
        missedTargets: buildTopMissedTargets(tel.missedChords),
        completedCycles: completedCycles > 0 ? completedCycles : undefined,
        usedGuitarInput: tel.sawGuitarInput || hasAudioFramesRef.current,
        usedSpeedRamp: speedRampConfig.enabled,
        detail: `${activeProgression.roman} · ${beatsPerChord}b/chord`,
      };
    },
  });

  const styleLabel = t(mode === 'barre' ? 'drill.styleBarre' : 'drill.styleOpen');
  const styleLowerLabel = t(mode === 'barre' ? 'drill.styleBarreLower' : 'drill.styleOpenLower');

  return (
    <section
      className={styles.stage}
      aria-label={t(mode === 'barre' ? 'drill.barreChordPractice' : 'drill.openChordPractice')}
    >
      {/* Minimalistic top control bar */}
      <div className={styles.controlBar}>
        <label className={styles.progressionPicker}>
          <span className="sr-only">{t('drill.chordProgressionLabel')}</span>
          <select
            value={progressionId}
            onChange={(e) => handleSelectProgression(e.target.value)}
            title={`${activeProgression.rank}. ${activeProgression.chords.join(' – ')} · ${activeProgression.roman} (${activeProgression.feel})`}
            aria-label={t('drill.orderedByPopularity', { style: styleLabel })}
          >
            {progressions.map((prog) => (
              <option key={prog.id} value={prog.id}>
                {prog.rank}. {prog.chords.join(' – ')} · {prog.roman} ({prog.feel})
              </option>
            ))}
          </select>
        </label>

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

          <div className={styles.beatsGroup} role="group" aria-label={t('drill.beatsPerChordAria')}>
            {BEATS_PER_CHORD_OPTIONS.map((b) => (
              <button
                key={b}
                type="button"
                className={`${styles.beatPill} mono-tabular`}
                aria-pressed={beatsPerChord === b}
                onClick={() => handleChangeBeatsPerChord(b)}
                title={t('drill.beatPerChordTitle', {
                  count: b,
                  unit: t(b === 1 ? 'drill.beatSingular' : 'drill.beatPlural'),
                })}
              >
                {b}b
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`${styles.autoRampToggle} ${speedRampConfig.enabled ? styles.autoRampToggleOn : ''}`}
            aria-pressed={speedRampConfig.enabled}
            onClick={handleToggleAutoRamp}
            title={t('drill.autoSpeedTitle')}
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
            passNoun="loops"
            onChangeConfig={handleChangeSpeedRamp}
            onResetRamp={handleResetRamp}
          />
        </div>
      </div>

      {/* Focused Chord Header right on top of the Fretboard */}
      <TrainerMetronome bar={pulse?.bar} pattern={clickPattern} onChange={setClickPattern}
        onClear={() => setClickPattern(undefined)}
        beats={beatsPerChord} tick={pulse?.tick} />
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
            {currentVoicing.name}
          </span>
          <span className={styles.nextChordHint}>
            {t('drill.nextLabel')}: <strong>{nextVoicing.name}</strong>
          </span>
        </div>

        {/* Circular progression cycle strip */}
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
                    resetChordAttempt();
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
          <span className={styles.cycleLoopIcon} title={t('drill.loopsContinuously')} aria-hidden="true">
            ↻
          </span>
        </div>

        {/* Minimal beat pulse + cycle counter */}
        <div className={styles.beatStrip} aria-hidden="true">
          <div className={styles.beatDots}>
            {Array.from({ length: beatsPerChord }, (_, idx) => {
              const beatNum = idx + 1;
              const isNow = isRunning && activeBeat === beatNum;
              return (
                <span
                  key={beatNum}
                  className={[
                    styles.beatDot,
                    beatNum === 1 ? styles.beatDotAccent : '',
                    isNow ? styles.beatDotActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
              );
            })}
          </div>
          <span
            className={`${styles.cycleCount} mono-tabular`}
            style={{ visibility: completedCycles > 0 ? 'visible' : 'hidden' }}
            aria-hidden={completedCycles === 0}
          >
            {completedCycles > 0
              ? t(completedCycles === 1 ? 'drill.cycleSingular' : 'drill.cyclePlural', {
                  count: completedCycles,
                })
              : t('drill.cyclePlural', { count: 0 })}
          </span>
        </div>
      </div>

      {/* Minimalistic Open or Movable Barre Fretboard */}
      <OpenChordFretboard
        voicing={currentVoicing}
        tuning={tuning}
        status={chordStatus}
        matchedStrings={matchedStrings}
        wrongNotes={wrongNotes}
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
              <>
                {pitch.driverLabel ?? t('bend.listening', { input: inputShortLabel })}
                {detectedNoteLabel ? t('drill.hearingNote', { note: detectedNoteLabel }) : ''}
              </>
            )
          ) : (
            t('drill.pressStartChords', { style: styleLowerLabel })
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

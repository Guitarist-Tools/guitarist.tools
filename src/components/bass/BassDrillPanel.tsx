import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSharedAudioContext } from '../../audio/audioContext';
import { synthesizeBassPluckBuffer } from '../../audio/bassSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { generate3NpsDrill } from '../../domain/bass3nps';
import { buildBerkleeDrillTargets, type BassBerkleePosition } from '../../domain/bassBerklee';
import { buildBassDrillTargets, type BassDrillTarget } from '../../domain/bassCatalog';
import {
  defaultBassExerciseSettings,
  type BassExerciseSettings,
  type BassTrainerId,
} from '../../domain/bassExerciseSettings';
import { generateHorizontalDrill } from '../../domain/bassHorizontal';
import { NOTES, SCALE_DEFINITIONS } from '../../domain/music';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useFretMarkers } from '../../state/useTheme';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { BassExerciseControls } from '../exercises/BassExerciseFields';
import { FretMarker } from '../fretboard/FretMarker';
import { useBassExerciseOptions } from './useBassExerciseOptions';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LivePitchReadoutLeaf } from '../exercises/LivePitchReadout';
import { Badge, Card } from '../ui/Primitives';
import styles from './BassDrillPanel.module.css';

export type BassDrillMode = 'patterns' | 'arpeggios' | '3nps' | 'horizontal' | 'berklee';

export interface BassDrillPanelProps {
  readonly mode: BassDrillMode;
  readonly settings?: BassExerciseSettings;
  readonly bpm?: number;
  readonly beginPreview?: () => AbortSignal;
  readonly workoutContext?: WorkoutContext;
  readonly leftHanded?: boolean;
}

interface BassSessionCounters {
  hits: number;
  misses: number;
  cycles: number;
  coveredIndices: Set<number>;
  missedCounts: Record<string, number>;
}

function createEmptyCounters(): BassSessionCounters {
  return {
    hits: 0,
    misses: 0,
    cycles: 0,
    coveredIndices: new Set<number>(),
    missedCounts: {},
  };
}

const TELEPROMPTER_THRESHOLD = 12;
const TELEPROMPTER_WINDOW_SIZE = 5;
const FOUR_STRING_DOUBLE_Y = ['25%', '75%'] as const;

function resolveBassExerciseType(mode: BassDrillMode): BassTrainerId {
  switch (mode) {
    case 'patterns':
      return 'bass-patterns';
    case 'arpeggios':
      return 'bass-arpeggios';
    case '3nps':
      return 'bass-3nps';
    case 'horizontal':
      return 'bass-horizontal';
    case 'berklee':
      return 'bass-berklee';
  }
}

/**
 * Computes a clean 5-slot sliding window centered near `focusIndex` so long full-neck drills
 * never dump 30–50 buttons beneath the fretboard.
 */
function buildCueWindowIndices(total: number, focusIndex: number): number[] {
  if (total <= 0) return [];
  const clampedFocus = Math.max(0, Math.min(total - 1, focusIndex));
  const maxStart = Math.max(0, total - TELEPROMPTER_WINDOW_SIZE);
  const start = Math.max(0, Math.min(maxStart, clampedFocus - 1));
  const end = Math.min(total, start + TELEPROMPTER_WINDOW_SIZE);
  const indices: number[] = [];
  for (let i = start; i < end; i++) indices.push(i);
  return indices;
}

/**
 * Interactive 4/5/6-string Bass Fretboard trainer supporting Patterns, Arpeggios & Walking,
 * Diagonal 3NPS with Octave Shifts, Horizontal Single-String Runs, and Berklee 4-Fret Positions.
 * Features live 20 Hz-capable pitch tracking, Karplus-Strong bass pluck previews, focused
 * position overlays, a compact teleprompter cue strip for long neck drills, and full Statistics telemetry.
 */
export const BassDrillPanel = memo(function BassDrillPanel({
  mode,
  settings,
  bpm,
  beginPreview,
  workoutContext,
  leftHanded: leftHandedProp,
}: BassDrillPanelProps) {
  const { t } = useI18n();
  const fretMarkers = useFretMarkers();
  const { data } = usePractice();
  const leftHanded = leftHandedProp ?? data.leftHandedMode === true;
  const exerciseType = resolveBassExerciseType(mode);
  const [value, setValue] = useState(() => settings ?? defaultBassExerciseSettings(exerciseType));
  const [take, setTake] = useState(0);
  const { rootIndex, scaleType, dotLabelMode, showGuideTones, autoAdvance } = value;
  const options = useBassExerciseOptions(exerciseType, value);
  const {
    bassTuning, stringLabels, activeSpec, effectiveStringIdx, npsBase, berklee,
    effectiveOctaveOffset, effectiveBerkleePos, isScaleNeckMode, supportsFingering,
  } = options;
  const [listenEnabled, setListenEnabled] = useState<boolean>(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);
  const [previewIndex, setPreviewIndex] = useState<number>(-1);
  const [cursor, setCursor] = useState<number>(0);
  const [completedIndices, setCompletedIndices] = useState<readonly number[]>([]);
  const [cycles, setCycles] = useState<number>(0);
  const [hits, setHits] = useState<number>(0);
  const [misses, setMisses] = useState<number>(0);
  const [announcement, setAnnouncement] = useState<string>('');

  const targets: readonly BassDrillTarget[] = useMemo(() => {
    if (npsBase) {
      return effectiveOctaveOffset === 0
        ? npsBase.targets
        : generate3NpsDrill(rootIndex, scaleType, bassTuning, effectiveOctaveOffset).targets;
    }
    if (mode === 'horizontal') {
      return generateHorizontalDrill(rootIndex, scaleType, bassTuning, effectiveStringIdx).targets;
    }
    if (berklee) return buildBerkleeDrillTargets(berklee, rootIndex, effectiveBerkleePos);
    return buildBassDrillTargets(activeSpec, rootIndex, bassTuning);
  }, [
    activeSpec, bassTuning, berklee, effectiveBerkleePos, effectiveOctaveOffset, effectiveStringIdx,
    mode, npsBase, rootIndex, scaleType,
  ]);

  const defaultPreviewBpm = bpm !== undefined && Number.isFinite(bpm)
    ? Math.max(30, Math.min(300, bpm))
    : isScaleNeckMode ? 96 : activeSpec.defaultBpm;

  const cursorRef = useRef<number>(0);
  const targetsRef = useRef<readonly BassDrillTarget[]>(targets);
  const autoAdvanceRef = useRef<boolean>(autoAdvance);
  const lastStepAdvanceAtRef = useRef<number>(0);
  const lastMissAtRef = useRef<number>(0);
  const statsRef = useRef<BassSessionCounters>(createEmptyCounters());
  const previewTimersRef = useRef<number[]>([]);
  const previewNodesRef = useRef<Array<{ src: AudioBufferSourceNode; env: GainNode }>>([]);
  const previewRunIdRef = useRef<number>(0);

  useEffect(() => {
    targetsRef.current = targets;
  }, [targets]);

  useEffect(() => {
    autoAdvanceRef.current = autoAdvance;
  }, [autoAdvance]);

  const stopPreview = useCallback(() => {
    previewRunIdRef.current += 1;
    for (const timer of previewTimersRef.current) {
      window.clearTimeout(timer);
    }
    previewTimersRef.current = [];
    for (const { src, env } of previewNodesRef.current) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
      try {
        src.disconnect();
        env.disconnect();
      } catch {
        // Already disconnected
      }
    }
    previewNodesRef.current = [];
    setIsPlayingPreview(false);
    setPreviewIndex(-1);
  }, []);

  useEffect(() => stopPreview, [stopPreview]);

  const handleReset = useCallback(() => {
    stopPreview();
    cursorRef.current = 0;
    lastStepAdvanceAtRef.current = 0;
    lastMissAtRef.current = 0;
    statsRef.current = createEmptyCounters();
    setCursor(0);
    setCompletedIndices([]);
    setCycles(0);
    setHits(0);
    setMisses(0);
  }, [stopPreview]);

  const playSingleBassTarget = useCallback(async (target: BassDrillTarget) => {
    beginPreview?.().addEventListener('abort', stopPreview, { once: true });
    const runAtStart = previewRunIdRef.current;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();
    if (previewRunIdRef.current !== runAtStart) return;
    const buf = synthesizeBassPluckBuffer(ctx, target.midiNote, {
      durationSec: 0.95,
      pickup: 'p-bass',
    });
    const t0 = ctx.currentTime + 0.01;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t0);
    env.gain.linearRampToValueAtTime(0.75, t0 + 0.006);
    env.gain.setValueAtTime(0.75, t0 + 0.55);
    env.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9);
    src.connect(env);
    env.connect(ctx.destination);
    const pair = { src, env };
    previewNodesRef.current.push(pair);
    src.onended = () => {
      const index = previewNodesRef.current.indexOf(pair);
      if (index >= 0) previewNodesRef.current.splice(index, 1);
      try {
        src.disconnect();
        env.disconnect();
      } catch {
        // Already disconnected
      }
    };
    src.start(t0);
    src.stop(t0 + 0.92);
  }, [beginPreview, stopPreview]);

  const handlePlayPreview = useCallback(async () => {
    if (isPlayingPreview) {
      stopPreview();
      return;
    }
    stopPreview();
    beginPreview?.().addEventListener('abort', stopPreview, { once: true });
    const myRunId = previewRunIdRef.current;
    setIsPlayingPreview(true);
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();
    if (previewRunIdRef.current !== myRunId) return;

    const stepSec = 60 / defaultPreviewBpm / 2;
    const t0 = ctx.currentTime + 0.04;

    targets.forEach((target, idx) => {
      const startAt = t0 + idx * stepSec;
      const buf = synthesizeBassPluckBuffer(ctx, target.midiNote, {
        durationSec: Math.max(0.42, stepSec * 1.6),
        pickup: 'p-bass',
      });
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, startAt);
      env.gain.linearRampToValueAtTime(target.isRoot ? 0.8 : 0.66, startAt + 0.005);
      env.gain.setValueAtTime(target.isRoot ? 0.8 : 0.66, startAt + stepSec * 0.8);
      env.gain.exponentialRampToValueAtTime(0.001, startAt + stepSec * 1.45);
      src.connect(env);
      env.connect(ctx.destination);
      const nodePair = { src, env };
      previewNodesRef.current.push(nodePair);
      src.onended = () => {
        try {
          src.disconnect();
          env.disconnect();
        } catch {
          // Already disconnected
        }
        const pairIdx = previewNodesRef.current.indexOf(nodePair);
        if (pairIdx !== -1) previewNodesRef.current.splice(pairIdx, 1);
      };
      src.start(startAt);
      src.stop(startAt + stepSec * 1.5);

      const uiTimer = window.setTimeout(() => {
        if (previewRunIdRef.current === myRunId) setPreviewIndex(idx);
      }, Math.max(0, Math.round((startAt - ctx.currentTime) * 1000)));
      previewTimersRef.current.push(uiTimer);
    });

    const endMs = Math.max(200, Math.round(((targets.length + 0.5) * stepSec + 0.08) * 1000));
    const endTimer = window.setTimeout(() => {
      if (previewRunIdRef.current !== myRunId) return;
      setIsPlayingPreview(false);
      setPreviewIndex(-1);
    }, endMs);
    previewTimersRef.current.push(endTimer);
  }, [beginPreview, defaultPreviewBpm, isPlayingPreview, stopPreview, targets]);

  const handleStepCursor = useCallback(
    (nextIndex: number) => {
      if (targets.length === 0) return;
      const clamped = Math.max(0, Math.min(targets.length - 1, nextIndex));
      cursorRef.current = clamped;
      setCursor(clamped);
      const target = targets[clamped];
      if (target) {
        void playSingleBassTarget(target);
      }
    },
    [playSingleBassTarget, targets],
  );

  const handlePitchSample = useCallback((midiNote: number, atMs: number) => {
    const list = targetsRef.current;
    if (list.length === 0) return;
    const currentIdx = cursorRef.current;
    const target = list[currentIdx];
    if (!target) return;

    const exactMatch = midiNote === target.midiNote;
    const octaveMatch =
      midiNote <= 64 &&
      ((midiNote % 12) + 12) % 12 === ((target.midiNote % 12) + 12) % 12 &&
      Math.abs(midiNote - target.midiNote) <= 12;

    if (exactMatch || octaveMatch) {
      if (atMs - lastStepAdvanceAtRef.current < 180) return;
      lastStepAdvanceAtRef.current = atMs;
      statsRef.current.hits += 1;
      statsRef.current.coveredIndices.add(currentIdx);
      setHits(statsRef.current.hits);

      const isEndOfCycle = currentIdx + 1 >= list.length;
      if (isEndOfCycle) {
        statsRef.current.cycles += 1;
        setCycles(statsRef.current.cycles);
        setAnnouncement(
          `Completed cycle ${statsRef.current.cycles} on ${target.noteName} (${target.intervalLabel}).`,
        );
        if (autoAdvanceRef.current) {
          cursorRef.current = 0;
          setCursor(0);
          setCompletedIndices([]);
        } else {
          cursorRef.current = list.length;
          setCursor(list.length);
          setCompletedIndices((prev) => (prev.includes(currentIdx) ? prev : [...prev, currentIdx]));
        }
      } else {
        const nextIdx = currentIdx + 1;
        cursorRef.current = nextIdx;
        setCursor(nextIdx);
        setCompletedIndices((prev) => (prev.includes(currentIdx) ? prev : [...prev, currentIdx]));
      }
      return;
    }

    if (atMs - lastMissAtRef.current >= 650 && atMs - lastStepAdvanceAtRef.current >= 280) {
      lastMissAtRef.current = atMs;
      statsRef.current.misses += 1;
      const key = `${target.noteName} (${target.intervalLabel})`;
      statsRef.current.missedCounts[key] = (statsRef.current.missedCounts[key] ?? 0) + 1;
      setMisses(statsRef.current.misses);
    }
  }, []);

  const pitch = useLivePitch(listenEnabled, {
    subscribeOnly: true,
    onPitchSample: handlePitchSample,
  });

  const { inputShortLabel } = getRuntimeCapabilities();
  const rootName = NOTES[rootIndex] ?? 'E';
  const scaleLabel = SCALE_DEFINITIONS[scaleType].label;
  const activeStringLabel = stringLabels[effectiveStringIdx] ?? `S${effectiveStringIdx + 1}`;
  const focusIndex = previewIndex >= 0 ? previewIndex : Math.min(cursor, Math.max(0, targets.length - 1));
  const activeTarget = cursor < targets.length ? (targets[cursor] ?? null) : null;
  const focusedTarget = targets[focusIndex] ?? activeTarget;
  const totalAttempts = hits + misses;
  const accuracyPct = totalAttempts > 0 ? Math.round((hits / totalAttempts) * 100) : null;

  const variantId =
    mode === '3nps'
      ? `${scaleType}-oct${effectiveOctaveOffset + 1}`
      : mode === 'horizontal'
        ? `${scaleType}-s${effectiveStringIdx}`
        : mode === 'berklee'
          ? `${scaleType}-${effectiveBerkleePos === null ? 'all' : `pos${effectiveBerkleePos}`}`
          : activeSpec.id;

  const modeTitle =
    mode === 'patterns'
      ? t('exercises.tab.bassPatterns')
      : mode === 'arpeggios'
        ? t('exercises.tab.bassArpeggios')
        : mode === '3nps'
          ? t('exercises.tab.bass3nps')
          : mode === 'horizontal'
            ? t('exercises.tab.bassHorizontal')
            : t('exercises.tab.bassBerklee');

  const stageSummary =
    mode === '3nps'
      ? t('bass.drill.summary3nps', { scale: scaleLabel })
      : mode === 'horizontal'
        ? t('bass.drill.summaryHorizontal', { scale: scaleLabel, string: activeStringLabel })
        : mode === 'berklee'
          ? t('bass.drill.summaryBerklee', { scale: scaleLabel })
          : activeSpec.summary;

  const bassSpec = useMemo(() => {
    const resolvedType = resolveBassExerciseType(mode);
    return {
      source: 'exercise' as const,
      category: 'fretboard' as const,
      itemId: `exercise:${resolvedType}:${variantId}`,
      title: modeTitle,
      subtitle: isScaleNeckMode ? `${rootName} · ${scaleLabel}` : `${rootName} · ${activeSpec.name}`,
      exerciseType: mode === 'patterns' ? 'bass-patterns' : mode === 'arpeggios' ? 'bass-arpeggios' : mode === '3nps' ? 'bass-3nps' : mode === 'horizontal' ? 'bass-horizontal' : 'bass-berklee',
      instrument: 'bass' as const,
      ...workoutContext,
      route: `/exercises?tab=${resolvedType}`,
    };
  }, [activeSpec.name, isScaleNeckMode, mode, modeTitle, rootName, scaleLabel, variantId, workoutContext]);

  usePracticeActivityTracker({
    isActive: pitch.isListening,
    spec: bassSpec,
    sessionKey: JSON.stringify([bassSpec.itemId, rootIndex, bassTuning.midiNotes, workoutContext?.workoutId, take]),
    onSessionReset: handleReset,
    getMetrics: () => {
      const s = statsRef.current;
      const attempts = s.hits + s.misses;
      return {
        completedCycles: s.cycles > 0 ? s.cycles : undefined,
        accuracyPct: attempts > 0 ? Math.round((s.hits / attempts) * 100) : undefined,
        hits: s.hits > 0 ? s.hits : undefined,
        misses: s.misses > 0 ? s.misses : undefined,
        attempts: attempts > 0 ? attempts : undefined,
        coverageCompleted: s.coveredIndices.size > 0 ? s.coveredIndices.size : undefined,
        coverageTotal: targets.length,
        missedTargets: buildTopMissedTargets(s.missedCounts),
        usedGuitarInput: true,
        detail: `${rootName} ${isScaleNeckMode ? scaleLabel : activeSpec.name} · ${bassTuning.stringCount}-str`,
      };
    },
  });

  // Active Berklee 4-fret window (for subtle highlight bracket on the fretboard)
  const activeBerkleeWindow: BassBerkleePosition | null = useMemo(() => {
    if (!berklee) return null;
    const posIdx = effectiveBerkleePos ?? focusedTarget?.positionIndex ?? null;
    if (posIdx === null) return null;
    return berklee.positions.find((p) => p.index === posIdx) ?? null;
  }, [berklee, effectiveBerkleePos, focusedTarget?.positionIndex]);

  // Compute fretboard view window cleanly framing all targets (up to 24 frets for full-neck bass drills)
  const { startFret, endFret } = useMemo(() => {
    const frets = targets.map((item) => item.fret);
    const minFret = frets.length > 0 ? Math.min(...frets) : 0;
    const maxFret = frets.length > 0 ? Math.max(...frets) : 12;
    const start = minFret <= 2 ? 0 : Math.max(0, minFret - 1);
    const maxCap = isScaleNeckMode ? 24 : 20;
    const minSpan = effectiveBerkleePos !== null ? 8 : 12;
    const end = Math.min(maxCap, Math.max(start + minSpan, maxFret + 1));
    return { startFret: start, endFret: end };
  }, [effectiveBerkleePos, isScaleNeckMode, targets]);

  const visibleFrets = Math.max(1, endFret - startFret);
  const stringCount = bassTuning.stringCount;
  const padLabel = 56;
  const padEdge = 24;
  const padLeft = leftHanded ? padEdge : padLabel;
  const padRight = leftHanded ? padLabel : padEdge;
  // Leave space between the position label and any side dots above the first string.
  const padTop = mode === 'berklee' ? (fretMarkers === 'sideDots' ? 44 : 34) : 28;
  const padBottom = 26;
  const fretWidth = visibleFrets > 16 ? 42 : 54;
  const stringGap = stringCount >= 6 ? 26 : 32;
  const svgWidth = padLeft + visibleFrets * fretWidth + padRight;
  const svgHeight = padTop + (stringCount - 1) * stringGap + padBottom;
  const boardLeft = padLeft;
  const boardRight = svgWidth - padRight;
  const nutX = leftHanded ? boardRight : boardLeft;
  const stringLabelX = leftHanded ? svgWidth - 16 : 16;

  const fretToX = (fret: number) => {
    if (fret === 0 && startFret === 0) return leftHanded ? boardRight + 18 : boardLeft - 18;
    const rel = fret - startFret;
    return leftHanded ? boardRight - (rel - 0.5) * fretWidth : boardLeft + (rel - 0.5) * fretWidth;
  };
  const stringToY = (sIdx: number) => padTop + sIdx * stringGap;

  // Deduplicate visual positions on the fretboard while keeping the highest-priority state
  const fretboardNodes = useMemo(() => {
    const byCell = new Map<
      string,
      {
        target: BassDrillTarget;
        isCurrent: boolean;
        isPreviewing: boolean;
        isCompleted: boolean;
      }
    >();
    const doneSet = new Set(completedIndices);
    targets.forEach((target, idx) => {
      const cellKey = `${target.stringIndex}:${target.fret}`;
      const isCurrent = idx === cursor;
      const isPreviewing = idx === previewIndex;
      const isCompleted = doneSet.has(idx);
      const existing = byCell.get(cellKey);
      if (!existing || isCurrent || isPreviewing) {
        byCell.set(cellKey, {
          target,
          isCurrent: isCurrent || Boolean(existing?.isCurrent),
          isPreviewing: isPreviewing || Boolean(existing?.isPreviewing),
          isCompleted: isCompleted || Boolean(existing?.isCompleted),
        });
      }
    });
    return Array.from(byCell.values());
  }, [completedIndices, cursor, previewIndex, targets]);

  const useTeleprompter = targets.length > TELEPROMPTER_THRESHOLD;
  const cueIndices = useMemo(
    () => (useTeleprompter ? buildCueWindowIndices(targets.length, focusIndex) : []),
    [focusIndex, targets.length, useTeleprompter],
  );
  const progressPct =
    targets.length > 0 ? Math.min(100, Math.round((completedIndices.length / targets.length) * 100)) : 0;

  return (
    <div className={styles.drill} data-exercise-type={exerciseType}>
      <Card className={styles.toolbarCard}>
        <BassExerciseControls
          trainer={exerciseType}
          value={value}
          options={options}
          onChange={(next) => {
            if (next.autoAdvance && !autoAdvance && cursorRef.current >= targetsRef.current.length) {
              cursorRef.current = 0;
              setCursor(0);
              setCompletedIndices([]);
            }
            setValue(next);
          }}
          status={listenEnabled && (
            <div className={styles.driverBadges}>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              <LivePitchReadoutLeaf
                subscribeReadout={pitch.subscribeReadout}
                getReadout={pitch.getReadout}
                fallbackNoteName={pitch.noteName}
                fallbackFrequency={pitch.frequency}
                render={(readout) => (
                  <Badge tone={readout.noteName ? 'info' : 'neutral'}>
                    {readout.noteName
                      ? t('drill.liveFreq', { note: readout.noteName, freq: readout.frequency.toFixed(1) })
                      : t('bass.drill.playNote')}
                  </Badge>
                )}
              />
              {pitch.error && (
                <span role="alert">
                  <Badge tone="danger">{pitch.error}</Badge>
                </span>
              )}
            </div>
          )}
        >
          <div className={styles.actionGroup}>
            <button
              type="button"
              className={`${styles.toolBtn} ${listenEnabled ? styles.toolBtnPrimary : ''}`}
              aria-pressed={listenEnabled}
              onClick={() => {
                primeLivePitchAudioContext();
                setListenEnabled((v) => !v);
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {listenEnabled ? 'mic' : 'mic_off'}
              </span>
              <span>
                {pitch.isConnecting
                  ? t('bend.connecting', { input: inputShortLabel })
                  : listenEnabled
                    ? t('bend.listening', { input: inputShortLabel })
                    : t('bend.startListening')}
              </span>
            </button>

            <button type="button" className={styles.toolBtn} onClick={() => void handlePlayPreview()}>
              <span className="material-symbols-outlined" aria-hidden="true">
                {isPlayingPreview ? 'stop' : 'volume_up'}
              </span>
              <span>{isPlayingPreview ? t('drill.stopPreview') : t('drill.hearBassLine')}</span>
            </button>

            <button type="button" className={styles.toolBtn} onClick={() => setTake((n) => n + 1)}>
              <span className="material-symbols-outlined" aria-hidden="true">
                replay
              </span>
              <span>{t('common.reset')}</span>
            </button>
          </div>
        </BassExerciseControls>
      </Card>

      <Card className={styles.stageCard}>
        <div className={styles.stageHeader}>
          <div>
            <span className={styles.kicker}>
              {t('drill.bassStageKicker', {
                root: rootName,
                detail: isScaleNeckMode ? `${scaleLabel} · ${modeTitle}` : activeSpec.name,
                count: bassTuning.stringCount,
                strings: stringLabels.join(' '),
              })}
            </span>
            <h2 className={styles.stageTitle}>{stageSummary}</h2>
          </div>

          {activeTarget && (
            <div className={styles.nextTargetPill}>
              <span className={styles.nextTargetLabel}>{t('drill.nextLabel')}</span>
              <strong className="mono-tabular">
                {stringLabels[activeTarget.stringIndex] ?? `S${activeTarget.stringIndex + 1}`}-
                {activeTarget.fret} ({activeTarget.noteName} · {activeTarget.intervalLabel}
                {activeTarget.finger ? ` · F${activeTarget.finger}` : ''}
                {activeTarget.positionIndex && effectiveBerkleePos === null
                  ? ` · P${activeTarget.positionIndex}`
                  : ''}
                {activeTarget.direction
                  ? activeTarget.direction === 'up'
                    ? ' · ↑'
                    : ' · ↓'
                  : ''}
                )
              </strong>
            </div>
          )}
        </div>

        <div className={styles.fretboardWrap}>
          <svg
            className={styles.fretboardSvg}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            role="group"
            data-left-handed={leftHanded || undefined}
            aria-label={t('drill.bassFretboardAria', {
              root: rootName,
              title: isScaleNeckMode ? modeTitle : activeSpec.name,
              count: bassTuning.stringCount,
            })}
          >
            {/* Active Berklee 4-fret hand-position highlight box */}
            {activeBerkleeWindow && (
              <g aria-hidden="true">
                <rect
                  x={
                    (leftHanded
                      ? boardRight - (activeBerkleeWindow.endFret - startFret) * fretWidth
                      : boardLeft + (activeBerkleeWindow.anchorFret - startFret - 1) * fretWidth) + 3
                  }
                  y={padTop - 12}
                  width={
                    (activeBerkleeWindow.endFret - activeBerkleeWindow.anchorFret + 1) * fretWidth - 6
                  }
                  height={(stringCount - 1) * stringGap + 24}
                  rx={8}
                  fill="var(--accent-soft)"
                  stroke="var(--accent-primary)"
                  strokeWidth={1.25}
                />
                <text
                  x={
                    leftHanded
                      ? boardRight -
                        ((activeBerkleeWindow.anchorFret + activeBerkleeWindow.endFret) / 2 -
                          startFret -
                          0.5) *
                          fretWidth
                      : boardLeft +
                        ((activeBerkleeWindow.anchorFret + activeBerkleeWindow.endFret) / 2 -
                          startFret -
                          0.5) *
                          fretWidth
                  }
                  y={14}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  fill="var(--accent-primary)"
                  className="mono-tabular"
                >
                  POS {activeBerkleeWindow.index} ({activeBerkleeWindow.anchorFret}–
                  {activeBerkleeWindow.endFret})
                </text>
              </g>
            )}

            {/* Nut or fret boundary (left in standard mode, right in left-handed mode) */}
            <line
              x1={nutX}
              y1={padTop - 8}
              x2={nutX}
              y2={svgHeight - padBottom + 8}
              stroke={startFret === 0 ? 'var(--fretboard-nut)' : 'var(--fretboard-wire)'}
              strokeWidth={startFret === 0 ? 4 : 1.5}
              data-fretboard-nut={startFret === 0 ? 'true' : undefined}
            />

            {/* Fret wires and fret numbers */}
            {Array.from({ length: visibleFrets }, (_, i) => {
              const fretNum = startFret + i + 1;
              const x = leftHanded ? boardRight - (i + 1) * fretWidth : boardLeft + (i + 1) * fretWidth;
              const centerX = leftHanded ? x + fretWidth / 2 : x - fretWidth / 2;
              return (
                <g key={fretNum}>
                  <line
                    x1={x}
                    y1={padTop - 6}
                    x2={x}
                    y2={svgHeight - padBottom + 6}
                    stroke="var(--fretboard-wire)"
                    strokeWidth={1}
                  />
                  <FretMarker
                    fret={fretNum}
                    variant={fretMarkers}
                    leftHanded={leftHanded}
                    x={centerX - fretWidth / 2}
                    y={padTop - 6}
                    width={fretWidth}
                    height={(stringCount - 1) * stringGap + 12}
                    sideY={-15}
                    doubleY={stringCount === 4 ? FOUR_STRING_DOUBLE_Y : undefined}
                  />
                  <text
                    x={centerX}
                    y={svgHeight - 6}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--text-secondary)"
                    className="mono-tabular"
                    data-fret-num={fretNum}
                  >
                    {fretNum}
                  </text>
                </g>
              );
            })}

            {/* Bass strings (graduated thicker gauge toward lowest string) */}
            {stringLabels.map((label, sIdx) => {
              const y = stringToY(sIdx);
              const gauge = 1.6 + (sIdx / Math.max(1, stringCount - 1)) * 2.4;
              const isHorizontalActive = mode === 'horizontal' && sIdx === effectiveStringIdx;
              return (
                <g key={`${sIdx}-${label}`}>
                  <text
                    x={stringLabelX}
                    y={y + 4}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={isHorizontalActive ? 700 : 600}
                    fill={isHorizontalActive ? 'var(--accent-primary)' : 'var(--text-secondary)'}
                    className="mono-tabular"
                  >
                    {label}
                  </text>
                  <line
                    x1={boardLeft}
                    y1={y}
                    x2={boardRight}
                    y2={y}
                    stroke={isHorizontalActive ? 'var(--accent-primary)' : 'var(--fretboard-string)'}
                    strokeWidth={isHorizontalActive ? gauge + 0.8 : gauge}
                  />
                </g>
              );
            })}

            {/* Interactive target dots */}
            {fretboardNodes.map(({ target, isCurrent, isPreviewing, isCompleted }) => {
              const cx = fretToX(target.fret);
              const cy = stringToY(target.stringIndex);
              const inActiveBerkleePos =
                !activeBerkleeWindow || target.positionIndex === activeBerkleeWindow.index;
              const dimmed = !inActiveBerkleePos && !isCurrent && !isPreviewing;
              const fill =
                isPreviewing || isCurrent
                  ? 'var(--accent-primary)'
                  : isCompleted
                    ? 'var(--status-success)'
                    : target.isRoot
                      ? 'var(--accent-primary)'
                      : showGuideTones && target.isGuideTone
                        ? 'var(--status-info)'
                        : 'var(--surface-elevated)';
              const textColor =
                isPreviewing ||
                isCurrent ||
                isCompleted ||
                target.isRoot ||
                (showGuideTones && target.isGuideTone)
                  ? 'var(--accent-contrast)'
                  : 'var(--text-primary)';
              const stroke = isCurrent || isPreviewing ? 'var(--text-primary)' : 'var(--fretboard-wire)';
              const dotText =
                supportsFingering && dotLabelMode === 'fingering' && target.finger
                  ? String(target.finger)
                  : target.intervalLabel;
              return (
                <g
                  key={`${target.stringIndex}-${target.fret}`}
                  className={styles.noteDotGroup}
                  role="button"
                  tabIndex={0}
                  aria-label={
                    target.finger
                      ? t('drill.bassTargetDotFingerAria', {
                          interval: target.intervalLabel,
                          note: target.noteName,
                          string: stringLabels[target.stringIndex] ?? target.stringIndex + 1,
                          fret: target.fret,
                          finger: target.finger,
                        })
                      : t('drill.bassTargetDotAria', {
                          interval: target.intervalLabel,
                          note: target.noteName,
                          string: stringLabels[target.stringIndex] ?? target.stringIndex + 1,
                          fret: target.fret,
                        })
                  }
                  onClick={() => void playSingleBassTarget(target)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void playSingleBassTarget(target);
                    }
                  }}
                >
                  {(isCurrent || isPreviewing) && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={16}
                      fill="none"
                      stroke="var(--accent-primary)"
                      strokeWidth={2}
                      opacity={0.75}
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={12}
                    fill={dimmed ? 'var(--surface-sunken)' : fill}
                    stroke={stroke}
                    strokeDasharray={dimmed ? '3 2' : undefined}
                    strokeWidth={1.5}
                  />
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={700}
                    fill={dimmed ? 'var(--text-secondary)' : textColor}
                    className="mono-tabular"
                    aria-hidden="true"
                  >
                    {dotText}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Short drills (<= 12 steps): compact single row; long neck drills: focused 5-cue teleprompter */}
        {useTeleprompter ? (
          <div className={styles.teleprompter} role="group" aria-label={t('drill.targetSequenceAria')}>
            <div className={styles.teleprompterMeta}>
              <span className="mono-tabular">
                {t('bass.drill.stepCounter', {
                  current: Math.min(targets.length, focusIndex + 1),
                  total: targets.length,
                })}
                {focusedTarget?.positionIndex
                  ? ` · ${t('bass.drill.posLabel', { index: focusedTarget.positionIndex })}`
                  : ''}
                {focusedTarget?.direction
                  ? ` · ${
                      focusedTarget.direction === 'up'
                        ? t('bass.drill.ascending')
                        : t('bass.drill.descending')
                    }`
                  : ''}
              </span>
              <div className={styles.cueTrack} aria-hidden="true">
                <div className={styles.cueFill} style={{ width: `${progressPct}%` }} />
              </div>
            </div>

            <div className={styles.teleprompterRow}>
              <button
                type="button"
                className={styles.stepNavBtn}
                disabled={focusIndex <= 0}
                aria-label={t('bass.drill.prevStep')}
                onClick={() => handleStepCursor(focusIndex - 1)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  chevron_left
                </span>
              </button>

              <div className={styles.teleprompterCues}>
                {cueIndices.map((idx) => {
                  const target = targets[idx]!;
                  const isCurrent = idx === focusIndex;
                  const isDone = completedIndices.includes(idx);
                  return (
                    <button
                      key={`${target.index}-${target.midiNote}`}
                      type="button"
                      className={[
                        styles.stepPill,
                        isCurrent ? styles.stepPillActive : '',
                        isDone ? styles.stepPillDone : '',
                        showGuideTones && target.isGuideTone ? styles.stepPillGuide : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => handleStepCursor(idx)}
                    >
                      <span className="mono-tabular">{target.intervalLabel}</span>
                      <strong>{target.noteName}</strong>
                      <span className="mono-tabular">
                        {stringLabels[target.stringIndex] ?? `S${target.stringIndex + 1}`}-{target.fret}
                      </span>
                      {target.finger ? (
                        <span className={`${styles.fingerTag} mono-tabular`}>F{target.finger}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className={styles.stepNavBtn}
                disabled={focusIndex >= targets.length - 1}
                aria-label={t('bass.drill.nextStep')}
                onClick={() => handleStepCursor(focusIndex + 1)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  chevron_right
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.sequenceRow} role="group" aria-label={t('drill.targetSequenceAria')}>
            {targets.map((target, idx) => {
              const isCurrent = idx === cursor || idx === previewIndex;
              const isDone = completedIndices.includes(idx);
              return (
                <button
                  key={`${target.index}-${target.midiNote}`}
                  type="button"
                  className={[
                    styles.stepPill,
                    isCurrent ? styles.stepPillActive : '',
                    isDone ? styles.stepPillDone : '',
                    showGuideTones && target.isGuideTone ? styles.stepPillGuide : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => void playSingleBassTarget(target)}
                >
                  <span className="mono-tabular">{target.intervalLabel}</span>
                  <strong>{target.noteName}</strong>
                  <span className="mono-tabular">
                    {stringLabels[target.stringIndex] ?? `S${target.stringIndex + 1}`}-{target.fret}
                  </span>
                  {target.finger ? (
                    <span className={`${styles.fingerTag} mono-tabular`}>F{target.finger}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}

        <div className={styles.legendRow}>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchRoot}`} />
            {t('drill.legendRootActive')}
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchGuide}`} />
            {t('drill.legendGuideTone')}
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchDone}`} />
            {t('drill.legendCompleted')}
          </span>
          {supportsFingering && (
            <span className={styles.legendItem}>
              <strong className="mono-tabular">F1–F4</strong>
              {t('bass.drill.fingerLegend')}
            </span>
          )}
        </div>

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </Card>

      <Card className={styles.statsCard}>
        <div className={styles.statsRow}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.cyclesCompleted')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>{cycles}</strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.stepProgress')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {completedIndices.length} / {targets.length}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.pitchAccuracy')}</span>
            <strong
              className={`${styles.statValue} ${
                accuracyPct !== null && accuracyPct >= 85 ? styles.statGood : ''
              } mono-tabular`}
            >
              {accuracyPct !== null ? `${accuracyPct}%` : '—'}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.notesLocked')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>{hits}</strong>
          </div>
        </div>
      </Card>
    </div>
  );
});

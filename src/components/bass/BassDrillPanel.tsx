import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getSharedAudioContext } from '../../audio/audioContext';
import { synthesizeBassPluckBuffer } from '../../audio/bassSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { generate3NpsDrill } from '../../domain/bass3nps';
import { generateBerkleeDrill, type BassBerkleePosition } from '../../domain/bassBerklee';
import {
  BASS_ARPEGGIOS,
  BASS_PATTERNS,
  buildBassDrillTargets,
  resolveBassDrillTuning,
  type BassDrillTarget,
} from '../../domain/bassCatalog';
import { generateHorizontalDrill } from '../../domain/bassHorizontal';
import type { ExerciseTabId } from '../../domain/exercisesCatalog';
import { NOTES, SCALE_DEFINITIONS } from '../../domain/music';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import { getTuningStringLabels } from '../../domain/tuning';
import type { ScaleType } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { usePractice } from '../../state/store';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { Badge, Card } from '../ui/Primitives';
import styles from './BassDrillPanel.module.css';

export type BassDrillMode = 'patterns' | 'arpeggios' | '3nps' | 'horizontal' | 'berklee';

export interface BassDrillPanelProps {
  readonly mode: BassDrillMode;
}

type DotLabelMode = 'intervals' | 'fingering';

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

const FRET_MARKERS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
const DOUBLE_MARKERS = new Set([12, 24]);
const SCALE_OPTIONS: readonly ScaleType[] = [
  'minor-pentatonic',
  'major',
  'minor',
  'dorian',
  'blues',
  'major-pentatonic',
  'harmonic-minor',
];
const TELEPROMPTER_THRESHOLD = 12;
const TELEPROMPTER_WINDOW_SIZE = 5;

function resolveBassExerciseType(mode: BassDrillMode): ExerciseTabId {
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
export function BassDrillPanel({ mode }: BassDrillPanelProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const bassTuning = useMemo(() => resolveBassDrillTuning(data.guitarTuning), [data.guitarTuning]);
  const stringLabels = useMemo(() => getTuningStringLabels(bassTuning), [bassTuning]);
  const isScaleNeckMode = mode === '3nps' || mode === 'horizontal' || mode === 'berklee';
  const supportsFingering = mode === '3nps' || mode === 'berklee';
  const catalog = mode === 'arpeggios' ? BASS_ARPEGGIOS : BASS_PATTERNS;

  const [selectedId, setSelectedId] = useState<string>(catalog[0]!.id);
  const [rootIndex, setRootIndex] = useState<number>(4); // E default
  const [scaleType, setScaleType] = useState<ScaleType>('minor-pentatonic');
  const [selectedStringIdx, setSelectedStringIdx] = useState<number>(bassTuning.stringCount - 1);
  const [selectedBerkleePos, setSelectedBerkleePos] = useState<number | null>(null);
  const [octaveOffset, setOctaveOffset] = useState<number>(0);
  const [dotLabelMode, setDotLabelMode] = useState<DotLabelMode>('intervals');
  const [showGuideTones, setShowGuideTones] = useState<boolean>(true);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(true);
  const [listenEnabled, setListenEnabled] = useState<boolean>(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);
  const [previewIndex, setPreviewIndex] = useState<number>(-1);
  const [cursor, setCursor] = useState<number>(0);
  const [completedIndices, setCompletedIndices] = useState<readonly number[]>([]);
  const [cycles, setCycles] = useState<number>(0);
  const [hits, setHits] = useState<number>(0);
  const [misses, setMisses] = useState<number>(0);
  const [announcement, setAnnouncement] = useState<string>('');

  const keySelectId = useId();
  const scaleSelectId = useId();

  // Clamp tuning-dependent string index safely without setState inside render
  const effectiveStringIdx = Math.max(0, Math.min(bassTuning.stringCount - 1, selectedStringIdx));

  const activeSpec = useMemo(
    () => catalog.find((item) => item.id === selectedId) ?? catalog[0]!,
    [catalog, selectedId],
  );

  // Check whether 3NPS can shift to Octave 2 from the base (octave 0) shape
  const npsBaseCheck = useMemo(
    () => (mode === '3nps' ? generate3NpsDrill(rootIndex, scaleType, bassTuning, 0) : null),
    [bassTuning, mode, rootIndex, scaleType],
  );
  const effectiveOctaveOffset =
    mode === '3nps' && octaveOffset > 0 && npsBaseCheck?.canShiftUp ? 1 : 0;

  const npsDrill = useMemo(
    () =>
      mode === '3nps'
        ? generate3NpsDrill(rootIndex, scaleType, bassTuning, effectiveOctaveOffset)
        : null,
    [bassTuning, effectiveOctaveOffset, mode, rootIndex, scaleType],
  );

  const horizontalDrill = useMemo(
    () =>
      mode === 'horizontal'
        ? generateHorizontalDrill(rootIndex, scaleType, bassTuning, effectiveStringIdx)
        : null,
    [bassTuning, effectiveStringIdx, mode, rootIndex, scaleType],
  );

  const berkleeFull = useMemo(
    () => (mode === 'berklee' ? generateBerkleeDrill(rootIndex, scaleType, bassTuning, null) : null),
    [bassTuning, mode, rootIndex, scaleType],
  );

  const effectiveBerkleePos = useMemo(() => {
    if (mode !== 'berklee' || selectedBerkleePos === null || !berkleeFull) return null;
    const exists = berkleeFull.pattern.positions.some((p) => p.index === selectedBerkleePos);
    return exists ? selectedBerkleePos : null;
  }, [berkleeFull, mode, selectedBerkleePos]);

  const berkleeDrill = useMemo(
    () =>
      mode === 'berklee'
        ? generateBerkleeDrill(rootIndex, scaleType, bassTuning, effectiveBerkleePos)
        : null,
    [bassTuning, effectiveBerkleePos, mode, rootIndex, scaleType],
  );

  const targets: readonly BassDrillTarget[] = useMemo(() => {
    if (mode === '3nps' && npsDrill) return npsDrill.targets;
    if (mode === 'horizontal' && horizontalDrill) return horizontalDrill.targets;
    if (mode === 'berklee' && berkleeDrill) return berkleeDrill.targets;
    return buildBassDrillTargets(activeSpec, rootIndex, bassTuning);
  }, [activeSpec, bassTuning, berkleeDrill, horizontalDrill, mode, npsDrill, rootIndex]);

  const defaultPreviewBpm = isScaleNeckMode ? 96 : activeSpec.defaultBpm;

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
    src.onended = () => {
      try {
        src.disconnect();
        env.disconnect();
      } catch {
        // Already disconnected
      }
    };
    src.start(t0);
    src.stop(t0 + 0.92);
  }, []);

  const handlePlayPreview = useCallback(async () => {
    if (isPlayingPreview) {
      stopPreview();
      return;
    }
    stopPreview();
    const myRunId = previewRunIdRef.current;
    setIsPlayingPreview(true);
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();
    if (previewRunIdRef.current !== myRunId) return;

    const stepSec = 60 / Math.max(60, defaultPreviewBpm) / 2;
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
      previewNodesRef.current = [];
      setIsPlayingPreview(false);
      setPreviewIndex(-1);
    }, endMs);
    previewTimersRef.current.push(endTimer);
  }, [defaultPreviewBpm, isPlayingPreview, stopPreview, targets]);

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

  const exerciseType = resolveBassExerciseType(mode);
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
      route: `/exercises?tab=${resolvedType}`,
    };
  }, [activeSpec.name, isScaleNeckMode, mode, modeTitle, rootName, scaleLabel, variantId]);

  usePracticeActivityTracker({
    isActive: listenEnabled,
    spec: bassSpec,
    sessionKey: `${bassSpec.itemId}:${rootIndex}:${bassTuning.presetId}:${bassTuning.stringCount}`,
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
    if (mode !== 'berklee' || !berkleeFull) return null;
    const posIdx = effectiveBerkleePos ?? focusedTarget?.positionIndex ?? null;
    if (posIdx === null) return null;
    return berkleeFull.pattern.positions.find((p) => p.index === posIdx) ?? null;
  }, [berkleeFull, effectiveBerkleePos, focusedTarget?.positionIndex, mode]);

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
  const padLeft = 56;
  const padRight = 24;
  const padTop = mode === 'berklee' ? 34 : 28;
  const padBottom = 26;
  const fretWidth = visibleFrets > 16 ? 42 : 54;
  const stringGap = stringCount >= 6 ? 26 : 32;
  const svgWidth = padLeft + visibleFrets * fretWidth + padRight;
  const svgHeight = padTop + (stringCount - 1) * stringGap + padBottom;

  const fretToX = (fret: number) => {
    if (fret === 0 && startFret === 0) return padLeft - 18;
    const rel = fret - startFret;
    return padLeft + (rel - 0.5) * fretWidth;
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
        <div className={styles.topRow}>
          {!isScaleNeckMode ? (
            <div
              className={styles.chipCluster}
              role="group"
              aria-label={mode === 'patterns' ? 'Select bass pattern' : 'Select bass arpeggio'}
            >
              {catalog.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.chipBtn} ${activeSpec.id === item.id ? styles.chipBtnActive : ''}`}
                  aria-pressed={activeSpec.id === item.id}
                  onClick={() => {
                    setSelectedId(item.id);
                  }}
                >
                  {item.name}
                </button>
              ))}
            </div>
          ) : mode === 'berklee' && berkleeFull ? (
            <div className={styles.chipCluster} role="group" aria-label={t('bass.drill.positionGroup')}>
              <button
                type="button"
                className={`${styles.chipBtn} ${effectiveBerkleePos === null ? styles.chipBtnActive : ''}`}
                aria-pressed={effectiveBerkleePos === null}
                onClick={() => setSelectedBerkleePos(null)}
              >
                {t('bass.drill.allPositions')}
              </button>
              {berkleeFull.pattern.positions.map((pos) => {
                const active = effectiveBerkleePos === pos.index;
                return (
                  <button
                    key={pos.index}
                    type="button"
                    className={`${styles.chipBtn} ${active ? styles.chipBtnActive : ''}`}
                    aria-pressed={active}
                    onClick={() => setSelectedBerkleePos(pos.index)}
                  >
                    {t('bass.drill.positionChip', {
                      index: pos.index,
                      start: pos.anchorFret,
                      end: pos.endFret,
                    })}
                  </button>
                );
              })}
            </div>
          ) : mode === 'horizontal' ? (
            <div className={styles.chipCluster} role="group" aria-label={t('bass.drill.stringGroup')}>
              <span className={styles.inlineLabel}>{t('bass.drill.stringLabel')}</span>
              {stringLabels.map((label, idx) => {
                const active = effectiveStringIdx === idx;
                return (
                  <button
                    key={`${idx}-${label}`}
                    type="button"
                    className={`${styles.chipBtn} ${active ? styles.chipBtnActive : ''}`}
                    aria-pressed={active}
                    onClick={() => setSelectedStringIdx(idx)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className={styles.chipCluster} role="group" aria-label={t('bass.drill.octaveGroup')}>
              <button
                type="button"
                className={`${styles.chipBtn} ${effectiveOctaveOffset === 0 ? styles.chipBtnActive : ''}`}
                aria-pressed={effectiveOctaveOffset === 0}
                onClick={() => setOctaveOffset(0)}
              >
                {t('bass.drill.octaveLow')}
              </button>
              {npsBaseCheck?.canShiftUp && (
                <button
                  type="button"
                  className={`${styles.chipBtn} ${effectiveOctaveOffset === 1 ? styles.chipBtnActive : ''}`}
                  aria-pressed={effectiveOctaveOffset === 1}
                  onClick={() => setOctaveOffset(1)}
                >
                  {t('bass.drill.octaveHigh')}
                </button>
              )}
            </div>
          )}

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
                  ? `Connecting ${inputShortLabel}…`
                  : listenEnabled
                    ? `Listening (${inputShortLabel})`
                    : 'Start Listening'}
              </span>
            </button>

            <button type="button" className={styles.toolBtn} onClick={() => void handlePlayPreview()}>
              <span className="material-symbols-outlined" aria-hidden="true">
                {isPlayingPreview ? 'stop' : 'volume_up'}
              </span>
              <span>{isPlayingPreview ? 'Stop Preview' : 'Hear Bass Line'}</span>
            </button>

            <button type="button" className={styles.toolBtn} onClick={handleReset}>
              <span className="material-symbols-outlined" aria-hidden="true">
                replay
              </span>
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className={styles.subControlRow}>
          <div className={styles.inlineControls}>
            <div className={styles.selectPair}>
              <label htmlFor={keySelectId} className={styles.inlineLabel}>
                Root Key
              </label>
              <select
                id={keySelectId}
                className={styles.compactSelect}
                value={rootIndex}
                onChange={(e) => {
                  setRootIndex(Number(e.target.value));
                }}
              >
                {NOTES.map((note, idx) => (
                  <option key={note} value={idx}>
                    {note}
                  </option>
                ))}
              </select>
            </div>

            {isScaleNeckMode && (
              <div className={styles.selectPair}>
                <label htmlFor={scaleSelectId} className={styles.inlineLabel}>
                  {t('bass.drill.scaleLabel')}
                </label>
                <select
                  id={scaleSelectId}
                  className={styles.compactSelect}
                  value={scaleType}
                  onChange={(e) => setScaleType(e.target.value as ScaleType)}
                >
                  {SCALE_OPTIONS.map((sc) => (
                    <option key={sc} value={sc}>
                      {SCALE_DEFINITIONS[sc].label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {supportsFingering && (
              <div className={styles.chipCluster} role="group" aria-label={t('bass.drill.dotDisplayLabel')}>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${dotLabelMode === 'intervals' ? styles.chipBtnActive : ''}`}
                  aria-pressed={dotLabelMode === 'intervals'}
                  onClick={() => setDotLabelMode('intervals')}
                >
                  {t('bass.drill.showIntervals')}
                </button>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${dotLabelMode === 'fingering' ? styles.chipBtnActive : ''}`}
                  aria-pressed={dotLabelMode === 'fingering'}
                  onClick={() => setDotLabelMode('fingering')}
                >
                  {t('bass.drill.showFingering')}
                </button>
              </div>
            )}

            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                checked={showGuideTones}
                onChange={(e) => setShowGuideTones(e.target.checked)}
              />
              <span>Highlight guide tones</span>
            </label>

            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAutoAdvance(next);
                  if (next && cursorRef.current >= targetsRef.current.length) {
                    cursorRef.current = 0;
                    setCursor(0);
                    setCompletedIndices([]);
                  }
                }}
              />
              <span>Loop cycles</span>
            </label>
          </div>

          {listenEnabled && (
            <div className={styles.driverBadges}>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              <Badge tone={pitch.noteName ? 'info' : 'neutral'}>
                {pitch.noteName
                  ? `Live: ${pitch.noteName} (${pitch.frequency.toFixed(1)} Hz)`
                  : t('bass.drill.playNote')}
              </Badge>
              {pitch.error && (
                <span role="alert">
                  <Badge tone="danger">{pitch.error}</Badge>
                </span>
              )}
            </div>
          )}
        </div>
      </Card>

      <Card className={styles.stageCard}>
        <div className={styles.stageHeader}>
          <div>
            <span className={styles.kicker}>
              {rootName} · {isScaleNeckMode ? `${scaleLabel} · ${modeTitle}` : activeSpec.name} ·{' '}
              {bassTuning.stringCount}-string bass ({stringLabels.join(' ')})
            </span>
            <h2 className={styles.stageTitle}>{stageSummary}</h2>
          </div>

          {activeTarget && (
            <div className={styles.nextTargetPill}>
              <span className={styles.nextTargetLabel}>Next</span>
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
            aria-label={`${rootName} ${isScaleNeckMode ? modeTitle : activeSpec.name} ${bassTuning.stringCount}-string bass fretboard`}
          >
            {/* Active Berklee 4-fret hand-position highlight box */}
            {activeBerkleeWindow && (
              <g aria-hidden="true">
                <rect
                  x={padLeft + (activeBerkleeWindow.anchorFret - startFret - 1) * fretWidth + 3}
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
                    padLeft +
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

            {/* Nut or left fret boundary */}
            <line
              x1={padLeft}
              y1={padTop - 8}
              x2={padLeft}
              y2={svgHeight - padBottom + 8}
              stroke={startFret === 0 ? 'var(--fretboard-nut)' : 'var(--fretboard-wire)'}
              strokeWidth={startFret === 0 ? 4 : 1.5}
            />

            {/* Fret wires and fret numbers */}
            {Array.from({ length: visibleFrets }, (_, i) => {
              const fretNum = startFret + i + 1;
              const x = padLeft + (i + 1) * fretWidth;
              const centerX = x - fretWidth / 2;
              const midY = (padTop + (svgHeight - padBottom)) / 2;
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
                  {FRET_MARKERS.has(fretNum) &&
                    (DOUBLE_MARKERS.has(fretNum) ? (
                      <>
                        <circle cx={centerX} cy={midY - 18} r={3.5} fill="var(--fretboard-inlay)" />
                        <circle cx={centerX} cy={midY + 18} r={3.5} fill="var(--fretboard-inlay)" />
                      </>
                    ) : (
                      <circle cx={centerX} cy={midY} r={3.5} fill="var(--fretboard-inlay)" />
                    ))}
                  <text
                    x={centerX}
                    y={svgHeight - 6}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--text-secondary)"
                    className="mono-tabular"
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
                    x={16}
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
                    x1={padLeft}
                    y1={y}
                    x2={svgWidth - padRight}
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
                  aria-label={`${target.intervalLabel} ${target.noteName}, string ${stringLabels[target.stringIndex] ?? target.stringIndex + 1} fret ${target.fret}${target.finger ? `, finger ${target.finger}` : ''}`}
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
          <div className={styles.teleprompter} aria-label="Target note sequence">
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
          <div className={styles.sequenceRow} aria-label="Target note sequence">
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
            Root / Active target
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchGuide}`} />
            Guide tone (3rd / 5th / 7th)
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchDone}`} />
            Completed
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
            <span className={styles.statLabel}>Cycles Completed</span>
            <strong className={`${styles.statValue} mono-tabular`}>{cycles}</strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Step Progress</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {completedIndices.length} / {targets.length}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Pitch Accuracy</span>
            <strong
              className={`${styles.statValue} ${
                accuracyPct !== null && accuracyPct >= 85 ? styles.statGood : ''
              } mono-tabular`}
            >
              {accuracyPct !== null ? `${accuracyPct}%` : '—'}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Notes Locked</span>
            <strong className={`${styles.statValue} mono-tabular`}>{hits}</strong>
          </div>
        </div>
      </Card>
    </div>
  );
}

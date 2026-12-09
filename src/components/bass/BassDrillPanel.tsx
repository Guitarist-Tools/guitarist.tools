import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getSharedAudioContext } from '../../audio/audioContext';
import { synthesizeBassPluckBuffer } from '../../audio/bassSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  BASS_ARPEGGIOS,
  BASS_PATTERNS,
  buildBassDrillTargets,
  resolveBassDrillTuning,
  type BassDrillTarget,
} from '../../domain/bassCatalog';
import { NOTES } from '../../domain/music';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import { getTuningStringLabels } from '../../domain/tuning';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { usePractice } from '../../state/store';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { Badge, Card } from '../ui/Primitives';
import styles from './BassDrillPanel.module.css';

export type BassDrillMode = 'patterns' | 'arpeggios';

export interface BassDrillPanelProps {
  readonly mode: BassDrillMode;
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

const FRET_MARKERS = new Set([3, 5, 7, 9, 12, 15, 17]);
const DOUBLE_MARKERS = new Set([12]);

/**
 * Interactive 4/5/6-string Bass Patterns & Bass Arpeggios / Walking Lines trainer.
 * Combines live 20 Hz-capable bass pitch tracking, Karplus-Strong bass pluck previews,
 * guide-tone highlighting, and full Statistics telemetry integration.
 */
export function BassDrillPanel({ mode }: BassDrillPanelProps) {
  const { data } = usePractice();
  const bassTuning = useMemo(() => resolveBassDrillTuning(data.guitarTuning), [data.guitarTuning]);
  const stringLabels = useMemo(() => getTuningStringLabels(bassTuning), [bassTuning]);
  const catalog = mode === 'patterns' ? BASS_PATTERNS : BASS_ARPEGGIOS;

  const [selectedId, setSelectedId] = useState<string>(catalog[0]!.id);
  const [rootIndex, setRootIndex] = useState<number>(4); // E default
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
  const activeSpec = useMemo(
    () => catalog.find((item) => item.id === selectedId) ?? catalog[0]!,
    [catalog, selectedId],
  );
  const targets = useMemo(
    () => buildBassDrillTargets(activeSpec, rootIndex, bassTuning),
    [activeSpec, rootIndex, bassTuning],
  );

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

    const stepSec = 60 / Math.max(60, activeSpec.defaultBpm) / 2; // 8th-note groove preview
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
  }, [activeSpec.defaultBpm, isPlayingPreview, stopPreview, targets]);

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

    // Track distinct wrong-note attempts (debounced so sustained vibrato doesn't spam misses)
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
  const activeTarget = cursor < targets.length ? (targets[cursor] ?? null) : null;
  const totalAttempts = hits + misses;
  const accuracyPct = totalAttempts > 0 ? Math.round((hits / totalAttempts) * 100) : null;

  const bassSpec = useMemo(
    () => ({
      source: 'exercise' as const,
      category: 'fretboard' as const,
      itemId: `exercise:${mode === 'patterns' ? 'bass-patterns' : 'bass-arpeggios'}:${activeSpec.id}`,
      title: mode === 'patterns' ? 'Bass Patterns' : 'Bass Arpeggios & Walking',
      subtitle: `${rootName} · ${activeSpec.name}`,
      exerciseType: mode === 'patterns' ? 'bass-patterns' : 'bass-arpeggios',
      instrument: 'bass' as const,
      route: mode === 'patterns' ? '/exercises?tab=bass-patterns' : '/exercises?tab=bass-arpeggios',
    }),
    [activeSpec.id, activeSpec.name, mode, rootName],
  );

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
        detail: `${rootName} ${activeSpec.name} · ${bassTuning.stringCount}-str`,
      };
    },
  });

  // Compute fretboard view window (12-fret span framing all pattern targets cleanly)
  const { startFret, endFret } = useMemo(() => {
    const frets = targets.map((t) => t.fret);
    const minFret = frets.length > 0 ? Math.min(...frets) : 0;
    const maxFret = frets.length > 0 ? Math.max(...frets) : 12;
    const start = minFret <= 2 ? 0 : Math.max(0, minFret - 1);
    const end = Math.max(start + 12, Math.min(20, maxFret + 2));
    return { startFret: start, endFret: end };
  }, [targets]);

  const visibleFrets = endFret - startFret;
  const stringCount = bassTuning.stringCount;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 28;
  const padBottom = 26;
  const fretWidth = 54;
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

  return (
    <div className={styles.drill}>
      <Card className={styles.toolbarCard}>
        <div className={styles.topRow}>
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
                  : 'Pluck your bass…'}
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
              {rootName} · {activeSpec.name} · {bassTuning.stringCount}-string bass ({stringLabels.join(' ')})
            </span>
            <h2 className={styles.stageTitle}>{activeSpec.summary}</h2>
          </div>

          {activeTarget && (
            <div className={styles.nextTargetPill}>
              <span className={styles.nextTargetLabel}>Next</span>
              <strong className="mono-tabular">
                {stringLabels[activeTarget.stringIndex] ?? `S${activeTarget.stringIndex + 1}`}-
                {activeTarget.fret} ({activeTarget.noteName} · {activeTarget.intervalLabel})
              </strong>
            </div>
          )}
        </div>

        <div className={styles.fretboardWrap}>
          <svg
            className={styles.fretboardSvg}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            role="group"
            aria-label={`${rootName} ${activeSpec.name} ${bassTuning.stringCount}-string bass fretboard`}
          >
            {/* Nut or left fret boundary */}
            <line
              x1={padLeft}
              y1={padTop - 8}
              x2={padLeft}
              y2={svgHeight - padBottom + 8}
              stroke="var(--text-primary)"
              strokeWidth={startFret === 0 ? 4 : 1.5}
              opacity={startFret === 0 ? 0.85 : 0.45}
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
                    stroke="var(--border-strong)"
                    strokeWidth={1}
                  />
                  {FRET_MARKERS.has(fretNum) &&
                    (DOUBLE_MARKERS.has(fretNum) ? (
                      <>
                        <circle cx={centerX} cy={midY - 18} r={3.5} fill="var(--border-strong)" opacity={0.55} />
                        <circle cx={centerX} cy={midY + 18} r={3.5} fill="var(--border-strong)" opacity={0.55} />
                      </>
                    ) : (
                      <circle cx={centerX} cy={midY} r={3.5} fill="var(--border-strong)" opacity={0.55} />
                    ))}
                  <text
                    x={centerX}
                    y={svgHeight - 6}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--text-muted)"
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
              return (
                <g key={`${sIdx}-${label}`}>
                  <text
                    x={16}
                    y={y + 4}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--text-secondary)"
                    className="mono-tabular"
                  >
                    {label}
                  </text>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={svgWidth - padRight}
                    y2={y}
                    stroke="var(--text-muted)"
                    strokeWidth={gauge}
                    opacity={0.55}
                  />
                </g>
              );
            })}

            {/* Interactive target dots */}
            {fretboardNodes.map(({ target, isCurrent, isPreviewing, isCompleted }) => {
              const cx = fretToX(target.fret);
              const cy = stringToY(target.stringIndex);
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
                isPreviewing || isCurrent || isCompleted || target.isRoot || (showGuideTones && target.isGuideTone)
                  ? 'var(--accent-contrast)'
                  : 'var(--text-primary)';
              const stroke = isCurrent || isPreviewing ? 'var(--text-primary)' : 'var(--border-strong)';
              return (
                <g
                  key={`${target.stringIndex}-${target.fret}`}
                  className={styles.noteDotGroup}
                  role="button"
                  tabIndex={0}
                  aria-label={`${target.intervalLabel} ${target.noteName}, string ${stringLabels[target.stringIndex] ?? target.stringIndex + 1} fret ${target.fret}`}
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
                      opacity={0.7}
                    />
                  )}
                  <circle cx={cx} cy={cy} r={12} fill={fill} stroke={stroke} strokeWidth={1.5} />
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={700}
                    fill={textColor}
                    className="mono-tabular"
                    aria-hidden="true"
                  >
                    {target.intervalLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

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
              </button>
            );
          })}
        </div>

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

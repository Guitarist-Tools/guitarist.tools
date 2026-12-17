import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useIsPhone } from '../../hooks/useIsPhone';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import type { CagedConfig, CagedShape, ScaleType } from '../../domain/types';
import {
  NOTES,
  SCALE_DEFINITIONS,
  SHAPES,
  formatScaleTitle,
  getShapeFretWindow,
} from '../../domain/music';
import {
  createCagedNoteGetter,
  findFretPositionForMidi,
  getRemainingShapeNoteLabels,
  getShapeFocusFret,
  getShapePrimaryMidiNotes,
  matchPlayedMidiToShape,
} from '../../domain/caged';
import {
  ScaleHeatmapSession,
  buildScaleHeatmapSnapshot,
  createScaleHeatmapNoteGetter,
} from '../../domain/scaleHeatmap';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LivePitchReadoutLeaf } from '../exercises/LivePitchReadout';
import { usePractice } from '../../state/store';
import { Badge, Button, SegmentedControl } from '../ui/Primitives';
import { Fretboard, FretboardHeatmapLegend, FretboardLegend } from './Fretboard';
import { ScaleHeatmapStats } from './ScaleHeatmapStats';
import styles from './CagedStepper.module.css';

export type CagedDrillMode = 'shapes' | 'heatmap';

export interface CagedStepperProps {
  config: CagedConfig;
  autoListen?: boolean;
  initialDrillMode?: CagedDrillMode;
  /** Hide the internal Shape Drill / Scale Heatmap toggle when controlled by outer tabs. */
  hideModeSwitch?: boolean;
  /** Optional metronome BPM from parent deck so fretboard drills record speed progression. */
  bpm?: number;
  onAllShapesCompleted?: () => void;
  workoutContext?: WorkoutContext;
}

const MODE_OPTIONS: readonly { value: CagedDrillMode; labelKey: TranslationKey }[] = [
  { value: 'shapes', labelKey: 'drill.shapeDrill' },
  { value: 'heatmap', labelKey: 'exercises.tab.scaleHeatmap' },
];

const LABEL_MODE_OPTIONS: readonly { value: 'notes' | 'intervals'; labelKey: TranslationKey }[] = [
  { value: 'notes', labelKey: 'tools.notes' },
  { value: 'intervals', labelKey: 'tools.intervals' },
];

/**
 * Interactive C -> A -> G -> E -> D stepper (single unambiguous fret box per shape with reliable
 * D-shape completion) plus a Free Play Scale Heatmap mode tracking play counts, out-of-scale hits,
 * note-density colors, and hover play-count tooltips.
 */
export const CagedStepper = memo(function CagedStepper({
  config,
  autoListen = false,
  initialDrillMode = 'shapes',
  hideModeSwitch = false,
  bpm,
  onAllShapesCompleted,
  workoutContext,
}: CagedStepperProps) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const isPhone = useIsPhone();
  const savedCaged = data.exercisePrefs.caged;
  const guitarTuning = data.guitarTuning;
  const shapes = config.shapes.length > 0 ? config.shapes : [...SHAPES];

  const isStandalone = !workoutContext;
  const [drillMode, setDrillMode] = useState<CagedDrillMode>(initialDrillMode);
  const [shapeIdx, setShapeIdx] = useState(0);
  const heatmapScope = savedCaged.heatmapScope;
  const [completed, setCompleted] = useState<Set<CagedShape>>(() => new Set());
  const [localKeyIndex, setLocalKeyIndex] = useState(config.keyIndex);
  const [localScaleType, setLocalScaleType] = useState<ScaleType>(config.scaleType);
  const labelMode = savedCaged.labelMode;
  const [localShowPentatonic, setLocalShowPentatonic] = useState(config.showPentatonic);
  const [localShowChord, setLocalShowChord] = useState(config.showChord);
  const [localShowBluesNote, setLocalShowBluesNote] = useState(config.showBluesNote);

  const keyIndex = isStandalone ? savedCaged.keyIndex : localKeyIndex;
  const scaleType = isStandalone ? savedCaged.scaleType : localScaleType;
  const showPentatonic = isStandalone ? savedCaged.showPentatonic : localShowPentatonic;
  const showChord = isStandalone ? savedCaged.showChord : localShowChord;
  const showBluesNote = isStandalone ? savedCaged.showBluesNote : localShowBluesNote;

  const [listenEnabled, setListenEnabled] = useState(autoListen);
  const autoAdvance = savedCaged.autoAdvance;
  const [playedMidi, setPlayedMidi] = useState<Set<number>>(() => new Set());
  const [playedCanonical, setPlayedCanonical] = useState<Set<number>>(() => new Set());

  const heatmapSessionRef = useRef<ScaleHeatmapSession>(new ScaleHeatmapSession());
  const heatmapScopeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [heatmapCounts, setHeatmapCounts] = useState<Readonly<Record<number, number>>>({});

  const activeShape = shapes[shapeIdx] ?? shapes[0] ?? 'C';
  const primaryWindow = useMemo(
    () => getShapeFretWindow(activeShape, keyIndex, scaleType),
    [activeShape, keyIndex, scaleType],
  );
  const targetMidiSet = useMemo(
    () => getShapePrimaryMidiNotes(activeShape, keyIndex, scaleType, guitarTuning),
    [activeShape, keyIndex, scaleType, guitarTuning],
  );

  // Refs keep high-frequency live pitch callbacks synchronous and drop-free
  const drillModeRef = useRef(drillMode);
  const activeShapeRef = useRef(activeShape);
  const shapeIdxRef = useRef(shapeIdx);
  const shapesLenRef = useRef(shapes.length);
  const targetMidiRef = useRef(targetMidiSet);
  const stablePitchRef = useRef<{ midi: number | null; streak: number }>({ midi: null, streak: 0 });
  const notifiedAllDoneRef = useRef(false);
  const onAllShapesCompletedRef = useRef(onAllShapesCompleted);

  useEffect(() => {
    drillModeRef.current = drillMode;
    activeShapeRef.current = activeShape;
    shapeIdxRef.current = shapeIdx;
    shapesLenRef.current = shapes.length;
    targetMidiRef.current = targetMidiSet;
    onAllShapesCompletedRef.current = onAllShapesCompleted;
  });

  const playedCanonicalSetRef = useRef<Set<number>>(new Set());
  const shapeTelemetryRef = useRef({
    hits: 0,
    misses: 0,
    lastWrongMidi: null as number | null,
    missedShapes: new Map<string, number>(),
  });

  const resetShapeTelemetry = useCallback(() => {
    shapeTelemetryRef.current = {
      hits: 0,
      misses: 0,
      lastWrongMidi: null,
      missedShapes: new Map<string, number>(),
    };
  }, []);

  const handleShapePitchSample = useCallback((midi: number) => {
    const prev = stablePitchRef.current;
    const streak = prev.midi === midi ? prev.streak + 1 : 1;
    stablePitchRef.current = { midi, streak };
    if (streak < 2) return;

    const canonical = matchPlayedMidiToShape(midi, targetMidiRef.current);
    if (canonical === null) {
      const tel = shapeTelemetryRef.current;
      if (tel.lastWrongMidi !== midi) {
        tel.lastWrongMidi = midi;
        tel.misses += 1;
        const label = `${activeShapeRef.current} Shape`;
        tel.missedShapes.set(label, (tel.missedShapes.get(label) ?? 0) + 1);
      }
      return;
    }
    shapeTelemetryRef.current.lastWrongMidi = null;

    if (!playedCanonicalSetRef.current.has(canonical)) {
      playedCanonicalSetRef.current.add(canonical);
      shapeTelemetryRef.current.hits += 1;
    }

    setPlayedMidi((current) => {
      if (current.has(midi) && current.has(canonical)) return current;
      const next = new Set(current);
      next.add(midi);
      next.add(canonical);
      return next;
    });
    setPlayedCanonical((current) => {
      if (current.has(canonical)) return current;
      const next = new Set(current);
      next.add(canonical);
      if (next.size >= targetMidiRef.current.size) {
        const finishedShape = activeShapeRef.current;
        setCompleted((done) => {
          if (done.has(finishedShape)) return done;
          const updated = new Set(done);
          updated.add(finishedShape);
          return updated;
        });
        if (shapeIdxRef.current >= shapesLenRef.current - 1 && !notifiedAllDoneRef.current) {
          notifiedAllDoneRef.current = true;
          onAllShapesCompletedRef.current?.();
        }
      }
      return next;
    });
  }, []);

  const [liveMidiNote, setLiveMidiNote] = useState<number | null>(null);
  const pitch = useLivePitch(listenEnabled, {
    subscribeOnly: true,
    onPitchSample: (midiNote, compensatedAtMs, frequencyHz) => {
      if (drillModeRef.current === 'heatmap') {
        if (heatmapSessionRef.current.recordPitchSample(midiNote, compensatedAtMs, frequencyHz)) {
          setHeatmapCounts(heatmapSessionRef.current.getCountsByMidi());
        }
        return;
      }
      handleShapePitchSample(midiNote);
    },
    onPickOnset: (compensatedAtMs) => {
      if (drillModeRef.current === 'heatmap') {
        heatmapSessionRef.current.recordOnset(compensatedAtMs);
      }
    },
  });

  const { getReadout: getPitchReadout, subscribeReadout: subscribePitchReadout } = pitch;
  useEffect(() => {
    if (!listenEnabled || !subscribePitchReadout) {
      setLiveMidiNote(null);
      return;
    }
    const currentMidi = getPitchReadout?.().midiNote ?? null;
    setLiveMidiNote((prev) => (prev === currentMidi ? prev : currentMidi));
    return subscribePitchReadout((readout) => {
      setLiveMidiNote((prev) => (prev === readout.midiNote ? prev : readout.midiNote));
    });
  }, [getPitchReadout, listenEnabled, subscribePitchReadout]);

  const effectiveMidiNote = listenEnabled ? (liveMidiNote ?? pitch.midiNote) : null;

  const isCurrentShapeHitComplete =
    drillMode === 'shapes' && targetMidiSet.size > 0 && playedCanonical.size >= targetMidiSet.size;

  // Auto-advance only on non-final shapes so completing D shape stays cleanly completed instead of resetting
  useEffect(() => {
    if (!autoAdvance || !isCurrentShapeHitComplete || shapeIdx >= shapes.length - 1) return;
    const timerId = window.setTimeout(() => {
      playedCanonicalSetRef.current.clear();
      setPlayedMidi(new Set());
      setPlayedCanonical(new Set());
      stablePitchRef.current = { midi: null, streak: 0 };
      setShapeIdx((idx) => (idx < shapes.length - 1 ? idx + 1 : idx));
    }, 480);
    return () => window.clearTimeout(timerId);
  }, [autoAdvance, isCurrentShapeHitComplete, shapeIdx, shapes.length]);

  const heatmapSnapshot = useMemo(
    () => buildScaleHeatmapSnapshot(heatmapCounts, keyIndex, scaleType, showBluesNote),
    [heatmapCounts, keyIndex, scaleType, showBluesNote],
  );

  const scaleTitle = formatScaleTitle(keyIndex, scaleType);
  const fretboardSpec = useMemo(
    () => ({
      source: 'exercise' as const,
      category: 'fretboard' as const,
      itemId:
        drillMode === 'heatmap'
          ? `exercise:scale-heatmap:${keyIndex}:${scaleType}`
          : `exercise:caged-shapes:${keyIndex}:${scaleType}`,
      title: drillMode === 'heatmap' ? t('exercises.tab.scaleHeatmap') : t('drill.cagedScaleShapes'),
      subtitle: scaleTitle,
      exerciseType: drillMode === 'heatmap' ? 'scale-heatmap' : 'caged-shapes',
      workoutId: workoutContext?.workoutId,
      workoutName: workoutContext?.workoutName,
      route: `/exercises?tab=${drillMode === 'heatmap' ? 'scale-heatmap' : 'caged-shapes'}`,
    }),
    [drillMode, keyIndex, scaleType, scaleTitle, t, workoutContext?.workoutId, workoutContext?.workoutName],
  );

  usePracticeActivityTracker({
    isActive: listenEnabled,
    spec: fretboardSpec,
    sessionKey: `${fretboardSpec.itemId}:${workoutContext?.workoutId ?? 'standalone'}`,
    onSessionReset: () => {
      resetShapeTelemetry();
      setCompleted(new Set());
      notifiedAllDoneRef.current = false;
      setShapeIdx(0);
      playedCanonicalSetRef.current.clear();
      setPlayedMidi(new Set());
      setPlayedCanonical(new Set());
      stablePitchRef.current = { midi: null, streak: 0 };
      heatmapSessionRef.current.reset();
      setHeatmapCounts({});
    },
    getMetrics: () => {
      if (drillMode === 'heatmap') {
        const outsideCounts: Record<string, number> = {};
        for (const stat of heatmapSnapshot.pitchClassStats) {
          if (!stat.inScale && stat.count > 0) {
            outsideCounts[`${stat.noteName} (${stat.interval})`] = stat.count;
          }
        }
        return {
          bpm,
          peakBpm: bpm,
          accuracyPct: heatmapSnapshot.totalPlayed > 0 ? heatmapSnapshot.inScaleAccuracyPct : undefined,
          hits: heatmapSnapshot.inScaleCount > 0 ? heatmapSnapshot.inScaleCount : undefined,
          misses: heatmapSnapshot.outsideScaleCount > 0 ? heatmapSnapshot.outsideScaleCount : undefined,
          attempts: heatmapSnapshot.totalPlayed > 0 ? heatmapSnapshot.totalPlayed : undefined,
          coverageCompleted: heatmapSnapshot.scaleDegreesHit,
          coverageTotal: heatmapSnapshot.scaleDegreesTotal,
          missedTargets: buildTopMissedTargets(outsideCounts),
          usedGuitarInput: true,
          detail: `${scaleTitle} · ${heatmapScope === 'ALL' ? 'All Neck' : `${heatmapScope} Shape`}`,
        };
      }
      const tel = shapeTelemetryRef.current;
      const totalHits = Math.max(playedCanonical.size, tel.hits);
      const attempts = totalHits + tel.misses;
      const noteAccuracy =
        attempts > 0 ? Math.round((totalHits / attempts) * 100) : undefined;
      const shapeCompletionAcc =
        shapes.length > 0 && completed.size > 0
          ? Math.round((completed.size / shapes.length) * 100)
          : undefined;
      return {
        bpm,
        peakBpm: bpm,
        hits: totalHits > 0 ? totalHits : undefined,
        misses: tel.misses > 0 ? tel.misses : undefined,
        attempts: attempts > 0 ? attempts : undefined,
        coverageCompleted: completed.size,
        coverageTotal: shapes.length,
        accuracyPct: noteAccuracy ?? shapeCompletionAcc,
        missedTargets: buildTopMissedTargets(tel.missedShapes),
        usedGuitarInput: true,
        detail: `${scaleTitle} · ${activeShape} Shape`,
      };
    },
  });

  const activeScopeShape: CagedShape | 'ALL' = drillMode === 'shapes' ? activeShape : heatmapScope;
  const activeFretWindow = useMemo<readonly [number, number] | null>(() => {
    if (activeScopeShape === 'ALL') return null;
    return getShapeFretWindow(activeScopeShape, keyIndex, scaleType);
  }, [activeScopeShape, keyIndex, scaleType]);

  const liveIsWrong =
    drillMode === 'shapes' &&
    listenEnabled &&
    effectiveMidiNote !== null &&
    matchPlayedMidiToShape(effectiveMidiNote, targetMidiSet) === null;

  const livePosition = useMemo(
    () =>
      listenEnabled && effectiveMidiNote !== null
        ? findFretPositionForMidi(effectiveMidiNote, activeScopeShape, keyIndex, scaleType, guitarTuning)
        : null,
    [listenEnabled, effectiveMidiNote, activeScopeShape, keyIndex, scaleType, guitarTuning],
  );

  const getNote = useMemo(() => {
    if (drillMode === 'heatmap') {
      return createScaleHeatmapNoteGetter({
        keyIndex,
        scaleType,
        shape: heatmapScope,
        labelMode,
        showPentatonic,
        showChord,
        showBluesNote,
        tuning: guitarTuning,
        snapshot: heatmapSnapshot,
      });
    }
    return createCagedNoteGetter({
      keyIndex,
      scaleType,
      shape: activeShape,
      onlyPrimaryOctave: true,
      labelMode,
      showPentatonic,
      showChord,
      showBluesNote,
      tuning: guitarTuning,
      playedMidiNotes: listenEnabled ? playedMidi : undefined,
      wrongMidiNote: liveIsWrong ? effectiveMidiNote : null,
    });
  }, [
    drillMode,
    keyIndex,
    scaleType,
    heatmapScope,
    activeShape,
    labelMode,
    showPentatonic,
    showChord,
    showBluesNote,
    guitarTuning,
    heatmapSnapshot,
    listenEnabled,
    playedMidi,
    liveIsWrong,
    effectiveMidiNote,
  ]);

  const focusFret = useMemo(
    () => getShapeFocusFret(activeScopeShape, keyIndex, scaleType),
    [activeScopeShape, keyIndex, scaleType],
  );

  const remainingNoteLabels = useMemo(
    () => (drillMode === 'shapes' ? getRemainingShapeNoteLabels(targetMidiSet, playedCanonical) : []),
    [drillMode, targetMidiSet, playedCanonical],
  );

  const resetPlayed = useCallback(() => {
    playedCanonicalSetRef.current.clear();
    setPlayedMidi(new Set());
    setPlayedCanonical(new Set());
    stablePitchRef.current = { midi: null, streak: 0 };
  }, []);

  const resetHeatmap = useCallback(() => {
    heatmapSessionRef.current.reset();
    setHeatmapCounts({});
  }, []);

  const switchShape = (idx: number) => {
    setShapeIdx(idx);
    resetPlayed();
  };

  const handleRestartDrill = () => {
    setCompleted(new Set());
    notifiedAllDoneRef.current = false;
    setShapeIdx(0);
    resetPlayed();
    resetShapeTelemetry();
  };

  const handleCompleteShape = () => {
    const nextDone = new Set(completed);
    nextDone.add(activeShape);
    setCompleted(nextDone);

    if (shapeIdx < shapes.length - 1) {
      resetPlayed();
      setShapeIdx(shapeIdx + 1);
    } else if (!notifiedAllDoneRef.current) {
      notifiedAllDoneRef.current = true;
      onAllShapesCompleted?.();
    }
  };

  const allShapesDone = completed.size >= shapes.length;

  return (
    <div className={styles.wrapper}>
      <div className={styles.topRow}>
        <div>
          <div className={styles.kicker}>
            {drillMode === 'shapes'
              ? t('drill.cagedKicker', {
                  done: completed.size,
                  total: shapes.length,
                  first: primaryWindow[0],
                  last: primaryWindow[1],
                })
              : t('drill.heatmapKicker', {
                  scope:
                    heatmapScope === 'ALL'
                      ? t('drill.fullNeckHeatmap')
                      : t('drill.shapeFrets', {
                          shape: heatmapScope,
                          first: activeFretWindow?.[0] ?? 0,
                          last: activeFretWindow?.[1] ?? 4,
                        }),
                })}
          </div>
          <h2 className={styles.scaleHeading}>
            {formatScaleTitle(keyIndex, scaleType)} —{' '}
            <span className={styles.shapeAccent}>
              {drillMode === 'shapes'
                ? t('drill.shapeFrets', {
                    shape: activeShape,
                    first: primaryWindow[0],
                    last: primaryWindow[1],
                  })
                : heatmapScope === 'ALL'
                  ? t('drill.fullNeckHeatmap')
                  : t('drill.shapeHeatmap', { shape: heatmapScope })}
            </span>
          </h2>
        </div>

        <div className={styles.topRightControls}>
          {!hideModeSwitch && (
            <SegmentedControl<CagedDrillMode>
              ariaLabel={t('drill.cagedModeAria')}
              value={drillMode}
              onChange={(nextMode) => {
                setDrillMode(nextMode);
                stablePitchRef.current = { midi: null, streak: 0 };
              }}
              options={MODE_OPTIONS.map((opt) => ({ value: opt.value, label: t(opt.labelKey) }))}
            />
          )}

          {drillMode === 'shapes' ? (
            <div className={styles.shapePills} role="group" aria-label={t('drill.cagedShapesAria')}>
              {shapes.map((shape, idx) => {
                const isCurrent = idx === shapeIdx;
                const isDone = completed.has(shape);
                return (
                  <button
                    key={shape}
                    type="button"
                    aria-pressed={isCurrent}
                    className={`${styles.shapeBtn} ${isCurrent ? styles.shapeCurrent : ''} ${isDone ? styles.shapeDone : ''}`}
                    onClick={() => switchShape(idx)}
                  >
                    <span>{shape}</span>
                    {isDone && <span className="sr-only">{t('drill.doneCommaSr')}</span>}
                    <span
                      className={`material-symbols-outlined ${styles.shapeDoneIcon} ${isDone ? styles.shapeDoneIconVisible : ''}`}
                      aria-hidden="true"
                    >
                      check
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className={styles.shapePills} role="radiogroup" aria-label={t('drill.heatmapScopeAria')}>
              {(['ALL', ...shapes] as const).map((scope, idx, allScopes) => {
                const isSelected = heatmapScope === scope;
                const activeIdx = Math.max(0, allScopes.indexOf(heatmapScope));
                return (
                  <button
                    key={scope}
                    ref={(el) => {
                      heatmapScopeRefs.current[idx] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={idx === activeIdx ? 0 : -1}
                    className={`${styles.shapeBtn} ${isSelected ? styles.shapeCurrent : ''}`}
                    onClick={() => {
                      updateExercisePrefs('caged', { heatmapScope: scope });
                    }}
                    onKeyDown={(e) => {
                      let nextIdx: number | null = null;
                      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                        nextIdx = (idx + 1) % allScopes.length;
                      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                        nextIdx = (idx - 1 + allScopes.length) % allScopes.length;
                      } else if (e.key === 'Home') {
                        nextIdx = 0;
                      } else if (e.key === 'End') {
                        nextIdx = allScopes.length - 1;
                      }
                      if (nextIdx === null) return;
                      const nextScope = allScopes[nextIdx];
                      if (!nextScope) return;
                      e.preventDefault();
                      updateExercisePrefs('caged', { heatmapScope: nextScope });
                      heatmapScopeRefs.current[nextIdx]?.focus();
                    }}
                  >
                    {scope === 'ALL' ? t('common.all') : scope}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className={styles.listenBar}>
        <div className={styles.listenLeft}>
          <Button
            variant={listenEnabled ? 'primary' : 'secondary'}
            size="sm"
            icon={listenEnabled ? 'mic' : 'mic_off'}
            className={styles.listenBtn}
            onClick={() => {
              primeLivePitchAudioContext();
              setListenEnabled((v) => !v);
              stablePitchRef.current = { midi: null, streak: 0 };
            }}
          >
            {pitch.isConnecting ? t('drill.connectingEllipsis') : listenEnabled ? t('ui.listen') : t('ui.detectNotes')}
          </Button>

          {listenEnabled ? (
            <>
              {!isPhone && pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              <LivePitchReadoutLeaf
                subscribeReadout={pitch.subscribeReadout}
                getReadout={pitch.getReadout}
                fallbackNoteName={pitch.noteName}
                fallbackFrequency={pitch.frequency}
                fallbackMidiNote={pitch.midiNote}
                render={(readout) => {
                  const wrongNote =
                    drillMode === 'shapes' &&
                    readout.midiNote !== null &&
                    matchPlayedMidiToShape(readout.midiNote, targetMidiSet) === null;
                  return (
                    <Badge
                      className="mono-tabular"
                      tone={
                        readout.noteName
                          ? drillMode === 'shapes'
                            ? wrongNote
                              ? 'danger'
                              : 'success'
                            : 'info'
                          : 'neutral'
                      }
                    >
                      <span style={{ display: 'inline-block', minInlineSize: isPhone ? '8.5rem' : '14.5rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {readout.noteName
                          ? isPhone
                            ? `${readout.noteName} · ${drillMode === 'shapes' ? (wrongNote ? t('drill.outShapeShort') : t('drill.inShapeShort')) : `${Math.round(readout.frequency)} Hz`}`
                            : drillMode === 'shapes'
                              ? `${t('drill.playingNoteFreq', { note: readout.noteName, freq: readout.frequency.toFixed(1) })} · ${wrongNote ? t('drill.outsideShape') : t('drill.inShape')}`
                              : t('drill.playingNoteFreq', { note: readout.noteName, freq: readout.frequency.toFixed(1) })
                          : t('common.listening')}
                      </span>
                    </Badge>
                  );
                }}
              />
              {drillMode === 'shapes' && (
                <>
                  <Badge className="mono-tabular" tone={isCurrentShapeHitComplete ? 'success' : 'accent'}>
                    {t('drill.notesHitCount', { hit: playedCanonical.size, total: targetMidiSet.size })}
                    {remainingNoteLabels.length > 0 && remainingNoteLabels.length <= 3
                      ? t('drill.notesLeft', { notes: remainingNoteLabels.join(', ') })
                      : allShapesDone
                        ? t('drill.allDone', { total: shapes.length })
                        : ''}
                  </Badge>
                </>
              )}
            </>
          ) : (
            <Badge tone="neutral">
              {drillMode === 'shapes'
                ? t('ui.playShape', { shape: activeShape, first: primaryWindow[0], last: primaryWindow[1] })
                : t('ui.playHeatmap')}
            </Badge>
          )}
        </div>

        <div className={styles.listenRight}>
          {drillMode === 'shapes' ? (
            <>
              <button
                type="button"
                className={`${styles.toggleChip} ${autoAdvance ? styles.chipOn : ''}`}
                aria-pressed={autoAdvance}
                onClick={() => {
                  updateExercisePrefs('caged', { autoAdvance: !autoAdvance });
                }}
              >
                {t('drill.autoNextShape')}
              </button>
              <Button variant="ghost" size="sm" icon="replay" onClick={resetPlayed}>
                {t('common.clear')}
              </Button>
            </>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              icon="replay"
              disabled={heatmapSnapshot.totalPlayed === 0}
              onClick={resetHeatmap}
            >
              {t('common.clear')}
            </Button>
          )}
        </div>
      </div>

      {pitch.error && (
        <div className={styles.errorText} role="alert">
          {pitch.error}
        </div>
      )}

      <Fretboard
        getNote={getNote}
        tuning={guitarTuning}
        focusFret={focusFret}
        activeFretWindow={activeFretWindow}
        livePosition={livePosition}
        ariaLabel={t('drill.fretboardAria', { scale: formatScaleTitle(keyIndex, scaleType), shape: activeScopeShape })}
        leftHanded={data.leftHandedMode === true}
      />

      {drillMode === 'heatmap' && (
        <ScaleHeatmapStats snapshot={heatmapSnapshot} onReset={resetHeatmap} />
      )}

      <div className={styles.controlsRow}>
        <div className={styles.inlineControls}>
          <label className={styles.selectWrap}>
            <span className={styles.controlLabel}>{t('tools.key')}</span>
            <select
              value={keyIndex}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (isStandalone) {
                  updateExercisePrefs('caged', { keyIndex: next });
                } else {
                  setLocalKeyIndex(next);
                }
                resetPlayed();
              }}
            >
              {NOTES.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.selectWrap}>
            <span className={styles.controlLabel}>{t('tools.scale')}</span>
            <select
              value={scaleType}
              onChange={(e) => {
                const next = e.target.value as ScaleType;
                if (isStandalone) {
                  updateExercisePrefs('caged', { scaleType: next });
                } else {
                  setLocalScaleType(next);
                }
                resetPlayed();
              }}
            >
              {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                <option key={key} value={key}>
                  {SCALE_DEFINITIONS[key].label}
                </option>
              ))}
            </select>
          </label>

          <SegmentedControl<'notes' | 'intervals'>
            ariaLabel={t('drill.fretboardLabelsAria')}
            value={labelMode}
            onChange={(next) => {
              updateExercisePrefs('caged', { labelMode: next });
            }}
            options={LABEL_MODE_OPTIONS.map((opt) => ({ value: opt.value, label: t(opt.labelKey) }))}
          />

          {drillMode === 'shapes' && (
            <>
              <button
                type="button"
                aria-pressed={showPentatonic}
                className={`${styles.toggleChip} ${showPentatonic ? styles.chipOn : ''}`}
                onClick={() => {
                  const next = !showPentatonic;
                  if (isStandalone) {
                    updateExercisePrefs('caged', { showPentatonic: next });
                  } else {
                    setLocalShowPentatonic(next);
                  }
                }}
              >
                {t('tools.pentatonic')}
              </button>

              <button
                type="button"
                aria-pressed={showChord}
                className={`${styles.toggleChip} ${showChord ? styles.chipOn : ''}`}
                onClick={() => {
                  const next = !showChord;
                  if (isStandalone) {
                    updateExercisePrefs('caged', { showChord: next });
                  } else {
                    setLocalShowChord(next);
                  }
                }}
              >
                {t('drill.triadsShort')}
              </button>
            </>
          )}

          <button
            type="button"
            aria-pressed={showBluesNote}
            className={`${styles.toggleChip} ${showBluesNote ? styles.chipOn : ''}`}
            onClick={() => {
              const next = !showBluesNote;
              if (isStandalone) {
                updateExercisePrefs('caged', { showBluesNote: next });
              } else {
                setLocalShowBluesNote(next);
              }
            }}
          >
            {t('drill.blueShort')}
          </button>
        </div>

        {drillMode === 'shapes' && (
          <div className={styles.actionPair}>
            {allShapesDone && (
              <Button variant="secondary" size="md" icon="restart_alt" onClick={handleRestartDrill}>
                {t('drill.restartAll', { count: shapes.length })}
              </Button>
            )}
            <Button variant="primary" size="md" icon={shapeIdx < shapes.length - 1 ? 'arrow_forward' : 'check'} onClick={handleCompleteShape}>
              {shapeIdx < shapes.length - 1
                ? t('drill.finishShapeNext', { current: activeShape, next: shapes[shapeIdx + 1]! })
                : completed.has(activeShape)
                  ? t('drill.shapeCompleted', { shape: activeShape })
                  : t('drill.completeShape', { shape: activeShape })}
            </Button>
          </div>
        )}
      </div>

      {drillMode === 'heatmap' ? (
        <FretboardHeatmapLegend />
      ) : (
        <FretboardLegend showPentatonic={showPentatonic} showChord={showChord} showBluesNote={showBluesNote} />
      )}
    </div>
  );
});

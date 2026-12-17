import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { buildTopMissedTargets } from '../../domain/practiceActivity';
import { getTuningStringLabels } from '../../domain/tuning';
import {
  buildLegatoSteps,
  getLegatoDrillSpec,
  LEGATO_DRILLS,
  LegatoSessionTracker,
  type LegatoDrillId,
  type LegatoProgressSnapshot,
  type LegatoStep,
} from '../../domain/legato';
import { getSharedAudioContext } from '../../audio/audioContext';
import { synthesizeBassPluckBuffer } from '../../audio/bassSynth';
import { getGuitarDiSampleBank } from '../../audio/guitarSampleBank';
import { synthesizeGuitarPluckBuffer } from '../../audio/pedalboardGraph';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import type { InstrumentFamily } from '../../domain/modes/types';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LivePitchReadoutLeaf } from '../exercises/LivePitchReadout';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { useI18n } from '../../i18n/useI18n';
import { LegatoTabSheet } from './LegatoTabSheet';
import styles from './LegatoDrill.module.css';

const FRET_POSITIONS = [5, 7, 9, 12] as const;

const LEGATO_DRILL_OPTIONS = LEGATO_DRILLS.map((d) => ({
  value: d.id,
  label: d.shortName,
}));

const INITIAL_PROGRESS: LegatoProgressSnapshot = {
  cursor: 0,
  completedStepCount: 0,
  repsCompleted: 0,
  justCompletedRep: false,
  notesPerSec: 0,
  peakNotesPerSec: 0,
  equivalent16thBpm: 0,
  legatoPurityPct: 100,
  repickedStepIndices: [],
  legatoAttempts: 0,
  legatoClean: 0,
  repickedCountsByStep: {},
};

/** Plays a single legato note preview using bass pluck synthesis (in Bass mode) or real 48 kHz dry DI guitar samples. */
async function playLegatoStepNote(
  step: LegatoStep,
  instrument: InstrumentFamily = 'guitar',
  signal?: AbortSignal,
): Promise<void> {
  const ctx = getSharedAudioContext();
  if (ctx.state === 'suspended') await ctx.resume();

  const isLegato = step.articulation !== 'pick';
  const useBass = instrument === 'bass';
  let real: ReturnType<ReturnType<typeof getGuitarDiSampleBank>['getNoteSample']> = null;
  let buf: AudioBuffer;
  if (useBass) {
    buf = synthesizeBassPluckBuffer(ctx, step.midiNote, {
      durationSec: 0.85,
      legato: isLegato,
      pickup: 'p-bass',
    });
  } else {
    const bank = getGuitarDiSampleBank(ctx);
    await bank.preload();
    real = bank.getNoteSample(step.midiNote, step.index, false);
    buf =
      real?.buffer ??
      synthesizeGuitarPluckBuffer(ctx, step.midiNote, 'humbucker-bridge', {
        durationSec: 0.75,
        legato: isLegato,
      });
  }

  if (signal?.aborted) return;
  const t0 = ctx.currentTime + 0.01;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = useBass ? 2400 : 4200;
  lp.connect(ctx.destination);
  signal?.addEventListener('abort', () => lp.disconnect(), { once: true });

  const src = ctx.createBufferSource();
  src.buffer = buf;
  if (real) src.playbackRate.setValueAtTime(real.playbackRate, t0);

  const env = ctx.createGain();
  const gain = real ? (isLegato ? 0.36 : 0.44) : isLegato ? 0.62 : 0.76;
  env.gain.setValueAtTime(0.0008, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + (isLegato ? 0.008 : 0.002));
  env.gain.setValueAtTime(gain, t0 + 0.45);
  env.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.68);

  src.connect(env);
  env.connect(lp);
  src.onended = () => {
    try {
      src.disconnect();
      env.disconnect();
      lp.disconnect();
    } catch {
      // Already disconnected
    }
  };
  src.start(t0, real && isLegato ? 0.028 : 0);
  src.stop(t0 + 0.72);
}

/** Plays a crisp preview of the active legato pattern (picked starts + smooth legato h/p transitions). */
async function playLegatoPreview(
  steps: readonly LegatoStep[],
  bpm: number,
  instrument: InstrumentFamily = 'guitar',
  signal?: AbortSignal,
): Promise<void> {
  const ctx = getSharedAudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const useBass = instrument === 'bass';
  const bank = useBass ? null : getGuitarDiSampleBank(ctx);
  if (bank) await bank.preload();
  if (signal?.aborted) return;

  const stepSec = 60 / Math.max(30, bpm) / 4; // 16th-note pace
  const t0 = ctx.currentTime + 0.03;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = useBass ? 2400 : 4200;
  lp.connect(ctx.destination);
  signal?.addEventListener('abort', () => lp.disconnect(), { once: true });

  let activePrev: { env: GainNode; src: AudioBufferSourceNode } | null = null;

  steps.forEach((step, idx) => {
    const startAt = t0 + idx * stepSec;
    const isLegato = step.articulation !== 'pick';
    const real = bank ? bank.getNoteSample(step.midiNote, idx, false) : null;
    const buf = useBass
      ? synthesizeBassPluckBuffer(ctx, step.midiNote, {
          durationSec: Math.max(0.32, stepSec * 2.2),
          legato: isLegato,
          pickup: 'p-bass',
        })
      : (real?.buffer ??
        synthesizeGuitarPluckBuffer(ctx, step.midiNote, 'humbucker-bridge', {
          durationSec: Math.max(0.28, stepSec * 2.2),
          legato: isLegato,
        }));

    if (activePrev) {
      activePrev.env.gain.cancelScheduledValues(startAt);
      activePrev.env.gain.setTargetAtTime(0.0001, startAt, 0.003);
      try {
        activePrev.src.stop(startAt + 0.015);
      } catch {
        // Ignore
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (real) src.playbackRate.setValueAtTime(real.playbackRate, startAt);

    const env = ctx.createGain();
    const peakGain = real ? (isLegato ? 0.36 : 0.44) : isLegato ? 0.62 : 0.76;
    env.gain.setValueAtTime(0.0008, startAt);
    env.gain.linearRampToValueAtTime(peakGain, startAt + (isLegato ? 0.008 : 0.002));
    env.gain.setValueAtTime(peakGain, startAt + stepSec * 0.9);
    env.gain.exponentialRampToValueAtTime(0.0008, startAt + stepSec * 1.45);

    src.connect(env);
    env.connect(lp);
    const isLast = idx === steps.length - 1;
    src.onended = () => {
      try {
        src.disconnect();
        env.disconnect();
        if (isLast) lp.disconnect();
      } catch {
        // Already disconnected
      }
    };
    src.start(startAt, real && isLegato ? 0.028 : 0);
    src.stop(startAt + stepSec * 1.55);
    activePrev = { env, src };
  });
}

export interface LegatoDrillProps {
  readonly initialDrillId?: LegatoDrillId;
  readonly initialBaseFret?: number;
  readonly initialStringIndex?: number;
  readonly previewBpm?: number;
  readonly beginPreview?: () => AbortSignal;
  readonly workoutContext?: WorkoutContext;
}

/**
 * Interactive Legato Practice Lab powered by 32-frame Fractal AM4 CoreAudio Dry DI:
 * tracks hammer-ons, pull-offs, trills, and 3NPS climbs at 100 Hz pitch resolution
 * while auditing pick-discipline via sub-ms CoreAudio pick onset detection.
 */
export const LegatoDrill = memo(function LegatoDrill({
  initialDrillId,
  initialBaseFret,
  initialStringIndex,
  previewBpm,
  beginPreview,
  workoutContext,
}: LegatoDrillProps = {}) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const mode = useWorkspaceMode();
  const activeInstrument = mode.instrument.id;
  const savedLegato = data.exercisePrefs.legato;
  const guitarTuning = data.guitarTuning;
  const stringLabels = useMemo(() => getTuningStringLabels(guitarTuning), [guitarTuning]);
  const [overrideDrillId, setOverrideDrillId] = useState<LegatoDrillId | null>(
    initialDrillId ?? null,
  );
  const [overrideBaseFret, setOverrideBaseFret] = useState<number | null>(
    initialBaseFret ?? null,
  );
  const [overrideStringIdx, setOverrideStringIdx] = useState<number | null>(
    initialStringIndex ?? null,
  );
  const drillId = overrideDrillId ?? savedLegato.drillId;
  const baseFret = overrideBaseFret ?? savedLegato.baseFret;
  const singleStringIdx = overrideStringIdx ?? savedLegato.stringIndex;
  const [listenEnabled, setListenEnabled] = useState<boolean>(false);
  const [progress, setProgress] = useState<LegatoProgressSnapshot>(INITIAL_PROGRESS);
  const [announcement, setAnnouncement] = useState('');

  const safeStringIdx = Math.max(0, Math.min(guitarTuning.stringCount - 1, singleStringIdx));
  const spec = getLegatoDrillSpec(drillId);
  const steps = useMemo(
    () => buildLegatoSteps(drillId, baseFret, safeStringIdx, guitarTuning),
    [drillId, baseFret, safeStringIdx, guitarTuning],
  );

  const trackerRef = useRef<LegatoSessionTracker>(new LegatoSessionTracker(steps));
  const fretSelectId = useId();
  const stringSelectId = useId();

  const handleReset = useCallback(() => {
    trackerRef.current.reset();
    setProgress(INITIAL_PROGRESS);
  }, []);

  const handleSelectDrill = (nextId: LegatoDrillId) => {
    if (overrideDrillId !== null) {
      setOverrideDrillId(nextId);
    } else {
      updateExercisePrefs('legato', { drillId: nextId });
    }
  };

  const handleChangeFret = (nextFret: number) => {
    if (overrideBaseFret !== null) {
      setOverrideBaseFret(nextFret);
    } else {
      updateExercisePrefs('legato', { baseFret: nextFret });
    }
  };

  const handleChangeString = (nextStr: number) => {
    if (overrideStringIdx !== null) {
      setOverrideStringIdx(nextStr);
    } else {
      updateExercisePrefs('legato', { stringIndex: nextStr });
    }
  };

  const pitch = useLivePitch(listenEnabled, {
    subscribeOnly: true,
    onPickOnset: (compensatedAtMs, peak) => {
      trackerRef.current.recordPickOnset(compensatedAtMs, peak);
    },
    onPitchSample: (midiNote, compensatedAtMs) => {
      const res = trackerRef.current.recordPitch(midiNote, compensatedAtMs);
      if (res.advanced) {
        setProgress(res.snapshot);
        if (res.snapshot.justCompletedRep) {
          setAnnouncement(
            `Completed rep ${res.snapshot.repsCompleted}: ${res.snapshot.notesPerSec} notes per second, ${res.snapshot.legatoPurityPct}% legato purity.`,
          );
        }
      }
    },
  });

  const { inputShortLabel } = getRuntimeCapabilities();
  const activeStep = steps[progress.cursor] ?? steps[0];
  const repickedSet = useMemo(
    () => new Set(progress.repickedStepIndices),
    [progress.repickedStepIndices],
  );
  const handlePreviewStep = useCallback(
    (step: LegatoStep) => void playLegatoStepNote(step, activeInstrument, beginPreview?.()),
    [activeInstrument, beginPreview],
  );

  const legatoSpec = useMemo(
    () => ({
      source: 'exercise' as const,
      category: 'lead' as const,
      itemId: `exercise:legato:${drillId}`,
      title: 'Legato Practice Lab',
      subtitle: spec.name,
      exerciseType: 'legato',
      workoutId: workoutContext?.workoutId,
      workoutName: workoutContext?.workoutName,
      route: '/exercises?tab=legato',
    }),
    [drillId, spec.name, workoutContext?.workoutId, workoutContext?.workoutName],
  );

  usePracticeActivityTracker({
    isActive: listenEnabled,
    spec: legatoSpec,
    sessionKey: `${legatoSpec.itemId}:${baseFret}:${safeStringIdx}:${guitarTuning.presetId}:${guitarTuning.stringCount}:${workoutContext?.workoutId ?? 'standalone'}`,
    onSessionReset: handleReset,
    getMetrics: () => {
      const peakEquivBpm =
        progress.peakNotesPerSec > 0 ? Math.round(progress.peakNotesPerSec * 15) : undefined;
      const misses = Math.max(0, progress.legatoAttempts - progress.legatoClean);
      return {
        completedCycles: progress.repsCompleted > 0 ? progress.repsCompleted : undefined,
        peakNotesPerSec: progress.peakNotesPerSec > 0 ? progress.peakNotesPerSec : undefined,
        peakBpm: peakEquivBpm ?? (progress.equivalent16thBpm > 0 ? progress.equivalent16thBpm : undefined),
        bpm: progress.equivalent16thBpm > 0 ? progress.equivalent16thBpm : peakEquivBpm,
        legatoPurityPct:
          progress.legatoAttempts > 0 || progress.repsCompleted > 0
            ? progress.legatoPurityPct
            : undefined,
        accuracyPct:
          progress.legatoAttempts > 0 || progress.repsCompleted > 0
            ? progress.legatoPurityPct
            : undefined,
        hits: progress.legatoClean > 0 ? progress.legatoClean : undefined,
        misses: misses > 0 ? misses : undefined,
        attempts: progress.legatoAttempts > 0 ? progress.legatoAttempts : undefined,
        missedTargets: buildTopMissedTargets(progress.repickedCountsByStep),
        usedGuitarInput: true,
        detail: `${spec.name} · Fret ${baseFret}`,
      };
    },
  });

  // Update sequence tracker AFTER usePracticeActivityTracker flushes any outgoing drill/fret/string session
  useEffect(() => {
    trackerRef.current.setSteps(steps);
  }, [steps]);

  return (
    <div className={styles.drill}>
      <Card className={styles.toolbarCard}>
        <div className={styles.topRow}>
          <SegmentedControl<LegatoDrillId>
            ariaLabel={t('drill.selectLegatoAria')}
            value={drillId}
            onChange={handleSelectDrill}
            options={LEGATO_DRILL_OPTIONS}
          />

          <div className={styles.actionGroup}>
            <Button
              variant={listenEnabled ? 'secondary' : 'primary'}
              size="sm"
              icon={listenEnabled ? 'graphic_eq' : 'mic'}
              className={`${styles.listenBtn} ${listenEnabled ? styles.activeToggleBtn : ''}`}
              aria-pressed={listenEnabled}
              onClick={() => {
                primeLivePitchAudioContext();
                setListenEnabled((v) => !v);
              }}
            >
              {pitch.isConnecting
                ? t('bend.connecting', { input: inputShortLabel })
                : listenEnabled
                  ? t('bend.listening', { input: inputShortLabel })
                  : t('bend.startListening')}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="volume_up"
              onClick={() => void playLegatoPreview(steps, previewBpm ?? spec.defaultBpm, activeInstrument, beginPreview?.())}
            >
              {t('drill.hearPattern')}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="replay"
              onClick={handleReset}
            >
              {t('common.reset')}
            </Button>
          </div>
        </div>

        <div className={styles.subControlRow}>
          <div className={styles.inlineControls}>
            <div className={styles.selectPair}>
              <label htmlFor={fretSelectId} className={styles.inlineLabel}>
                {t('drill.position')}
              </label>
              <select
                id={fretSelectId}
                className={styles.compactSelect}
                value={baseFret}
                onChange={(e) => handleChangeFret(Number(e.target.value))}
              >
                {FRET_POSITIONS.map((fret) => (
                  <option key={fret} value={fret}>
                    {t('chords.editor.fret', { fret })}
                  </option>
                ))}
              </select>
            </div>

            {spec.singleStringCustomizable && (
              <div className={styles.selectPair}>
                <label htmlFor={stringSelectId} className={styles.inlineLabel}>
                  {t('bass.drill.stringLabel')}
                </label>
                <select
                  id={stringSelectId}
                  className={styles.compactSelect}
                  value={safeStringIdx}
                  onChange={(e) => handleChangeString(Number(e.target.value))}
                >
                  {stringLabels.map((label, idx) => (
                    <option key={`${idx}-${label}`} value={idx}>
                      {t('drill.stringWithIndex', { label, index: idx + 1 })}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {listenEnabled && (
            <div className={styles.driverBadges}>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              <LivePitchReadoutLeaf
                subscribeReadout={pitch.subscribeReadout}
                getReadout={pitch.getReadout}
                fallbackNoteName={pitch.noteName}
                fallbackFrequency={pitch.frequency}
                render={(readout) => (
                  <Badge
                    tone={readout.noteName ? 'info' : 'neutral'}
                    className={`${styles.livePitchBadge} mono-tabular`}
                  >
                    {readout.noteName
                      ? t('drill.liveFreq', { note: readout.noteName, freq: readout.frequency.toFixed(1) })
                      : t('drill.playFirstNote')}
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
        </div>
      </Card>

      <Card className={styles.stageCard}>
        <div className={styles.stageHeader}>
          <div>
            <span className={styles.kicker}>
              {t('drill.kickerMeta', {
                name: spec.name,
                notes: steps.length,
                picks: steps.filter((s) => s.articulation === 'pick').length,
              })}
            </span>
            <h2 className={styles.stageTitle}>{spec.tagline}</h2>
          </div>

          {activeStep && (
            <div className={styles.nextTargetPill}>
              <span className={styles.nextTargetLabel}>{t('drill.nextLabel')}</span>
              <strong className="mono-tabular">
                {activeStep.stringLabel}-{activeStep.fret} ({activeStep.noteName}) ·{' '}
                {activeStep.articulation === 'pick'
                  ? t('drill.artPick')
                  : activeStep.articulation === 'h'
                    ? t('drill.artHammer')
                    : t('drill.artPullOff')}
              </strong>
            </div>
          )}
        </div>

        <LegatoTabSheet
          steps={steps}
          cursor={progress.cursor}
          repickedIndices={repickedSet}
          tuning={guitarTuning}
          onPreviewStep={handlePreviewStep}
        />

        <p className={styles.tipText}>{spec.tip}</p>

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </Card>

      <Card className={styles.statsCard}>
        <div className={styles.statsRow}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.repsCompleted')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>{progress.repsCompleted}</strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.liveSpeed')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {progress.notesPerSec > 0 ? t('drill.npsValue', { nps: progress.notesPerSec.toFixed(1) }) : '—'}
              {progress.peakNotesPerSec > 0 && (
                <span className={styles.statSub}>{t('drill.npsPeak', { peak: progress.peakNotesPerSec.toFixed(1) })}</span>
              )}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.equiv16th')}</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {progress.equivalent16thBpm > 0 ? t('drill.bpmUnit', { bpm: progress.equivalent16thBpm }) : '—'}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>{t('drill.legatoPurity')}</span>
            <strong
              className={`${styles.statValue} ${
                progress.legatoPurityPct >= 85 ? styles.statGood : styles.statWarn
              } mono-tabular`}
            >
              {progress.legatoPurityPct}%
            </strong>
          </div>
        </div>
      </Card>
    </div>
  );
});

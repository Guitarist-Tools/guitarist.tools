import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { getSharedAudioContext } from '../../audio/audioContext';
import { playTunerReferenceTone } from '../../audio/bassSynth';
import {
  isTauriRuntime,
  loadNativeAudioPrefs,
  subscribeNativeAudioPrefs,
} from '../../audio/nativeRhythmBridge';
import type { PolyStringReading, PolyTunerSnapshot, TunerMode } from '../../audio/polyTunerTypes';
import { NOTES } from '../../domain/music';
import {
  A4_QUICK_PRESETS,
  computePolyLedSegments,
  evaluatePolyInstrumentConsensus,
  evaluateSaddleIntonation,
  isKeyAnchoredTemperament,
  loadTunerPrefs,
  resolvePolyStringLock,
  saveTunerPrefs,
  subscribeTunerPrefs,
  TEMPERAMENT_IDS,
  TUNER_EXTENDED_PRESETS,
  TUNER_MAX_A4_HZ,
  TUNER_MAX_MIDI,
  TUNER_MAX_STRINGS,
  TUNER_MAX_TRIM_CENTS,
  TUNER_MIN_A4_HZ,
  TUNER_MIN_MIDI,
  TUNER_MIN_STRINGS,
  type TunerDisplayMode,
  type TunerPreferences,
  type TunerScaleProfile,
  type TunerTemperamentId,
  resolveTunerStrings,
} from '../../domain/tunerConfig';
import { formatMidiNoteName } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { Button, Card } from '../ui/Primitives';
import styles from './ChromaticTuner.module.css';

const IN_TUNE_CENTS = 5;
const HOLD_MS = 1100;
const POLY_HOLD_MS = 2400;
const POLY_LOCK_DWELL_MS = 600;
const STROBE_PERIOD_PX = 24;
const STROBE_DEADBAND_CENTS = 0.1;
const STROBE_SPEED_PX_PER_SEC_PER_CENT = 3.6;
const IDLE_SMOOTHED = {
  midi: null as number | null,
  cents: 0,
  hz: 0,
  live: false,
  matchedString: -1,
  targetCents: 0,
};
const TUNER_MODES: readonly TunerMode[] = ['auto', 'poly', 'chromatic'];
const SCALE_PROFILES: readonly TunerScaleProfile[] = ['short', 'standard', 'baritone', 'multiscale'];

export interface ChromaticTunerProps {
  readonly variant?: 'full' | 'inline' | 'popover';
  readonly autoStart?: boolean;
  readonly onClose?: () => void;
  readonly onOpenFullTuner?: () => void;
}

interface LivePitchSample {
  readonly midiNote: number;
  readonly cents: number;
  readonly frequency: number;
  readonly matchedString: number;
  readonly targetCents: number;
}

interface HeldPolyString {
  readonly reading: PolyStringReading;
  readonly heldAt: number;
  readonly faded: boolean;
  readonly locked: boolean;
  readonly lockChangedAt: number;
}

type IntonationStep = 'open' | 'twelfth';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function wrapPhase(px: number, period: number): number {
  const mod = px % period;
  return mod < 0 ? mod + period : mod;
}

function formatSignedCents(cents: number, digits = 1): string {
  const rounded = digits === 0 ? Math.round(cents) : Math.round(cents * 10) / 10;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return `${normalized > 0 ? '+' : ''}${digits === 0 ? normalized : normalized.toFixed(1)}¢`;
}

/**
 * Polyphonic, Strobe & Multi-Temperament Tuner synced to the user's global tuning by default,
 * with tuner-scoped 4–12 string extended targets, 11 temperaments, Silent Tune DI tap, and
 * 2-strum 12th-fret saddle intonation check.
 */
export function ChromaticTuner({
  variant = 'full',
  autoStart = false,
  onClose,
  onOpenFullTuner,
}: ChromaticTunerProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const mode = useWorkspaceMode();
  const tuning = data.guitarTuning;

  const [prefs, setPrefs] = useState<TunerPreferences>(() => loadTunerPrefs());
  const [isEnabled, setIsEnabled] = useState<boolean>(() => Boolean(autoStart));
  const [setupOpen, setSetupOpen] = useState(false);
  const [intonationOpen, setIntonationOpen] = useState(false);
  const [intonationStep, setIntonationStep] = useState<IntonationStep>('open');
  const [openCaptures, setOpenCaptures] = useState<Record<number, number>>({});
  const [twelfthCaptures, setTwelfthCaptures] = useState<Record<number, number>>({});
  const [idleMonitorEnabled, setIdleMonitorEnabled] = useState<boolean>(() =>
    isTauriRuntime() ? loadNativeAudioPrefs().monitorEnabled : false,
  );
  const [rawSmoothed, setSmoothed] = useState(IDLE_SMOOTHED);
  const [rawDisplayPolyStrings, setDisplayPolyStrings] = useState<readonly (HeldPolyString | null)[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const pitch = useLivePitch(isEnabled, { polyTuner: true });
  const polySnapshot: PolyTunerSnapshot | null = pitch.polySnapshot ?? null;
  const usingLiveRigTap = Boolean(pitch.usingLiveRigTap);
  const silentTuneMuted = Boolean(pitch.silentTuneMuted);
  const configurePolyTunerFn = pitch.configurePolyTuner;

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const setupRef = useRef<HTMLDivElement | null>(null);
  const strobeCoarseRef = useRef<HTMLDivElement | null>(null);
  const strobeFineRef = useRef<HTMLDivElement | null>(null);
  const latestPitchRef = useRef<LivePitchSample | null>(null);
  const latestPolyRef = useRef<PolyTunerSnapshot | null>(null);
  const heldPolyRef = useRef<(HeldPolyString | null)[]>([]);
  const displayModeRef = useRef<TunerDisplayMode>(prefs.display);
  const wakeSmoothingLoopRef = useRef<(() => void) | null>(null);
  const strumTimersRef = useRef<number[]>([]);
  const prevTunerSpeechRef = useRef({
    connected: false,
    note: null as string | null,
    inTune: false,
    lastSpokenAt: 0,
  });

  const spec = useMemo(
    () => resolveTunerStrings(prefs, tuning, data.savedTunings),
    [prefs, tuning, data.savedTunings],
  );
  const isCustomExtended =
    prefs.targetSource === 'extended' && prefs.extendedPresetId === 'custom';

  const effectiveDspTargets = useMemo(() => {
    if (intonationOpen && intonationStep === 'twelfth' && variant !== 'popover') {
      return spec.dspTargets.map((target) => ({
        ...target,
        targetHz: target.targetHz * 2,
      }));
    }
    return spec.dspTargets;
  }, [intonationOpen, intonationStep, spec.dspTargets, variant]);

  const updatePrefs = (patch: Partial<TunerPreferences>) => {
    setPrefs(saveTunerPrefs(patch));
  };

  useEffect(() => subscribeTunerPrefs(setPrefs), []);

  useEffect(() => {
    displayModeRef.current = prefs.display;
  }, [prefs.display]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    return subscribeNativeAudioPrefs((nativePrefs) => {
      setIdleMonitorEnabled(nativePrefs.monitorEnabled);
    });
  }, []);

  useEffect(
    () => () => {
      strumTimersRef.current.forEach((id) => window.clearTimeout(id));
      strumTimersRef.current = [];
    },
    [],
  );

  useEffect(() => {
    configurePolyTunerFn?.({
      targets: effectiveDspTargets,
      a4Hz: prefs.a4Hz,
      mode: prefs.mode,
    });
  }, [configurePolyTunerFn, effectiveDspTargets, prefs.a4Hz, prefs.mode]);

  useViewportClearanceMaxHeight({
    active: setupOpen && variant !== 'popover',
    scrollContainerRef: setupRef,
    surfaceRef,
    dependencyKey: `${prefs.targetSource}-${prefs.extendedPresetId}-${prefs.temperament}-${prefs.customStringCount}`,
  });

  useEffect(() => {
    if (!setupOpen) return;
    setupRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [setupOpen]);

  const isConnected = pitch.isListening;
  const smoothed = isConnected ? rawSmoothed : IDLE_SMOOTHED;
  const displayPolyStrings = useMemo(
    () => (isConnected ? rawDisplayPolyStrings : []),
    [isConnected, rawDisplayPolyStrings],
  );
  const showMonitorToggle =
    !usingLiveRigTap && (isTauriRuntime() || (isConnected && pitch.canMonitor));
  const monitorEnabled = isConnected ? pitch.monitorEnabled : idleMonitorEnabled;
  const showInputControls =
    !usingLiveRigTap &&
    (pitch.devices.length > 1 || (isConnected && pitch.channelOptions.length > 0));

  useEffect(() => {
    const monoFromPoly = polySnapshot?.mono ?? null;
    const nextSample: LivePitchSample | null =
      pitch.isListening && monoFromPoly !== null
        ? {
            midiNote: monoFromPoly.midiNote,
            cents:
              monoFromPoly.matchedString >= 0 ? monoFromPoly.targetCents : monoFromPoly.cents,
            frequency: monoFromPoly.frequency,
            matchedString: monoFromPoly.matchedString,
            targetCents: monoFromPoly.targetCents,
          }
        : pitch.isListening && pitch.midiNote !== null
          ? {
              midiNote: pitch.midiNote,
              cents: pitch.cents,
              frequency: pitch.frequency,
              matchedString: -1,
              targetCents: pitch.cents,
            }
          : null;
    latestPitchRef.current = nextSample;
    latestPolyRef.current = pitch.isListening ? polySnapshot : null;
    const hasLivePoly = Boolean(polySnapshot?.strings.some((s) => s.active));
    if (nextSample || hasLivePoly) {
      wakeSmoothingLoopRef.current?.();
    }
  }, [
    pitch.isListening,
    pitch.midiNote,
    pitch.cents,
    pitch.frequency,
    polySnapshot,
  ]);

  useEffect(() => {
    if (!isConnected) {
      heldPolyRef.current = [];
      return;
    }

    let rafId = 0;
    let avgCents = 0;
    let held: LivePitchSample | null = latestPitchRef.current;
    let heldAt = 0;
    let lastTickMs = 0;
    let coarsePhasePx = 0;
    let finePhasePx = 0;
    let lastPolyPublishMs = 0;

    const hasActiveHeldPoly = (now: number): boolean =>
      heldPolyRef.current.some((entry) => entry !== null && now - entry.heldAt <= POLY_HOLD_MS);

    const scheduleNext = () => {
      if (rafId !== 0) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const tick = (frameTime?: number) => {
      rafId = 0;
      if (typeof document !== 'undefined' && document.hidden) return;
      const now =
        typeof frameTime === 'number' && Number.isFinite(frameTime) ? frameTime : performance.now();
      const dtSec = lastTickMs > 0 ? clamp((now - lastTickMs) / 1000, 0, 0.08) : 1 / 60;
      lastTickMs = now;

      const livePitch = latestPitchRef.current;
      if (livePitch) {
        held = livePitch;
        heldAt = now;
      } else if (held && now - heldAt > HOLD_MS) {
        held = null;
      }

      const snap = latestPolyRef.current;
      let polyChanged = false;
      if (snap && snap.strings.length > 0) {
        const nextArr = [...heldPolyRef.current];
        if (nextArr.length !== snap.strings.length) {
          nextArr.length = snap.strings.length;
          nextArr.fill(null, heldPolyRef.current.length);
          polyChanged = true;
        }
        for (let i = 0; i < snap.strings.length; i += 1) {
          const s = snap.strings[i]!;
          const prevEntry = nextArr[i];
          if (s.active) {
            const wasLocked = prevEntry?.locked ?? false;
            const rawLock = resolvePolyStringLock(s.cents, wasLocked);
            const dwellHold =
              wasLocked &&
              !rawLock &&
              Math.abs(s.cents) < 7.0 &&
              prevEntry !== null &&
              prevEntry !== undefined &&
              now - prevEntry.lockChangedAt < POLY_LOCK_DWELL_MS;
            const nextLocked = dwellHold ? true : rawLock;
            const lockChangedAt =
              prevEntry && nextLocked === wasLocked ? prevEntry.lockChangedAt : now;
            nextArr[i] = { reading: s, heldAt: now, faded: false, locked: nextLocked, lockChangedAt };
            polyChanged = true;
          } else {
            if (prevEntry) {
              const age = now - prevEntry.heldAt;
              if (age > POLY_HOLD_MS) {
                nextArr[i] = null;
                polyChanged = true;
              } else if (!prevEntry.faded) {
                nextArr[i] = { ...prevEntry, faded: true };
                polyChanged = true;
              }
            }
          }
        }
        heldPolyRef.current = nextArr;
      } else if (heldPolyRef.current.length > 0) {
        const nextArr = heldPolyRef.current.map((entry) => {
          if (!entry) return null;
          if (now - entry.heldAt > POLY_HOLD_MS) {
            polyChanged = true;
            return null;
          }
          if (!entry.faded) {
            polyChanged = true;
            return { ...entry, faded: true };
          }
          return entry;
        });
        heldPolyRef.current = nextArr;
      }

      const anyPolyHeld = hasActiveHeldPoly(now);
      if (polyChanged && (now - lastPolyPublishMs >= 33 || !anyPolyHeld)) {
        lastPolyPublishMs = now;
        setDisplayPolyStrings(heldPolyRef.current);
      }

      if (!livePitch && !held && !anyPolyHeld && Math.abs(avgCents) < 0.05) {
        avgCents = 0;
        setSmoothed((prev) =>
          prev.midi === null && prev.cents === 0 && !prev.live && prev.hz === 0
            ? prev
            : IDLE_SMOOTHED,
        );
        if (displayPolyRef.currentCount(heldPolyRef.current) === 0 && lastPolyPublishMs !== 0) {
          lastPolyPublishMs = 0;
          setDisplayPolyStrings([]);
        }
        // Park RAF loop at settled idle; wakes on pitch/poly arrival or visibilitychange.
        return;
      }

      const target = livePitch ? livePitch.cents : held ? avgCents : 0;
      avgCents = avgCents * 0.8 + target * 0.2;
      const rounded = Math.round(avgCents * 10) / 10;

      // Update GPU-composited strobe belts directly without triggering React renders.
      if (displayModeRef.current === 'strobe' && held) {
        const speed =
          Math.abs(avgCents) < STROBE_DEADBAND_CENTS
            ? 0
            : clamp(avgCents, -50, 50) * STROBE_SPEED_PX_PER_SEC_PER_CENT;
        coarsePhasePx = wrapPhase(coarsePhasePx + speed * dtSec, STROBE_PERIOD_PX);
        finePhasePx = wrapPhase(finePhasePx + speed * 2 * dtSec, STROBE_PERIOD_PX);
        if (strobeCoarseRef.current) {
          strobeCoarseRef.current.style.transform = `translate3d(${coarsePhasePx.toFixed(2)}px, 0, 0)`;
        }
        if (strobeFineRef.current) {
          strobeFineRef.current.style.transform = `translate3d(${finePhasePx.toFixed(2)}px, 0, 0)`;
        }
      }

      setSmoothed((prev) => {
        const nextMidi = held ? held.midiNote : null;
        const nextLive = Boolean(livePitch);
        const nextHz = held ? Math.round(held.frequency * 10) / 10 : 0;
        const nextMatched = held ? held.matchedString : -1;
        const nextTargetCents = held ? Math.round(held.targetCents * 10) / 10 : 0;
        if (
          prev.midi === nextMidi &&
          prev.cents === rounded &&
          prev.live === nextLive &&
          prev.hz === nextHz &&
          prev.matchedString === nextMatched &&
          prev.targetCents === nextTargetCents
        ) {
          return prev;
        }
        return {
          midi: nextMidi,
          cents: rounded,
          hz: nextHz,
          live: nextLive,
          matchedString: nextMatched,
          targetCents: nextTargetCents,
        };
      });
      scheduleNext();
    };

    wakeSmoothingLoopRef.current = scheduleNext;
    const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (
        latestPitchRef.current ||
        held ||
        hasActiveHeldPoly(performance.now()) ||
        Math.abs(avgCents) >= 0.05
      ) {
        scheduleNext();
      }
    };
    if (hasDoc) {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    const hasInitialPoly = Boolean(latestPolyRef.current?.strings.some((s) => s.active));
    if (latestPitchRef.current || held || hasInitialPoly) {
      scheduleNext();
    } else {
      tick();
    }

    return () => {
      wakeSmoothingLoopRef.current = null;
      if (hasDoc) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isConnected]);

  const hasNote = smoothed.midi !== null;
  const inTune = hasNote && Math.abs(smoothed.cents) <= IN_TUNE_CENTS;
  const detectedNoteLabel = hasNote
    ? `${NOTES[((smoothed.midi! % 12) + 12) % 12]}${Math.floor(smoothed.midi! / 12) - 1}`
    : null;
  const tone = !hasNote
    ? 'idle'
    : inTune
      ? 'good'
      : Math.abs(smoothed.cents) <= 15
        ? 'close'
        : 'off';

  useEffect(() => {
    const prev = prevTunerSpeechRef.current;
    if (isConnected !== prev.connected) {
      prev.connected = isConnected;
      prev.note = null;
      prev.inTune = false;
      prev.lastSpokenAt = Date.now();
      setLiveAnnouncement(
        isConnected
          ? mode.instrument.id === 'bass'
            ? t('tuner.waitingBass')
            : t('bend.waitingGuitar')
          : t('tuner.audioIdle'),
      );
      return;
    }
    if (!isConnected) return;

    if (!detectedNoteLabel || !inTune) {
      prev.inTune = false;
      return;
    }

    const now = Date.now();
    const elapsed = now - prev.lastSpokenAt;
    const noteChanged = detectedNoteLabel !== prev.note;
    const lockedJustNow = !prev.inTune;
    if (lockedJustNow || noteChanged) {
      const delayMs = elapsed >= 900 ? 180 : Math.max(180, 900 - elapsed);
      const timer = window.setTimeout(() => {
        prevTunerSpeechRef.current.note = detectedNoteLabel;
        prevTunerSpeechRef.current.inTune = true;
        prevTunerSpeechRef.current.lastSpokenAt = Date.now();
        setLiveAnnouncement(`${detectedNoteLabel} — ${t('tuner.inTune')}`);
      }, delayMs);
      return () => window.clearTimeout(timer);
    }
  }, [detectedNoteLabel, inTune, isConnected, mode.instrument.id, t]);

  const statusText = !isConnected
    ? t('tuner.audioIdle')
    : !hasNote
      ? mode.instrument.id === 'bass'
        ? t('tuner.waitingBass')
        : t('bend.waitingGuitar')
      : inTune
        ? t('tuner.inTune')
        : smoothed.cents > 0
          ? t('tuner.sharp')
          : t('tuner.flat');

  const activePolyCount = displayPolyStrings.reduce(
    (acc, entry) => (entry ? acc + 1 : acc),
    0,
  );
  const activeStage: 'poly' | 'chromatic' =
    prefs.mode === 'poly'
      ? 'poly'
      : prefs.mode === 'chromatic'
        ? 'chromatic'
        : polySnapshot?.activeView === 'poly' || activePolyCount >= 2
          ? 'poly'
          : 'chromatic';

  const closestIndex =
    smoothed.matchedString >= 0 && smoothed.matchedString < spec.strings.length
      ? smoothed.matchedString
      : hasNote
        ? spec.strings.reduce(
            (best, str, idx) => {
              const diff = Math.abs((smoothed.midi ?? 0) - str.soundedMidi);
              return diff < best.diff && diff <= 3 ? { idx, diff } : best;
            },
            { idx: -1, diff: Infinity },
          ).idx
        : -1;

  const polyConsensus = useMemo(
    () =>
      evaluatePolyInstrumentConsensus(
        spec.strings.map((str, idx) => {
          const entry = displayPolyStrings[idx];
          if (!entry) return null;
          return { label: str.label, cents: entry.reading.cents, locked: entry.locked };
        }),
        spec.strings.length,
      ),
    [displayPolyStrings, spec.strings],
  );

  const gaugePercent = 50 + clamp(smoothed.cents, -50, 50);
  const vernierPercent = 50 + clamp(smoothed.cents / 5, -1, 1) * 50;

  const metaTags = [`A4 = ${prefs.a4Hz} Hz`];
  if (prefs.capoFret > 0) metaTags.push(t('tuner.capoFret', { fret: prefs.capoFret }));
  if (prefs.temperament !== '12-tet') metaTags.push(t(`tuner.temp.${prefs.temperament}`));

  const handleStrumReference = () => {
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    strumTimersRef.current.forEach((id) => window.clearTimeout(id));
    strumTimersRef.current = spec.strings.map((str, idx) =>
      window.setTimeout(() => {
        playTunerReferenceTone(ctx, str.targetHz, 0.95);
      }, idx * 65),
    );
  };

  const handleCaptureIntonation = () => {
    const captured: Record<number, number> = {};
    if (polySnapshot && polySnapshot.strings.some((s) => s.active)) {
      polySnapshot.strings.forEach((reading, idx) => {
        if (reading.active && idx < spec.strings.length) {
          captured[idx] = Math.round(reading.cents * 10) / 10;
        }
      });
    } else if (hasNote && closestIndex >= 0) {
      captured[closestIndex] = Math.round(smoothed.cents * 10) / 10;
    } else if (displayPolyStrings.some(Boolean)) {
      displayPolyStrings.forEach((entry, idx) => {
        if (entry && idx < spec.strings.length) {
          captured[idx] = Math.round(entry.reading.cents * 10) / 10;
        }
      });
    }
    if (Object.keys(captured).length === 0) return;
    if (intonationStep === 'open') {
      setOpenCaptures((prev) => ({ ...prev, ...captured }));
    } else {
      setTwelfthCaptures((prev) => ({ ...prev, ...captured }));
    }
  };

  const updateCustomCount = (delta: number) => {
    const nextCount = clamp(prefs.customStringCount + delta, TUNER_MIN_STRINGS, TUNER_MAX_STRINGS);
    const nextNotes = [...prefs.customMidiNotes];
    while (nextNotes.length < nextCount) {
      const lowest = nextNotes[nextNotes.length - 1] ?? 40;
      nextNotes.push(Math.max(TUNER_MIN_MIDI, lowest - 5));
    }
    updatePrefs({
      targetSource: 'extended',
      extendedPresetId: 'custom',
      customStringCount: nextCount,
      customMidiNotes: nextNotes.slice(0, TUNER_MAX_STRINGS),
    });
  };

  const updateCustomMidi = (highIdx: number, delta: number) => {
    const nextNotes = [...prefs.customMidiNotes];
    while (nextNotes.length < prefs.customStringCount) {
      const lowest = nextNotes[nextNotes.length - 1] ?? 40;
      nextNotes.push(Math.max(TUNER_MIN_MIDI, lowest - 5));
    }
    const current = nextNotes[highIdx] ?? 40;
    nextNotes[highIdx] = clamp(current + delta, TUNER_MIN_MIDI, TUNER_MAX_MIDI);
    updatePrefs({
      targetSource: 'extended',
      extendedPresetId: 'custom',
      customMidiNotes: nextNotes,
    });
  };

  const updateStringTrim = (lowIdx: number, delta: number) => {
    const next = [...prefs.stringCentTrims];
    while (next.length < spec.stringCount) next.push(0);
    next[lowIdx] = clamp(
      Math.round(((next[lowIdx] ?? 0) + delta) * 10) / 10,
      -TUNER_MAX_TRIM_CENTS,
      TUNER_MAX_TRIM_CENTS,
    );
    updatePrefs({ stringCentTrims: next });
  };

  const cardClass = [
    styles.tunerCard,
    variant === 'inline' ? styles.inlineCard : '',
    variant === 'popover' ? styles.popoverCard : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Card className={cardClass}>
      <div ref={surfaceRef} className={styles.tunerInner}>
        <div className={styles.topRow}>
          <div className={styles.headerMeta}>
            <h2 className={styles.title}>{t('tuner.title')}</h2>
            <p
              className={styles.subtitle}
              title={`${spec.tuningName} (${spec.openLabelsSummary}) · ${metaTags.join(' · ')}`}
            >
              {spec.tuningName} · {metaTags.join(' · ')}
            </p>
          </div>

          <div className={styles.connControls}>
            {usingLiveRigTap ? (
              <Button
                className={styles.monitorControl}
                variant={silentTuneMuted ? 'primary' : 'secondary'}
                size="sm"
                icon={silentTuneMuted ? 'volume_off' : 'volume_up'}
                aria-pressed={silentTuneMuted}
                onClick={() => pitch.setSilentTuneMuted?.(!silentTuneMuted)}
              >
                {silentTuneMuted ? t('tuner.silentTuneActive') : t('tuner.silentTune')}
              </Button>
            ) : (
              showMonitorToggle && (
                <ExerciseMonitorControl
                  className={styles.monitorControl}
                  enabled={monitorEnabled}
                  showGainSlider={false}
                  onToggle={(nextEnabled) => {
                    setIdleMonitorEnabled(nextEnabled);
                    pitch.setMonitorEnabled(nextEnabled);
                  }}
                />
              )
            )}
            <Button
              className={styles.powerBtn}
              variant={isConnected ? 'secondary' : 'primary'}
              icon={isConnected ? 'mic_off' : 'mic'}
              onClick={() => {
                if (isConnected || pitch.isConnecting) {
                  setIsEnabled(false);
                } else if (isEnabled) {
                  pitch.retry();
                } else {
                  primeLivePitchAudioContext();
                  setIsEnabled(true);
                }
              }}
            >
              {pitch.isConnecting
                ? t('common.loading')
                : isConnected
                  ? t('tuner.stop')
                  : t('tuner.start')}
            </Button>
            {variant === 'popover' && onClose && (
              <button
                type="button"
                className={styles.closeBtn}
                aria-label={t('tuner.close')}
                onClick={onClose}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  close
                </span>
              </button>
            )}
          </div>
        </div>

        <div className={styles.toolbarRow}>
          <div className={styles.segmentGroup} role="group" aria-label={t('tuner.title')}>
            {TUNER_MODES.map((m) => (
              <button
                key={m}
                type="button"
                className={`${styles.segBtn} ${prefs.mode === m ? styles.segBtnActive : ''}`}
                aria-pressed={prefs.mode === m}
                onClick={() => updatePrefs({ mode: m })}
              >
                {t(`tuner.mode.${m}`)}
              </button>
            ))}
          </div>

          <div
            className={styles.segmentGroup}
            role="group"
            aria-label={`${t('tuner.display.needle')} / ${t('tuner.display.strobe')}`}
          >
            {(['needle', 'strobe'] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={`${styles.segBtn} ${prefs.display === d ? styles.segBtnActive : ''}`}
                aria-pressed={prefs.display === d}
                onClick={() => updatePrefs({ display: d })}
              >
                {t(`tuner.display.${d}`)}
              </button>
            ))}
          </div>

          <div className={styles.toolActions}>
            <button type="button" className={styles.toolChip} onClick={handleStrumReference}>
              {t('tuner.strumReference')}
            </button>
            <button
              type="button"
              className={`${styles.toolChip} ${setupOpen ? styles.toolChipActive : ''}`}
              aria-expanded={setupOpen}
              onClick={() => {
                setSetupOpen((v) => !v);
                if (!setupOpen) setIntonationOpen(false);
              }}
            >
              {t('tuner.setup')}
            </button>
            {variant !== 'popover' && (
              <button
                type="button"
                className={`${styles.toolChip} ${intonationOpen ? styles.toolChipActive : ''}`}
                aria-expanded={intonationOpen}
                onClick={() => {
                  setIntonationOpen((v) => !v);
                  if (!intonationOpen) setSetupOpen(false);
                }}
              >
                {t('tuner.intonation')}
              </button>
            )}
          </div>
        </div>

        {pitch.error && (
          <div className={styles.errorBanner} role="alert">
            {pitch.error}
          </div>
        )}

        <div className={styles.tunerBody}>
          <div className={styles.stageBox} data-tone={tone} data-stage={activeStage}>
            {activeStage === 'poly' ? (
              <>
                <div
                  className={styles.polyGrid}
                  style={{ '--string-count': spec.strings.length } as CSSProperties}
                  aria-label={t('tuner.mode.poly')}
                >
                  {spec.strings.map((str, idx) => {
                    const heldEntry = displayPolyStrings[idx] ?? null;
                    const reading = heldEntry?.reading ?? null;
                    const isActive = Boolean(reading);
                    const isLocked = Boolean(heldEntry?.locked);
                    const barTone = !isActive
                      ? 'idle'
                      : isLocked
                        ? 'good'
                        : Math.abs(reading!.cents) <= 9
                          ? 'close'
                          : 'off';
                    const segments = isActive
                      ? computePolyLedSegments(reading!.cents, isLocked, reading!.level)
                      : computePolyLedSegments(0, false, 0);
                    return (
                      <div
                        key={`lane-${str.lowIndex}-${str.label}`}
                        className={`${styles.polyLane} ${heldEntry?.faded ? styles.polyFaded : ''}`}
                        data-tone={barTone}
                      >
                        <div className={styles.polyTrack} aria-hidden="true">
                          {segments.map((seg) =>
                            seg.step === 0 ? (
                              <div
                                key={seg.step}
                                className={styles.polyCenterTarget}
                                data-tone={seg.tone}
                                data-lit={seg.lit ? 'true' : 'false'}
                                style={{ '--seg-opacity': seg.opacity } as CSSProperties}
                              />
                            ) : (
                              <div
                                key={seg.step}
                                className={styles.polySegment}
                                data-tone={seg.tone}
                                data-lit={seg.lit ? 'true' : 'false'}
                                style={{ '--seg-opacity': seg.opacity } as CSSProperties}
                              />
                            ),
                          )}
                        </div>
                        <span className={`${styles.polyNote} mono-tabular`}>{str.note}</span>
                        <span className={`${styles.polyCents} mono-tabular`}>
                          {isActive ? formatSignedCents(reading!.cents, 1) : '—'}
                        </span>
                        {reading?.masked && (
                          <span className={styles.maskedBadge}>{t('tuner.masked')}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className={styles.polyConsensusRow} data-state={polyConsensus.state}>
                  {polyConsensus.state === 'in-tune'
                    ? t('tuner.poly.instrumentInTune', {
                        avg: polyConsensus.avgAbsCents.toFixed(1),
                      })
                    : polyConsensus.state === 'adjust'
                      ? t('tuner.poly.adjustString', {
                          note: polyConsensus.worstLabel,
                          cents: formatSignedCents(polyConsensus.worstCents, 1),
                        })
                      : statusText}
                </div>
              </>
            ) : (
              <>
                <div
                  className={`${styles.noteRow} mono-tabular ${smoothed.live ? '' : styles.noteHeld}`}
                >
                  <span className={styles.noteName}>
                    {hasNote ? NOTES[((smoothed.midi! % 12) + 12) % 12] : '—'}
                  </span>
                  {hasNote && (
                    <span className={styles.octave}>{Math.floor(smoothed.midi! / 12) - 1}</span>
                  )}
                </div>

                {prefs.display === 'strobe' ? (
                  <div className={styles.strobeWrap} data-active={hasNote ? 'true' : 'false'}>
                    <div className={styles.strobeTrack} aria-hidden="true">
                      <div ref={strobeCoarseRef} className={styles.strobeBeltCoarse} />
                      <div ref={strobeFineRef} className={styles.strobeBeltFine} />
                      <div className={styles.strobeCenterGuide} />
                    </div>
                    <div className={styles.vernierFallback} aria-hidden="true">
                      <div className={styles.vernierZone} />
                      <div
                        className={styles.vernierNeedle}
                        style={{ insetInlineStart: `${vernierPercent}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className={styles.meterTrack} aria-hidden="true">
                    <div className={styles.centerTick} />
                    <div className={styles.inTuneZone} />
                    <div className={styles.needle} style={{ insetInlineStart: `${gaugePercent}%` }} />
                  </div>
                )}

                <div className={styles.statusRow}>
                  <span className={styles.statusLabel}>{statusText}</span>
                  <span className={`${styles.centsDetail} mono-tabular`}>
                    {hasNote
                      ? `${formatSignedCents(smoothed.cents, prefs.display === 'strobe' ? 1 : 0)} · ${smoothed.hz.toFixed(1)} Hz`
                      : '\u00A0'}
                  </span>
                </div>
              </>
            )}
            <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {liveAnnouncement}
            </div>
          </div>

          <div
            className={styles.stringsGrid}
            style={{ '--string-count': spec.strings.length } as CSSProperties}
          >
            {spec.strings.map((str, idx) => {
              const polyEntry = displayPolyStrings[idx];
              const polyLocked = Boolean(polyEntry?.locked);
              const isSelected =
                activeStage === 'chromatic' ? closestIndex === idx : Boolean(polyEntry) && !polyLocked;
              return (
                <button
                  key={`${str.stringIndex}-${str.label}`}
                  type="button"
                  className={`${styles.stringPill} ${isSelected ? styles.stringActive : ''} ${activeStage === 'poly' && polyLocked ? styles.stringLocked : ''}`}
                  title={t('tuner.playReferenceTitle', {
                    note: str.note,
                    hz: Math.round(str.targetHz),
                  })}
                  onClick={() => {
                    const ctx = getSharedAudioContext();
                    if (ctx.state === 'suspended') void ctx.resume();
                    playTunerReferenceTone(ctx, str.targetHz, 1.3);
                  }}
                >
                  <span className={`${styles.stringNote} mono-tabular`}>{str.note}</span>
                  <span className={styles.stringMeta}>{str.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {setupOpen && (
          <div
            ref={setupRef}
            className={`${styles.setupDrawer} ${variant === 'popover' ? styles.setupDrawerPopover : ''}`}
          >
            <div className={styles.setupGrid}>
              <label className={styles.field}>
                <span>{t('tuner.targetSource')}</span>
                <select
                  aria-label={t('tuner.targetSource')}
                  value={prefs.targetSource}
                  onChange={(e) =>
                    updatePrefs({
                      targetSource: e.target.value === 'extended' ? 'extended' : 'workspace',
                    })
                  }
                >
                  <option value="workspace">{t('tuner.workspaceTuning')}</option>
                  <option value="extended">{t('tuner.extendedTarget')}</option>
                </select>
              </label>

              {prefs.targetSource === 'extended' && (
                <label className={styles.field}>
                  <span>{t('tuner.extendedTarget')}</span>
                  <select
                    aria-label={t('tuner.extendedTarget')}
                    value={prefs.extendedPresetId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const preset = TUNER_EXTENDED_PRESETS.find((p) => p.id === nextId);
                      updatePrefs({
                        extendedPresetId: nextId,
                        ...(preset ? { scaleProfile: preset.defaultScale } : {}),
                      });
                    }}
                  >
                    {TUNER_EXTENDED_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                    <option value="custom">{t('tuner.customStrings')}</option>
                  </select>
                </label>
              )}

              <label className={styles.field}>
                <span>{t('tuner.capo')}</span>
                <select
                  aria-label={t('tuner.capo')}
                  value={prefs.capoFret}
                  onChange={(e) => updatePrefs({ capoFret: Number(e.target.value) })}
                >
                  <option value={0}>{t('tuner.capoOff')}</option>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((fret) => (
                    <option key={fret} value={fret}>
                      {t('tuner.capoFret', { fret })}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.field}>
                <span>{t('tuner.temperament')}</span>
                <select
                  aria-label={t('tuner.temperament')}
                  value={prefs.temperament}
                  onChange={(e) =>
                    updatePrefs({ temperament: e.target.value as TunerTemperamentId })
                  }
                >
                  {TEMPERAMENT_IDS.map((id) => (
                    <option key={id} value={id}>
                      {t(`tuner.temp.${id}`)}
                    </option>
                  ))}
                </select>
              </label>

              {isKeyAnchoredTemperament(prefs.temperament) && (
                <label className={styles.field}>
                  <span>{t('tuner.rootKey')}</span>
                  <select
                    aria-label={t('tuner.rootKey')}
                    value={prefs.temperamentRootPc}
                    onChange={(e) => updatePrefs({ temperamentRootPc: Number(e.target.value) })}
                  >
                    {NOTES.map((note, idx) => (
                      <option key={note} value={idx}>
                        {note}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className={styles.field}>
                <span>{t('tuner.scaleProfile')}</span>
                <select
                  aria-label={t('tuner.scaleProfile')}
                  value={prefs.scaleProfile}
                  onChange={(e) =>
                    updatePrefs({ scaleProfile: e.target.value as TunerScaleProfile })
                  }
                >
                  {SCALE_PROFILES.map((profile) => (
                    <option key={profile} value={profile}>
                      {t(`tuner.scale.${profile}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className={styles.a4Row}>
              <span className={styles.fieldLabel}>{t('tuner.a4Reference')}</span>
              <div className={styles.stepper}>
                <button
                  type="button"
                  className={styles.stepBtn}
                  onClick={() => updatePrefs({ a4Hz: Math.max(TUNER_MIN_A4_HZ, prefs.a4Hz - 0.5) })}
                >
                  −0.5
                </button>
                <input
                  type="number"
                  className={styles.numInput}
                  min={TUNER_MIN_A4_HZ}
                  max={TUNER_MAX_A4_HZ}
                  step={0.1}
                  value={prefs.a4Hz}
                  aria-label={t('tuner.a4Reference')}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    if (Number.isFinite(parsed)) {
                      updatePrefs({ a4Hz: clamp(parsed, TUNER_MIN_A4_HZ, TUNER_MAX_A4_HZ) });
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.stepBtn}
                  onClick={() => updatePrefs({ a4Hz: Math.min(TUNER_MAX_A4_HZ, prefs.a4Hz + 0.5) })}
                >
                  +0.5
                </button>
              </div>
              <div className={styles.presetChips}>
                {A4_QUICK_PRESETS.map((hz) => {
                  const active = Math.abs(prefs.a4Hz - hz) < 0.05;
                  return (
                    <button
                      key={hz}
                      type="button"
                      aria-pressed={active}
                      className={`${styles.toolChip} ${active ? styles.toolChipActive : ''}`}
                      onClick={() => updatePrefs({ a4Hz: hz })}
                    >
                      {hz}
                    </button>
                  );
                })}
              </div>
            </div>

            {isCustomExtended && (
              <div className={styles.customStringsSection}>
                <div className={styles.trimHeader}>
                  <span className={styles.fieldLabel}>
                    {t('tuner.customStrings')} ({t('tuner.stringCount', { count: prefs.customStringCount })})
                  </span>
                  <div className={styles.stepper}>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      aria-label={`${t('tuner.customStrings')} -`}
                      disabled={prefs.customStringCount <= TUNER_MIN_STRINGS}
                      onClick={() => updateCustomCount(-1)}
                    >
                      −
                    </button>
                    <span className="mono-tabular">{prefs.customStringCount}</span>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      aria-label={`${t('tuner.customStrings')} +`}
                      disabled={prefs.customStringCount >= TUNER_MAX_STRINGS}
                      onClick={() => updateCustomCount(1)}
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className={styles.trimGrid}>
                  {Array.from({ length: prefs.customStringCount }, (_, highIdx) => {
                    const midi = prefs.customMidiNotes[highIdx] ?? 40;
                    const noteName = formatMidiNoteName(midi);
                    return (
                      <div key={`custom-${highIdx}`} className={styles.trimCell}>
                        <span className={styles.trimName}>{highIdx + 1}</span>
                        <div className={styles.stepper}>
                          <button
                            type="button"
                            className={styles.stepBtn}
                            aria-label={`${t('tuner.customStrings')} ${highIdx + 1} (${noteName}) -`}
                            onClick={() => updateCustomMidi(highIdx, -1)}
                          >
                            −
                          </button>
                          <span className="mono-tabular">{noteName}</span>
                          <button
                            type="button"
                            className={styles.stepBtn}
                            aria-label={`${t('tuner.customStrings')} ${highIdx + 1} (${noteName}) +`}
                            onClick={() => updateCustomMidi(highIdx, 1)}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className={styles.customStringsSection}>
              <div className={styles.trimHeader}>
                <span className={styles.fieldLabel}>{t('tuner.stringTrim')}</span>
                <button
                  type="button"
                  className={styles.toolChip}
                  onClick={() => updatePrefs({ stringCentTrims: [] })}
                >
                  {t('tuner.resetTrims')}
                </button>
              </div>
              <div className={styles.trimGrid}>
                {spec.strings.map((str) => (
                  <div key={`trim-${str.lowIndex}`} className={styles.trimCell}>
                    <span className={styles.trimName}>{str.label}</span>
                    <div className={styles.stepper}>
                      <button
                        type="button"
                        className={styles.stepBtn}
                        aria-label={`${t('tuner.stringTrim')} ${str.label} -`}
                        onClick={() => updateStringTrim(str.lowIndex, -1)}
                      >
                        −
                      </button>
                      <span className="mono-tabular">{formatSignedCents(str.trimCents, 0)}</span>
                      <button
                        type="button"
                        className={styles.stepBtn}
                        aria-label={`${t('tuner.stringTrim')} ${str.label} +`}
                        onClick={() => updateStringTrim(str.lowIndex, 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {intonationOpen && variant !== 'popover' && (
          <div className={styles.intonationDrawer}>
            <div className={styles.intonationBar}>
              <div className={styles.segmentGroup} role="group" aria-label={t('tuner.intonation')}>
                <button
                  type="button"
                  className={`${styles.segBtn} ${intonationStep === 'open' ? styles.segBtnActive : ''}`}
                  aria-pressed={intonationStep === 'open'}
                  onClick={() => setIntonationStep('open')}
                >
                  {t('tuner.stepOpen')}
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${intonationStep === 'twelfth' ? styles.segBtnActive : ''}`}
                  aria-pressed={intonationStep === 'twelfth'}
                  onClick={() => setIntonationStep('twelfth')}
                >
                  {t('tuner.stepTwelfth')}
                </button>
              </div>
              <div className={styles.toolActions}>
                <button
                  type="button"
                  className={`${styles.toolChip} ${styles.toolChipActive}`}
                  onClick={handleCaptureIntonation}
                >
                  {t('tuner.capture')}
                </button>
                <button
                  type="button"
                  className={styles.toolChip}
                  onClick={() => {
                    setOpenCaptures({});
                    setTwelfthCaptures({});
                    setIntonationStep('open');
                  }}
                >
                  {t('tuner.reset')}
                </button>
              </div>
            </div>

            <div className={styles.intonationTableWrap}>
              <table className={styles.intonationTable}>
                <thead>
                  <tr>
                    <th>{t('bass.drill.stringLabel')}</th>
                    <th>{t('tuner.openCents')}</th>
                    <th>{t('tuner.twelfthCents')}</th>
                    <th>{t('tuner.deltaCents')}</th>
                    <th>{t('tuner.intonation')}</th>
                  </tr>
                </thead>
                <tbody>
                  {spec.strings.map((str, idx) => {
                    const openC = openCaptures[idx];
                    const twelfthC = twelfthCaptures[idx];
                    const result =
                      openC !== undefined && twelfthC !== undefined
                        ? evaluateSaddleIntonation(openC, twelfthC)
                        : null;
                    return (
                      <tr key={`int-${str.lowIndex}`}>
                        <td className="mono-tabular">{str.label}</td>
                        <td className="mono-tabular">
                          {openC !== undefined ? formatSignedCents(openC, 1) : '—'}
                        </td>
                        <td className="mono-tabular">
                          {twelfthC !== undefined ? formatSignedCents(twelfthC, 1) : '—'}
                        </td>
                        <td className="mono-tabular">
                          {result ? formatSignedCents(result.deltaCents, 1) : '—'}
                        </td>
                        <td>
                          {result ? (
                            <span
                              className={styles.verdictBadge}
                              data-verdict={result.verdict}
                            >
                              {result.verdict === 'intonated'
                                ? t('tuner.intonated')
                                : result.verdict === 'move-back'
                                  ? t('tuner.moveBack')
                                  : t('tuner.moveForward')}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {variant === 'popover' && (
          <div className={styles.popoverFooter}>
            <a
              href="#/tools?tool=tuner"
              className={styles.fullLink}
              onClick={(e) => {
                if (onOpenFullTuner) {
                  e.preventDefault();
                  onOpenFullTuner();
                } else {
                  onClose?.();
                }
              }}
            >
              {t('tuner.openFullTuner')}
            </a>
          </div>
        )}

        {showInputControls && (
          <div className={styles.inputControls}>
            {pitch.devices.length > 1 && (
              <select
                className={styles.deviceSelect}
                value={pitch.selectedDeviceId}
                onChange={(e) => pitch.selectDevice(e.target.value)}
                aria-label={t('drill.audioInputDeviceAria')}
              >
                {pitch.devices.map((d, i) => (
                  <option key={d.id || i} value={d.id}>
                    {d.label || t('tuner.audioInputFallback', { n: i + 1 })}
                  </option>
                ))}
              </select>
            )}
            {isConnected && pitch.channelOptions.length > 0 && (
              <select
                className={styles.deviceSelect}
                value={pitch.channelMode}
                onChange={(e) => pitch.setChannelMode(e.target.value)}
                aria-label={t('bend.audioChannelAria')}
              >
                {pitch.channelOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

const displayPolyRef = {
  currentCount(arr: readonly (HeldPolyString | null)[]): number {
    let n = 0;
    for (let i = 0; i < arr.length; i += 1) {
      if (arr[i]) n += 1;
    }
    return n;
  },
};

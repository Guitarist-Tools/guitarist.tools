import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { getSharedAudioContext } from '../../audio/audioContext';
import { playTunerReferenceTone } from '../../audio/bassSynth';
import {
  isTauriRuntime,
  loadNativeAudioPrefs,
  subscribeNativeAudioPrefs,
} from '../../audio/nativeRhythmBridge';
import { NOTES } from '../../domain/music';
import { formatTuningShortName, getTuningStringsLowToHigh } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { Button, Card } from '../ui/Primitives';
import styles from './ChromaticTuner.module.css';

const IN_TUNE_CENTS = 5;
const HOLD_MS = 1100;
const IDLE_SMOOTHED = { midi: null as number | null, cents: 0, hz: 0, live: false };

interface LivePitchSample {
  readonly midiNote: number;
  readonly cents: number;
  readonly frequency: number;
}

/** Precision Chromatic Tuner synced to the user's global 6-, 7-, or 8-string guitar tuning. */
export function ChromaticTuner() {
  const { t } = useI18n();
  const { data } = usePractice();
  const mode = useWorkspaceMode();
  const tuning = data.guitarTuning;
  const targetStrings = getTuningStringsLowToHigh(tuning);
  const tuningName = formatTuningShortName(tuning, data.savedTunings);
  const [isEnabled, setIsEnabled] = useState(false);
  const pitch = useLivePitch(isEnabled);
  const [idleMonitorEnabled, setIdleMonitorEnabled] = useState<boolean>(() =>
    isTauriRuntime() ? loadNativeAudioPrefs().monitorEnabled : false,
  );
  const [rawSmoothed, setSmoothed] = useState(IDLE_SMOOTHED);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const latestPitchRef = useRef<LivePitchSample | null>(null);
  const wakeSmoothingLoopRef = useRef<(() => void) | null>(null);
  const prevTunerSpeechRef = useRef({
    connected: false,
    note: null as string | null,
    inTune: false,
    lastSpokenAt: 0,
  });
  const isConnected = pitch.isListening;
  const smoothed = isConnected ? rawSmoothed : IDLE_SMOOTHED;
  const showMonitorToggle = isTauriRuntime() || (isConnected && pitch.canMonitor);
  const monitorEnabled = isConnected ? pitch.monitorEnabled : idleMonitorEnabled;
  const showInputControls =
    pitch.devices.length > 1 || (isConnected && pitch.channelOptions.length > 0);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    return subscribeNativeAudioPrefs((prefs) => {
      setIdleMonitorEnabled(prefs.monitorEnabled);
    });
  }, []);

  useEffect(() => {
    const nextSample =
      pitch.isListening && pitch.midiNote !== null
        ? { midiNote: pitch.midiNote, cents: pitch.cents, frequency: pitch.frequency }
        : null;
    latestPitchRef.current = nextSample;
    if (nextSample) {
      wakeSmoothingLoopRef.current?.();
    }
  }, [pitch.isListening, pitch.midiNote, pitch.cents, pitch.frequency]);

  useEffect(() => {
    if (!isConnected) return;

    let rafId = 0;
    let avgCents = 0;
    let held: LivePitchSample | null = latestPitchRef.current;
    let heldAt = 0;

    const scheduleNext = () => {
      if (rafId !== 0) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const tick = () => {
      rafId = 0;
      if (typeof document !== 'undefined' && document.hidden) return;
      const livePitch = latestPitchRef.current;
      const now = performance.now();
      if (livePitch) {
        held = livePitch;
        heldAt = now;
      } else if (held && now - heldAt > HOLD_MS) {
        held = null;
      }

      if (!livePitch && !held && Math.abs(avgCents) < 0.05) {
        avgCents = 0;
        setSmoothed((prev) =>
          prev.midi === null && prev.cents === 0 && !prev.live && prev.hz === 0
            ? prev
            : { midi: null, cents: 0, hz: 0, live: false },
        );
        // Park RAF loop at settled idle; wakes on pitch arrival or visibilitychange.
        return;
      }

      const target = livePitch ? livePitch.cents : held ? avgCents : 0;
      avgCents = avgCents * 0.8 + target * 0.2;
      const rounded = Math.round(avgCents * 10) / 10;

      setSmoothed((prev) => {
        const nextMidi = held ? held.midiNote : null;
        const nextLive = Boolean(livePitch);
        const nextHz = held ? Math.round(held.frequency * 10) / 10 : 0;
        if (prev.midi === nextMidi && prev.cents === rounded && prev.live === nextLive && prev.hz === nextHz) {
          return prev;
        }
        return { midi: nextMidi, cents: rounded, hz: nextHz, live: nextLive };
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
      } else if (latestPitchRef.current || held || Math.abs(avgCents) >= 0.05) {
        scheduleNext();
      }
    };
    if (hasDoc) {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    if (latestPitchRef.current || held) {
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
    ? `${NOTES[smoothed.midi! % 12]}${Math.floor(smoothed.midi! / 12) - 1}`
    : null;
  const tone = !hasNote ? 'idle' : inTune ? 'good' : Math.abs(smoothed.cents) <= 15 ? 'close' : 'off';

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

  const closestIndex = hasNote
    ? targetStrings.reduce(
        (best, str, idx) => {
          const diff = Math.abs((smoothed.midi ?? 0) - str.midi);
          return diff < best.diff && diff <= 3 ? { idx, diff } : best;
        },
        { idx: -1, diff: Infinity },
      ).idx
    : -1;

  const gaugePercent = 50 + Math.max(-50, Math.min(50, smoothed.cents));
  const openLabelsSummary = targetStrings.map((s) => s.label).join(' · ');

  return (
    <Card className={styles.tunerCard}>
      <div className={styles.topRow}>
        <div className={styles.headerMeta}>
          <h2 className={styles.title}>{t('tuner.title')}</h2>
          <p className={styles.subtitle}>
            {tuningName} ({openLabelsSummary}) · A4 = 440 Hz
          </p>
        </div>

        <div className={styles.connControls}>
          {showMonitorToggle && (
            <ExerciseMonitorControl
              className={styles.monitorControl}
              enabled={monitorEnabled}
              showGainSlider={false}
              onToggle={(nextEnabled) => {
                setIdleMonitorEnabled(nextEnabled);
                pitch.setMonitorEnabled(nextEnabled);
              }}
            />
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
        </div>
      </div>

      {pitch.error && (
        <div className={styles.errorBanner} role="alert">
          {pitch.error}
        </div>
      )}

      <div className={styles.tunerBody}>
        <div className={styles.readoutBox} data-tone={tone}>
          <div className={`${styles.noteRow} mono-tabular ${smoothed.live ? '' : styles.noteHeld}`}>
            <span className={styles.noteName}>{hasNote ? NOTES[smoothed.midi! % 12] : '—'}</span>
            {hasNote && <span className={styles.octave}>{Math.floor(smoothed.midi! / 12) - 1}</span>}
          </div>

          <div className={styles.meterTrack} aria-hidden="true">
            <div className={styles.centerTick} />
            <div className={styles.inTuneZone} />
            <div className={styles.needle} style={{ insetInlineStart: `${gaugePercent}%` }} />
          </div>

          <div className={styles.statusRow}>
            <span className={styles.statusLabel}>{statusText}</span>
            <span className={`${styles.centsDetail} mono-tabular`}>
              {hasNote
                ? `${smoothed.cents > 0 ? '+' : ''}${Math.round(smoothed.cents)}¢ · ${smoothed.hz.toFixed(1)} Hz`
                : '\u00A0'}
            </span>
          </div>
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {liveAnnouncement}
          </div>
        </div>

        <div
          className={styles.stringsGrid}
          style={{ '--string-count': targetStrings.length } as CSSProperties}
        >
          {targetStrings.map((str, idx) => {
            const freqHz = 440 * Math.pow(2, (str.midi - 69) / 12);
            return (
              <button
                key={`${str.stringIndex}-${str.label}`}
                type="button"
                className={`${styles.stringPill} ${closestIndex === idx ? styles.stringActive : ''}`}
                title={t('tuner.playReferenceTitle', { note: str.note, hz: Math.round(freqHz) })}
                onClick={() => {
                  const ctx = getSharedAudioContext();
                  if (ctx.state === 'suspended') void ctx.resume();
                  playTunerReferenceTone(ctx, freqHz, 1.3);
                }}
              >
                <span className={`${styles.stringNote} mono-tabular`}>{str.note}</span>
                <span className={styles.stringMeta}>{str.name}</span>
              </button>
            );
          })}
        </div>

      </div>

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
    </Card>
  );
}

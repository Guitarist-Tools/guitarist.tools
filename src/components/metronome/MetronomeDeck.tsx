import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MetronomeSound, Subdivision } from '../../domain/types';
import { MetronomeEngine, type MetronomeTickInfo } from '../../audio/metronome';
import {
  METRONOME_BPM_RANGE,
  studioNotesPerBeat,
  studioPulses,
  studioTempoNote,
  type StudioMetronomePattern,
} from '../../domain/studioMetronome';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { blocksAppShortcut } from '../../utils/keyboardShortcuts';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { Button } from '../ui/Primitives';
import { StudioPulseEditor } from './StudioPulseEditor';
import styles from './MetronomeDeck.module.css';

const SUBDIVISIONS: readonly { value: Subdivision; labelKey: TranslationKey; short: string }[] = [
  { value: 1, labelKey: 'metronome.quarter', short: '1/4' },
  { value: 2, labelKey: 'metronome.eighth', short: '1/8' },
  { value: 3, labelKey: 'metronome.triplet', short: '1/8T' },
  { value: 4, labelKey: 'metronome.sixteenth', short: '1/16' },
];

const SOUNDS: readonly { value: MetronomeSound; labelKey: TranslationKey }[] = [
  { value: 'woodblock', labelKey: 'metronome.wood' },
  { value: 'synth', labelKey: 'metronome.click' },
  { value: 'cowbell', labelKey: 'metronome.bell' },
];

const TEMPO_MARKS = {
  quarter: { symbol: '♩', label: 'metronome.quarter' },
  eighth: { symbol: '♪', label: 'metronome.eighth' },
  'dotted-quarter': { symbol: '♩.', label: 'metronome.dottedQuarter' },
} as const;

const { min: minBpm, max: maxBpm } = METRONOME_BPM_RANGE;

interface DeckProps {
  title?: string;
  bpm: number;
  subdivision: Subdivision;
  beatsPerBar?: number;
  soundType: MetronomeSound;
  onBpmChange: (bpm: number) => void;
  onSubdivisionChange: (sub: Subdivision) => void;
  onSoundChange: (sound: MetronomeSound) => void;
  onBeatsPerBarChange?: (beats: number) => void;
  onLogBpm?: (bpm: number, sub: Subdivision) => void;
  personalBestBpm?: number | null;
  graduationBpm?: number;
  enableSpaceShortcut?: boolean;
}

export type MetronomeDeckProps = DeckProps & (
  | { studioPattern: StudioMetronomePattern; onStudioPatternChange: (pattern: StudioMetronomePattern) => void }
  | { studioPattern?: undefined; onStudioPatternChange?: undefined }
);

/** Precision studio metronome deck for both Workout Runner and standalone Tools view. */
export function MetronomeDeck({
  title,
  bpm,
  subdivision,
  beatsPerBar = 4,
  soundType,
  onBpmChange,
  onSubdivisionChange,
  onSoundChange,
  onBeatsPerBarChange,
  onLogBpm,
  personalBestBpm,
  graduationBpm,
  enableSpaceShortcut = true,
  studioPattern,
  onStudioPatternChange,
}: MetronomeDeckProps) {
  useScreenShortcuts('metronome', enableSpaceShortcut);
  const engineRef = useRef<MetronomeEngine | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [lastTick, setLastTick] = useState<MetronomeTickInfo | null>(null);
  const [beatsOverride, setBeatsOverride] = useState<number | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const beats = beatsOverride ?? beatsPerBar;

  useEffect(() => {
    const engine = new MetronomeEngine({ tempo: bpm, beatsPerBar: beats, subdivision, soundType });
    engine.onTick = setLastTick;
    engine.onStop = () => {
      setIsPlaying(false);
      setLastTick(null);
    };
    engineRef.current = engine;
    return () => {
      engine.onStop = null;
      engine.stop();
      engineRef.current = null;
    };
    // Only create/destroy engine on mount/unmount; live parameters sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setStudioPattern(studioPattern);
  }, [studioPattern]);

  const isStudio = studioPattern !== undefined;
  useEffect(() => {
    engineRef.current?.setTempo(bpm);
  }, [bpm]);

  useEffect(() => {
    engineRef.current?.setSubdivision(subdivision);
  }, [subdivision]);

  useEffect(() => {
    engineRef.current?.setSoundType(soundType);
  }, [soundType]);

  useEffect(() => {
    engineRef.current?.setBeatsPerBar(beats);
  }, [beats]);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.isPlaying) {
      engine.stop();
    } else {
      engine.start();
      setIsPlaying(true);
    }
  }, []);

  useEffect(() => {
    if (!enableSpaceShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (blocksAppShortcut(e)) return;
      if (e.target instanceof Element && e.target.closest('button, a[href], [role="button"], [role="radio"]')) return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableSpaceShortcut, togglePlay]);

  const nudgeBpm = (delta: number) => {
    onBpmChange(Math.max(minBpm, Math.min(maxBpm, bpm + delta)));
  };
  const tenPercentSlower = bpm * 9 / 10;
  const tenPercentFaster = bpm * 11 / 10;

  const handleTap = () => {
    const now = performance.now();
    // Allow some timing variation when tapping at either end of the tempo range.
    const maxTapGapMs = (60_000 / minBpm) * 1.2;
    const taps = tapTimesRef.current.filter((t) => now - t < maxTapGapMs);
    taps.push(now);
    tapTimesRef.current = taps.slice(-5);
    if (taps.length >= 2) {
      let total = 0;
      for (let i = 1; i < taps.length; i++) {
        total += taps[i]! - taps[i - 1]!;
      }
      const avgMs = total / (taps.length - 1);
      if (avgMs > (60_000 / maxBpm) * 0.9) {
        onBpmChange(Math.max(minBpm, Math.min(maxBpm, Math.round(60_000 / avgMs))));
      }
    }
  };

  const handleLogClick = () => {
    onLogBpm?.(bpm, subdivision);
    setJustLogged(true);
    window.setTimeout(() => setJustLogged(false), 1600);
  };

  const { t, locale } = useI18n();
  const bpmLabel = useMemo(() => bpm.toLocaleString(locale), [bpm, locale]);
  const barIndex = lastTick?.barIndex ?? 0;
  const pulses = useMemo(
    () => studioPattern ? studioPulses(studioPattern, barIndex) : [],
    [studioPattern, barIndex],
  );
  const tempoNote = studioPattern ? studioTempoNote(studioPattern.meter) : 'quarter';
  const notesPerBeat = useMemo(
    () => studioPattern ? studioNotesPerBeat(studioPattern) : subdivision,
    [studioPattern, subdivision],
  );
  const notesPerSec = (bpm * notesPerBeat / 60).toFixed(1);

  return (
    <div className={studioPattern ? `${styles.deck} ${styles.studioDeck}` : styles.deck}>
      {title && <h2 className={styles.title}>{title}</h2>}
      <div className={styles.headerRow}>
        {studioPattern ? (
          <StudioPulseEditor
            pattern={studioPattern}
            pulses={pulses}
            activeTick={lastTick?.studioTick}
            onChange={onStudioPatternChange}
          />
        ) : (
          <div className={styles.ledStrip} aria-hidden="true">
            {Array.from({ length: beats }, (_, idx) => {
              const isLit = isPlaying && lastTick?.beatIndex === idx;
              const toneClass = isLit ? (idx === 0 ? styles.ledAccent : styles.ledBeat) : '';
              return <span key={idx} className={`${styles.led} ${toneClass}`} />;
            })}
            {subdivision > 1 && (
              <span className={`${styles.subDot} ${isPlaying && lastTick?.isSubdivision ? styles.ledSub : ''}`} />
            )}
          </div>
        )}

        <div className={styles.metaReadout}>
          <span className="mono-tabular">{t('metronome.notesPerSec', { rate: notesPerSec })}</span>
          {personalBestBpm != null && <span className={styles.pbChip}>PB {personalBestBpm}</span>}
          {graduationBpm != null && (
            <span className={styles.goalChip}>
              {t('common.target')} {graduationBpm}
            </span>
          )}
        </div>
      </div>

      <div className={studioPattern ? styles.studioBpmRow : styles.bpmRow}>
        <div className={styles.nudgeGroup}>
          {isStudio && (
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={`−10% · ${t('metronome.decreaseTempoPercent')}`}
              disabled={tenPercentSlower < minBpm}
              onClick={() => onBpmChange(Math.round(tenPercentSlower))}
            >
              −10%
            </button>
          )}
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(-5)} aria-label="Decrease tempo by 5 BPM">
            −5
          </button>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(-1)} aria-label="Decrease tempo by 1 BPM">
            −1
          </button>
        </div>

        <div className={studioPattern ? styles.tempoMultipliers : undefined}>
          {studioPattern && (
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={`÷2 · ${t('metronome.halveTempo')}`}
              disabled={bpm / 2 < minBpm}
              onClick={() => onBpmChange(Math.round(bpm / 2))}
            >
              ÷2
            </button>
          )}
          <div className={styles.bpmDisplay}>
            <span className={`${styles.bpmNumber} mono-tabular`}>{bpmLabel}</span>
            <span className={styles.bpmUnit} data-tempo-note={studioPattern ? tempoNote : undefined}>
              {studioPattern && (
                <>
                  <span aria-hidden="true">{TEMPO_MARKS[tempoNote].symbol} </span>
                  <span className="sr-only">{t(TEMPO_MARKS[tempoNote].label)} </span>
                </>
              )}
              BPM
            </span>
          </div>
          {studioPattern && (
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={`×2 · ${t('metronome.doubleTempo')}`}
              disabled={bpm * 2 > maxBpm}
              onClick={() => onBpmChange(bpm * 2)}
            >
              ×2
            </button>
          )}
        </div>

        <div className={styles.nudgeGroup}>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(1)} aria-label="Increase tempo by 1 BPM">
            +1
          </button>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(5)} aria-label="Increase tempo by 5 BPM">
            +5
          </button>
          {isStudio && (
            <button
              type="button"
              className={styles.nudgeBtn}
              aria-label={`+10% · ${t('metronome.increaseTempoPercent')}`}
              disabled={tenPercentFaster > maxBpm}
              onClick={() => onBpmChange(Math.round(tenPercentFaster))}
            >
              +10%
            </button>
          )}
        </div>
      </div>

      <input
        type="range"
        min={minBpm}
        max={maxBpm}
        step={1}
        value={bpm}
        onChange={(e) => onBpmChange(Math.round(Number(e.target.value)))}
        className={styles.slider}
        aria-label="Tempo slider in BPM"
      />

      <div className={styles.actionsRow}>
        <Button
          variant="primary"
          size="md"
          icon={isPlaying ? 'stop' : 'play_arrow'}
          className={styles.playBtn}
          onClick={togglePlay}
        >
          {isPlaying ? t('common.stop') : t('common.start')}
        </Button>

        <Button variant="secondary" size="md" icon="touch_app" onClick={handleTap}>
          {t('metronome.tap')}
        </Button>

        {onLogBpm && (
          <Button
            variant={justLogged ? 'primary' : 'secondary'}
            size="md"
            icon={justLogged ? 'check' : 'bookmark_add'}
            onClick={handleLogClick}
          >
            {justLogged ? t('metronome.logged') : t('metronome.logBpm', { bpm })}
          </Button>
        )}
      </div>

      <div className={styles.configRow}>
        {!studioPattern && (
          <div className={styles.chipGroup} role="radiogroup" aria-label={t('tools.metronome')}>
            {SUBDIVISIONS.map((sub) => (
              <button
                key={sub.value}
                type="button"
                role="radio"
                aria-checked={subdivision === sub.value}
                className={`${styles.chip} ${subdivision === sub.value ? styles.chipActive : ''}`}
                onClick={() => onSubdivisionChange(sub.value)}
                title={t(sub.labelKey)}
              >
                {sub.short}
              </button>
            ))}
          </div>
        )}

        <div className={styles.rightConfig}>
          {!studioPattern && (
            <label className={styles.meterSelect}>
              <span className="sr-only">{t('tools.metronome')}</span>
              <select
                value={beats}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setBeatsOverride(next);
                  onBeatsPerBarChange?.(next);
                  engineRef.current?.setBeatsPerBar(next);
                }}
              >
                {[2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    {n}/4
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className={styles.chipGroup} role="radiogroup" aria-label={t('tools.metronome')}>
            {SOUNDS.map((snd) => (
              <button
                key={snd.value}
                type="button"
                role="radio"
                aria-checked={soundType === snd.value}
                className={`${styles.chip} ${soundType === snd.value ? styles.chipActive : ''}`}
                onClick={() => onSoundChange(snd.value)}
              >
                {t(snd.labelKey)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

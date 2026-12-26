import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MetronomeSound, Subdivision } from '../../domain/types';
import { MetronomeEngine, type MetronomeTickInfo } from '../../audio/metronome';
import {
  METRONOME_BPM_RANGE,
  STUDIO_NOTE_TICKS,
  normalizeStudioPattern,
  subdivisionForStudioNote,
  studioNotesPerBeat,
  studioPulses,
  studioTempoNote,
  type StudioMetronomePattern,
} from '../../domain/studioMetronome';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { Button, Card } from '../ui/Primitives';
import { MetronomeSoundPicker } from './MetronomeControls';
import { MetronomeTempoControls } from './MetronomeTempoControls';
import { StudioPulseEditor } from './StudioPulseEditor';
import styles from './MetronomeDeck.module.css';

const SUBDIVISIONS: readonly { value: Subdivision; labelKey: TranslationKey; short: string }[] = [
  { value: 1, labelKey: 'metronome.quarter', short: '1/4' },
  { value: 2, labelKey: 'metronome.eighth', short: '1/8' },
  { value: 3, labelKey: 'metronome.triplet', short: '1/8T' },
  { value: 4, labelKey: 'metronome.sixteenth', short: '1/16' },
];

const { min: minBpm, max: maxBpm } = METRONOME_BPM_RANGE;

function handleRadioGroupKeyDown<T>(
  e: ReactKeyboardEvent<HTMLButtonElement>,
  idx: number,
  items: readonly T[],
  refs: ReadonlyArray<HTMLButtonElement | null>,
  onSelect: (item: T) => void,
): void {
  let nextIdx: number | null = null;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    nextIdx = (idx + 1) % items.length;
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    nextIdx = (idx - 1 + items.length) % items.length;
  } else if (e.key === 'Home') {
    nextIdx = 0;
  } else if (e.key === 'End') {
    nextIdx = items.length - 1;
  }
  if (nextIdx === null) return;
  const target = items[nextIdx];
  if (target === undefined) return;
  e.preventDefault();
  onSelect(target);
  refs[nextIdx]?.focus();
}

export type MetronomeTransportSetter = (playing: boolean) => void;
export type RegisterMetronomeTransport = (setter: MetronomeTransportSetter | null) => void;

interface DeckProps {
  title?: string;
  bpm: number;
  subdivision: Subdivision;
  beatsPerBar?: number;
  soundType: MetronomeSound;
  accentSound?: MetronomeSound;
  onBpmChange: (bpm: number) => void;
  onSubdivisionChange: (sub: Subdivision) => void;
  onSoundChange: (sound: MetronomeSound, accentSound?: MetronomeSound) => void;
  onBeatsPerBarChange?: (beats: number) => void;
  onLogBpm?: (bpm: number, sub: Subdivision) => void;
  logBpmDisabled?: boolean;
  logBpmDisabledReason?: string;
  personalBestBpm?: number | null;
  graduationBpm?: number;
  enableSpaceShortcut?: boolean;
  onBeforeStart?: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onRegisterTransport?: RegisterMetronomeTransport;
}

export type MetronomeDeckProps = DeckProps & (
  | { studioPattern?: StudioMetronomePattern; patternExpanded?: boolean; onStudioPatternChange: (pattern: StudioMetronomePattern) => void }
  | { studioPattern?: undefined; patternExpanded?: undefined; onStudioPatternChange?: undefined }
);

/** Keep the existing warm-up deck and tempo log. Pulse edits are temporary. */
export function CagedMetronomeDeck(props: DeckProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [pattern, setPattern] = useState<StudioMetronomePattern>();
  const [sound, setSound] = useState<Pick<DeckProps, 'soundType' | 'accentSound'>>();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const subdivision = pattern ? subdivisionForStudioNote(pattern.note) : props.subdivision;
  return <div className={styles.disclosureStack}>
    <div className={styles.disclosureActions}>
      <Button ref={toggleRef} size="sm" variant={expanded ? 'secondary' : 'ghost'} aria-expanded={expanded}
        onClick={event => {
          releasePointerFocus(event);
          setExpanded(!expanded);
        }}>
        {t('metronome.pulsePattern')}
        <span className="material-symbols-outlined" aria-hidden="true">{expanded ? 'expand_less' : 'expand_more'}</span>
      </Button>
      {expanded && (pattern || sound) && (
        <Button size="sm" icon="restart_alt" variant="ghost" aria-label={t('common.reset') + ' · ' + t('tools.metronome')}
          onClick={() => {
            setPattern(undefined);
            setSound(undefined);
            toggleRef.current?.focus({ preventScroll: true });
          }}>{t('common.reset')}</Button>
      )}
    </div>
    <MetronomeDeck {...props}
      patternExpanded={expanded} studioPattern={pattern} onStudioPatternChange={setPattern}
      {...sound}
      onSoundChange={expanded || pattern || sound
        ? (soundType, accentSound) => setSound({ soundType, accentSound }) : props.onSoundChange}
      subdivision={subdivision ?? props.subdivision}
      logBpmDisabled={!subdivision || props.logBpmDisabled}
      logBpmDisabledReason={subdivision ? props.logBpmDisabledReason
        : `${t('metronome.quarter')}, ${t('metronome.eighth')}, ${t('metronome.triplet')}, ${t('metronome.sixteenth')}`}
    />
  </div>;
}

const MetronomeConfigRow = memo(function MetronomeConfigRow({
  isStudio,
  subdivision,
  beats,
  soundType,
  accentSound,
  onSubdivisionChange,
  onSoundChange,
  onBeatsChange,
}: {
  readonly isStudio: boolean;
  readonly subdivision: Subdivision;
  readonly beats: number;
  readonly soundType: MetronomeSound;
  readonly accentSound?: MetronomeSound;
  readonly onSubdivisionChange: (sub: Subdivision) => void;
  readonly onSoundChange: DeckProps['onSoundChange'];
  readonly onBeatsChange: (beats: number) => void;
}) {
  const { t } = useI18n();
  const subdivisionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div className={styles.configRow}>
      {!isStudio && (
        <div className={styles.chipGroup} role="radiogroup" aria-label={t('builder.subdivision')}>
          {SUBDIVISIONS.map((sub, idx) => {
            const isSelected = subdivision === sub.value;
            return (
              <button
                key={sub.value}
                ref={(el) => {
                  subdivisionRefs.current[idx] = el;
                }}
                type="button"
                role="radio"
                aria-checked={isSelected}
                tabIndex={isSelected ? 0 : -1}
                className={`${styles.chip} ${isSelected ? styles.chipActive : ''}`}
                onClick={() => onSubdivisionChange(sub.value)}
                onKeyDown={(e) =>
                  handleRadioGroupKeyDown(e, idx, SUBDIVISIONS, subdivisionRefs.current, (next) =>
                    onSubdivisionChange(next.value),
                  )
                }
                title={t(sub.labelKey)}
              >
                {sub.short}
              </button>
            );
          })}
        </div>
      )}

      <div className={styles.rightConfig}>
        {!isStudio && (
          <label className={styles.meterSelect}>
            <span className="sr-only">{t('metronome.meter')}</span>
            <select
              value={beats}
              onChange={(e) => onBeatsChange(Number(e.target.value))}
            >
              {[2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n}/4
                </option>
              ))}
            </select>
          </label>
        )}

        <MetronomeSoundPicker value={soundType} accentSound={accentSound} onChange={onSoundChange} />
      </div>
    </div>
  );
});

/** Precision studio metronome deck for both Workout Runner and standalone Tools view. */
export function MetronomeDeck({
  title,
  bpm,
  subdivision,
  beatsPerBar = 4,
  soundType,
  accentSound,
  onBpmChange,
  onSubdivisionChange,
  onSoundChange,
  onBeatsPerBarChange,
  onLogBpm,
  logBpmDisabled,
  logBpmDisabledReason,
  personalBestBpm,
  graduationBpm,
  enableSpaceShortcut = true,
  onBeforeStart,
  onPlayingChange,
  onRegisterTransport,
  studioPattern,
  patternExpanded = true,
  onStudioPatternChange,
}: MetronomeDeckProps) {
  const engineRef = useRef<MetronomeEngine | null>(null);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const suppressNextStopNotifyRef = useRef(false);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);
  const tapTimesRef = useRef<number[]>([]);
  const justLoggedTimerRef = useRef<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [lastTick, setLastTick] = useState<MetronomeTickInfo | null>(null);
  const [beatsOverride, setBeatsOverride] = useState<number | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const beats = beatsOverride ?? beatsPerBar;

  useEffect(() => {
    const engine = new MetronomeEngine({ tempo: bpm, beatsPerBar: beats, subdivision, soundType, accentSound });
    engine.onTick = (info) => {
      setLastTick((prev) =>
        prev &&
        prev.barIndex === info.barIndex &&
        prev.beatIndex === info.beatIndex &&
        prev.isSubdivision === info.isSubdivision &&
        prev.studioTick === info.studioTick
          ? prev
          : info,
      );
    };
    engine.onStop = () => {
      setIsPlaying(false);
      setLastTick(null);
      if (suppressNextStopNotifyRef.current) {
        suppressNextStopNotifyRef.current = false;
        return;
      }
      onPlayingChangeRef.current?.(false);
    };
    engineRef.current = engine;
    return () => {
      const wasPlaying = engine.isPlaying;
      engine.onStop = null;
      engine.stop();
      if (wasPlaying) {
        onPlayingChangeRef.current?.(false);
      }
      engineRef.current = null;
    };
    // Only create/destroy engine on mount/unmount; live parameters sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setStudioPattern(studioPattern);
  }, [studioPattern]);

  // Preview the current warm-up settings without changing the clock until the first edit.
  const editorPattern = useMemo(() => patternExpanded && onStudioPatternChange
    ? studioPattern ?? normalizeStudioPattern(undefined, beats, subdivision)
    : undefined, [beats, onStudioPatternChange, patternExpanded, studioPattern, subdivision]);
  const isStudio = Boolean(studioPattern || editorPattern);
  useEffect(() => {
    engineRef.current?.setTempo(bpm);
  }, [bpm]);

  useEffect(() => {
    engineRef.current?.setSubdivision(subdivision);
  }, [subdivision]);

  useEffect(() => {
    engineRef.current?.setSoundType(soundType, accentSound);
  }, [soundType, accentSound]);

  useEffect(() => {
    engineRef.current?.setBeatsPerBar(beats);
  }, [beats]);

  const setPlayingState = useCallback(
    (next: boolean, notifyParent: boolean) => {
      const engine = engineRef.current;
      if (!engine) return;
      if (next) {
        if (engine.isPlaying) return;
        onBeforeStart?.();
        engine.start();
        if (!engine.isPlaying) return;
        setIsPlaying(true);
        if (notifyParent) {
          onPlayingChangeRef.current?.(true);
        }
      } else {
        if (!engine.isPlaying) return;
        suppressNextStopNotifyRef.current = !notifyParent;
        engine.stop();
      }
    },
    [onBeforeStart],
  );

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setPlayingState(!engine.isPlaying, true);
  }, [setPlayingState]);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => setPlayingState(next, false));
    return () => onRegisterTransport(null);
  }, [onRegisterTransport, setPlayingState]);

  useScreenShortcuts('metronome', togglePlay, enableSpaceShortcut);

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

  useEffect(() => {
    return () => {
      if (justLoggedTimerRef.current !== null) {
        window.clearTimeout(justLoggedTimerRef.current);
        justLoggedTimerRef.current = null;
      }
    };
  }, []);

  const handleLogClick = () => {
    onLogBpm?.(bpm, subdivision);
    setJustLogged(true);
    if (justLoggedTimerRef.current !== null) {
      window.clearTimeout(justLoggedTimerRef.current);
    }
    justLoggedTimerRef.current = window.setTimeout(() => {
      justLoggedTimerRef.current = null;
      setJustLogged(false);
    }, 1600);
  };

  const handleBeatsChange = useCallback(
    (next: number) => {
      setBeatsOverride(next);
      onBeatsPerBarChange?.(next);
      engineRef.current?.setBeatsPerBar(next);
    },
    [onBeatsPerBarChange],
  );

  const { t } = useI18n();
  const barIndex = lastTick?.barIndex ?? 0;
  const pulses = useMemo(
    () => editorPattern ? studioPulses(editorPattern, barIndex) : [],
    [editorPattern, barIndex],
  );
  const tempoNote = studioPattern ? studioTempoNote(studioPattern.meter) : 'quarter';
  const notesPerBeat = useMemo(
    () => studioPattern ? studioNotesPerBeat(studioPattern) : subdivision,
    [studioPattern, subdivision],
  );
  const notesPerSec = (bpm * notesPerBeat / 60).toFixed(1);

  const metaReadout = useMemo(
    () => (
      <div className={styles.metaReadout}>
        <span className="mono-tabular">{t('metronome.notesPerSec', { rate: notesPerSec })}</span>
        {personalBestBpm != null && (
          <span className={styles.pbChip}>
            {t('stats.kpi.pb')} {personalBestBpm}
          </span>
        )}
        {graduationBpm != null && (
          <span className={styles.goalChip}>
            {t('common.target')} {graduationBpm}
          </span>
        )}
      </div>
    ),
    [graduationBpm, notesPerSec, personalBestBpm, t],
  );

  return (
    <Card className={`${styles.deck} ${styles.studioDeck}`}>
      {title && <h2 className={styles.title}>{title}</h2>}
      <MetronomeTempoControls
        bpm={bpm}
        tempoNote={isStudio ? tempoNote : undefined}
        onBpmChange={onBpmChange}
      />

      <input
        type="range"
        min={minBpm}
        max={maxBpm}
        step={1}
        value={bpm}
        onChange={(e) => onBpmChange(Math.round(Number(e.target.value)))}
        className={styles.slider}
        aria-label={t('metronome.tempoSliderAria')}
      />

      {editorPattern && onStudioPatternChange ? (
        <StudioPulseEditor
          pattern={editorPattern}
          pulses={pulses}
          activeTick={!studioPattern && lastTick ? lastTick.beatIndex * STUDIO_NOTE_TICKS.quarter : lastTick?.studioTick}
          meta={metaReadout}
          onChange={onStudioPatternChange}
        />
      ) : studioPattern ? metaReadout : (
        <div className={styles.headerRow}>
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
          {metaReadout}
        </div>
      )}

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
            className="mono-tabular"
            style={{ minInlineSize: '7.4rem' }}
            disabled={logBpmDisabled}
            title={logBpmDisabled ? logBpmDisabledReason : undefined}
            onClick={handleLogClick}
          >
            {justLogged ? t('metronome.logged') : t('metronome.logBpm', { bpm })}
          </Button>
        )}
      </div>

      <MetronomeConfigRow
        isStudio={isStudio}
        subdivision={subdivision}
        beats={beats}
        soundType={soundType}
        accentSound={accentSound}
        onSubdivisionChange={onSubdivisionChange}
        onSoundChange={onSoundChange}
        onBeatsChange={handleBeatsChange}
      />
    </Card>
  );
}

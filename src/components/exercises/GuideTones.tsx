import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { fourBeatPattern } from '../../audio/trainerPulse';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSharedAudioContext } from '../../audio/audioContext';
import { audioOutputTime } from '../../audio/playbackClock';
import { scheduleGuideChord } from '../../audio/guideToneBacking';
import { MetronomeEngine, type MetronomeTickInfo } from '../../audio/metronome';
import { transposeChordSpec } from '../../domain/chordTranspose';
import { DEFAULT_GUIDE_TONES, guideInterval, type GuideTonesSettings } from '../../domain/guideTones';
import {
  GUIDE_CLOSE_MS,
  GuideToneSession,
  guideLine,
  guideNoteGetter,
  guideSequence,
  guideTarget,
} from '../../domain/guideTonesPractice';
import type { PracticeActivityMetrics } from '../../domain/practiceActivity';
import { METRONOME_BPM_RANGE, STUDIO_TICKS_PER_QUARTER } from '../../domain/studioMetronome';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LivePitchReadoutLeaf } from './LivePitchReadout';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Fretboard } from '../fretboard/Fretboard';
import { BpmInput } from '../tabs/BpmInput';
import { Button, Card } from '../ui/Primitives';
import styles from './GuideTones.module.css';

interface GuideTonesFieldsProps {
  value: GuideTonesSettings;
  onChange: (value: GuideTonesSettings) => void;
  activeIndex?: number;
  result?: boolean | null;
}

export const GuideTonesFields = memo(function GuideTonesFields({
  value, onChange, activeIndex, result,
}: GuideTonesFieldsProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const style = data.exercisePrefs.chords.accidentalStyle;
  const sequences = data.chordSequences;
  const current = value.sequenceId;
  const list = useRef<HTMLOListElement>(null);
  const presets = ([3, 7] as const).map((degree) => {
    const chords = guideLine(value.chords, degree);
    const label = chords.map((chord) => guideTarget(chord, value.transpose, style).note).join(' → ');
    return { chords, label };
  });

  useEffect(() => {
    const row = list.current;
    const cell = row?.children[Math.max(activeIndex ?? 0, 0)] as HTMLElement | undefined;
    if (!row || !cell || row.clientWidth === row.scrollWidth) return;
    // Scroll only the changes. Keep the drill and an open picker in place.
    row.scrollLeft = cell.offsetLeft - (row.clientWidth - cell.offsetWidth) / 2;
  }, [activeIndex, value.chords]);

  return (
    <div className={styles.fields}>
      <div className={styles.fieldGrid}>
        <label className={styles.field}>
          <span>{t('chords.sequence')}</span>
          <select
            value={current ?? ''}
            onChange={(event) => {
              const sequence = sequences.find(({ id }) => id === event.target.value);
              onChange(sequence ? guideSequence(sequence) : DEFAULT_GUIDE_TONES);
            }}
          >
            <option value="">ii–V–I</option>
            {current && !sequences.some(({ id }) => id === current) && (
              <option value={current}>{value.name}</option>
            )}
            {sequences.map((sequence) => (
              <option
                key={sequence.id}
                value={sequence.id}
                disabled={!sequence.chords.some(({ spec }) => guideInterval(spec, 3) || guideInterval(spec, 7))}
              >
                {sequence.name || t('chords.untitled')}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('chords.transpose.title')}</span>
          <select
            value={value.transpose}
            onChange={(e) => onChange({ ...value, transpose: Number(e.target.value) })}
          >
            {Array.from({ length: 23 }, (_, index) => index - 11).map((n) => (
              <option key={n} value={n}>{n > 0 ? '+' : ''}{n}</option>
            ))}
          </select>
        </label>
      </div>
      {presets[0]!.label !== presets[1]!.label && (
        <div className={styles.presets}>
          {presets.map(({ chords, label }) => (
            <Button
              key={label}
              aria-pressed={chords.every(({ degree }, i) => degree === value.chords[i]?.degree)}
              onClick={() => onChange({ ...value, chords })}
              size="sm"
            >
              <span className={styles.line}>{label}</span>
            </Button>
          ))}
        </div>
      )}
      <ol className={styles.changes} aria-label={t('chords.sequence')} ref={list}>
        {value.chords.map((chord, i) => {
          const { symbol, note } = guideTarget(chord, value.transpose, style);
          const active = activeIndex === i;
          return (
            <li key={i} aria-current={active ? 'step' : undefined}>
              <div className={styles.chord}>
                <strong>{symbol}</strong>
                {active && result != null && (
                  <span>
                    <span aria-hidden="true">{result ? '✓' : '×'}</span>
                    <span className="sr-only">{t(result ? 'displacement.hit' : 'displacement.missed')}</span>
                  </span>
                )}
              </div>
              {chord.degree ? (
                <select
                  aria-label={`${i + 1} · ${symbol}`}
                  value={chord.degree}
                  onChange={(e) => {
                    const degree = e.target.value === '3' ? 3 : 7;
                    onChange({ ...value, chords: value.chords.map((item, index) =>
                      i === index ? { ...item, degree } : item) });
                  }}
                >
                  {([3, 7] as const).map((degree) => {
                    const option = guideTarget({ ...chord, degree }, value.transpose, style);
                    return option.pc === null ? null : (
                      <option key={degree} value={degree}>{option.degree} · {option.note}</option>
                    );
                  })}
                </select>
              ) : <span title={t('guide.open')}>{note}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
});

interface GuideTonesProps {
  settings: GuideTonesSettings;
  bpm?: number;
  workoutContext?: WorkoutContext;
}

export const GuideTones = memo(function GuideTones({ settings, bpm = 80, workoutContext }: GuideTonesProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { effectiveFretCount, instrument } = useWorkspaceMode();
  const [value, setValue] = useState(settings);
  const [tempo, setTempo] = useState(() => Number.isFinite(bpm)
    ? Math.round(Math.max(METRONOME_BPM_RANGE.min, Math.min(METRONOME_BPM_RANGE.max, bpm))) : 80);
  const [listening, setListening] = useState(false);
  const [backing, setBacking] = useState(false);
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const [pulse, setPulse] = useState<MetronomeTickInfo>();
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(-1);
  const [beat, setBeat] = useState(0);
  const [result, setResult] = useState<boolean | null>(null);
  const [score, setScore] = useState<PracticeActivityMetrics>({});
  const clock = useRef<MetronomeEngine | null>(null);
  const session = useRef(new GuideToneSession());
  const canGrade = useRef(false);
  const backingBus = useRef<GainNode | null>(null);
  const pitch = useLivePitch(listening, {
    subscribeOnly: true,
    onPitchSample: (midi, ms) => session.current.observe(midi, ms),
  });
  const style = data.exercisePrefs.chords.accidentalStyle;
  const targets = useMemo(() => value.chords.map((chord) =>
    guideTarget(chord, value.transpose, style)), [value, style]);
  const target = targets[Math.max(index, 0)]!;
  const getNote = useMemo(() => guideNoteGetter(target), [target]);
  const line = useMemo(() => targets.map((item) => item.note).join(' → '), [targets]);
  const key = useMemo(() => JSON.stringify([value, data.guitarTuning.midiNotes, workoutContext?.workoutId]),
    [value, data.guitarTuning.midiNotes, workoutContext?.workoutId]);

  usePracticeActivityTracker({
    isActive: playing,
    spec: {
      source: 'exercise', category: 'chords', exerciseType: 'guide-tones',
      itemId: `exercise:guide-tones:${value.sequenceId ?? 'ii-v-i'}`,
      title: t('exercises.tab.guideTones'),
      subtitle: value.name,
      route: '/exercises?tab=guide-tones',
      ...workoutContext,
    },
    sessionKey: key,
    getMetrics: () => ({ ...session.current.metrics(), detail: line }),
    onSessionReset: () => {
      session.current = new GuideToneSession();
      setScore({});
      setResult(null);
    },
  });

  useEffect(() => {
    canGrade.current = pitch.isListening;
    if (!pitch.isListening) session.current.pause();
  }, [pitch.isListening]);
  useEffect(() => {
    clock.current?.setTempo(tempo);
    if (playing) session.current.noteTempo(tempo);
  }, [tempo, playing, key]);
  useEffect(() => () => clock.current?.stop(), []);

  const change = useCallback((next: GuideTonesSettings) => {
    clock.current?.stop();
    setIndex(-1);
    setValue(next);
  }, []);

  const start = () => {
    const ctx = getSharedAudioContext();
    const engine = new MetronomeEngine({ tempo, soundType: clickPattern?.sound ?? data.metronomeSound });
    const bus = ctx.createGain();
    bus.gain.value = backing ? 1 : 0;
    bus.connect(ctx.destination);
    backingBus.current = bus;
    let bar = 0;
    let downbeatTime = 0;
    let closeTimer: number | undefined;
    engine.onStep = ({ tick, barIndex, audioTime, barDurationSec }) => {
      if (tick !== 0) return;
      bar = barIndex;
      downbeatTime = audioTime;
      if (bar > 0 && bus.gain.value > 0) {
        const chord = value.chords[(bar - 1) % targets.length]!;
        scheduleGuideChord(ctx, bus, transposeChordSpec(chord.spec, value.transpose), audioTime, barDurationSec);
      }
    };
    engine.setStudioPattern(fourBeatPattern(clickPattern));
    engine.onTick = info => {
      const { studioTick } = info;
      let beatIndex = info.beatIndex;
      if (studioTick !== undefined) {
        setPulse((prev) =>
          prev?.barIndex === info.barIndex && prev?.studioTick === studioTick ? prev : info,
        );
        // The count-in always shows four quarters, even when the click groups them.
        if (studioTick % STUDIO_TICKS_PER_QUARTER !== 0) return;
        beatIndex = studioTick / STUDIO_TICKS_PER_QUARTER;
      } else if (!info.isBeat) return;
      setBeat(beatIndex);
      if (beatIndex !== 0 || bar === 0) return;
      const next = (bar - 1) % targets.length;
      if (bar > 1 && next === 0) session.current.finishCycle();
      setIndex(next);
      setResult(null);
      if (!canGrade.current) return;
      const downbeatMs = performance.now() + (downbeatTime - audioOutputTime(ctx)) * 1000;
      session.current.begin(targets[next]!, downbeatMs);
      window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(() => {
        closeTimer = undefined;
        if (clock.current !== engine) return;
        setResult(session.current.close());
        setScore(session.current.metrics());
      }, GUIDE_CLOSE_MS);
    };
    engine.onStop = () => {
      setPulse(undefined);
      window.clearTimeout(closeTimer);
      closeTimer = undefined;
      bus.disconnect();
      backingBus.current = null;
      session.current.pause();
      clock.current = null;
      setPlaying(false);
    };
    clock.current = engine;
    setBeat(0);
    setIndex(-1);
    setResult(null);
    engine.start();
    if (!engine.isPlaying) return;
    setPlaying(true);
  };
  const togglePlay = () => playing ? clock.current?.stop() : start();
  useScreenShortcuts('drill', togglePlay);

  return (
    <Card className={styles.panel}>
      <div className={styles.row}>
        <Button variant="primary" icon={playing ? 'stop' : 'play_arrow'}
          onClick={togglePlay}>
          {t(playing ? 'common.stop' : 'common.start')}
        </Button>
        <label>
          <BpmInput value={tempo} onChange={setTempo} {...METRONOME_BPM_RANGE}
            className={styles.tempo} ariaLabel={`${t('common.tempo')} (BPM)`} />
          BPM
        </label>
        <Button
          aria-pressed={backing}
          icon={backing ? 'volume_up' : 'volume_off'}
          onClick={() => {
            if (backingBus.current) backingBus.current.gain.value = backing ? 0 : 1;
            setBacking(!backing);
          }}
        >
          {t('guide.backing')}
        </Button>
        <Button
          icon={listening ? 'mic_off' : 'mic'}
          onClick={() => {
            if (!listening) primeLivePitchAudioContext();
            setListening(!listening);
          }}
        >
          {t(listening ? 'heatmap.stopListening' : 'ui.detectNotes')}
        </Button>
        {listening && !pitch.error && (
          <LivePitchReadoutLeaf
            subscribeReadout={pitch.subscribeReadout}
            getReadout={pitch.getReadout}
            fallbackNoteName={pitch.noteName}
            fallbackFrequency={pitch.frequency}
            render={(readout) => (
              <span>
                {pitch.isConnecting ? t('settings.models.connecting') : readout.noteName ?? t('ui.listen')}
              </span>
            )}
          />
        )}
      </div>
      <TrainerMetronome beats={4} pattern={clickPattern} onChange={setClickPattern}
        onClear={() => setClickPattern(undefined)}
        disabled={playing} bar={pulse?.barIndex} tick={pulse?.studioTick} />
      {pitch.error && (
        <div className={styles.row} role="alert">{pitch.error}<Button onClick={pitch.retry}>{t('common.retry')}</Button></div>
      )}
      <GuideTonesFields value={value} onChange={change} activeIndex={index} result={result} />
      <div className={styles.row}>
        <h2 aria-live="polite">
          {playing && index < 0 ? t('songs.countIn') : `${target.symbol} → ${target.note}`}
        </h2>
        <div className={styles.beats} aria-hidden="true">
          {[1, 2, 3, 4].map((n) => <span key={n} data-active={playing && n === beat + 1}>{n}</span>)}
        </div>
        {score.attempts ? (
          <span>{t('stats.metric.accuracy')} {score.hits}/{score.attempts} · {score.accuracyPct}%</span>
        ) : null}
      </div>
      <Fretboard
        getNote={getNote}
        tuning={data.guitarTuning}
        numFrets={effectiveFretCount}
        gaugeOffset={instrument.stringGaugeOffset}
        ariaLabel={`${target.symbol} · ${target.note}`}
        leftHanded={data.leftHandedMode}
      />
      <p>{t(target.pc === null ? 'guide.open' : 'guide.hint')}</p>
    </Card>
  );
});

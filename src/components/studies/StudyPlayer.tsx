import { useEffect, useMemo, useRef, useState } from 'react';
import { playStudy, type Cursor } from '../../audio/studyPlayer';
import { resolveStudy, selectedTones, ticks, type StudyRange, type StudyTimeline } from '../../domain/studyTimeline';
import type { Pulse, Study } from '../../domain/studies';
import { formatChordNote, formatFretTab } from '../../domain/chordCatalog';
import { formatTuningSummary } from '../../domain/tuning';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useHarmonicAnalysis } from '../../hooks/useHarmonicAnalysis';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Fretboard } from '../fretboard/Fretboard';
import { Button, Card } from '../ui/Primitives';
import HarmonicReview from './HarmonicReview';
import { ProgressionChart } from './ProgressionChart';
import { StudyTempo } from './StudyTempo';
import { CompactTab } from './CompactTab';
import styles from './Study.module.css';

function BarNumber({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (n: number) => void;
}) {
  // An incomplete number can still become a valid endpoint, e.g. 1 → 16 when From is 10.
  const [draft, setDraft] = useState<string>();
  return <input aria-label={label} type="number" min={min} max={max} value={draft ?? value}
    onChange={e => {
      const { valueAsNumber, validity, value } = e.currentTarget;
      if (!value || !validity.valid) { setDraft(value); return; }
      setDraft(undefined);
      onChange(valueAsNumber);
    }}
    onKeyDown={e => {
      if (e.key === 'Escape') setDraft(undefined);
      if (e.key === 'Enter') e.currentTarget.blur();
    }}
    onBlur={() => {
      if (draft && Number.isFinite(Number(draft))) onChange(Math.max(min, Math.min(max, Math.trunc(Number(draft)))));
      setDraft(undefined);
    }} />;
}

interface Props {
  study: Study;
  bpm?: number;
  workoutContext?: WorkoutContext;
  preview?: boolean;
  onPlayingChange?: (study?: Study) => void;
}

export function PulseMark({ step }: { step: Pulse }) {
  return <>
    <b>{step.action === 'rest' ? '–' : step.action === 'tie' ? '⌒' :
      (step.accent ? '› ' : '') + (step.direction === 'up' ? '↑' : step.direction === 'down' ? '↓' : step.direction === 'mute' ? '×' : '●')}</b>
    <small>{step.duration.join('/')}</small>
  </>;
}

const pulseGlyphs = { 'displacement.hit': '●', 'displacement.rest': '–', 'tabs.tie': '⌒' };
interface GridStep {
  index: number;
  accent: boolean;
  mark: keyof typeof pulseGlyphs;
  pitch?: number;
}

// Follow the current bar of TAB or an evenly divided melodic rhythm. Read
// the score itself so editing, transposing or looping it cannot desync a copy.
function beatGrid(study: Study, timeline: StudyTimeline, bar: number, beats: number, unit: number): GridStep[] | undefined {
  const measure = timeline.tab?.bars[bar];
  if (measure && !study.rhythm && !study.melody && measure.stepsPerBar % beats === 0) {
    return measure.columns.map((column, index) => ({
      index, accent: column.notes.some(note => note.accent || note.heavyAccent),
      mark: column.notes.some(note => !note.tied) ? 'displacement.hit' : column.notes.length ? 'tabs.tie' : 'displacement.rest',
      pitch: undefined,
    }));
  }
  const steps = study.rhythm?.steps;
  if (!steps || !study.melody || measure) return;
  const length = ticks(steps[0]!.duration);
  if (ticks([1, unit]) % length || !steps.every(step => ticks(step.duration) === length)) return;
  return timeline.frames.filter(frame => frame.bar === bar && frame.pulse !== undefined).map(frame => {
    const step = steps[frame.pulse!]!;
    return {
      index: frame.pulse!, accent: !!frame.attack?.accent,
      mark: step.action === 'tie' ? 'tabs.tie' : 'displacement.rest',
      pitch: frame.attack && frame.pitches?.at(-1),
    };
  });
}

export function StudyPlayer({ study: source, bpm, workoutContext, preview, onPlayingChange }: Props) {
  const { t } = useI18n();
  const { data } = usePractice();
  const [override, setOverride] = useState<number>();
  const [speed, setSpeed] = useState(100);
  const [loop, setLoop] = useState<boolean>();
  const [range, setRange] = useState<StudyRange>();
  const [analysis, setAnalysis] = useState(false);
  const [playing, setPlaying] = useState<Study>();
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState<Cursor>();
  const [selection, setSelection] = useState(0);
  const stopAudio = useRef<() => void>(undefined);
  const cycles = useRef(0);
  const priorPass = useRef(0);
  const study = playing ?? source;
  const tab = study.tab;
  const tempo = override ?? bpm ?? study.bpm;
  const effectiveTempo = Math.max(20, Math.min(400, tempo)) * speed / 100;
  const capture = !preview && !!study.harmony && analysis;
  const { summary, read, reset, chord, stop, error: inputError, isListening } = useHarmonicAnalysis(capture && !!playing);
  const finish = () => {
    stopAudio.current?.();
    stopAudio.current = undefined;
    if (capture) stop(performance.now());
    setPlaying(undefined);
    onPlayingChange?.();
    setCursor(undefined);
  };
  useEffect(() => () => {
    stopAudio.current?.();
    stop(performance.now());
  }, [stop]);

  const bounded = tab && range && range.to < tab.bars.length ? range : undefined;
  const from = bounded?.from ?? 0, to = bounded?.to ?? (tab?.bars.length ?? 1) - 1;
  const looping = loop ?? study.loop;
  usePracticeActivityTracker({
    isActive: !!playing && cursor?.count === undefined && !!cursor,
    spec: preview ? null : {
      itemId: study.id, title: study.title, source: 'exercise', exerciseType: 'study',
      instrument: study.instrument, route: '/exercises?tab=' + study.id,
      category: study.tab || study.melody ? 'lead' : study.harmony ? 'chords' : study.scale ? 'fretboard' : 'rhythm',
      ...workoutContext,
    },
    sessionKey: [study.id,study.revision,workoutContext?.workoutId,tempo,speed,from,to,looping,capture].join(':'),
    getMetrics: () => ({ bpm: effectiveTempo, speedPct: speed, usedLoop: looping, completedCycles: cycles.current,
      studyRevision: study.revision, usedGuitarInput: capture, harmonicSummary: capture ? read() : undefined }),
    // Long pauses reset after the transport has already queued its first change.
    onSessionReset: () => { cycles.current = 0; reset(!!stopAudio.current); },
  });

  const start = () => {
    setError(false);
    priorPass.current = 0;
    try {
      stopAudio.current = playStudy({ ...source, bpm: effectiveTempo, loop: looping }, bounded, data, frame => {
        cycles.current += frame.pass - priorPass.current;
        priorPass.current = frame.pass;
        setCursor(prev => {
          if (
            prev &&
            prev.bar === frame.bar &&
            prev.step === frame.step &&
            prev.pulse === frame.pulse &&
            prev.beat === frame.beat &&
            prev.chord === frame.chord &&
            prev.pass === frame.pass &&
            prev.count === frame.count &&
            prev.timeline.response === frame.timeline.response &&
            prev.notes === frame.notes
          ) {
            return prev;
          }
          return frame;
        });
      }, () => { cycles.current++; finish(); }, capture ? chord : undefined);
      setPlaying(source);
      onPlayingChange?.(source);
    } catch {
      setError(true);
    }
  };
  const initial = useMemo(() => resolveStudy(study, 0, bounded), [study, bounded]);
  const timeline = cursor?.timeline ?? initial;
  const { scale, chords, tab: displayedTab } = timeline;
  const longChart = study.views.includes('chart') && chords.length > 6;
  const selected = cursor?.chord ?? (!playing && selection < chords.length ? selection : 0);
  const grip = longChart && !study.scale ? chords[selected]?.frets : null;
  const tuning = grip ? study.harmony!.sequence.tuning : study.tuning;
  const held = grip?.filter((fret): fret is number => fret !== null && fret > 0);
  const fretWindow: readonly [number, number] = held?.length ? [Math.min(...held), Math.max(...held)] : study.frets;
  const focusFret = grip ? Math.round((fretWindow[0] + fretWindow[1]) / 2) : study.frets[0];
  const chordNow = chords[selected]?.chord;
  const noteName = (pitch: number) => {
    const pc = pitch % 12;
    return (study.scale && scale.collection.noteNameByPc.get(pc))
      ?? formatChordNote(pc, study.scale?.settings.accidentalStyle, chordNow);
  };
  const tones = chordNow && (!study.scale || study.tones.length) ? selectedTones(study, chordNow) : scale.collection.pitchClasses;
  const meter = timeline.bars[(cursor?.bar ?? from) - from]?.meter ?? study.meters[0]!;
  const beat = cursor?.beat ?? -1;
  const bar = cursor?.bar ?? from;
  const slots = useMemo(() => study.views.includes('grid')
    ? beatGrid(study, timeline, bar, meter.beats, meter.unit) : undefined,
  [study, timeline, bar, meter.beats, meter.unit]);
  const perBeat = slots ? slots.length / meter.beats : 0;
  const markers = new Set<number>();
  let position = 0;
  for (const group of meter.groups) { markers.add(position); position += group; }
  const changeRange = (next?: StudyRange) => {
    if (playing) finish();
    setRange(next);
  };

  return <div className={styles.stack} onKeyDown={event => {
    if (bounded && event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      changeRange();
    }
  }}>
    <Card className={longChart ? `${styles.stack} ${styles.progressionControls}` : styles.stack}>
      <div className={styles.row}>
        <Button variant="primary" icon={playing ? 'stop' : 'play_arrow'} onClick={playing ? finish : start}>
          {t(playing ? 'common.stop' : 'common.play')}
        </Button>
        <StudyTempo beat={study.beat} value={tempo} disabled={!!playing} onChange={setOverride} />
        <label>{t('common.speed')}
          <select disabled={!!playing} value={speed} onChange={e => setSpeed(Number(e.target.value))}>
            {[25,50,60,70,75,80,90,100,110,125,150].map(pct => <option key={pct} value={pct}>{pct}%</option>)}
          </select>
        </label>
        <label><input type="checkbox" disabled={!!playing} checked={looping} onChange={e => setLoop(e.target.checked)} />{t('common.loop')}</label>
        {tab && <div className={styles.range}>
          <label>{t('ramp.bars')}
            <BarNumber label={`${t('ramp.bars')} · ${t('markers.from')}`} value={from+1} min={1} max={to+1}
              onChange={value => changeRange({ from: value-1, to })} />
          </label>
          <span aria-hidden="true">–</span>
          <BarNumber label={`${t('ramp.bars')} · ${t('markers.to')}`} value={to+1} min={from+1} max={tab.bars.length}
            onChange={value => changeRange({ from, to: value-1 })} />
          {bounded && <Button size="sm" variant="ghost" icon="close" onClick={() => changeRange()}
            aria-label={t('study.clearRange')} title={t('study.clearRange')} />}
        </div>}
        {study.harmony && !preview && <label><input type="checkbox" disabled={!!playing} checked={analysis}
          onChange={e => setAnalysis(e.target.checked)} />{t('study.heatmap')}</label>}
      </div>
      {error && <p role="alert">{t('displacement.audioError')}</p>}
      {capture && <p className={styles.note}>{inputError || (isListening ? t('rhythm.live') + ' · ' : '') + t('harmonic.estimate')}</p>}
      <div className={styles.row}>
        <strong>{meter.beats}/{meter.unit}</strong>
        {meter.groups.length > 1 && <span className={styles.note}>{meter.groups.join('+')}</span>}
        {timeline.bars.length > 1 && <span>{t('callResp.barLabel', { n: bar + 1 })} / {timeline.bars.at(-1)!.index + 1}</span>}
        {cursor?.count ? <b>{t('songs.countIn')} · {cursor.count}</b> :
          <div className={styles.beats}>{Array.from({ length: meter.beats }, (_,i) =>
            <span key={i} data-accent={markers.has(i)} data-active={beat === i}>{i+1}</span>)}</div>}
        {playing && <span>{t('harmonic.reps')} · {1 + (cursor?.pass ?? 0)}</span>}
        {study.echo && <span>{t(timeline.response ? 'study.echoNow' : 'displacement.listen')}</span>}
      </div>
      {longChart ? <ProgressionChart study={study} timeline={timeline} selected={selected} onSelect={setSelection}
        pass={playing ? cursor?.pass ?? 0 : undefined} range={bounded} looping={looping} leftHanded={!!data.leftHandedMode} />
        : study.views.includes('chart') && study.harmony && <div className={styles.chart}>
        {chords.map(({ symbol, frets }, i) =>
          <button type="button" key={i} aria-pressed={selected === i} onClick={() => setSelection(i)}>
            <b>{symbol}</b><small>{study.harmony!.durations[i]!.join('/')}</small>
            {frets && <small>{formatFretTab(frets)}</small>}
          </button>)}
      </div>}
      {slots && Number.isInteger(perBeat) && perBeat > 0 ? (
        <div className={styles.pulseGrid} role="group" aria-label={t('study.grid')}
          style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc(${perBeat * (study.melody ? 1.6 : 1)}rem + 2px)), 1fr))` }}>
          {Array.from({ length: meter.beats }, (_, i) =>
            <div key={i} className={styles.pulseGroup} data-current={beat === i} data-pitched={!!study.melody}>
              {slots.slice(i * perBeat, (i + 1) * perBeat).map((slot, j) => {
                const note = slot.pitch === undefined ? undefined : noteName(slot.pitch);
                const label = note ?? t(slot.mark);
                return <span key={j} role="img" data-slot={i * perBeat + j} data-accent={slot.accent}
                  aria-label={slot.accent ? label + ' · ' + t('metronome.accent') : label}
                  data-active={beat === i && slot.index === (study.rhythm ? cursor?.pulse : cursor?.step)}>
                  {slot.accent && <b>›</b>}
                  {note ?? pulseGlyphs[slot.mark]}
                </span>;
              })}
            </div>)}
        </div>
      ) : study.views.includes('grid') && <div className={styles.cells}>
        {study.rhythm?.steps.map((step,i) => <span key={i} data-active={cursor?.pulse === i}><PulseMark step={step}/></span>)}
        {!study.rhythm && study.melody && timeline.frames.filter(f => f.attack).map((f,i) =>
          <span key={i} data-active={cursor?.notes === f.pitches}>{f.pitches?.length ? noteName(f.pitches.at(-1)!) : '–'}</span>)}
      </div>}
    </Card>
    {study.views.includes('fretboard') && <Card className={styles.stack}>
      <div className={styles.row}>
        {study.scale && !chordNow && <strong>{scale.collection.displayTitle}</strong>}
        <strong>{tones.map(noteName).join(' · ')}</strong>
        <span className={styles.note}>{formatTuningSummary(tuning)}</span>
      </div>
      <Fretboard tuning={tuning} numFrets={24} gaugeOffset={study.instrument === 'bass' ? 2 : 0}
        ariaLabel={t(study.instrument === 'bass' ? 'fretboard.bassAria' : 'fretboard.guitarAria')}
        leftHanded={data.leftHandedMode} activeFretWindow={fretWindow} focusFret={focusFret}
        getNote={(string, fret, midi) => {
          const pc = midi % 12;
          if (grip ? grip[string] !== fret : !scale.allowed(string,fret) || !tones.includes(pc)) return null;
          const label = noteName(pc);
          return { label, title: label, variant: pc === (chordNow?.rootPc ?? scale.collection.rootPc) ? 'root' : 'scale',
            isPentatonic: false, isChordTone: !!cursor?.notes.includes(midi) };
        }} />
    </Card>}
    {study.views.includes('tab') && displayedTab && <CompactTab tab={displayedTab} bar={cursor?.bar ?? from} step={cursor?.step ?? -1}
      range={bounded} onRange={changeRange} />}
    {!playing && summary && <HarmonicReview summary={summary} />}
  </div>;
}

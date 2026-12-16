import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { playStudy, type Cursor } from '../../audio/studyPlayer';
import { resolveStudy, selectedTones, ticks, type StudyRange, type StudyTimeline } from '../../domain/studyTimeline';
import { makeMetronome, type MetronomeMaterial, type Pulse, type Study } from '../../domain/studies';
import { chordNeckFrets } from '../../domain/chordSequenceDraft';
import { buildVariationRows, createVariationPlan, withVariations, type VariationPlan } from '../../domain/studyVariations';
import { formatChordNote, formatFretTab } from '../../domain/chordCatalog';
import { formatTuningSummary } from '../../domain/tuning';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useHarmonicAnalysis } from '../../hooks/useHarmonicAnalysis';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { ExerciseNotes } from '../exercises/ExerciseNotes';
import { Fretboard } from '../fretboard/Fretboard';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { Button, Card } from '../ui/Primitives';
import HarmonicReview from './HarmonicReview';
import { ProgressionChart } from './ProgressionChart';
import { VariationControls } from './VariationControls';
import { StudyMetronome } from './StudyMetronome';
import { isBlankStudy } from '../../domain/studyModules';
import { MetronomeTempoControls } from '../metronome/MetronomeTempoControls';
import deck from '../metronome/MetronomeDeck.module.css';
import { BarNumber } from './BarNumber';
import { StudyTempo } from './StudyTempo';
import { CompactTab } from './CompactTab';
import { ChordTab } from './ChordTab';
import styles from './Study.module.css';

const EMPTY_MIDI_NOTES: readonly number[] = [];

function isInteractiveFieldTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = (target as HTMLInputElement).type;
  return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
}

export interface StudyPlayerControls { play: () => void; stop: () => void }

function isInsideNestedDialog(target: EventTarget | null, container: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  const dialog = target.closest('dialog');
  if (!dialog) return false;
  return !(container instanceof Element && dialog.contains(container));
}
interface Props {
  controlsRef?: React.Ref<StudyPlayerControls>;
  study: Study;
  bpm?: number;
  workoutContext?: WorkoutContext;
  preview?: boolean;
  /** The editor already has persistent TAB and variation switches in its harmony module. */
  editing?: boolean;
  showNotes?: boolean;
  shortcutScope?: 'study' | 'player';
  onEdit?: () => void;
  onPlayingChange?: (study?: Study) => void;
  onCreateExercise?: (range: StudyRange) => void;
  onMetronomeChange?: (pattern: MetronomeMaterial) => void;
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

export function StudyPlayer(props: Props) {
  const { t } = useI18n();
  // Unmount an active preview when the last module is removed.
  if (props.preview && isBlankStudy(props.study)) return <Card><p className={styles.note}>{t('study.empty')}</p></Card>;
  return <StudyTransport key={props.study.id} {...props} />;
}

function StudyTransport({ controlsRef, study: source, bpm, workoutContext, preview, editing, showNotes, shortcutScope, onEdit, onPlayingChange, onMetronomeChange, onCreateExercise }: Props) {
  const { t } = useI18n();
  const { data } = usePractice();
  const metronomePanelId = useId();
  const metronomeButtonRef = useRef<HTMLButtonElement>(null);
  const restoreMetronomeFocus = useRef(false);
  const [override, setOverride] = useState<number>();
  const [speed, setSpeed] = useState(100);
  const [loop, setLoop] = useState<boolean>();
  const [range, setRange] = useState<StudyRange>();
  const [analysis, setAnalysis] = useState(false);
  const [chordTabOverride, setChordTabOverride] = useState<boolean>();
  const [playing, setPlaying] = useState<Study>();
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState<Cursor>();
  const [selection, setSelection] = useState(0);
  const fromInputRef = useRef<HTMLInputElement>(null);
  const [paused, setPaused] = useState(false);
  const [metronomeExpanded, setMetronomeExpanded] = useState(false);
  const [practiceOverride, setPracticeOverride] = useState<{ revision: string; pattern: MetronomeMaterial }>();
  const practicePattern =
    source.metronome && practiceOverride?.revision !== source.revision
      ? undefined
      : practiceOverride?.pattern;
  const setPracticePattern = useCallback(
    (next?: MetronomeMaterial) =>
      setPracticeOverride(next ? { revision: source.revision, pattern: next } : undefined),
    [source.revision],
  );
  const [clickOverride, setClickOverride] = useState<boolean>();
  const [backingOverride, setBackingOverride] = useState<boolean>();
  const transport = useRef<ReturnType<typeof playStudy>>(undefined);
  const cycles = useRef(0);
  const priorPass = useRef(0);
  const study = playing ?? source;
  const tab = study.tab;
  const showChordTab = chordTabOverride ?? !!source.harmony?.showChordTab;
  const [variationOverride, setVariationOverride] = useState<{ revision: string; cycles?: number }>();
  const [livePlan, setLivePlan] = useState<VariationPlan>();
  const harmony = study.harmony;
  const cyclesPerRow = variationOverride?.revision === study.revision
    ? variationOverride.cycles : harmony?.variationCycles;
  const variationsEnabled = Boolean(cyclesPerRow);
  const harmonySequence = harmony?.sequence;
  const harmonyVoicingOptions = harmony?.voicingOptions;
  const neck = harmonySequence && chordNeckFrets(data, harmonySequence.tuning);
  const variationRows = useMemo(
    () => (variationsEnabled && harmonySequence ? buildVariationRows(harmonySequence, harmonyVoicingOptions, neck) : undefined),
    [variationsEnabled, harmonySequence, harmonyVoicingOptions, neck],
  );
  const prepared = useMemo(
    () => createVariationPlan(variationRows, cyclesPerRow),
    [variationRows, cyclesPerRow],
  );
  const plan = playing ? livePlan : prepared;
  const metronome = practicePattern ?? source.metronome;
  const click = clickOverride ?? source.click;
  const backing = backingOverride ?? source.backing;
  const running = !!playing && !paused;
  useEffect(() => {
    transport.current?.setMix({ click, backing, metronome });
  }, [click, backing, metronome]);
  useLayoutEffect(() => {
    if (!restoreMetronomeFocus.current) return;
    restoreMetronomeFocus.current = false;
    metronomeButtonRef.current?.focus({ preventScroll: true });
  }, [metronome, metronomeExpanded]);
  const blank = isBlankStudy(source);
  const toggleMetronome = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    releasePointerFocus(event);
    if (!metronome) {
      if (blank) restoreMetronomeFocus.current = event.detail === 0;
      setPracticePattern(makeMetronome(study.instrument, t('tools.metronome'), data.metronomeSound));
      setClickOverride(true);
    }
    setMetronomeExpanded(prev => !prev);
  }, [blank, data.metronomeSound, metronome, setPracticePattern, study.instrument, t]);
  const tempo = override ?? bpm ?? study.bpm;
  const effectiveTempo = Math.max(20, Math.min(400, tempo)) * speed / 100;
  const capture = !preview && !!study.harmony && analysis;
  const { summary, read, reset, chord, stop, error: inputError, isListening } = useHarmonicAnalysis(capture && running);
  const finish = useCallback(() => {
    transport.current?.stop();
    transport.current = undefined;
    setPaused(false);
    if (capture) stop(performance.now());
    setLivePlan(undefined);
    setPlaying(undefined);
    onPlayingChange?.();
    setCursor(undefined);
  }, [capture, onPlayingChange, stop]);
  useEffect(() => () => {
    transport.current?.stop();
    stop(performance.now());
  }, [stop]);

  const canSelectRange = !!tab && tab.bars.length > 1;
  const bounded = canSelectRange && range && range.to < tab.bars.length ? range : undefined;
  const from = bounded?.from ?? 0, to = bounded?.to ?? (tab?.bars.length ?? 1) - 1;
  const looping = loop ?? study.loop;
  usePracticeActivityTracker({
    isActive: running && cursor?.count === undefined && !!cursor,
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
    onSessionReset: () => { cycles.current = 0; reset(!!transport.current); },
  });

  const start = useCallback(() => {
    setError(false);
    try {
      if (paused) {
        transport.current?.resume();
        setPaused(false);
        return;
      }
      priorPass.current = 0;
      transport.current = playStudy({ ...source, bpm: effectiveTempo, loop: looping, click, backing, metronome }, bounded, data, frame => {
        cycles.current += frame.pass - priorPass.current;
        priorPass.current = frame.pass;
        setCursor(prev => {
          if (
            prev &&
            prev.bar === frame.bar &&
            prev.step === frame.step &&
            prev.pulse === frame.pulse &&
            prev.beat === frame.beat &&
            prev.metronomeTick === frame.metronomeTick &&
            prev.chord === frame.chord &&
            prev.occurrence === frame.occurrence &&
            prev.timeline === frame.timeline &&
            prev.pass === frame.pass &&
            prev.count === frame.count &&
            prev.timeline.response === frame.timeline.response &&
            prev.notes === frame.notes
          ) {
            return prev;
          }
          return frame;
        });
      }, () => { cycles.current++; finish(); }, capture ? chord : undefined, prepared ?? null);
      setLivePlan(prepared);
      setPlaying(source);
      onPlayingChange?.(source);
    } catch {
      finish();
      setError(true);
    }
  }, [backing, bounded, capture, chord, click, data, effectiveTempo, finish, looping, metronome, onPlayingChange, paused, prepared, source]);
  useImperativeHandle(controlsRef, () => ({ play: start, stop: finish }), [start, finish]);
  const pause = useCallback(() => {
    transport.current?.pause();
    if (capture) stop(performance.now());
    setPaused(true);
  }, [capture, stop]);
  const handlePlayPause = useCallback(() => {
    if (running) pause();
    else start();
  }, [pause, running, start]);
  useScreenShortcuts(shortcutScope ?? 'study', handlePlayPause, !blank || !!metronome);
  const initial = useMemo(() => withVariations(study, resolveStudy(study, 0, bounded), prepared),
    [study, bounded, prepared]);
  const timeline = cursor?.timeline ?? initial;
  const { scale, chords, tab: displayedTab } = timeline;
  const longChart = !!study.harmony && study.views.includes('chart') && (chords.length > 6 || !!plan || showChordTab);
  const occurrence = cursor && timeline.occurrences[cursor.occurrence ?? 0];
  const selected = cursor?.chord ?? (!playing && selection < chords.length ? selection : 0);
  const activeChord = occurrence?.chord ?? chords[selected];
  const grip = longChart && !study.scale ? activeChord?.frets : null;
  const tuning = grip ? study.harmony!.sequence.tuning : study.tuning;
  const held = grip?.filter((fret): fret is number => fret !== null && fret > 0);
  const heldMin = held?.length ? Math.min(...held) : undefined;
  const heldMax = held?.length ? Math.max(...held) : undefined;
  const fretWindow: readonly [number, number] = useMemo(
    () => (heldMin !== undefined && heldMax !== undefined ? [heldMin, heldMax] : study.frets),
    [heldMin, heldMax, study.frets],
  );
  const focusFret = grip ? Math.round((fretWindow[0] + fretWindow[1]) / 2) : study.frets[0];
  const chordNow = activeChord?.chord;
  const scaleCollection = scale.collection;
  const hasScale = Boolean(study.scale);
  const accidentalStyle = study.scale?.settings.accidentalStyle;
  const noteName = useCallback(
    (pitch: number) => {
      const pc = pitch % 12;
      return (hasScale ? scaleCollection.noteNameByPc.get(pc) : undefined)
        ?? formatChordNote(pc, accidentalStyle, chordNow);
    },
    [accidentalStyle, chordNow, hasScale, scaleCollection],
  );
  const tones = useMemo(
    () => (chordNow && (!study.scale || study.tones.length) ? selectedTones(study, chordNow) : scaleCollection.pitchClasses),
    [chordNow, scaleCollection.pitchClasses, study],
  );
  const activeMidiNotes = cursor?.notes && cursor.notes.length > 0 ? cursor.notes : EMPTY_MIDI_NOTES;
  const rootPc = chordNow?.rootPc ?? scaleCollection.rootPc;
  const getFretboardNote = useCallback(
    (string: number, fret: number, midi: number) => {
      const pc = midi % 12;
      if (grip ? grip[string] !== fret : !scale.allowed(string, fret) || !tones.includes(pc)) return null;
      const label = noteName(pc);
      return {
        label,
        title: label,
        variant: pc === rootPc ? ('root' as const) : ('scale' as const),
        isPentatonic: false,
        isChordTone: activeMidiNotes.includes(midi),
      };
    },
    [activeMidiNotes, grip, noteName, rootPc, scale, tones],
  );
  const currentBar = timeline.bars[(cursor?.bar ?? from) - from];
  const meter = currentBar?.meter ?? study.meters[0]!;
  const beat = cursor?.beat ?? -1;
  const bar = cursor?.bar ?? from;
  const slots = useMemo(() => study.views.includes('grid')
    ? beatGrid(study, timeline, bar, meter.beats, meter.unit) : undefined,
  [study, timeline, bar, meter.beats, meter.unit]);
  const perBeat = slots ? slots.length / meter.beats : 0;
  const markers = useMemo(() => {
    const set = new Set<number>();
    let position = 0;
    for (const group of meter.groups) { set.add(position); position += group; }
    return set;
  }, [meter.groups]);
  const changeRange = useCallback(
    (next?: StudyRange) => {
      if (playing) finish();
      setRange(next);
    },
    [finish, playing],
  );
  const handleRemoveMetronome = useCallback(() => {
    restoreMetronomeFocus.current = true;
    if (blank && playing) finish();
    setPracticePattern(undefined);
    setClickOverride(undefined);
    setBackingOverride(undefined);
    setMetronomeExpanded(false);
  }, [blank, finish, playing, setPracticePattern]);
  const handleResetMetronome = useCallback(() => {
    restoreMetronomeFocus.current = true;
    setPracticePattern(undefined);
  }, [setPracticePattern]);

  const metronomeButton = useMemo(
    () =>
      !onMetronomeChange && (
        <Button
          ref={metronomeButtonRef}
          variant="ghost"
          size="sm"
          icon="tune"
          aria-expanded={metronomeExpanded}
          aria-controls={metronome ? metronomePanelId : undefined}
          onClick={toggleMetronome}
        >
          {t(source.metronome ? 'tools.metronome' : 'study.practiceMetronome')}
        </Button>
      ),
    [metronome, metronomeExpanded, metronomePanelId, onMetronomeChange, source.metronome, t, toggleMetronome],
  );
  const tempoInput = useMemo(
    () => <StudyTempo beat={study.beat} value={tempo} disabled={!!playing} onChange={setOverride} />,
    [playing, study.beat, tempo],
  );
  const hasBackingSource = Boolean(tab || study.harmony || study.rhythm || study.melody);
  const barCount = tab?.bars.length ?? 1;
  const controlsToolbar = useMemo(
    () => (
      <div className={styles.row} data-study-toolbar="true">
        <Button variant="primary" icon={running ? 'pause' : 'play_arrow'} onClick={handlePlayPause}>
          {t(running ? 'common.pause' : 'common.play')}
        </Button>
        {playing && <Button icon="stop" onClick={finish}>{t('common.stop')}</Button>}
        {!metronomeExpanded && tempoInput}
        <label>{t('common.speed')}
          <select disabled={!!playing} value={speed} onChange={e => setSpeed(Number(e.target.value))}>
            {[25,50,60,70,75,80,90,100,110,125,150].map(pct => <option key={pct} value={pct}>{pct}%</option>)}
          </select>
        </label>
        <label><input type="checkbox" disabled={!!playing} checked={looping} onChange={e => setLoop(e.target.checked)} />{t('common.loop')}</label>
        {canSelectRange && <div className={styles.range}>
          <label>{t('study.bars')}
            <BarNumber label={`${t('study.bars')} · ${t('markers.from')}`} value={from+1} min={1} max={to+1}
              inputRef={fromInputRef} onChange={value => changeRange({ from: value-1, to })} />
          </label>
          <span aria-hidden="true">–</span>
          <BarNumber label={`${t('study.bars')} · ${t('markers.to')}`} value={to+1} min={from+1} max={barCount}
            onChange={value => changeRange({ from, to: value-1 })} />
          {bounded && <Button size="sm" variant="ghost" icon="close" onClick={() => {
            changeRange();
            fromInputRef.current?.focus();
          }} aria-label={t('study.clearRange')} title={t('study.clearRange')} />}
        </div>}
        {onCreateExercise && <Button size="sm" icon="add" aria-haspopup="dialog" onClick={event => {
          // WebKit does not focus a button on a pointer click. Restore focus here on close.
          event.currentTarget.focus({ preventScroll: true });
          onCreateExercise({ from, to });
        }}>{t('tabs.createExercise')}</Button>}
        {metronomeButton}
        {metronome && !onMetronomeChange && <>
          <label><input type="checkbox" checked={click}
            onChange={event => setClickOverride(event.target.checked)} />{t('metronome.click')}</label>
          {hasBackingSource && <label><input type="checkbox" checked={backing}
            onChange={event => setBackingOverride(event.target.checked)} />{t('study.backing')}</label>}
          {practicePattern && !source.metronome && <Button variant="ghost" size="sm" icon="close"
            aria-label={t('settings.models.remove') + ' · ' + t('study.practiceMetronome')}
            onClick={handleRemoveMetronome} />}
          {practicePattern && source.metronome && <Button variant="ghost" size="sm" icon="restart_alt"
            aria-label={t('common.reset') + ' · ' + t('tools.metronome')}
            onClick={handleResetMetronome}>{t('common.reset')}</Button>}
        </>}
        {study.harmony && !editing && <label><input type="checkbox" checked={showChordTab}
          onChange={e => setChordTabOverride(e.target.checked)} />{t('study.chordTab')}</label>}
        {study.harmony && !preview && <label><input type="checkbox" disabled={!!playing} checked={analysis}
          onChange={e => setAnalysis(e.target.checked)} />{t('study.heatmap')}</label>}
      </div>
    ),
    [
      analysis,
      backing,
      barCount,
      bounded,
      canSelectRange,
      changeRange,
      click,
      editing,
      finish,
      from,
      handlePlayPause,
      handleRemoveMetronome,
      handleResetMetronome,
      hasBackingSource,
      looping,
      metronome,
      metronomeButton,
      metronomeExpanded,
      onCreateExercise,
      onMetronomeChange,
      playing,
      practicePattern,
      preview,
      running,
      showChordTab,
      source.metronome,
      speed,
      study.harmony,
      t,
      tempoInput,
      to,
    ],
  );
  const studioTempoDeck = useMemo(
    () =>
      metronomeExpanded ? (
        <div className={deck.studioDeck}>
          <MetronomeTempoControls
            isStudio
            tempoNote="quarter"
            bpm={tempo}
            bpmLabel={String(tempo)}
            readout={tempoInput}
            disabled={!!playing}
            bounds={{ min: 20, max: 400 }}
            onBpmChange={setOverride}
          />
        </div>
      ) : null,
    [metronomeExpanded, playing, tempo, tempoInput],
  );

  const showTab = study.views.includes('tab') && !!displayedTab;
  const notes = useMemo(() => showNotes && (
    <ExerciseNotes key={study.id} exerciseId={study.id} description={study.cues} inline={showTab} />
  ), [showNotes, showTab, study.id, study.cues]);

  if (blank && !metronome) return <div className={styles.stack}>
    {notes}
    <Card className={styles.row}>
      <p className={styles.note}>{t('study.empty')}</p>
      {onEdit && <Button variant="secondary" size="sm" icon="add" onClick={onEdit}>{t('study.addModule')}</Button>}
      {metronomeButton}
    </Card>
  </div>;

  return <div className={styles.stack} onKeyDown={event => {
    if (
      bounded &&
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      !isInteractiveFieldTarget(event.target) &&
      !isInsideNestedDialog(event.target, event.currentTarget)
    ) {
      event.preventDefault();
      event.stopPropagation();
      changeRange();
    }
  }}>
    {!showTab && notes}
    <Card className={longChart ? `${styles.stack} ${styles.progressionControls}` : styles.stack}>
      {controlsToolbar}
      {harmony && (!editing || cyclesPerRow) && <VariationControls editing={editing} cycles={cyclesPerRow} disabled={!!playing} plan={plan}
        onChange={cycles => setVariationOverride({ revision: study.revision, cycles })}
        iteration={occurrence?.iteration ?? 0} row={occurrence?.variation ?? 0} offset={timeline.offset}
        command={action => setLivePlan(transport.current?.changeVariation(action))} />}
      {metronome && <div id={metronomePanelId} className={deck.disclosureStack}>
        {studioTempoDeck}
        <StudyMetronome study={study} value={metronome} meter={meter} activeTick={cursor?.metronomeTick}
          elapsedTicks={currentBar?.elapsedTicks} elapsedGroups={currentBar?.elapsedGroups}
          expanded={metronomeExpanded} onChange={onMetronomeChange ?? setPracticePattern} />
      </div>}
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
      {longChart ? <ProgressionChart plan={plan} occurrence={cursor?.occurrence} study={study} timeline={timeline} selected={selected} onSelect={setSelection}
        pass={playing ? cursor?.pass ?? 0 : undefined} range={bounded} looping={looping} leftHanded={!!data.leftHandedMode} />
        : study.views.includes('chart') && study.harmony && <div className={styles.chart}>
        {chords.map(({ symbol, frets, chord }, i) =>
          <button type="button" key={i} aria-pressed={selected === i} onClick={() => setSelection(i)}>
            <b>{symbol}</b>
            {chord.rootless && <>{' '}<small>{t('chords.editor.rootless')}</small></>}
            {' '}<small>{study.harmony!.durations[i]!.join('/')}</small>
            {frets && <>{' '}<small>{formatFretTab(frets)}</small></>}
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
        {study.scale && !chordNow && <strong>{scaleCollection.displayTitle}</strong>}
        <strong>{tones.map(noteName).join(' · ')}</strong>
        <span className={styles.note}>{formatTuningSummary(tuning, data.savedTunings)}</span>
      </div>
      <Fretboard
        tuning={tuning}
        numFrets={24}
        gaugeOffset={study.instrument === 'bass' ? 2 : 0}
        ariaLabel={t(study.instrument === 'bass' ? 'fretboard.bassAria' : 'fretboard.guitarAria')}
        leftHanded={data.leftHandedMode}
        activeFretWindow={fretWindow}
        focusFret={focusFret}
        getNote={getFretboardNote}
      />
    </Card>}
    {study.harmony && showChordTab && <ChordTab study={study} timeline={timeline}
      playingBar={cursor?.bar} occurrence={cursor?.occurrence} countIn={!!cursor?.count}
      selected={selected} tempo={tempo} />}
    {showTab && displayedTab && <CompactTab tab={displayedTab} headerTools={notes} bar={cursor?.bar ?? from} step={cursor?.step ?? -1}
      range={bounded} isPlaying={!!playing} onRange={canSelectRange ? changeRange : undefined} />}
    {!playing && summary && <HarmonicReview summary={summary} />}
  </div>;
}

import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  barTimes, completion, minimumBars, nextPassage, resizePassage, validAnchors, type Passage, type Transcription,
} from '../../domain/transcription';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import {
  useTranscriptionAudio,
  type TranscriptionPositionListener,
} from '../../tracks/transcriptionAudio';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import {
  AddPassageButton,
  LiveTranscriptionScore,
  PinAnchorButton,
  PlaybackClock,
} from './LiveTransportReadouts';
import { Waveform } from './Waveform';
import { ScoreEditor, Suggestions } from './ScoreEditor';
import { SavePassage } from './SavePassage';
import { Speed } from './Speed';
import { TrimAudio, type SaveClip } from './TrimAudio';
import { LocationEditor, LocationList, type EditLocation } from './Locations';
import { locations, time, type Location } from './locationsModel';
import styles from './Transcription.module.css';

interface Props {
  project: Transcription;
  buffer: AudioBuffer | null;
  write: (next: Transcription) => void;
  close: () => void;
  missing: ReactNode;
  saveClip: SaveClip;
}

function NumericField({label, value, min, max, change, decimals = 3, disabled = false, className}: {
  label: string; value: number; min: number; max: number; change: (value: number) => void; decimals?: 0 | 3; disabled?: boolean; className?: string;
}) {
  const [draft, setDraft] = useState<string>();
  return <label className={className}><span>{label}</span>
    <input type="number" step={decimals ? 0.001 : 1} min={min} max={max} disabled={disabled} value={draft ?? value.toFixed(decimals)}
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(undefined);
      }}
      onBlur={() => {
        if (!disabled && min <= max && draft && Number.isFinite(+draft) && (decimals || Number.isInteger(+draft))) {
          const next = Math.max(min, Math.min(max, +draft));
          if (next !== value) change(next);
        }
        setDraft(undefined);
      }}/>
  </label>;
}

function Anchors({passage, times, position, getPosition, subscribePosition, update}: {
  passage: Passage;
  times: number[];
  position: number;
  getPosition: () => number;
  subscribePosition: (listener: TranscriptionPositionListener) => () => void;
  update: (patch: Partial<Passage>) => void;
}) {
  const {t} = useI18n();
  const {anchors} = passage;
  const [selected, select] = useState(1);
  const bar = Math.min(selected, passage.tab.bars.length - 1);
  if (bar < 1) return null;
  const set = (seconds: number) => {
    const next = {...anchors, [bar]:seconds};
    if (validAnchors({...passage, anchors: next})) update({anchors:next});
  };
  const min = Math.max(passage.start, ...Object.keys(anchors).filter(k => +k < bar).map(k => anchors[+k]!));
  const max = Math.min(passage.end, ...Object.keys(anchors).filter(k => +k > bar).map(k => anchors[+k]!));
  const noRoom = max - min <= 0.002;
  const fieldMin = noRoom ? min : min + 0.001;
  const fieldMax = noRoom ? max : max - 0.001;
  return <details className={styles.anchors}>
    <summary>{t('transcription.anchors')} · {Object.keys(anchors).length}</summary>
    <div className={styles.anchorControls}>
      <div className={styles.fieldGrid}>
        <label className={styles.field}>
          <span>{t('ramp.bar')}</span>
          <select value={bar} onChange={e => select(+e.target.value)}>
            {times.slice(1,-1).map((_,i) => <option key={i} value={i+1}>{i+2}{anchors[i+1] ? ' •' : ''}</option>)}
          </select>
        </label>
        <NumericField className={styles.field} key={bar} label={t('transcription.start')} min={fieldMin} max={fieldMax} disabled={noRoom}
          value={times[bar]!} change={set}/>
      </div>
      <div className={styles.row}>
        <PinAnchorButton
          min={min}
          max={max}
          position={position}
          getPosition={getPosition}
          subscribePosition={subscribePosition}
          label={t('transcription.pin')}
          onPin={set}
        />
        {anchors[bar] !== undefined && <Button size="sm" onClick={() => {
          const next = {...anchors};
          delete next[bar];
          update({anchors:next});
        }}>{t('common.reset')}</Button>}
      </div>
    </div>
  </details>;
}

export function Workspace({project, buffer, write, close, missing, saveClip}: Props) {
  const {t} = useI18n();
  const {passages, active, duration, speed, loop} = project;
  const passage = passages[active]!;
  const {tab, start, end} = passage;
  const [view, setView] = useState<'tab'|'notation'|'edit'>('tab');
  const [saving, setSaving] = useState(false);
  const [trimming, setTrimming] = useState(false);
  const [remove, setRemove] = useState<{id: string; editedAt: string}>();
  const canDelete = passages.length > 1 && remove?.id === passage.id && remove.editedAt === project.editedAt;
  const [edit, setEdit] = useState<EditLocation>();
  const times = useMemo(() => barTimes(passage), [passage]);
  const waveformAnchors = useMemo(() => times.slice(1, -1), [times]);
  const minBars = useMemo(() => minimumBars(passage), [passage]);
  const progress = useMemo(() => completion(project), [project]);
  const {position, getPosition, subscribePosition, playing, play, pause, seek, error} = useTranscriptionAudio({
    buffer, duration, savedPosition: project.position, start, end, loop, speed,
  });
  const togglePlayback = playing ? pause : play;
  useScreenShortcuts('transcription', togglePlayback, !!buffer);
  const rows = useMemo(() => locations(project, t), [project, t]);

  usePracticeActivityTracker({
    isActive: playing,
    spec: {
      source: 'tab',
      category: 'tabs',
      itemId: project.id,
      title: project.title,
      instrument: tab.instrument,
      route: '/exercises?transcription=' + project.id + '&instrument=' + tab.instrument,
    },
    sessionKey: [project.id, passage.id].join(':'),
    getMetrics: () => ({speedPct: Math.round(speed*100), usedLoop: loop}),
  });

  // Checkpoint the playhead on pause, navigation and page hide. Avoid writing
  // the entire library for each animation frame, and run the periodic checkpoint
  // timer only while actively playing.
  const checkpoint = useRef(() => {});
  useLayoutEffect(() => {
    checkpoint.current = () => {
      const seconds = Math.min(duration, getPosition());
      if (Math.abs(seconds - project.position) > 0.0005) write({...project, position:seconds});
    };
  }, [duration, getPosition, project, write]);

  useEffect(() => {
    const flush = () => checkpoint.current();
    // Update the playhead before the library takes its page-hide snapshot.
    window.addEventListener('pagehide', flush, true);
    return () => {
      window.removeEventListener('pagehide', flush, true);
      flush();
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => checkpoint.current(), 5000);
    return () => window.clearInterval(timer);
  }, [playing]);

  useEffect(() => { if (!playing) checkpoint.current(); }, [playing, position]);

  const patch = useCallback(
    (change: Partial<Transcription>) => write({...project, position: Math.min(getPosition(), duration), ...change}),
    [duration, getPosition, project, write],
  );
  const update = useCallback((change: Partial<Passage>, transport?: Pick<Transcription, 'loop' | 'position'>) => {
    const next = {...passage, ...change};
    if (!validAnchors(next)) {
      // Reposition on drag. An undo after resizing may restore a pin outside the loop.
      const anchors: Passage['anchors'] = {};
      for (const [key, seconds] of Object.entries(next.anchors)) {
        const at = change.tab ? seconds : next.start + (seconds-start) / (end-start) * (next.end-next.start);
        if (+key < next.tab.bars.length && at > next.start && at < next.end) anchors[+key] = at;
      }
      next.anchors = anchors;
    }
    write({...project, ...transport, passages: passages.map((item,i) => i === active ? next : item)});
  }, [project, passage, active, passages, start, end, write]);
  const range = useCallback((a: number, b: number, newSelection = false) => {
    const from = Math.max(0, a), to = Math.min(duration, b);
    if (to - from < 0.25 - 1e-8 || !Number.isFinite(to-from)) return;
    const currentPos = getPosition();
    const target = currentPos < from || currentPos >= to ? from : currentPos;
    update({start:from, end:to, complete:passage.complete && from === start && to === end},
      {loop:newSelection || loop, position:target});
    if (target !== currentPos) seek(target);
  }, [duration, end, getPosition, loop, passage.complete, seek, start, update]);
  const choose = useCallback((index: number, items = passages) => {
    pause();
    const target = items[index]!.start;
    seek(target);
    patch({active:index, passages:items, position:target, loop:true});
  }, [passages, patch, pause, seek]);
  const seekTo = useCallback((seconds: number) => {
    if (loop && (seconds < start || seconds >= end)) patch({loop:false, position:seconds});
    seek(seconds);
  }, [end, loop, patch, seek, start]);
  const jumpToLocation = useCallback((row: Location) => {
    if (row.index !== undefined) choose(row.index);
    else seekTo(row.start);
  }, [choose, seekTo]);
  const rename = (row: Location) => {
    pause();
    setEdit({kind:'edit',row});
  };
  const jump = useCallback((bar: number, step = 0) => {
    const fraction = step / tab.bars[bar]!.stepsPerBar;
    seek(times[bar]! + fraction * (times[bar+1]! - times[bar]!));
  }, [seek, tab.bars, times]);
  const handleAddMarker = useCallback(() => {
    pause();
    setEdit({kind:'add', start: getPosition()});
  }, [getPosition, pause]);
  const handleAddPassageAtPlayhead = useCallback((pos: number) => {
    choose(passages.length, [...passages, nextPassage(passage, duration, pos)]);
  }, [choose, duration, passage, passages]);

  return <div className={styles.stack}>
    <header className={styles.top}>
      <Button icon="chevron_left" variant="ghost" aria-label={t('transcription.title')} onClick={close}/>
      <h1>{project.title}</h1>
      <div className={styles.progress}>
        <progress value={progress} max={1} aria-label={t('ui.progress')} />
        <span>{Math.floor(progress*100)}%</span>
      </div>
      {buffer && project.source.kind === 'wav' && <Button icon="content_cut" size="sm"
        onClick={() => {pause(); setTrimming(true);}}>{t('transcription.trim')}</Button>}
      <Button icon="ios_share" size="sm" onClick={() => { pause(); setSaving(true); }}>{t('transcription.save')}</Button>
    </header>
    {missing}
    <Card className={styles.stack}>
      <div className={styles.split}>
        <div className={styles.row}>
          <Button variant="primary" disabled={!buffer} icon={playing ? 'pause' : 'play_arrow'} onClick={togglePlayback}>
            {t(playing ? 'common.pause' : 'common.play')}
          </Button>
          <PlaybackClock
            position={position}
            duration={duration}
            getPosition={getPosition}
            subscribePosition={subscribePosition}
          />
          <Speed speed={speed} change={speed => patch({speed})}/>
          <label><input type="checkbox" checked={loop} onChange={() => patch({loop:!loop})}/>{t('common.loop')}</label>
        </div>
        <div className={`${styles.fieldGrid} ${styles.rangeFields}`} key={passage.id}>
          <NumericField className={styles.field} label={t('transcription.start')} min={0} max={end-0.25} value={start} change={a => range(a,end)}/>
          <NumericField className={styles.field} label={t('transcription.end')} min={start+0.25} max={duration} value={end} change={b => range(start,b)}/>
        </div>
      </div>
      {error && <p role="alert">{t('transcription.playError')}</p>}
      {buffer && <Waveform buffer={buffer} duration={duration} position={position}
        getPosition={getPosition} subscribePosition={subscribePosition}
        start={start} end={end} onRange={range} onSeek={seekTo} anchors={waveformAnchors}
        rows={rows} jump={jumpToLocation} addMarker={handleAddMarker}/>}
      <div className={styles.split}>
        <div className={styles.passageRow}>
          <label className={`${styles.field} ${styles.passageField}`}>
            <span>{t('transcription.passage')}</span>
            <select className={styles.passage} value={active} onChange={e => choose(+e.target.value)}>
              {passages.map((p,i) => <option key={p.id} value={i}>
                {p.complete ? '✓ ' : ''}{p.name || i+1} · {time(p.start)}–{time(p.end)}
              </option>)}
            </select>
          </label>
          <div className={styles.row}>
            <Button icon="edit" variant="ghost" size="sm" aria-label={t('ui.rename')} title={t('ui.rename')}
              onClick={() => rename(rows.find(r => r.active)!)}/>
            <AddPassageButton
              duration={duration}
              position={position}
              getPosition={getPosition}
              subscribePosition={subscribePosition}
              label={t('transcription.add')}
              onAdd={handleAddPassageAtPlayhead}
            />
            {passages.length > 1 && <Button size="sm" icon="delete" variant="ghost" aria-label={t('common.delete')} title={t('common.delete')}
              onClick={() => {pause(); setRemove({id:passage.id, editedAt:project.editedAt});}}/>}
          </div>
        </div>
        <div className={styles.row}>
          <Button icon={passage.complete ? 'check_circle' : 'radio_button_unchecked'} aria-pressed={passage.complete}
            onClick={() => update({complete:!passage.complete})}>
            {t(passage.complete ? 'transcription.completed' : 'transcription.mark')}
          </Button>
          <Button icon="skip_next" disabled={duration - end < 0.25} onClick={() => {
            const existing = passages.findIndex(p => Math.abs(p.start-end) < 0.001);
            if (existing >= 0) choose(existing);
            else choose(passages.length, [...passages, nextPassage(passage, duration)]);
          }}>{t('transcription.next')}</Button>
        </div>
      </div>
      <LocationList rows={rows} jump={jumpToLocation} edit={rename}/>
    </Card>
    <div className={styles.split}>
      <div className={styles.row}>
        <Button size="sm" aria-pressed={view==='tab'} onClick={() => setView('tab')}>TAB</Button>
        <Button size="sm" aria-pressed={view==='notation'} onClick={() => setView('notation')}>{t('transcription.notation')}</Button>
        <Button size="sm" icon={view==='edit' ? 'check' : 'edit'} aria-pressed={view==='edit'}
          onClick={() => setView(view==='edit' ? 'tab' : 'edit')}>
          {t(view==='edit' ? 'markers.done' : 'ui.editTab')}
        </Button>
        <NumericField key={passage.id} label={t('ramp.bars')} min={minBars} max={Math.max(128, tab.bars.length)}
          decimals={0} value={tab.bars.length} change={n => update({tab:resizePassage(passage,n)})}/>
      </div>
      <Suggestions key={passage.id} buffer={buffer} tab={tab} times={times} editedAt={project.editedAt} pause={pause}
        accept={next => { update({tab:next}); setView('tab'); }}/>
    </div>
    <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
      {(view === 'tab' || view === 'notation') && (
        <LiveTranscriptionScore
          view={view}
          tab={tab}
          times={times}
          position={position}
          getPosition={getPosition}
          subscribePosition={subscribePosition}
          playing={playing}
          jump={jump}
          notationLabel={t('transcription.notation')}
        />
      )}
      {view === 'edit' && <ScoreEditor key={passage.id} tab={tab} anchors={passage.anchors}
        update={(tab, anchors = passage.anchors) => update({tab, anchors})}/>}
    </Suspense>
    <Anchors
      key={passage.id}
      passage={passage}
      times={times}
      position={position}
      getPosition={getPosition}
      subscribePosition={subscribePosition}
      update={update}
    />
    {edit && <LocationEditor project={project} edit={edit} close={() => setEdit(undefined)} update={patch}/>}
    {trimming && buffer && <TrimAudio project={project} buffer={buffer} save={saveClip} close={() => setTrimming(false)}/>}
    {saving && <SavePassage title={passage.name || project.title + ' · ' + (active+1)} tab={tab} close={() => setSaving(false)}/>}
    {remove && <ModalDialog open title={t('common.delete')} onClose={() => setRemove(undefined)}
      footer={<>
        <Button autoFocus onClick={() => setRemove(undefined)}>{t('common.cancel')}</Button>
        <Button variant="danger" disabled={!canDelete} onClick={() => {
          if (!canDelete) return;
          choose(Math.max(0,active-1), passages.filter(p => p.id !== remove.id));
          setRemove(undefined);
        }}>{t('common.delete')}</Button>
      </>}>{t(canDelete ? 'transcription.remove' : 'study.stale')}</ModalDialog>}
  </div>;
}

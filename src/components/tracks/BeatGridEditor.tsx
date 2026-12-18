import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { useNavigationGuard } from '../../state/navigationGuard';
import { computeMasterWaveformPeaks, formatTrackTime } from '../../tracks/audioWaveforms';
import {
  changeMeter, clearBars, findMeterConflict, insertPulse, meterAt, moveBarline, movePulse, nearestPulse,
  parseBeatTime, removePulse, setBarline,
} from '../../tracks/beatGridEdits';
import { buildEffectiveBeats, findBeatStateAtTime } from '../../tracks/beatMapMath';
import { isStemActiveForGuitarMode } from '../../tracks/guitarMix';
import type { SongPracticeMap } from '../../tracks/songMarkersMath';
import type { SongChapter } from '../../tracks/songSectionMath';
import { normalizeTrackLoopRange, type TrackLoopRange } from '../../tracks/trackLoopMath';
import type { BeatMap, BeatMarker, GridMeter, TrackJobRecord } from '../../tracks/types';
import { useBeatGridDraft } from '../../tracks/useBeatGridDraft';
import type { MultiTrackAudioController } from '../../tracks/useMultiTrackAudio';
import { Badge, Button, SegmentedControl } from '../ui/Primitives';
import { BeatGridMeter } from './BeatGridMeter';
import { BeatGridPopover, type BeatGridTarget } from './BeatGridPopover';
import { BeatGridWaveform } from './BeatGridWaveform';
import { MetronomeVolume } from './SmartMetronomeBar';
import styles from './BeatGridEditor.module.css';

interface Props {
  title: string;
  job: TrackJobRecord;
  apiBaseUrl: string;
  audio: MultiTrackAudioController;
  original: BeatMap;
  practice: SongPracticeMap;
  chapters: readonly SongChapter[];
  start: number;
  songVolume: ReactNode;
  clickVolume: number;
  onClickVolumeChange: (volume: number) => void;
  onAudition: (settings: {
    map: BeatMap; loop: TrackLoopRange | null; stem: string; click: boolean;
  }) => void;
  onClose: (saved?: BeatMap, stale?: boolean) => void;
}

const precise = (seconds: number) => formatTrackTime(seconds, { showMilliseconds: true });

function BeatGridHelp() {
  const { t } = useI18n();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const title = t('songs.gridHelp');
  return <>
    <Button ref={trigger} size="sm" variant="ghost" icon="help" aria-label={title} title={title}
      aria-haspopup="dialog" popoverTarget={id} onClick={e => e.currentTarget.focus({ preventScroll: true })} />
    <BeatGridPopover id={id} trigger={trigger} title={title}>
      <dl className={styles.help}>
        <dt>{t('transcription.waveform')}</dt>
        <dd>{t('songs.gridDragHint')}</dd>
        <dt><span aria-hidden="true">◆</span> {t('songs.gridYes')}</dt>
        <dd>{t('songs.gridPinHelp')}</dd>
        <dt>{t('songs.gridOneBar')}</dt>
        <dd>{t('songs.gridUntil')}</dd>
        <dt>{t('songs.gridSample')}</dt>
        <dd>{t('songs.gridLearning')}</dd>
      </dl>
    </BeatGridPopover>
  </>;
}

function TransportTime({ audio }: { audio: MultiTrackAudioController }) {
  const time = useSyncExternalStore(audio.subscribeTime, audio.getCurrentTime);
  return <span className={styles.timestamp}>{precise(time)}
    <span> / {formatTrackTime(audio.duration)}</span></span>;
}

const milliseconds = (seconds: number) => Math.round(seconds * 1000) / 1000;

export function BeatGridEditor({
  title, job, apiBaseUrl, audio, original, practice, chapters, start,
  songVolume, clickVolume, onClickVolumeChange, onAudition, onClose,
}: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLElement>(null);
  const pinPanel = useRef<HTMLFieldSetElement>(null);
  const meterPanel = useRef<HTMLFieldSetElement>(null);
  useViewportClearanceMaxHeight({ active: true, scrollContainerRef: body, gapPx: 0 });
  const { setGuard, guardAction } = useNavigationGuard();
  const draft = useBeatGridDraft(apiBaseUrl, job.id, original, practice, start, onClose);
  const { map, grid, selected, reviewing, saving, dirty, edit, select } = draft;
  const pulse = grid.pulses[selected]!;
  const time = pulse.time;
  const marker = useMemo(() => map.beats.find(b => b.time === time), [map, time]);
  const pattern = meterAt(grid, time);
  const hasBoundary = grid.boundaries.includes(time);
  const [target, setTarget] = useState<(BeatGridTarget & { clear?: boolean }) | null>(null);
  const [click, setClick] = useState(true);
  const [stem, setStem] = useState('');
  const [loop, setLoop] = useState<TrackLoopRange | null>(null);
  const [useExample, setUseExample] = useState(true);
  const [showGuides, setShowGuides] = useState(false);
  const locked = reviewing || saving;
  const playingBeats = useMemo(() => buildEffectiveBeats(map), [map]);
  const live = useSyncExternalStore(audio.subscribeTime,
    () => findBeatStateAtTime(playingBeats, audio.getCurrentTime()));
  const { hasSplitGuitar, guitarMode, getDecodedBuffers, waveforms } = audio;
  const buffers = useMemo(() => {
    const decoded = getDecodedBuffers();
    return job.stems.filter(s => stem ? s.id === stem : isStemActiveForGuitarMode(s, hasSplitGuitar, guitarMode))
      .map(s => decoded[s.id]).filter((buffer): buffer is AudioBuffer => !!buffer);
  }, [getDecodedBuffers, job.stems, stem, hasSplitGuitar, guitarMode]);
  const overview = useMemo(() => stem ? waveforms[stem] :
    computeMasterWaveformPeaks(waveforms, job.stems, guitarMode, hasSplitGuitar),
  [waveforms, job.stems, guitarMode, hasSplitGuitar, stem]);
  const guides = useMemo(() => {
    const labels = practice.sections.flatMap(section => {
      const start = practice.markers.find(m => m.id === section.startMarkerId);
      return start ? [{ time: start.time, label: section.name }] : [];
    });
    if (showGuides) labels.push(...chapters.map(c => ({ time: c.startTime, label: c.label })));
    return labels.sort((a, b) => a.time - b.time);
  }, [practice, chapters, showGuides]);
  const boundaries = useMemo(() => Array.from(new Set([...grid.boundaries, ...grid.section_edges])), [grid]);

  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    if (!dirty && !reviewing) return;
    const key = 'beat-grid-editor';
    setGuard({
      isDirty: true, title: t('guard.title'), message: t('guard.message'),
      onDiscard: () => {},
    }, key);
    return () => setGuard(null, key);
  }, [dirty, reviewing, setGuard, t]);

  useEffect(() => {
    onAudition({ map, click, loop, stem });
  }, [map, click, loop, stem, onAudition]);

  function close() {
    if (saving) return;
    if (reviewing || draft.analyzing) draft.cancelProposal();
    else guardAction(() => onClose(undefined, draft.stale));
  }

  function seek(at: number) {
    const next = loop && at >= loop.startTime && at < loop.endTime ? loop : null;
    setLoop(next);
    audio.seek(at, next);
  }

  function playRange(from: number, to: number) {
    const next = normalizeTrackLoopRange(from, to, audio.duration);
    setLoop(next);
    audio.seek(next?.startTime ?? from, next);
  }

  function move(index: number, target: number) {
    if (locked) return;
    const at = milliseconds(target);
    if (at === milliseconds(grid.pulses[index]!.time)) return;
    const next = movePulse(grid, index, at, Math.min(audio.duration, original.duration_seconds));
    if (next === grid) draft.setMessage(t('songs.gridInvalid'));
    else edit(next, index);
  }

  function add(position: number) {
    setTarget(null);
    const at = Math.min(milliseconds(position), original.duration_seconds);
    const next = insertPulse(grid, at);
    if (next === grid) draft.setMessage(t('songs.gridInvalid'));
    else edit(next, nearestPulse(next.pulses, at));
  }

  function remove() {
    setTarget(null);
    edit(removePulse(grid, selected), Math.min(selected, grid.pulses.length - 2));
  }

  function jump(step: number) {
    const next = selected + step;
    if (!grid.pulses[next]) return;
    select(next);
    seek(grid.pulses[next].time);
  }

  function reviewAt(at: number) {
    draft.setReviewTime(at);
    seek(at);
  }

  function jumpChange(forward: boolean) {
    const order = forward ? draft.changes : [...draft.changes].reverse();
    const change = order.find(({ at }) => forward ? at > draft.cursor : at < draft.cursor) ?? order[0];
    if (change) reviewAt(change.at);
  }

  function toggleLoop() {
    if (loop) { setLoop(null); return; }
    const from = marker?.unmeasured ? time :
      grid.pulses.slice(0, selected + 1).reverse().find(p => p.downbeat)?.time ?? time;
    const to = grid.pulses.find(p => p.time > time && p.downbeat)?.time ??
      (marker?.unmeasured ? grid.pulses[selected + 4]?.time : undefined) ?? audio.duration;
    playRange(from, to);
  }

  function shortcuts(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.defaultPrevented || e.nativeEvent.isComposing ||
      (e.target instanceof Element && e.target.closest('input, select, textarea, [role="radio"], [role="slider"]'))) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key !== 'z') return;
      draft.step(e.shiftKey ? 1 : -1);
    } else if (key === ' ' && !(e.target instanceof HTMLButtonElement)) audio.togglePlay();
    else if (key === 'l') toggleLoop();
    else if (key === 'arrowright' || key === 'arrowleft') {
      const delta = key === 'arrowright' ? 1 : -1;
      if (e.altKey) jump(delta);
      else move(selected, time + delta * (e.shiftKey ? 0.01 : 0.001));
    } else if (key === 'delete' || key === 'backspace') remove();
    else return;
    e.preventDefault();
  }

  const conflict = useMemo(() => draft.conflicts.length ? findMeterConflict(grid) : undefined,
    [grid, draft.conflicts.length]);
  const sampleStatus = draft.exampleUsed == null ? '' :
    t(draft.exampleUsed ? 'songs.gridSampleUsed' : 'songs.gridSampleSkipped');
  const status = conflict ? t('songs.gridClash', {
    meter: conflict.meter.beats + '/' + conflict.meter.unit,
    start: precise(conflict.meter.time), pin: precise(grid.pulses[conflict.pin]!.time),
  }) : draft.message || draft.error || draft.conflicts[0] || draft.analysisError;

  function goToConflict(index: number, panel: HTMLFieldSetElement | null) {
    jump(index - selected);
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: 'nearest' });
  }

  function beatLabel(beat: BeatMarker) {
    if (beat.unmeasured && !beat.is_downbeat) return t('songs.gridUnassigned');
    return t('songs.gridBarBeat', { bar: beat.bar_index + 1, beat: beat.beat_in_bar });
  }

  function reviewLabel(beat?: BeatMarker) {
    if (!beat) return '–';
    return beat.is_downbeat && !beat.unmeasured ? t('songs.barMeter', {
      bar: beat.bar_index + 1, meter: beat.beats_per_bar, unit: beat.beat_unit ?? 4,
    }) : beatLabel(beat);
  }

  function resetBars(first?: number) {
    setTarget(null);
    edit(clearBars(grid, first));
  }

  const timeTitle = pulse.source_time == null ? undefined
    : t('songs.gridDetected') + ' · ' + precise(pulse.source_time);
  const beatControls = <>
    <div className={styles.row}>
      <input className={styles.stamp} title={timeTitle} aria-label={t('tabs.time')} key={time} defaultValue={precise(time)}
        onBlur={e => {
          if (e.target.value === precise(time)) return;
          const at = parseBeatTime(e.target.value);
          e.target.value = precise(time);
          if (at == null) draft.setMessage(t('songs.gridInvalid'));
          else move(selected, at);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.value = precise(time); e.currentTarget.blur(); }
        }} />
      {[-10, -1, 1, 10].map(ms => <Button size="sm" key={ms}
        onClick={() => move(selected, time + ms / 1000)}>
        {ms > 0 ? '+' : '−'}{Math.abs(ms)} ms
      </Button>)}
    </div>
    <div className={styles.row}>
      <Button size="sm" icon="first_page" onClick={() => edit(setBarline(grid, selected, !pulse.downbeat))}>
        {t(pulse.downbeat ? 'songs.gridRemoveOne' : grid.rebuild_bars ? 'songs.gridPinStart' : 'songs.gridMakeOne')}
      </Button>
      {(!grid.rebuild_bars || pulse.downbeat || pulse.pinned) && (
        <Button size="sm" aria-pressed={pulse.pinned} title={t('songs.gridPinHelp')}
          onClick={() => edit(setBarline(grid, selected, pulse.downbeat, !pulse.pinned))}>
          {pulse.pinned && <span aria-hidden="true">◆</span>}{t(pulse.pinned ? 'songs.gridUnpin' : 'songs.gridPin')}
        </Button>
      )}
      <Button size="sm" icon="bookmark_add" aria-pressed={hasBoundary}
        onClick={() => edit({ ...grid, boundaries: hasBoundary ? grid.boundaries.filter(t => t !== time)
          : [...grid.boundaries, time].sort((a, b) => a - b) })}>
        {t(hasBoundary ? 'songs.gridNoBoundary' : 'songs.gridBoundary')}
      </Button>
    </div>
    <div className={styles.row}>
      <Button size="sm" icon="add" onClick={() => add(audio.getCurrentTime())}>{t('songs.gridAdd')}</Button>
      <Button size="sm" variant="ghost" icon="remove" disabled={grid.pulses.length <= 2}
        onClick={remove}>{t('songs.gridRemove')}</Button>
      <Button size="sm" variant="ghost" onClick={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        setTarget({ x: rect.left, y: rect.bottom, time, index: selected, clear: true });
      }}>{t('songs.gridClearBars')}</Button>
    </div>
  </>;
  const meterProps = {
    meter: pattern, time, beat: marker, rebuilding: grid.rebuild_bars,
    suggestion: pulse.downbeat ? pulse.inferred_meter : undefined,
    change: (meter?: GridMeter) => edit(changeMeter(grid, time, meter)),
  };
  return (
    <dialog ref={dialog} className={styles.editor} aria-labelledby="beat-grid-title"
      onCancel={e => { e.preventDefault(); close(); }} onKeyDown={shortcuts}>
      <header className={styles.header}>
        <div className={styles.title}>
          <h2 id="beat-grid-title">{t('songs.editBeatGrid')}</h2>
          <BeatGridHelp />
          <span title={title}>{title}</span>
        </div>
        <div className={styles.row}>
          {!reviewing && <>
            <Button size="sm" icon="undo" aria-label={t('common.undo')} title={t('common.undo')}
              disabled={saving || !draft.canUndo} onClick={() => draft.step(-1)} />
            <Button size="sm" icon="redo" aria-label={t('common.redo')} title={t('common.redo')}
              disabled={saving || !draft.canRedo} onClick={() => draft.step(1)} />
          </>}
          <Button size="sm" variant={reviewing ? 'secondary' : 'ghost'} onClick={close} disabled={saving}>
            {t(reviewing ? 'songs.gridBack' : 'common.cancel')}
          </Button>
          {reviewing ? (
            <Button size="sm" variant="primary" icon="check"
              disabled={!draft.ready || draft.compare} onClick={draft.keepProposal}>
              {t('songs.gridKeep')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon="check"
              disabled={!dirty || !draft.ready} onClick={() => void draft.save()}>
              {t(saving ? 'songs.gridSaving' : 'tabs.applyMeter')}
            </Button>
          )}
        </div>
      </header>
      {status ? (
        <div className={styles.notice} role="alert">
          <span>{status}</span>
          {conflict && <>
            <Button size="sm" onClick={() => goToConflict(conflict.start, meterPanel.current)}>
              {t('songs.gridGoMeter')}
            </Button>
            <Button size="sm" onClick={() => goToConflict(conflict.pin, pinPanel.current)}>
              {t('songs.gridGoPin')}
            </Button>
          </>}
          {draft.error && <Button size="sm" onClick={draft.retry}>{t('common.retry')}</Button>}
        </div>
      ) : (draft.analyzing || draft.noChanges || sampleStatus) && (
        <div className={styles.notice} role="status">
          {draft.analyzing && <span>{t('songs.gridAnalyzing')}</span>}
          {draft.noChanges && <span>{t('songs.gridNoChanges')}</span>}
          {sampleStatus && <span>{sampleStatus}</span>}
          {draft.noChanges && (
            <Button size="sm" onClick={draft.cancelProposal}>{t('common.close')}</Button>
          )}
        </div>
      )}
      <main className={styles.body} ref={body}>
        <div className={styles.transport}>
          <div className={styles.row}>
            <Button size="sm" variant="primary" icon={audio.isPlaying ? 'pause' : 'play_arrow'}
              onClick={audio.togglePlay}>{t(audio.isPlaying ? 'common.pause' : 'common.play')}</Button>
            <Button size="sm" icon="stop" aria-label={t('common.stop')} onClick={() => audio.stop()} />
            <Button size="sm" icon="repeat" aria-pressed={!!loop} onClick={toggleLoop}>
              {t('common.loop')}
            </Button>
            <div className={styles.nudges}>
              <Button size="sm" title={t('songs.gridNudgeBack')} aria-label={t('songs.gridNudgeBack')}
                onClick={() => audio.nudge(-0.02)}>{t('recorder.msValue', { ms: '−20' })}</Button>
              <Button size="sm" title={t('songs.gridNudgeForward')} aria-label={t('songs.gridNudgeForward')}
                onClick={() => audio.nudge(0.02)}>{t('recorder.msValue', { ms: '+20' })}</Button>
            </div>
            <TransportTime audio={audio} />
            {live && <Badge tone="accent">
              {live.unmeasured
                ? live.isDownbeat ? t('songs.gridBarBeat', { bar: live.barIndex + 1, beat: 1 }) : t('songs.gridUnassigned')
                : t('songs.barMeter', { bar: live.barIndex + 1, meter: live.beatsPerBar, unit: live.beatUnit ?? 4 })}
            </Badge>}
            <label>{t('common.speed')}
              <select value={Math.round(audio.playbackRate * 100)}
                onChange={e => audio.setPlaybackRate(Number(e.target.value) / 100)}>
                {Array.from(new Set([50, 65, 75, 85, 100, 110, 125, Math.round(audio.playbackRate * 100)]))
                  .sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}%</option>)}
              </select>
            </label>
          </div>
          <div className={styles.row}>
            <select aria-label={t('songs.stemsHeading')} value={stem} onChange={e => setStem(e.target.value)}>
              <option value="">{t('songs.gridFullMix')}</option>
              {job.stems.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            {songVolume}
            <div className={styles.clickControls}>
              <Button size="sm" icon="timer" aria-pressed={click} onClick={() => setClick(!click)}>
                {t('songs.clickShort')}
              </Button>
              <MetronomeVolume compact volume={clickVolume} onChange={onClickVolumeChange} />
            </div>
            {!!chapters.length && <Button size="sm" aria-pressed={showGuides} onClick={() => setShowGuides(!showGuides)}>
              {t('songs.gridGuides')}
            </Button>}
          </div>
        </div>
        <BeatGridWaveform duration={audio.duration} getCurrentTime={audio.getCurrentTime} subscribeTime={audio.subscribeTime}
          buffers={buffers} overview={overview} pulses={grid.pulses} beats={map.beats}
          focus={draft.cursor} proposed={draft.compare ? undefined : draft.changes}
          selected={selected} onSelect={select} onMove={move}
          onContext={locked ? undefined : point => {
            if (draft.analyzing) draft.cancelProposal();
            if (point.index !== null) select(point.index);
            setTarget(point);
          }}
          onMoveBar={(from, to) => edit(moveBarline(grid, from, to), to)}
          onSeek={seek} loop={loop ? { start: loop.startTime, end: loop.endTime } : null}
          onLoop={playRange}
          guides={guides} boundaries={boundaries} playing={audio.isPlaying}>
          <div className={styles.analysis} data-preview={reviewing}>
            {reviewing ? <>
              <span className={styles.proposed} role="status">◇ {t('songs.gridChanges', { count: draft.changes.length })}</span>
              <Button size="sm" icon="chevron_left" aria-label={t('session.prevBlock')}
                disabled={!draft.changes.length} onClick={() => jumpChange(false)} />
              <Button size="sm" icon="chevron_right" aria-label={t('common.next')}
                disabled={!draft.changes.length} onClick={() => jumpChange(true)} />
              <SegmentedControl ariaLabel={t('ui.tonePreview')} value={draft.compare ? 'current' : 'proposed'}
                options={[
                  { value: 'current', label: t('songs.currentModelBadge') },
                  { value: 'proposed', label: t('songs.gridProposed') },
                ]}
                onChange={v => draft.setCompare(v === 'current')} />
            </> : <>
              {loop && (
                <label className={styles.checkbox} title={t('songs.gridLearning')}>
                  <input type="checkbox" aria-description={t('songs.gridLearning')} checked={useExample}
                    onChange={e => setUseExample(e.target.checked)} />
                  {t('songs.gridSample')}
                </label>
              )}
              <Button size="sm" className={styles.end} icon="auto_awesome"
                disabled={!draft.ready} onClick={() => {
                  setTarget(null);
                  draft.analyze(loop && useExample ? {
                    example_start: loop.startTime, example_end: loop.endTime,
                  } : undefined);
                }}>
                {t('songs.reanalyze')}
              </Button>
            </>}
          </div>
        </BeatGridWaveform>
        {target && !locked && (
          <BeatGridPopover target={target} onClose={() => setTarget(null)}
            title={target.clear ? t('songs.gridClearBars') : target.index === null || (marker?.unmeasured && !marker.is_downbeat)
              ? precise(target.time) : marker ? beatLabel(marker) : t('songs.gridSelected')}>
            {target.clear ? <>
              <span>{t('songs.gridClearBarsHint')}</span>
              <Button size="sm" variant="primary" onClick={() => resetBars(selected)}>
                {t('songs.gridStartHere')} · {precise(time)}
              </Button>
              <div className={styles.row}>
                <Button size="sm" onClick={() => resetBars()}>{t('songs.gridClearAll')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setTarget(null)}>{t('common.cancel')}</Button>
              </div>
            </> : target.index === null ? (
              <Button size="sm" icon="add" onClick={() => add(target.time)}>{t('songs.gridInsertHere')}</Button>
            ) : <>
              {beatControls}
              <BeatGridMeter {...meterProps} compact />
            </>}
          </BeatGridPopover>
        )}
        {reviewing ? (
          <div className={styles.review}>
            {draft.changes.map(({ at, from, to, timingOnly, accentsOnly }) => (
              <Button key={at} size="sm" aria-pressed={draft.cursor === at} onClick={() => reviewAt(at)}>
                <span className={styles.timestamp}>{precise(at)}</span>
                {reviewLabel(from)}
                <span className={styles.fine}>→</span>
                {timingOnly ? t('rhythm.telemetryTitle') : accentsOnly ? t('songs.gridAccents') : reviewLabel(to)}
              </Button>
            ))}
          </div>
        ) : <div className={styles.inspectors}>
          <fieldset ref={pinPanel} tabIndex={-1} disabled={saving}>
            <div className={styles.row}>
              <strong>{t('songs.gridSelected')}</strong>
              {marker && <Badge>{beatLabel(marker)}</Badge>}
              <Button size="sm" className={styles.end} icon="chevron_left" aria-label={t('session.prevBlock')}
                disabled={!selected} onClick={() => jump(-1)} />
              <Button size="sm" icon="chevron_right" aria-label={t('common.next')}
                disabled={selected === grid.pulses.length - 1} onClick={() => jump(1)} />
            </div>
            {beatControls}
          </fieldset>
          <fieldset ref={meterPanel} tabIndex={-1} disabled={saving}>
            <BeatGridMeter {...meterProps}
              active={audio.isPlaying && live?.barIndex === marker?.bar_index && live ? live.beatInBar - 1 : undefined} />
          </fieldset>
        </div>}
      </main>
    </dialog>
  );
}

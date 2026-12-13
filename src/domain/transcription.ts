import { materialHeader, newId, newStudy, type Study, type TabMaterial } from './studies';
import { validateMaterial } from './studyValidation';
import { createEmptyBar, type CustomTabDocument } from './tabBuilder';
import type { TabBar, TabColumn, TabNote } from './tabModel';
import type { GuitarTuningConfig } from './tuning';
import type { InstrumentFamily } from './modes/types';
import type { TranscriptionSource } from '../tracks/transcriptionAudio';
import { SONG_MARKER_COLORS, type SongMarker } from '../tracks/songMarkersMath';

export interface Passage {
  id: string;
  name?: string;
  start: number;
  end: number;
  complete: boolean;
  tab: TabMaterial;
  /** Absolute seconds at the start of an interior bar. Endpoints are the loop edges. */
  anchors: Record<number, number>;
}

export interface Transcription {
  id: string;
  updatedAt: string;
  /** Stays fixed while listening to an unchanged score. */
  editedAt: string;
  source: TranscriptionSource;
  duration: number;
  title: string;
  position: number;
  loop: boolean;
  speed: number;
  passages: Passage[];
  markers?: SongMarker[];
  active: number;
}
export type TranscriptionRecord = Transcription | {id: string; updatedAt: string; deleted: true};

/** Replacing the recording must preserve every saved location. */
export function fitsClip(project: Transcription, start: number, end: number) {
  return project.passages.every(p => p.start >= start && p.end <= end)
    && !project.markers?.some(m => m.time < start || m.time > end);
}

export function clipProject(project: Transcription, source: TranscriptionSource,
  start: number, end: number, copy: boolean, title: string): Transcription {
  const target = project.passages[project.active]!;
  if (target.start < start || target.end > end || (!copy && !fitsClip(project, start, end))) {
    throw new RangeError('Clip would discard a saved location');
  }
  // A frame-aligned 250 ms clip can lose a fraction of a sample on subtraction.
  const span = end - start;
  const duration = span < 0.25 && span >= 0.25 - 1e-8 ? 0.25 : span;
  const relative = (time: number) => time === end ? duration : time - start;
  const passages = (copy ? [structuredClone(target)] : project.passages).map(p => ({
    ...p, id:copy ? newId('passage') : p.id,
    start:p.start-start, end:relative(p.end),
    anchors:Object.fromEntries(Object.entries(p.anchors).map(([bar,time]) => [bar, time-start])),
  }));
  const markers = project.markers?.filter(m => m.time >= start && m.time <= end)
    .map(m => ({...m, time:relative(m.time)}));
  return {...project, id:copy ? newId('transcription') : project.id,
    active:copy ? 0 : project.active, duration, position:target.start-start,
    title, source, loop:true, passages, markers};
}

export function newTranscription(source: TranscriptionSource, duration: number,
  instrument: InstrumentFamily, tuning: GuitarTuningConfig, tempo = 120): Transcription {
  const title = source.name.replace(/\.wav$/i, '').trim().slice(0, 160) || 'TAB';
  const bpm = Number.isFinite(tempo) ? Math.max(20, Math.min(400, Math.round(tempo))) : 120;
  const tab: TabMaterial = {
    ...materialHeader(instrument, title), kind: 'tab', tuning, capo: 0, bpm,
    bars: [createEmptyBar(0), createEmptyBar(1)],
  };
  const now = new Date().toISOString();
  return {
    id: newId('transcription'), updatedAt: now, editedAt: now, source, title, duration,
    position: 0, loop: true, speed: 1, active: 0,
    passages: [{id: newId('passage'), start: 0, end: Math.min(duration, 480 / bpm), complete: false, tab, anchors: {}}],
  };
}

function emptyMeasure({beats = 4, beatType, stepsPerBar, bpm}: TabBar, index: number): TabBar {
  return {
    index, barNumber:index+1, beats, beatType, stepsPerBar, bpm,
    columns:Array.from({length:stepsPerBar}, (_,stepInBar) => ({
      id:`b${index}-s${stepInBar}`, barIndex:index, stepInBar, notes:[],
    })),
  };
}

/** Only the TAB editor may delete a bar containing authored content. */
export function minimumBars({tab, anchors}: Passage): number {
  const anchored = Math.max(0, ...Object.keys(anchors).map(Number));
  for (let i = tab.bars.length - 1; i > anchored; i--) {
    const bar = tab.bars[i]!;
    const {index, barNumber, beats, beatType, stepsPerBar, columns, ...markers} = bar;
    const previous = tab.bars[i-1]!;
    if (index !== i || (barNumber !== undefined && barNumber !== i+1) || Object.values(markers).some(Boolean)
      || beats !== previous.beats || beatType !== previous.beatType || stepsPerBar !== previous.stepsPerBar
      || columns.some(({notes, id: _id, barIndex: _bar, stepInBar: _step, ...marks}) =>
        notes.length || Object.values(marks).some(Boolean))) return i+1;
  }
  return anchored+1;
}

export function resizePassage(passage: Passage, count: number): TabMaterial {
  const {tab} = passage;
  if (!Number.isInteger(count) || count < minimumBars(passage) || count > 128) return tab;
  const template = { ...tab.bars.at(-1)!, bpm: undefined };
  const bars = Array.from({length:count}, (_,i) => tab.bars[i] ?? emptyMeasure(template, i));
  return {...tab, bars};
}

/** Carry the rhythmic grid and tuning forward without copying any notes or annotations. */
export function nextPassage(current: Passage, duration: number, start = current.end): Passage {
  const {tab} = current;
  const bars = tab.bars.map(emptyMeasure);
  return {id: newId('passage'), start, end: Math.min(duration, start + current.end - current.start),
    complete: false, anchors: {}, tab: {...tab, ...materialHeader(tab.instrument, tab.title), bars}};
}

export function completion(project: Transcription) {
  let through = 0, seconds = 0;
  for (const {start, end} of project.passages.filter(p => p.complete).sort((a,b) => a.start - b.start)) {
    seconds += Math.max(0, end - Math.max(start, through));
    through = Math.max(through, end);
  }
  return Math.min(1, seconds / project.duration);
}

export function validAnchors({start, end, tab, anchors}: Passage): boolean {
  let previous = start;
  return !!anchors && typeof anchors === 'object' && !Array.isArray(anchors)
    && Object.entries(anchors).every(([bar, time]) => {
      if (!/^[1-9]\d*$/.test(bar) || +bar >= tab.bars.length || !Number.isFinite(time)
        || time <= previous || time >= end) return false;
      previous = time;
      return true;
    });
}

export function validProject(raw: unknown, validSource: (source: unknown) => boolean): raw is Transcription {
  const p = raw as Transcription;
  return !!p && typeof p.id === 'string' && /^transcription-[a-z0-9-]+$/.test(p.id)
    && typeof p.updatedAt === 'string' && Number.isFinite(Date.parse(p.updatedAt))
    && typeof p.editedAt === 'string' && Number.isFinite(Date.parse(p.editedAt))
    && typeof p.title === 'string' && !!p.title.trim() && p.title.length <= 200
    && validSource(p.source) && Number.isFinite(p.duration) && p.duration >= 0.25
    && Number.isFinite(p.position) && p.position >= 0 && p.position <= p.duration
    && Number.isFinite(p.speed) && p.speed >= 0.25 && p.speed <= 2 && typeof p.loop === 'boolean'
    && (p.markers === undefined || (Array.isArray(p.markers) && p.markers.every(m =>
      m && typeof m.id === 'string' && m.id && typeof m.label === 'string' && m.label.length <= 64
      && SONG_MARKER_COLORS.includes(m.color) && Number.isFinite(m.time) && m.time >= 0 && m.time <= p.duration)
      && new Set(p.markers.map(m => m.id)).size === p.markers.length))
    && Array.isArray(p.passages) && Number.isInteger(p.active) && !!p.passages[p.active]
    && p.passages.every(row => row && typeof row.id === 'string' && row.id && typeof row.complete === 'boolean'
      && (row.name === undefined || (typeof row.name === 'string' && row.name.length <= 80))
      && Number.isFinite(row.start) && row.start >= 0 && Number.isFinite(row.end)
      && row.end <= p.duration && row.end - row.start >= 0.25 - 1e-8
      && row.tab?.kind === 'tab' && !!row.tab.tuning && validateMaterial(row.tab) && validAnchors(row))
    && new Set(p.passages.map(row => row.id)).size === p.passages.length;
}

/** Interpolate by musical duration between consecutive anchors, including meter and tempo changes. */
export function barTimes({tab, anchors, start, end}: Passage): number[] {
  const times = [start];
  let bpm = tab.bpm;
  const offsets = [0];
  for (const bar of tab.bars) {
    bpm = bar.bpm ?? bpm;
    offsets.push(offsets.at(-1)! + (bar.beats ?? 4) / (bar.beatType ?? 4) / bpm);
  }
  let left = 0;
  for (let right = 1; right < offsets.length; right++) {
    const at = right === tab.bars.length ? end : anchors[right];
    if (at === undefined) continue;
    for (let i = left + 1; i < right; i++) {
      const ratio = (offsets[i]! - offsets[left]!) / (offsets[right]! - offsets[left]!);
      times.push(times[left]! + ratio * (at - times[left]!));
    }
    times.push(at);
    left = right;
  }
  return times;
}

export function scoreCursor(tab: TabMaterial, times: number[], seconds: number) {
  if (seconds < times[0]! || seconds > times.at(-1)!) return {bar: -1, step: -1};
  const next = times.findIndex(time => time > seconds);
  const bar = next < 0 ? tab.bars.length - 1 : next - 1;
  const count = tab.bars[bar]!.stepsPerBar;
  const start = times[bar]!;
  const span = times[bar+1]! - start;
  const step = (seconds - start) / span * count;
  // Inverting a seek can yield e.g. 1.9999999999999993 at the start of step 2.
  const nearest = Math.round(step);
  const index = start + nearest / count * span === seconds ? nearest : Math.floor(step);
  return {bar, step: Math.min(count - 1, index)};
}

/** Match the audition to recorded downbeats. Keep these tempo marks out of the authored TAB. */
export function audition(tab: TabMaterial, bars: TabBar[], times: number[]): TabMaterial {
  const tempos = bars.map(({beats = 4, beatType = 4}, i) => {
    const seconds = times[i+1]! - times[i]!;
    return Math.max(20, Math.min(400, Math.round(240 * beats / (beatType * seconds))));
  });
  return {...tab, bpm:tempos[0]!, bars:bars.map((bar,i) => ({
    ...bar, bpm:i && tempos[i] !== tempos[i-1] ? tempos[i] : undefined,
  }))};
}

function occupiedSteps(column: TabColumn) {
  return Math.max(column.restDurationSteps ?? 0, ...column.notes.map(n => n.durationSteps ?? 1));
}

/** The review editor can lengthen notes over the rests inferred during extraction.
 * Fit those rests to the silence left after merging all attacks and sustains. */
function fitSuggestedRests(columns: TabColumn[], draft: TabColumn[]) {
  let freeAt = 0, restEnd = 0;
  for (let step = 0; step < columns.length; step++) {
    const col = columns[step]!;
    const rest = draft[step]?.restDurationSteps;
    if (rest) restEnd = Math.min(columns.length, step + rest);
    freeAt = Math.max(freeAt, step + occupiedSteps(col));
    if (step < freeAt || step >= restEnd) continue;
    freeAt = step + 1;
    while (freeAt < restEnd && !occupiedSteps(columns[freeAt]!) && !draft[freeAt]?.restDurationSteps) freeAt++;
    columns[step] = { ...draft[step], ...col, restDurationSteps: freeAt - step };
  }
}

/** Add attacks only in free slots. Protect sustained notes, explicit rests and authored markings. */
export function fillGaps(tab: TabMaterial, proposed: TabBar[]): TabMaterial {
  const accepted = new Map<number, { note: TabNote; at: number; end: number }>();
  let offset = 0;
  const bars = tab.bars.map((bar, i) => {
    const start = offset;
    offset += bar.stepsPerBar;
    const suggestion = proposed[i];
    if (!suggestion || bar.stepsPerBar !== suggestion.stepsPerBar) return bar;
    const columns = [...bar.columns];
    let changed = false;
    let busyUntil = 0, limit = 0;
    for (let step = 0; step < bar.stepsPerBar; step++) {
      const col = bar.columns[step]!;
      const draft = suggestion.columns[step];
      busyUntil = Math.max(busyUntil, step + occupiedSteps(col));
      if (step < busyUntil || !draft?.notes.length) continue;
      if (limit <= step) {
        limit = step + 1;
        while (limit < columns.length && !occupiedSteps(bar.columns[limit]!)) limit++;
      }
      const notes: TabNote[] = [];
      const at = start + step;
      for (const n of draft.notes) {
        const prev = accepted.get(n.stringIndex);
        if (prev?.at === at) continue;
        // A blocked or shortened attack must not leave an orphan tie in the next bar.
        if (n.tied && (prev?.end !== at || prev.note.fret !== n.fret)) continue;
        if (prev && prev.end > at) prev.note.durationSteps = at - prev.at;
        const durationSteps = Math.min(n.durationSteps ?? 1, limit - step);
        const note = { ...n, durationSteps };
        notes.push(note);
        accepted.set(n.stringIndex, { note, at, end: at + durationSteps });
      }
      if (!notes.length) continue;
      changed = true;
      columns[step] = {
        ...draft, ...col, notes, restDurationSteps: undefined,
        isPalmMuted: col.isPalmMuted || draft.isPalmMuted,
      };
    }
    if (!changed) return bar;
    fitSuggestedRests(columns, suggestion.columns);
    return {...bar, columns};
  });
  return {...tab, bars};
}

export function passageStudy(tab: TabMaterial): Study {
  return {
    ...newStudy(tab.instrument), title: tab.title, tab, tuning: tab.tuning,
    strings: tab.tuning.midiNotes.map((_,i) => i+1), views: ['tab'],
    meters: tab.bars.map(({beats = 4, beatType = 4}) => ({beats, unit: beatType, groups: [beats]})),
    bpm: Math.min(400, Math.max(20, tab.bpm)), countIn: 0, click: false,
  };
}

export function passageDocument({title, instrument, bpm, tuning, bars, capo}: TabMaterial): CustomTabDocument {
  const now = new Date().toISOString();
  return {id: newId('tab'), title, artist: '', folderId: null, bpm, tuning, bars: structuredClone(bars),
    role: instrument === 'bass' ? 'bass' : 'lead', capo, createdAt: now, updatedAt: now};
}

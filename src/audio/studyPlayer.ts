import { getSharedAudioContext, unlockAudioContextSynchronously } from './audioContext';
import { TabPlaybackEngine } from './guitarSynth';
import { triggerMetronomeClick } from './clickSynth';
import { resolveStudy, ticks, type StudyFrame, type StudyRange, type StudyTimeline } from '../domain/studyTimeline';
import type { Study } from '../domain/studyTypes';
import type { TabBar, TabColumn } from '../domain/tabModel';
import type { PracticeData } from '../domain/types';

export interface Cursor {
  timeline: StudyTimeline;
  pass: number;
  bar: number;
  step: number;
  pulse: number;
  beat: number;
  chord: number;
  notes: number[];
  count?: number;
}

// Preserve absolute bar indices and keep the full score visible. The synth
// follows ties by scanning ahead, so only give it bars through the last beat.
export function studyAudioBars(bars: TabBar[], range?: StudyRange) {
  return range && range.to + 1 < bars.length ? bars.slice(0, range.to + 1) : bars;
}

function hasPriorLoopAttackOnString(
  bars: TabBar[],
  loopStartBar: number,
  barIndex: number,
  step: number,
  stringIndex: number,
): boolean {
  for (let b = barIndex; b >= loopStartBar; b--) {
    const cols = bars[b]?.columns;
    if (!cols) continue;
    const end = b === barIndex ? step - 1 : cols.length - 1;
    for (let s = end; s >= 0; s--) {
      if (cols[s]?.notes.some(n => n.stringIndex === stringIndex)) return true;
    }
  }
  return false;
}

/**
 * The score labels the start of a slur. Only its landing needs a soft attack.
 * Read unmodified notes in this transposed pass, never outside its loop range.
 */
export function studyAttackColumn(timeline: StudyTimeline, barIndex: number, step: number): TabColumn | undefined {
  const bars = timeline.tab?.bars;
  const bar = bars?.[barIndex];
  const column = bar?.columns[step];
  if (!bars || !bar || !column?.notes.length) return column;

  // Empty subdivisions can belong to a held note. A rest or any intervening
  // attack (including one on a different string) breaks the connection.
  const loopStartBar = timeline.bars[0]!.index;
  const previous = barIndex > loopStartBar ? bars[barIndex - 1] : undefined;
  let source: TabColumn | undefined;
  let distance = 0;
  if (!column.pickStroke && !column.isPalmMuted) {
    do {
      distance++;
      const i = step - distance;
      source = i >= 0 ? bar.columns[i] : previous?.columns.at(i);
    } while (source && !source.notes.length && !source.restDurationSteps);
  }

  const notes = column.notes.map(note => {
    const tied = note.tied
      ? hasPriorLoopAttackOnString(bars, loopStartBar, barIndex, step, note.stringIndex)
      : note.tied;
    if (note.technique && note.technique !== 'h' && note.technique !== 'p') {
      return tied === note.tied ? note : { ...note, tied };
    }
    const from = source?.notes.find(n => n.stringIndex === note.stringIndex);
    const slurred = from && !from.dead && !note.dead && !tied && (from.durationSteps ?? 1) >= distance &&
      ((from.technique === 'h' && note.fret > from.fret) || (from.technique === 'p' && note.fret < from.fret));
    const technique = slurred ? from.technique : undefined;
    if (tied === note.tied && technique === note.technique) return note;
    return technique === note.technique ? { ...note, tied } : { ...note, tied, technique };
  });
  return { ...column, notes };
}

function sound(ctx: AudioContext, bus: GainNode, frame: StudyFrame, time: number) {
  const { attack, pitches } = frame;
  const muted = attack?.direction === 'mute';
  if (muted || !pitches?.length) {
    if (attack) triggerMetronomeClick(ctx, bus, time, attack.accent ? .7 : .36, 'woodblock', !!attack.accent, true);
    return;
  }
  const voices = [...pitches].sort((a,b) => attack?.direction === 'up' ? b-a : a-b);
  voices.forEach((pitch, i) => {
    const start = time + (attack?.direction ? i * 0.009 : 0);
    const end = start + Math.max(.045, Math.min(8, frame.duration ?? .25));
    const osc = ctx.createOscillator(), amp = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    amp.gain.setValueAtTime(0, start);
    amp.gain.linearRampToValueAtTime((attack?.accent ? .28 : .16) / voices.length, start + .008);
    amp.gain.exponentialRampToValueAtTime(.0001, end);
    osc.connect(amp).connect(bus);
    osc.onended = () => { osc.disconnect(); amp.disconnect(); };
    osc.start(start);
    osc.stop(end);
  });
}

export function playStudy(study: Study, range: StudyRange | undefined,
  { metronomeSound, pedalboard }: Pick<PracticeData, 'metronomeSound' | 'pedalboard'>,
  onFrame: (cursor: Cursor) => void, onEnd: () => void,
  onChord?: (index: number, symbol: string, atMs: number, root: number) => void,
) {
  const ctx = getSharedAudioContext();
  unlockAudioContextSynchronously(ctx);
  const bus = ctx.createGain();
  bus.connect(ctx.destination);
  let pass = 0, index = 0;
  let timeline = resolveStudy(study, pass, range);
  const tab = study.tab && new TabPlaybackEngine();
  if (tab && study.tab && timeline.tab) {
    tab.configure({ bars: timeline.tab.bars, activeTrackInstrument: study.instrument, capo: study.tab.capo,
      studyBarSeconds: new Map(timeline.bars.map(({ index, meter, rate }) => [index, ticks([meter.beats, meter.unit]) * rate])),
      baseBpm: study.bpm, speedRatio: 1, volume: .8, pedalboard, loopEnabled: false, loopRange: null, clickEnabled: false });
    tab.startStudyPlayback(studyAudioBars(timeline.tab.bars, range), study.bpm, study.tab.bpm);
  }
  const { meter, rate } = timeline.bars[0]!;
  const spacing = ticks([1,meter.unit]) * rate;
  let count = study.countIn * meter.beats;
  let start = ctx.currentTime + .08 + count * spacing;
  let cursor: Cursor = { timeline, pass, bar: range?.from ?? 0, beat: 0, pulse: -1, chord: 0, step: -1, notes: [] };
  const pending: { when: number; cursor: Cursor }[] = [];
  let end = Infinity;

  // Schedule sound and chord attribution ahead, publish visuals on the output clock.
  function pump() {
    const now = ctx.currentTime, latency = ctx.outputLatency || 0;
    while (end === Infinity) {
      if (count > 0) {
        const when = start - count * spacing;
        if (when > now + .15) break;
        if (when >= now - .02) triggerMetronomeClick(ctx, bus, when, .44, metronomeSound, count % meter.beats === 0, true);
        pending.push({ when, cursor: { ...cursor, count } });
        count--;
        continue;
      }
      const frame = timeline.frames[index];
      if (!frame) {
        if (start + timeline.duration > now + .15) break;
        start += timeline.duration;
        if (!study.loop && pass + 1 >= study.repeats * (study.echo ? 2 : 1)) { end = start; break; }
        timeline = resolveStudy(study, ++pass, range);
        if (timeline.tab) tab?.syncStudyPass(studyAudioBars(timeline.tab.bars, range));
        index = 0;
        continue;
      }
      const when = start + frame.at;
      if (when > now + .15) break;
      index++;
      if (frame.change !== undefined && onChord) {
        const chord = timeline.chords[frame.change]!;
        onChord(frame.change, chord.symbol, performance.now() + (when + latency - now) * 1000, chord.chord.rootPc);
      }
      if (when >= now - .02) {
        if (frame.click && study.click) triggerMetronomeClick(ctx, bus, when, frame.click === 2 ? .4 : .19,
          metronomeSound, frame.click === 2, true);
        if (!timeline.response && study.backing) {
          if (frame.pitches || frame.attack) sound(ctx, bus, frame, when);
          if (frame.column !== undefined && timeline.tab) {
            const column = studyAttackColumn(timeline, frame.bar, frame.column);
            if (column) tab?.playStudyColumn(timeline.tab.bars[frame.bar]!, column, when, frame.stepSeconds!);
          }
        }
      }
      cursor = { timeline, pass, bar: frame.bar, beat: frame.beat ?? cursor.beat, pulse: frame.pulse ?? cursor.pulse,
        step: frame.column ?? cursor.step, chord: frame.change ?? cursor.chord, notes: frame.pitches ?? cursor.notes };
      pending.push({ when, cursor });
    }
    let current;
    while (pending.length && pending[0]!.when <= now - latency) current = pending.shift()!;
    if (current) onFrame(current.cursor);
    if (now - latency >= end) onEnd();
  }
  pump();
  const timer = window.setInterval(pump, 20);
  return () => { window.clearInterval(timer); bus.disconnect(); tab?.dispose(); };
}

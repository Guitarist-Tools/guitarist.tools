import { getSharedAudioContext, unlockAudioContextSynchronously } from './audioContext';
import { audioOutputTime, retireStalledAudioContext, watchAudioClock } from './playbackClock';
import { TabPlaybackEngine } from './guitarSynth';
import { triggerMetronomeClick } from './clickSynth';
import { resolveStudy, studyBarFrames, ticks, type StudyFrame, type StudyRange, type StudyTimeline } from '../domain/studyTimeline';
import type { Study } from '../domain/studyTypes';
import { prepareVariations, queueVariation, withVariations, type VariationPlan } from '../domain/studyVariations';
import type { TabBar, TabColumn } from '../domain/tabModel';
import { metronomeTone, type PracticeData } from '../domain/types';

export interface Cursor {
  timeline: StudyTimeline;
  pass: number;
  bar: number;
  step: number;
  pulse: number;
  beat: number;
  chord: number;
  occurrence?: number;
  notes: number[];
  count?: number;
  metronomeTick?: number;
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
    // Backing percussion has its own dynamics. Undo the normal click's baked-in level.
    if (attack) triggerMetronomeClick(ctx, bus, time, attack.accent ? .7 : .36 / .78, 'woodblock', !!attack.accent, true);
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

type StudyMix = Pick<Study, 'click' | 'metronome' | 'backing'> & {
  readonly countIn?: number;
  readonly countInOnLoop?: boolean;
};
interface QueuedFrame { when: number; cursor: Cursor; frame: StudyFrame }
interface ScheduledBar { timeline: StudyTimeline; pass: number; barIndex: number; start: number; countBars: number }

function studyBarSeconds(timeline: StudyTimeline) {
  return new Map(timeline.bars.map(({ index, meter, rate }) => [index, ticks([meter.beats, meter.unit]) * rate]));
}

export function playStudy(study: Study, range: StudyRange | undefined,
  { metronomeSound, metronomeAccentSound, pedalboard }: Pick<PracticeData, 'metronomeSound' | 'metronomeAccentSound' | 'pedalboard'>,
  onFrame: (cursor: Cursor) => void, onEnd: () => void,
  onChord?: (index: number, symbol: string, atMs: number, root: number) => void,
  initialPlan: VariationPlan | null = prepareVariations(study.harmony) ?? null,
  initialCountInOnLoop = Boolean(study.tab && study.tab.bars.length > 0),
) {
  let ctx = getSharedAudioContext();
  unlockAudioContextSynchronously(ctx);
  let stalled = watchAudioClock(ctx);
  let retried = false;
  let healthyAfter = Infinity;
  let bus = ctx.createGain(), backingBus = ctx.createGain();
  let tab: TabPlaybackEngine | undefined;
  let syncedTimeline: StudyTimeline | undefined;
  const ramp = study.metronome?.ramp;
  let pass = 0, barIndex = 0, index = 0;
  let mix: StudyMix = { ...study, countInOnLoop: initialCountInOnLoop };
  let plan = initialPlan ?? undefined;
  let through = 0;
  const compile = () => withVariations(study, resolveStudy(study, pass, range), plan);
  let timeline = compile();
  function framesForBar({ timeline, barIndex, countBars }: ScheduledBar): StudyFrame[] {
    const frames = studyBarFrames(timeline, barIndex, mix.metronome);
    if (!countBars) return frames;
    // Repeat the entrance bar's pulse grid without playing its notes or chord changes.
    // A fully muted grid still gets a count-in on the written beats.
    const silent = !frames.some(frame => frame.click);
    return frames.filter(frame => frame.beat !== undefined || frame.click)
      .map(({ at, bar, beat, click }) => ({ at, bar, beat, click: silent ? beat === 0 ? 2 : 1 : click }));
  }
  function connectBuses() {
    bus.connect(ctx.destination);
    backingBus.connect(ctx.destination);
  }
  connectBuses();
  tab = study.tab && new TabPlaybackEngine();
  if (tab && study.tab && timeline.tab) {
    syncedTimeline = timeline;
    const bars = studyAudioBars(timeline.tab.bars, range);
    tab.configure({ bars, activeTrackInstrument: study.instrument, capo: study.tab.capo,
      studyBarSeconds: studyBarSeconds(timeline),
      baseBpm: study.bpm, speedRatio: 1, volume: .8, pedalboard, loopEnabled: false, loopRange: null, clickEnabled: false });
    tab.startStudyPlayback(ctx);
  }
  let countBars = study.countIn;
  let start = ctx.currentTime + .08;
  healthyAfter = start + .25;
  const initial: Cursor = { timeline, pass, bar: range?.from ?? 0, beat: 0, pulse: -1, chord: 0, step: -1, notes: [] };
  let cursor = initial;
  const pending: QueuedFrame[] = [];
  // A 150 ms lookahead can straddle a barline or a loop. Retain only the bars
  // in that window so a pulse edit can reuse the exact randomized score.
  const scheduledBars: ScheduledBar[] = [{ timeline, pass, barIndex, start, countBars }];
  let frames = framesForBar(scheduledBars[0]!);
  let horizon = -Infinity;
  let end = Infinity;
  let pausedAt: number | undefined;
  let resumedAt = -Infinity;
  let stopped = false;
  let ended = false;
  let timer: number | undefined;
  let visible: Cursor | undefined;

  function scheduleClick({ when, cursor, frame }: QueuedFrame) {
    if (!frame.click || (!cursor.count && !mix.click)) return;
    const accent = frame.click === 2;
    const voice = mix.metronome
      ? metronomeTone(mix.metronome.sound, mix.metronome.accentSound, accent)
      : metronomeTone(metronomeSound, metronomeAccentSound, accent);
    triggerMetronomeClick(ctx, bus, when, cursor.count ? .44 : .4, voice, accent, true);
  }

  function scheduleBacking({ when, cursor, frame }: QueuedFrame) {
    const { timeline } = cursor;
    if (!timeline.response && mix.backing) {
      if (frame.pitches || frame.attack) sound(ctx, backingBus, frame, when);
      if (frame.column !== undefined && timeline.tab && tab) {
        const column = studyAttackColumn(timeline, frame.bar, frame.column);
        if (column) {
          // A resumed frame can belong to another pass. Ties need that pass's
          // bar durations even when no transposition changed the TAB notes.
          if (syncedTimeline?.tab !== timeline.tab || (ramp && syncedTimeline.pass !== timeline.pass)) {
            syncedTimeline = timeline;
            tab.syncStudyPass(studyAudioBars(timeline.tab.bars, range), studyBarSeconds(timeline));
          }
          tab.playStudyColumn(timeline.tab.bars[frame.bar]!, column, when, frame.stepSeconds!);
        }
      }
    }
  }

  function outputTimeMs(when: number) {
    return performance.now() + (when - audioOutputTime(ctx)) * 1000;
  }

  function schedule(item: QueuedFrame, late = false) {
    const { when, frame } = item;
    if (frame.change !== undefined && onChord) {
      const chord = item.cursor.timeline.occurrences[frame.occurrence!]!.chord;
      onChord(frame.change, chord.symbol, outputTimeMs(when), chord.chord.rootPc);
    }
    if (late) return;
    scheduleClick(item);
    scheduleBacking(item);
  }

  function enqueue(frame: StudyFrame, { timeline, pass, start, countBars }: ScheduledBar) {
    if (countBars) {
      // Subdivisions may click between written beats without advancing the countdown.
      if (frame.beat !== undefined) {
        cursor = { ...initial, timeline, pass, bar: frame.bar, count: countBars * timeline.bars[0]!.meter.beats - frame.beat };
      }
    } else {
      cursor = { timeline, pass, bar: frame.bar, beat: frame.beat ?? cursor.beat, pulse: frame.pulse ?? cursor.pulse,
        step: frame.column ?? cursor.step, chord: frame.change ?? cursor.chord, notes: frame.pitches ?? cursor.notes,
        occurrence: frame.occurrence ?? cursor.occurrence,
        metronomeTick: frame.metronomeTick ?? cursor.metronomeTick };
    }
    if (plan && frame.occurrence !== undefined) {
      through = Math.max(through, timeline.occurrences[frame.occurrence]!.iteration);
    }
    const item = { when: start + frame.at, cursor, frame };
    pending.push(item);
    return item;
  }

  function rebuildPulses(now: number) {
    const first = pending.findIndex(item => item.when > now);
    if (first !== -1) pending.splice(first);
    cursor = pending.at(-1)?.cursor ?? visible ?? initial;
    for (const bar of scheduledBars) {
      frames = framesForBar(bar);
      index = 0;
      while (index < frames.length && bar.start + frames[index]!.at <= horizon) {
        const frame = frames[index++]!;
        if (bar.start + frame.at > now) enqueue(frame, bar);
      }
    }
  }

  function publish(until: number) {
    let current;
    while (pending.length && pending[0]!.when <= until) current = pending.shift()!;
    if (current && current.cursor !== visible) {
      visible = current.cursor;
      onFrame(visible);
    }
  }

  function recoverStalledContext(): boolean {
    const resumeFrom = Math.min(ctx.currentTime, Math.max(audioOutputTime(ctx), start - .08));
    try {
      bus.disconnect();
      backingBus.disconnect();
    } catch {
      // Ignore already-closed context
    }
    tab?.stop();
    if (retried) {
      stopped = true;
      ended = true;
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
      tab?.dispose();
      tab = undefined;
      onEnd();
      return false;
    }
    retried = true;
    retireStalledAudioContext(ctx);
    ctx = getSharedAudioContext();
    unlockAudioContextSynchronously(ctx);
    stalled = watchAudioClock(ctx);
    bus = ctx.createGain();
    backingBus = ctx.createGain();
    connectBuses();
    if (tab) {
      tab.startStudyPlayback(ctx);
      if (syncedTimeline?.tab) {
        tab.syncStudyPass(studyAudioBars(syncedTimeline.tab.bars, range), studyBarSeconds(syncedTimeline));
      }
    }
    publish(resumeFrom);
    const restartedAt = ctx.currentTime + .08;
    const delta = restartedAt - resumeAnchorForPending(resumeFrom);
    resumedAt = restartedAt;
    healthyAfter = restartedAt + .25;
    start += delta;
    horizon = Math.max(horizon + delta, ctx.currentTime + .15);
    for (const bar of scheduledBars) bar.start += delta;
    if (end < Infinity && end > resumeFrom) end += delta;
    const active = visible?.timeline.occurrences[visible.occurrence ?? 0]?.chord;
    if (visible && !visible.count && active && restartedAt < end) {
      onChord?.(visible.chord, active.symbol, outputTimeMs(restartedAt), active.chord.rootPc);
    }
    for (const item of pending) {
      item.when += delta;
      schedule(item);
    }
    return true;
  }

  function resumeAnchorForPending(fallbackTime: number): number {
    return pending.length ? Math.min(fallbackTime, pending[0]!.when) : fallbackTime;
  }

  // Schedule sound and chord attribution ahead, publish visuals on the output clock.
  function pump() {
    if (stalled() && !recoverStalledContext()) return;
    const now = ctx.currentTime;
    if (retried && now >= healthyAfter) retried = false;
    // Resume shifts existing notes beyond the usual horizon by the restart delay.
    horizon = Math.max(horizon, now + .15);
    while (end === Infinity) {
      const frame = frames[index];
      if (!frame) {
        const nextBar = timeline.bars[barIndex + 1];
        const boundary = start + (nextBar?.at ?? timeline.duration);
        if (boundary > horizon) break;
        if (countBars) {
          start = boundary;
          countBars--;
        } else if (nextBar) {
          barIndex++;
        } else {
          if (!study.loop && pass + 1 >= study.repeats * (study.echo ? 2 : 1)) {
            end = start + timeline.duration;
            break;
          }
          start = boundary;
          pass++;
          timeline = compile();
          barIndex = 0;
          // Replay count-in on loop wraps when enabled (default ON for TAB exercises; ramps and echo responses stay continuous).
          countBars =
            study.loop && (mix.countInOnLoop ?? initialCountInOnLoop) && !ramp && !timeline.response
              ? (mix.countIn ?? study.countIn)
              : 0;
        }
        index = 0;
        scheduledBars.push({ timeline, pass, barIndex, start, countBars });
        frames = framesForBar(scheduledBars.at(-1)!);
        continue;
      }
      const when = start + frame.at;
      if (when > horizon) break;
      index++;
      schedule(enqueue(frame, scheduledBars.at(-1)!), when < now - .02);
    }
    while (scheduledBars.length > 1) {
      const next = scheduledBars[1]!;
      if (next.start + next.timeline.bars[next.barIndex]!.at > now) break;
      scheduledBars.shift();
    }
    const audible = audioOutputTime(ctx);
    publish(audible);
    if (audible >= end) {
      ended = true;
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
      onEnd();
    }
  }
  pump();
  if (!stopped && !ended) timer = window.setInterval(pump, 20);
  function stopTimerAndBuses() {
    if (timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
    bus.disconnect();
    backingBus.disconnect();
  }

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      stopTimerAndBuses();
      tab?.dispose();
      tab = undefined;
    },
    changeVariation(action: 'hold' | 'next') {
      if (stopped || !plan) return;
      // The lookahead can already contain the next downbeat. Keep its audio,
      // chart and attribution intact, and change only unscheduled cycles.
      plan = queueVariation(plan, action, through, visible?.timeline.occurrences[0]?.iteration ?? 0);
      const last = timeline.occurrences.at(-1);
      if (last && last.iteration > through) {
        timeline = withVariations(study, timeline, plan);
        for (const bar of scheduledBars) if (bar.pass === pass) bar.timeline = timeline;
        frames = framesForBar(scheduledBars.at(-1)!);
        for (const item of pending) {
          if (item.cursor.pass === pass) item.cursor = { ...item.cursor, timeline };
        }
        if (cursor.pass === pass) cursor = { ...cursor, timeline };
        if (visible?.pass === pass) {
          visible = { ...visible, timeline };
          onFrame(visible);
        }
      }
      return plan;
    },
    setMix(next: StudyMix) {
      if (stopped) return;
      // A live edit in the restart delay must not rebuild already rendered beats.
      const now = Math.max(pausedAt ?? ctx.currentTime, resumedAt);
      const previous = mix;
      mix = {
        ...next,
        countIn: next.countIn ?? previous.countIn,
        countInOnLoop: next.countInOnLoop ?? previous.countInOnLoop,
      };
      const changedPattern = previous.metronome !== next.metronome;
      const changedClick = changedPattern || previous.click !== next.click;
      if (pausedAt === undefined && changedClick && pending.some(item =>
        item.when > now && item.frame.click && (item.cursor.count || previous.click))) {
        bus.disconnect();
        bus = ctx.createGain();
        bus.connect(ctx.destination);
      }
      if (changedPattern) rebuildPulses(now);
      if (pausedAt !== undefined) return;
      if (previous.backing && !next.backing) {
        // Cut held and already queued notes without interrupting the pulse.
        tab?.stop();
        backingBus.disconnect();
        backingBus = ctx.createGain();
        backingBus.connect(ctx.destination);
      }
      for (const item of pending) {
        if (item.when <= now) continue;
        if (changedClick) scheduleClick(item);
        if (!previous.backing && next.backing) scheduleBacking(item);
      }
    },
    pause() {
      if (stopped || pausedAt !== undefined) return;
      pausedAt = ctx.currentTime;
      publish(audioOutputTime(ctx));
      stopTimerAndBuses();
      tab?.stop();
    },
    resume() {
      if (stopped || pausedAt === undefined) return;
      unlockAudioContextSynchronously(ctx);
      stalled = watchAudioClock(ctx);
      bus = ctx.createGain();
      backingBus = ctx.createGain();
      connectBuses();
      const renderedThrough = Math.max(pausedAt, resumedAt);
      resumedAt = ctx.currentTime + .08;
      const delta = resumedAt - renderedThrough;
      pausedAt = undefined;
      start += delta;
      horizon += delta;
      for (const bar of scheduledBars) bar.start += delta;
      if (end > renderedThrough) end += delta;
      // Buffered notes still reach the speakers. Keep their original visual
      // deadlines and resume harmony from the last rendered chord.
      let position = visible;
      for (const item of pending) {
        if (item.when > renderedThrough) break;
        position = item.cursor;
      }
      const active = position?.timeline.occurrences[position.occurrence ?? 0]?.chord;
      if (position && !position.count && active && resumedAt < end) {
        onChord?.(position.chord, active.symbol, outputTimeMs(resumedAt), active.chord.rootPc);
      }
      for (const item of pending) {
        if (item.when <= renderedThrough) continue;
        item.when += delta;
        schedule(item);
      }
      pump();
      if (!stopped && !ended) timer = window.setInterval(pump, 20);
    },
  };
}

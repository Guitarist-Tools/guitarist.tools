import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeMetronome, makeRhythm, newStudy } from '../domain/studies';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { triggerMetronomeClick } from './clickSynth';
import { playStudy, type Cursor } from './studyPlayer';
import { startSequence } from '../domain/chordSequenceDraft';
import { fromSequence } from '../domain/studies';
import { prepareVariations } from '../domain/studyVariations';
import { blankTab } from '../domain/studyTab';
import { withStudyGroups } from '../domain/studyMetronome';

const output = vi.hoisted(() => ({
  delay: 0,
  customCtx: undefined as (() => unknown) | undefined,
}));
vi.mock('./audioContext', () => ({
  unlockAudioContextSynchronously: vi.fn(),
  getSharedAudioContext: () => output.customCtx ? output.customCtx() : ({
    get currentTime() { return Date.now() / 1000; },
    getOutputTimestamp: () => ({ contextTime: Date.now() / 1000 - output.delay, performanceTime: performance.now() }),
    createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
  }),
}));
vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

const tabAudio = vi.hoisted(() => ({
  configure: vi.fn(), startStudyPlayback: vi.fn(), syncStudyPass: vi.fn(),
  playStudyColumn: vi.fn(), stop: vi.fn(), dispose: vi.fn(),
}));
vi.mock('./guitarSynth', () => ({ TabPlaybackEngine: class { constructor() { return tabAudio; } } }));

const options = { metronomeSound: 'synth', pedalboard: createDefaultPedalboard() } as const;
const metronome = makeMetronome('guitar', 'Click', 'cowbell');
const study = { ...newStudy('guitar'), metronome, bpm: 120 };
const clicks = () => vi.mocked(triggerMetronomeClick).mock.calls;
const times = () => clicks().map(call => Math.round(1000 * call[2]));
const audibleFrom = (ms: number) => clicks().filter(([, bus, when]) =>
  Math.round(when * 1000) >= ms && !vi.mocked(bus.disconnect).mock.calls.length,
).map(([, , when, , voice]) => [Math.round(when * 1000), voice]);

describe('single study clock', () => {
  beforeEach(() => {
    output.delay = 0;
    output.customCtx = undefined;
    vi.useFakeTimers({ now: 0 });
    vi.stubGlobal('window', { setInterval, clearInterval });
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('follows accent edits and relinks future clicks without restarting a ramp', () => {
    const ramp = { startBpm: 120, targetBpm: 240, stepBpm: 120, every: 1, unit: 'bars' as const };
    const pattern = { ...makeMetronome('guitar', 'Click', 'clave-low', 'clave-african'), ramp,
      note: 'eighth' as const, accent: 'bar' as const, overrides: { '4/4': { 12: 'off', 36: 'accent' } } as const };
    const score = { ...study, metronome: pattern };
    const transport = playStudy(score, undefined, { ...options, metronomeAccentSound: 'synth' }, vi.fn(), vi.fn());
    vi.advanceTimersByTime(4000);
    const bar = ['clave-african', 'clave-low', 'clave-african', ...Array(4).fill('clave-low')];
    expect(clicks().map(call => call[4])).toEqual([...bar, ...bar, 'clave-african']);
    transport.setMix({ ...score, metronome: { ...pattern, accentSound: undefined } });
    vi.advanceTimersByTime(400);
    expect(audibleFrom(4000)).toEqual([[4080, 'clave-low'], [4330, 'clave-low'], [4455, 'clave-low']]);
    transport.stop();
  });

  it('counts in once, steps after played bars and publishes the new BPM on the output clock', () => {
    output.delay = .15;
    const ramp = { startBpm: 120, targetBpm: 240, stepBpm: 120, every: 2, unit: 'bars' as const };
    const frame = vi.fn<(cursor: Cursor) => void>();
    const transport = playStudy({ ...study, metronome: { ...metronome, ramp } }, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(6100);
    // The first faster bar has been queued but hasn't reached the speakers.
    expect(times()).toEqual([80,580,1080,1580, 2080,2580,3080,3580, 4080,4580,5080,5580, 6080]);
    expect(frame.mock.calls.at(-1)![0]).toMatchObject({ pass: 1, beat: 3 });
    vi.advanceTimersByTime(160);
    expect(frame.mock.calls.at(-1)![0]).toMatchObject({ pass: 2, beat: 0, timeline: { duration: 1 } });
    expect(frame.mock.calls.filter(([c]) => c.count)).toHaveLength(4);
    vi.advanceTimersByTime(1800);
    expect(times().slice(-9)).toEqual([6080,6330,6580,6830, 7080,7330,7580,7830, 8080]);
    transport.stop();
  });

  it('ramps a complete TAB range with inherited tempi, player speed, ties and an in-place resume', () => {
    const score = { ...study, countIn: 0, meters: Array(3).fill(study.meters[0]) };
    const tab = blankTab(score, 'Range');
    tab.bars[0]!.bpm = 60;
    tab.bars[2]!.bpm = 120;
    const ramp = { startBpm: 120, targetBpm: 240, stepBpm: 120, every: 1, unit: 'loops' as const };
    const transport = playStudy({ ...score, bpm: 60, tab, metronome: { ...metronome, ramp } },
      { from: 1, to: 2 }, options, vi.fn(), vi.fn());
    // At half speed the inherited 60 and written 120 take eight and four seconds.
    expect(tabAudio.configure.mock.calls[0]![0].studyBarSeconds).toEqual(new Map([[1, 8], [2, 4]]));
    vi.advanceTimersByTime(12200);
    expect(tabAudio.syncStudyPass.mock.calls[0]![1]).toEqual(new Map([[1, 4], [2, 2]]));
    expect(times()).toEqual([80,2080,4080,6080, 8080,9080,10080,11080, 12080]);
    transport.pause();
    vi.advanceTimersByTime(1000);
    transport.resume();
    vi.advanceTimersByTime(4500);
    expect(times().slice(-5)).toEqual([14160,15160,16160,17160,17660]);
    const firstColumns = tabAudio.playStudyColumn.mock.calls.filter(([, col]) => !col.stepInBar);
    expect(firstColumns.map(([, , time, seconds]) => [Math.round(1000 * time), seconds]))
      .toEqual([[80, .5], [8080, .25], [12080, .25], [17160, .125]]);
    transport.stop();
  });

  it('keeps the selected bar and its tempo when looping, transposing and resuming', () => {
    const score = { ...study, countIn: 0, rotation: 1, meters: Array(3).fill(study.meters[0]) };
    const tab = blankTab(score, 'Loop');
    tab.bars[0]!.bpm = 60;
    for (const bar of tab.bars) {
      bar.columns[0]!.notes.push({ fret: 5, midiNote: 69, stringIndex: 0, durationSteps: bar.stepsPerBar, tied: bar.index > 0 });
    }
    const transport = playStudy({ ...score, tab }, { from: 1, to: 1 }, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(4200);
    expect(tabAudio.syncStudyPass).toHaveBeenCalledTimes(1);
    expect(tabAudio.syncStudyPass.mock.calls[0]![0]).toHaveLength(2);
    expect(tabAudio.playStudyColumn.mock.calls[0]![1].notes[0]).toMatchObject({ tied: false, fret: 5 });
    expect(tabAudio.playStudyColumn.mock.calls.every(([bar]) => bar.index === 1)).toBe(true);
    transport.pause();
    expect(tabAudio.stop).toHaveBeenCalledTimes(1);
    expect(tabAudio.dispose).not.toHaveBeenCalled();
    transport.resume();
    expect(tabAudio.configure).toHaveBeenCalledTimes(1);
    for (const [config] of tabAudio.configure.mock.calls) {
      expect(config.bars).toHaveLength(2);
      expect(config.studyBarSeconds).toEqual(new Map([[1, 4]]));
    }
    expect(tab.bars).toHaveLength(3);
    transport.stop();
    expect(tabAudio.dispose).toHaveBeenCalledTimes(1);
  });

  it('replays count-in on loop wraps for a 7/8 TAB exercise and keeps 3+2+2 accents across loops', () => {
    const meter = { beats: 7, unit: 8, groups: [2, 2, 3] };
    const score = { ...study, meters: [...study.meters, meter], countIn: 2 };
    const pattern = withStudyGroups({ ...metronome, accent: 'bar' }, meter, [3, 2, 2], score);
    const frame = vi.fn<(cursor: Cursor) => void>();
    const transport = playStudy({ ...score, metronome: pattern, tab: blankTab(score, 'Loop') },
      { from: 1, to: 1 }, options, frame, vi.fn());
    vi.advanceTimersByTime(10200);
    // Two lead-in bars + pass 0 bar + two loop-wrap count-in bars + pass 1 bar (6 bars of 1750 ms).
    expect(times()).toEqual([
      80, 830, 1330,
      1830, 2580, 3080,
      3580, 4330, 4830,
      5330, 6080, 6580,
      7080, 7830, 8330,
      8830, 9580, 10080,
    ]);
    expect(clicks().map(call => call[5])).toEqual(Array(6).fill([true, false, false]).flat());
    expect(frame.mock.calls.slice(0, 14).map(([c]) => c.count)).toEqual(Array.from({ length: 14 }, (_, i) => 14 - i));
    expect(frame.mock.calls[14]![0]).toMatchObject({ pass: 0, bar: 1, step: 0 });
    const pass1CountFrames = frame.mock.calls.filter(([c]) => c.pass === 1 && c.count !== undefined);
    expect(pass1CountFrames.map(([c]) => c.count)).toEqual(Array.from({ length: 14 }, (_, i) => 14 - i));
    const downbeats = tabAudio.playStudyColumn.mock.calls.filter(([, col]) => col.stepInBar === 0);
    expect(downbeats.map(([, , time]) => Math.round(time * 1000))).toEqual([3580, 8830]);
    transport.stop();
  });

  it('honors countInOnLoop and live setMix updates for TAB exercises while non-TAB exercises count in once', () => {
    const tabScore = { ...study, countIn: 1, tab: blankTab(study, 'LiveCountIn') };
    const tabFrame = vi.fn<(cursor: Cursor) => void>();
    const tabTransport = playStudy(tabScore, { from: 0, to: 0 }, options, tabFrame, vi.fn(), undefined, null, true);
    // Pass 0: count-in bar (0.08..2.08), played bar (2.08..4.08). Disable countInOnLoop mid-pass 0.
    vi.advanceTimersByTime(2500);
    tabTransport.setMix({
      click: tabScore.click,
      backing: tabScore.backing,
      metronome: tabScore.metronome,
      countInOnLoop: false,
    });
    vi.advanceTimersByTime(2500);
    expect(tabFrame.mock.calls.some(([c]) => c.pass === 1 && c.count !== undefined)).toBe(false);
    expect(tabFrame.mock.calls.some(([c]) => c.pass === 1 && c.count === undefined)).toBe(true);
    tabTransport.stop();

    // Non-TAB exercise still counts in only once when looping.
    const nonTabFrame = vi.fn<(cursor: Cursor) => void>();
    const nonTabTransport = playStudy({ ...study, countIn: 1, loop: true }, undefined, options, nonTabFrame, vi.fn());
    vi.advanceTimersByTime(5000);
    expect(nonTabFrame.mock.calls.some(([c]) => c.pass === 0 && c.count !== undefined)).toBe(true);
    expect(nonTabFrame.mock.calls.some(([c]) => c.pass === 1 && c.count !== undefined)).toBe(false);
    expect(nonTabFrame.mock.calls.some(([c]) => c.pass === 1 && c.count === undefined)).toBe(true);
    nonTabTransport.stop();
  });

  it('keeps custom count-in subdivisions and muted beats when the playback click is disabled', () => {
    const pattern = { ...metronome, note: 'eighth' as const, accent: 'bar' as const,
      overrides: { '4/4': { 0: 'off', 12: 'accent', 24: 'off' } } as const };
    const frame = vi.fn<(cursor: Cursor) => void>();
    const transport = playStudy({ ...study, click: false, metronome: pattern }, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(3800);
    expect(times()).toEqual([330, 830, 1080, 1330, 1580, 1830]);
    expect(clicks().map(call => call[5])).toEqual([true, false, false, false, false, false]);
    expect(frame.mock.calls.slice(0, 4).map(([c]) => c.count)).toEqual([4, 3, 2, 1]);
    transport.stop();
  });

  it('falls back to written beats for the count-in alone when all pulses are muted', () => {
    const pattern = withStudyGroups(metronome, study.meters[0]!, '0');
    const transport = playStudy({ ...study, metronome: pattern }, undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(3800);
    expect(times()).toEqual([80, 580, 1080, 1580]);
    expect(clicks().map(call => call[5])).toEqual([true, false, false, false]);
    transport.stop();
  });

  it('rebuilds pending clicks on both sides of the count-in boundary after a live group edit', () => {
    const transport = playStudy({ ...study, metronome: { ...metronome, note: 'sixteenth' } },
      undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(1940);
    expect(times().slice(-2)).toEqual([1955, 2080]);
    transport.setMix({ ...study, metronome: withStudyGroups(metronome, study.meters[0]!, [2, 2]) });
    vi.advanceTimersByTime(1100);
    expect(audibleFrom(1940)).toEqual([[2080, 'cowbell'], [3080, 'cowbell']]);
    transport.stop();
  });

  it('tracks changing device latency through a grouped count-in, mixed meters, chord boundaries and the end', () => {
    vi.advanceTimersByTime(1000);
    output.delay = .18;
    const meter = { beats: 7, unit: 8, groups: [2, 2, 3] };
    const score = { ...study, meters: [meter, { beats: 3, unit: 4, groups: [1, 1, 1] }],
      loop: false, backing: false };
    const pattern = withStudyGroups(metronome, meter, [3, 2, 2], score);
    const harmony = fromSequence(score, startSequence('minor-ii-v', score.tuning, 'Cadence', 24));
    const frame = vi.fn<(cursor: Cursor) => void>();
    const done = vi.fn(), chord = vi.fn();
    const transport = playStudy({ ...score, metronome: pattern, harmony }, undefined, options, frame, done, chord);
    vi.advanceTimersByTime(240);
    expect(times()).toEqual([1080]);
    expect(frame).not.toHaveBeenCalled();
    vi.advanceTimersByTime(40);
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ count: 7 }));
    output.delay = .26;
    vi.advanceTimersByTime(1780);
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ count: 1 }));
    expect(chord.mock.calls[0]![2]).toBeCloseTo(3090);
    vi.advanceTimersByTime(60);
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ bar: 0, beat: 0, occurrence: 0 }));
    vi.advanceTimersByTime(1680);
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ bar: 0, beat: 6 }));
    expect(chord.mock.calls[1]![2]).toBeCloseTo(4840);
    vi.advanceTimersByTime(60);
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ bar: 1, beat: 0, occurrence: 1 }));
    vi.advanceTimersByTime(1440);
    expect(times()).toEqual([1080, 1830, 2330, 2830, 3580, 4080, 4580, 5080, 5580]);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(80);
    expect(done).toHaveBeenCalledOnce();
    transport.stop();
  });

  it('holds the audible cursor on pause and never repeats clicks already rendered into the output buffer', () => {
    vi.advanceTimersByTime(1000);
    output.delay = .3;
    const frame = vi.fn<(cursor: Cursor) => void>();
    const transport = playStudy(study, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(600);
    transport.pause();
    expect(times()).toEqual([1080, 1580]);
    expect(frame.mock.calls.map(([cursor]) => cursor.count)).toEqual([4]);
    vi.advanceTimersByTime(50);
    transport.resume();
    // Rebuilding the grid during the restart delay must not replay the buffered beat.
    transport.setMix({ ...study, metronome: { ...metronome } });
    vi.advanceTimersByTime(200);
    expect(frame).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60);
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ count: 3 }));
    vi.advanceTimersByTime(640);
    expect(times()).toEqual([1080, 1580, 2210]);
    expect(frame.mock.calls.map(([cursor]) => cursor.count)).toEqual([4, 3, 2]);
    transport.stop();
  });

  it('resumes from the last rendered chord and lets a buffered ending finish during a pause', () => {
    vi.advanceTimersByTime(1000);
    output.delay = .3;
    const harmony = fromSequence(study, startSequence('minor-ii-v', study.tuning, 'Cadence', 24));
    harmony.durations = [[1, 4], [1, 4]];
    const frame = vi.fn<(cursor: Cursor) => void>();
    const done = vi.fn(), chord = vi.fn();
    const transport = playStudy({ ...study, countIn: 0, loop: false, backing: false, harmony },
      undefined, options, frame, done, chord);
    vi.advanceTimersByTime(600);
    transport.pause();
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ chord: 0 }));
    vi.advanceTimersByTime(50);
    transport.resume();
    expect(chord.mock.calls.at(-1)![0]).toBe(1);
    expect(chord.mock.calls.at(-1)![2]).toBeCloseTo(2030);
    vi.advanceTimersByTime(1600);
    expect(times()).toEqual([1080, 1580, 2210, 2710]);
    expect(done).not.toHaveBeenCalled();
    transport.pause();
    vi.advanceTimersByTime(500);
    transport.resume();
    expect(done).toHaveBeenCalledOnce();
    expect(times()).toHaveLength(4);
    transport.stop();
  });

  it('pauses mid-bar and resumes in place without restarting the count-in or pass', () => {
    const frame = vi.fn();
    const transport = playStudy(study, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(2350);
    expect(times()).toEqual([80, 580, 1080, 1580, 2080]);
    expect(frame.mock.calls.map(([cursor]) => cursor.count)).toEqual([4, 3, 2, 1, undefined]);
    transport.pause();
    vi.advanceTimersByTime(800);
    expect(frame).toHaveBeenCalledTimes(5);
    transport.resume();
    vi.advanceTimersByTime(1900);
    expect(times()).toEqual([80, 580, 1080, 1580, 2080, 3460, 3960, 4460, 4960]);
    expect(frame.mock.calls.at(-1)![0]).toMatchObject({ pass: 1, beat: 0 });
    expect(frame.mock.calls.at(-1)![0].count).toBeUndefined();
    transport.stop();
    vi.advanceTimersByTime(1000);
    expect(frame).toHaveBeenCalledTimes(9);
  });

  it.each([false, true])('counts in once and changes keys on consecutive downbeats (echo %s)', echo => {
    const frame = vi.fn<(cursor: Cursor) => void>();
    const score = { ...study, countIn: 1, repeats: 1, loop: true, rotation: 5, echo };
    const transport = playStudy(score, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(6150);
    const cursors = frame.mock.calls.map(([cursor]) => cursor);
    expect(cursors.filter(c => c.count).map(c => c.count)).toEqual([4, 3, 2, 1]);
    const downbeats = cursors.filter(c => !c.count && c.beat === 0);
    expect(downbeats.map(c => [c.pass, c.timeline.offset, c.timeline.response])).toEqual(
      echo ? [[0, 0, false], [1, 0, true], [2, 5, false]] : [[0, 0, false], [1, 5, false], [2, 10, false]],
    );
    transport.stop();
  });

  it('reconnects only future sounds queued before the pause, even during the count-in', () => {
    const frame = vi.fn();
    const transport = playStudy(study, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(500);
    expect(times()).toEqual([80, 580]);
    transport.pause();
    const oldBus = clicks()[1]![1];
    expect(oldBus.disconnect).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    transport.resume();
    vi.advanceTimersByTime(800);
    expect(times()).toEqual([80, 580, 1660, 2160]);
    expect(clicks()[2]![1]).not.toBe(oldBus);
    expect(frame.mock.calls.map(([cursor]) => cursor.count)).toEqual([4, 3, 2]);
    transport.stop();
  });

  it('changes the live pulse and mutes each layer independently without doubling the legacy click', () => {
    const backing = makeRhythm(study, 'Rhythm', 4, [1, 4]);
    const frame = vi.fn();
    const transport = playStudy({ ...study, rhythm: backing, countIn: 0 }, undefined, options, frame, vi.fn());
    vi.advanceTimersByTime(100);
    expect(clicks().map(call => call[4])).toEqual(['cowbell', 'woodblock']);
    transport.setMix({ click: true, backing: false, metronome: { ...metronome, note: 'eighth' } });
    expect(clicks()[1]![1].disconnect).toHaveBeenCalledOnce();
    expect(clicks()[0]![1].disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(550);
    expect(times()).toEqual([80, 80, 330, 580]);
    transport.setMix({ click: false, backing: true, metronome });
    vi.advanceTimersByTime(500);
    expect(times()).toEqual([80, 80, 330, 580, 1080]);
    expect(clicks().at(-1)![4]).toBe('woodblock');
    transport.setMix({ click: true, backing: false });
    vi.advanceTimersByTime(500);
    expect(clicks().at(-1)![4]).toBe('synth');
    expect(frame.mock.calls.map(([cursor]) => cursor.beat)).toEqual([0, 0, 1, 2, 3]);
    transport.stop();
  });

  it('mutes and restores already queued clicks without interrupting the backing', () => {
    const score = { ...study, countIn: 0, rhythm: makeRhythm(study, 'Rhythm', 8, [1, 8]),
      metronome: { ...metronome, note: 'eighth' as const } };
    const transport = playStudy(score, undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(200);
    expect(audibleFrom(200)).toEqual([[330, 'cowbell'], [330, 'woodblock']]);
    transport.setMix({ ...score, click: false });
    expect(audibleFrom(200)).toEqual([[330, 'woodblock']]);
    transport.setMix(score);
    expect(audibleFrom(200)).toEqual([[330, 'woodblock'], [330, 'cowbell']]);
    transport.stop();
  });

  it('never sounds the same subdivision twice when switching patterns inside the lookahead', () => {
    const eighths = { ...metronome, note: 'eighth' as const };
    const score = { ...study, countIn: 0, metronome: eighths };
    const transport = playStudy(score, undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(200);
    expect(times()).toEqual([80, 330]);
    transport.setMix({ ...score, metronome });
    expect(audibleFrom(200)).toEqual([]);
    transport.setMix(score);
    vi.advanceTimersByTime(300);
    expect(audibleFrom(200)).toEqual([[330, 'cowbell'], [580, 'cowbell']]);
    transport.stop();
  });

  it.each([1, 2])('edits both sides of a queued barline on pause in a %i-bar loop', bars => {
    const score = { ...study, countIn: 0, meters: Array(bars).fill(study.meters[0]),
      rhythm: makeRhythm(study, 'Rhythm', 16, [1, 16]) };
    const transport = playStudy({ ...score, metronome: { ...metronome, note: 'sixteenth' } },
      undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(1940);
    expect(times().slice(-4)).toEqual([1955, 1955, 2080, 2080]);
    transport.pause();
    transport.setMix(score);
    vi.advanceTimersByTime(1000);
    transport.resume();
    vi.advanceTimersByTime(130);
    expect(audibleFrom(2940)).toEqual([[3035, 'woodblock'], [3160, 'cowbell'], [3160, 'woodblock']]);
    transport.stop();
  });

  it('applies an edit made on pause before replaying a queued subdivision', () => {
    const score = { ...study, countIn: 0 };
    const transport = playStudy({ ...score, metronome: { ...metronome, note: 'eighth' } }, undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(200);
    transport.pause();
    transport.setMix(score);
    vi.advanceTimersByTime(1000);
    transport.resume();
    vi.advanceTimersByTime(500);
    expect(times()).toEqual([80, 330, 1660]);
    expect(clicks()[1]![1].disconnect).toHaveBeenCalledOnce();
    transport.stop();
  });

  it('preserves the full resumed queue when editing during the restart delay', () => {
    const score = { ...study, countIn: 0, rhythm: makeRhythm(study, 'Rhythm', 8, [1, 8]) };
    const transport = playStudy(score, undefined, options, vi.fn(), vi.fn());
    vi.advanceTimersByTime(200);
    transport.pause();
    vi.advanceTimersByTime(1000);
    transport.resume();
    transport.setMix({ ...score, metronome: { ...metronome, note: 'eighth' } });
    vi.advanceTimersByTime(140);
    expect(audibleFrom(1200)).toEqual([[1410, 'woodblock'], [1410, 'cowbell']]);
    transport.stop();
  });

  it('keeps the metronome audible through an echo response and finishes once', () => {
    const done = vi.fn(() => transport.stop());
    const transport = playStudy({ ...study, rhythm: makeRhythm(study, 'Rhythm', 4, [1,4]),
      countIn: 0, loop: false, echo: true }, undefined, options, vi.fn(), done);
    vi.advanceTimersByTime(5000);
    expect(done).toHaveBeenCalledOnce();
    expect(clicks().filter(call => call[4] === 'cowbell')).toHaveLength(8);
    expect(clicks().filter(call => call[4] === 'woodblock')).toHaveLength(4);
  });

  it('queues a variation only after a full progression, including the next echo', () => {
    const sequence = startSequence('minor-ii-v', study.tuning, 'Cadence', 24);
    const harmony = { ...fromSequence(study, sequence), variationCycles: 2 };
    harmony.durations = [[1, 8], [1, 8]];
    const plan = prepareVariations(harmony)!;
    const score = { ...study, countIn: 0, backing: false, echo: true, harmony };
    const frame = vi.fn<(cursor: Cursor) => void>();
    const onChord = vi.fn();
    const transport = playStudy(score, undefined, options, frame, vi.fn(), onChord, plan);
    vi.advanceTimersByTime(110);
    transport.changeVariation('next');
    transport.changeVariation('hold');
    const visible = () => frame.mock.calls.at(-1)![0];
    const active = () => visible().timeline.occurrences[visible().occurrence!]!;
    expect(active().variation).toBe(0);
    expect(visible().timeline.occurrences[2]!.variation).toBe(1);
    vi.advanceTimersByTime(500);
    expect(active().variation).toBe(1);
    expect(visible().notes).toEqual(active().chord.pitches);
    expect(onChord.mock.calls.at(-1)![1]).toBe(active().chord.symbol);
    transport.pause();
    transport.resume();
    expect(onChord.mock.calls.at(-1)![1]).toBe(active().chord.symbol);
    vi.advanceTimersByTime(1600);
    expect(visible().pass).toBe(1);
    expect(visible().timeline.occurrences.map(c => c.variation)).toEqual([0, 0, 1, 1, 1, 1, 1, 1]);
    transport.stop();
  });

  it('guards pause, resume, and setMix after stop and clears interval before invoking onEnd (M3)', () => {
    const done = vi.fn();
    const transport = playStudy({ ...study, countIn: 0, loop: false }, undefined, options, vi.fn(), done);
    vi.advanceTimersByTime(5000);
    // Even if onEnd does not call transport.stop(), the timer is cleared before onEnd so it fires only once.
    expect(done).toHaveBeenCalledOnce();

    transport.stop();
    const callsAfterStop = clicks().length;
    transport.pause();
    transport.resume();
    transport.setMix({ click: true, backing: true, metronome: { ...metronome, note: 'eighth' } });
    vi.advanceTimersByTime(1000);
    expect(clicks().length).toBe(callsAfterStop);
  });

  it('recovers in place onto a fresh shared AudioContext when the study clock stalls mid-playback', () => {
    const clockState = { frozenAt: undefined as number | undefined, firstClosed: false };
    const firstCtx = {
      state: 'running',
      destination: {},
      get currentTime() { return clockState.frozenAt ?? Date.now() / 1000; },
      close: vi.fn(async () => { clockState.firstClosed = true; firstCtx.state = 'closed'; }),
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    };
    const replacementCtx = {
      state: 'running',
      destination: {},
      get currentTime() { return Date.now() / 1000; },
      close: vi.fn(async () => {}),
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    };
    output.customCtx = () => (clockState.firstClosed ? replacementCtx : firstCtx);

    const score = { ...study, countIn: 0, tab: blankTab(study, 'Meshuggah') };
    const done = vi.fn();
    const transport = playStudy(score, undefined, options, vi.fn(), done);
    vi.advanceTimersByTime(600);
    const clicksBeforeStall = clicks().length;
    expect(clicksBeforeStall).toBeGreaterThanOrEqual(2);

    // Freeze the first shared context: watchAudioClock trips after 750 ms, retires firstCtx,
    // rebinds TabPlaybackEngine onto replacementCtx, and continues scheduling clicks & TAB columns.
    clockState.frozenAt = firstCtx.currentTime;
    vi.advanceTimersByTime(1800);
    expect(firstCtx.close).toHaveBeenCalledOnce();
    expect(tabAudio.startStudyPlayback).toHaveBeenLastCalledWith(replacementCtx);
    expect(clicks().length).toBeGreaterThan(clicksBeforeStall + 1);
    expect(done).not.toHaveBeenCalled();
    transport.stop();
  });
});

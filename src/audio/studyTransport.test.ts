import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeMetronome, makeRhythm, newStudy } from '../domain/studies';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { triggerMetronomeClick } from './clickSynth';
import { playStudy, type Cursor } from './studyPlayer';
import { startSequence } from '../domain/chordSequenceDraft';
import { fromSequence } from '../domain/studies';
import { prepareVariations } from '../domain/studyVariations';
import { blankTab } from '../domain/studyTab';

vi.mock('./audioContext', () => ({
  unlockAudioContextSynchronously: vi.fn(),
  getSharedAudioContext: () => ({
    get currentTime() { return Date.now() / 1000; },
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
    vi.useFakeTimers({ now: 0 });
    vi.stubGlobal('window', { setInterval, clearInterval });
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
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
    // Pass 0 finishes at 4460ms; pass 1 enters its loop count-in at 4960ms without restarting pass 0.
    expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ pass: 1, count: 4 }));
    transport.stop();
    vi.advanceTimersByTime(1000);
    expect(frame).toHaveBeenCalledTimes(9);
  });

  it('replays count-in before each loop pass, honors live setMix countIn updates, and skips count-in before echo response', () => {
    const frame = vi.fn<(cursor: Cursor) => void>();
    const transport = playStudy(study, undefined, options, frame, vi.fn());
    // Pass 0 count-in (4 beats = 2000ms) + pass 0 bar (4 beats = 2000ms) + pass 1 count-in (2000ms) + pass 1 beat 0
    vi.advanceTimersByTime(6150);
    expect(frame.mock.calls.map(([c]) => [c.pass, c.count, c.beat])).toEqual([
      [0, 4, 0],
      [0, 3, 0],
      [0, 2, 0],
      [0, 1, 0],
      [0, undefined, 0],
      [0, undefined, 1],
      [0, undefined, 2],
      [0, undefined, 3],
      [1, 4, 0],
      [1, 3, 0],
      [1, 2, 0],
      [1, 1, 0],
      [1, undefined, 0],
    ]);

    // Turning countIn off live via setMix skips count-in on the next loop wrap (pass 2).
    transport.setMix({ click: true, backing: true, metronome, countIn: 0 });
    vi.advanceTimersByTime(2050);
    const pass2Cursor = frame.mock.calls.at(-1)![0];
    expect(pass2Cursor).toMatchObject({ pass: 2, beat: 0 });
    expect(pass2Cursor.count).toBeUndefined();
    transport.stop();

    // Echo studies keep call -> response continuous, then count in again before the next loop cycle.
    const echoFrame = vi.fn<(cursor: Cursor) => void>();
    const echoTransport = playStudy({ ...study, echo: true, countIn: 1 }, undefined, options, echoFrame, vi.fn());
    vi.advanceTimersByTime(6200);
    const echoSummary = echoFrame.mock.calls.map(([c]) => [c.pass, c.timeline.response, c.count]);
    // Pass 0 (call) has initial count-in; pass 1 (response) has NO count-in; pass 2 (next cycle call) counts in again.
    expect(echoSummary.some(([p, resp, cnt]) => p === 1 && resp === true && cnt !== undefined)).toBe(false);
    expect(echoSummary.some(([p, resp, cnt]) => p === 2 && resp === false && cnt === 4)).toBe(true);
    echoTransport.stop();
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
});

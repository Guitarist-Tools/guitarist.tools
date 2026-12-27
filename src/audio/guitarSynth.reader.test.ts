import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabReaderPulses } from '../components/studies/tabReaderPulses';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { makeMetronome, newStudy } from '../domain/studies';
import { withStudyGroups } from '../domain/studyMetronome';
import { blankTab } from '../domain/studyTab';
import { resolveStudy } from '../domain/studyTimeline';
import { createEmptyBar } from '../domain/tabBars';
import { triggerMetronomeClick } from './clickSynth';
import { DEFAULT_TAB_METRONOME, TabPlaybackEngine } from './guitarSynth';

vi.mock('./playbackOutput', async () => ({
  acquirePlaybackOutput: (await import('./audioContext')).getSharedAudioContext,
  releasePlaybackOutput: vi.fn(),
}));
vi.mock('./audioContext', () => ({
  isAudioContextInterrupted: () => false,
  unlockAudioContextSynchronously: vi.fn(),
  getSharedAudioContext: () => ({
    state: 'running',
    get currentTime() { return Date.now() / 1000; },
    createGain: () => ({
      connect: vi.fn(), disconnect: vi.fn(),
      gain: { setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
    }),
  }),
}));
const rig = vi.hoisted(() => ({
  create: vi.fn(), preload: vi.fn(async () => {}), rebuild: vi.fn(), setOutputGate: vi.fn(), dispose: vi.fn(),
}));
vi.mock('./guitarSampleBank', () => ({ getGuitarDiSampleBank: () => ({ preload: rig.preload }) }));
vi.mock('./pedalboardGraph', () => ({
  PedalboardAudioChain: class {
    constructor() { rig.create(); }
    setVolume = vi.fn();
    setOutputGate = rig.setOutputGate;
    setNamStatusListener = vi.fn();
    rebuild = rig.rebuild;
    dispose = rig.dispose;
    waitUntilReady = async () => {};
  },
}));
vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

const options = {
  baseBpm: 120, speedRatio: 1, volume: 0.8, pedalboard: createDefaultPedalboard(),
  loopEnabled: false, loopRange: null, clickEnabled: true, metronomeSound: 'cowbell',
} as const;

// Fake clock starts at 1s. The engine adds 60ms of startup time.
const clickTimes = () => vi.mocked(triggerMetronomeClick).mock.calls.map(([, , time]) => Math.round(time * 1000) - 1060);

describe('Reading view playback', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1000 });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('seeks to a tied note, plays only the selected step and shows every pulse, including silent ones', async () => {
    const bars = [createEmptyBar(0), createEmptyBar(1, 4, 4)];
    bars[1]!.columns[2]!.notes = [{ midiNote: 69, stringIndex: 0, fret: 5, durationSteps: 1, tied: true }];
    const engine = new TabPlaybackEngine();
    const pluck = vi.fn();
    Object.assign(engine, { pluckMidi: pluck });
    const tick = vi.fn();
    engine.onPracticeTick = tick;
    const pulsesForBar = vi.fn(() => [
      { fraction: 0, tick: 0, state: 'accent' },
      { fraction: 0.5, tick: 48, state: 'normal' },
      { fraction: 0.5625, tick: 54, state: 'off' },
      { fraction: 0.625, tick: 60, state: 'accent' },
      { fraction: 0.75, tick: 72, state: 'normal' },
    ] as const);
    engine.configure({
      ...options, bars, loopEnabled: true, metronomeAccentSound: 'clave-african',
      loopRange: { startBar: 1, startStep: 2, endBar: 1, endStep: 2 },
      readerPractice: { sourceBpm: 120, countInBars: 0, pulsesForBar },
    });
    engine.start({ bar: 1, step: 2 });
    await vi.advanceTimersByTimeAsync(570);
    expect(pluck.mock.calls.map(([midi, time]) => [midi, time])).toEqual([[69, 1.06], [69, 1.56]]);
    expect(pulsesForBar.mock.calls).toEqual([[1, 0], [1, 1]]);
    expect(clickTimes()).toEqual([0, 250, 500, 750]);
    expect(vi.mocked(triggerMetronomeClick).mock.calls.map(call => call.slice(4, 6))).toEqual([
      ['cowbell', false], ['clave-african', true], ['cowbell', false], ['clave-african', true],
    ]);
    engine.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick.mock.calls.flat()).toEqual([48, 54, 60, 48]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([null, { startBar: 0, startStep: 1, endBar: 0, endStep: 2 }])(
    'counts in a TAB exercise once with loop range %j', async loopRange => {
      const engine = new TabPlaybackEngine();
      const cursor = vi.fn();
      engine.onCursor = cursor;
      engine.configure({
        ...options, bars: [createEmptyBar(0, 4, 4)], loopEnabled: true, loopRange,
        metronome: { ...DEFAULT_TAB_METRONOME, countInOnLoop: false },
        readerPractice: { sourceBpm: 120, countInBars: 1, pulsesForBar: () => [] },
      });
      engine.start();
      await vi.advanceTimersByTimeAsync(4100);
      expect(clickTimes()).toEqual([0, 500, 1000, 1500]);
      expect(cursor.mock.calls.map(([, step, , pass]) => [step, pass])).toEqual(loopRange
        ? [[1, 0], [2, 0], [1, 1], [2, 1], [1, 2]]
        : [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1]]);
      engine.stop();
    },
  );

  it.each([true, false])('counts in 3+2+2 at the selected 7/8 bar and each loop entrance (Click %s)', async clickEnabled => {
    const study = newStudy('guitar');
    const seven = { beats: 7, unit: 8, groups: [2, 2, 3] };
    study.meters.push(seven);
    study.bpm = 120;
    study.tab = blankTab(study, 'Grouped count-in');
    const pattern = withStudyGroups({
      ...makeMetronome('guitar', 'Click', 'cowbell'), accent: 'bar',
    }, seven, [3, 2, 2], study);
    const engine = new TabPlaybackEngine();
    const count = vi.fn(), cursor = vi.fn();
    engine.onCountInBeat = count;
    engine.onCursor = cursor;
    engine.configure({
      ...options, bars: study.tab.bars, loopEnabled: true,
      metronome: { ...DEFAULT_TAB_METRONOME, enabled: clickEnabled, countInOnLoop: true },
      loopRange: { startBar: 1, startStep: 0, endBar: 1, endStep: 13 },
      readerPractice: {
        sourceBpm: study.bpm, countInBars: 1, pulsesForBar: tabReaderPulses(resolveStudy(study), pattern),
      },
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(5150);
    expect(clickTimes()).toEqual([0, 750, 1250, ...(clickEnabled ? [1750, 2500, 3000] : []), 3500, 4250, 4750]);
    expect(vi.mocked(triggerMetronomeClick).mock.calls.map(call => call[5])).toEqual(
      Array.from({ length: clickEnabled ? 3 : 2 }, () => [true, false, false]).flat(),
    );
    const beats = (pass: number) => Array.from({ length: 7 }, (_, i) => [i + 1, 7, 1, 0, pass]);
    expect(count.mock.calls.filter(([beat]) => beat !== null)).toEqual([...beats(0), ...beats(1)]);
    expect(cursor).toHaveBeenCalledTimes(14);
    engine.stop();
  });

  it('falls back to written beats for muted grids at the selected 3/8 and the 4/4 loop entrance', async () => {
    const bars = [
      createEmptyBar(0, 4, 4, { bpm: 120 }),
      createEmptyBar(1, 3, 3, { beatType: 8, bpm: 90 }),
    ];
    bars[1]!.columns[1]!.notes = [{ midiNote: 65, stringIndex: 0, fret: 1, durationSteps: 1 }];
    const engine = new TabPlaybackEngine();
    const pluck = vi.fn();
    Object.assign(engine, { pluckMidi: pluck });
    const cursor = vi.fn(), count = vi.fn(), tick = vi.fn();
    engine.onCursor = cursor;
    engine.onPracticeTick = tick;
    engine.onCountInBeat = count;
    engine.configure({
      ...options, bars, baseBpm: 160, speedRatio: 0.5, activeTrackMuted: true,
      metronome: { ...DEFAULT_TAB_METRONOME, countInOnLoop: true },
      loopEnabled: true, loopRange: { startBar: 0, startStep: 3, endBar: 1, endStep: 1 },
      readerPractice: {
        sourceBpm: 120, countInBars: 1,
        pulsesForBar: () => [{ fraction: 1 / 3, tick: 12, state: 'off' }],
      },
    });
    engine.start({ bar: 1, step: 1 });
    await vi.advanceTimersByTimeAsync(5070);
    expect(clickTimes()).toEqual([0, 500, 1000, 2000, 2750, 3500, 4250]);
    expect(count.mock.calls.filter(([beat]) => beat === 1)).toEqual([[1, 3, 1, 1, 0], [1, 4, 0, 3, 1]]);
    expect(cursor.mock.calls.map(([bar, step]) => [bar, step])).toEqual([[1, 1], [0, 3]]);
    expect(tick.mock.calls).toEqual([[12]]);
    expect(pluck).not.toHaveBeenCalled();
    expect(rig.create).not.toHaveBeenCalled();
    expect(rig.preload).not.toHaveBeenCalled();
    engine.stop();
  });

  it('restores a muted tied entrance before the count-in ends without repeating the click or cursor', async () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[2]!.notes = [{ midiNote: 69, stringIndex: 0, fret: 5, durationSteps: 1, tied: true }];
    const engine = new TabPlaybackEngine();
    const pluck = vi.fn(), cursor = vi.fn();
    Object.assign(engine, { pluckMidi: pluck });
    engine.onCursor = cursor;
    const config = {
      ...options, bars: [bar],
      readerPractice: {
        sourceBpm: 120, countInBars: 2,
        pulsesForBar: () => [
          { fraction: 0, tick: 0, state: 'off' },
          { fraction: 0.125, tick: 12, state: 'accent' },
          { fraction: 0.5, tick: 48, state: 'normal' },
        ] as const,
      },
    };
    engine.configure({ ...config, activeTrackMuted: true });
    engine.start({ bar: 0, step: 2 });
    await vi.advanceTimersByTimeAsync(3970);
    expect(clickTimes()).toEqual([250, 1000, 2250, 3000, 4000]);
    expect(pluck).not.toHaveBeenCalled();
    expect(rig.create).not.toHaveBeenCalled();
    engine.configure(config);
    engine.configure(config);
    expect(rig.create).toHaveBeenCalledOnce();
    expect(rig.setOutputGate).toHaveBeenCalledWith(true, expect.any(Number));
    await vi.advanceTimersByTimeAsync(100);
    expect(pluck.mock.calls.map(([midi, time]) => [midi, time])).toEqual([[69, expect.closeTo(5.06, 6)]]);
    expect(cursor).toHaveBeenCalledOnce();
    expect(clickTimes()).toEqual([250, 1000, 2250, 3000, 4000]);
    engine.stop();
  });

  it('restores only future attacks when backing is switched off and on within a strum', async () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.brush = 'arpeggio-up';
    bar.columns[0]!.notes = [
      { midiNote: 64, stringIndex: 0, fret: 0, durationSteps: 1 },
      { midiNote: 59, stringIndex: 1, fret: 0, durationSteps: 1 },
    ];
    const engine = new TabPlaybackEngine();
    const pluck = vi.fn(), cursor = vi.fn();
    Object.assign(engine, { pluckMidi: pluck });
    engine.onCursor = cursor;
    const config = {
      ...options, bars: [bar],
      readerPractice: {
        sourceBpm: 120, countInBars: 0,
        pulsesForBar: () => [{ fraction: 0, tick: 0, state: 'accent' }] as const,
      },
    };
    engine.configure(config);
    engine.start();
    await vi.advanceTimersByTimeAsync(70);
    expect(pluck).toHaveBeenCalledTimes(2);
    engine.configure({ ...config, activeTrackMuted: true });
    expect(rig.dispose).toHaveBeenCalledOnce();
    pluck.mockClear();
    engine.configure(config);
    expect(rig.create).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(pluck.mock.calls.map(([midi, time]) => [midi, time])).toEqual([[59, 1.096]]);
    expect(clickTimes()).toEqual([0]);
    expect(cursor).toHaveBeenCalledOnce();
    engine.stop();
  });

  it('uses the latest backing choice if toggled during asynchronous startup', async () => {
    const engine = new TabPlaybackEngine();
    const config = {
      ...options, bars: [createEmptyBar(0, 4, 4)],
      readerPractice: {
        sourceBpm: 120, countInBars: 0,
        pulsesForBar: () => [{ fraction: 0, tick: 0, state: 'accent' }] as const,
      },
    };
    engine.configure(config);
    engine.start();
    engine.configure({ ...config, activeTrackMuted: true });
    await vi.advanceTimersByTimeAsync(100);
    expect(rig.dispose).toHaveBeenCalledOnce();
    expect(rig.setOutputGate).not.toHaveBeenCalled();
    expect(clickTimes()).toEqual([0]);
    engine.stop();

    const pedalboard = { ...options.pedalboard, pedals: [] };
    engine.start();
    engine.configure({ ...config, pedalboard });
    await vi.advanceTimersByTimeAsync(100);
    expect(rig.rebuild).toHaveBeenLastCalledWith(pedalboard);
    expect(rig.setOutputGate).toHaveBeenCalledWith(true, expect.any(Number));
    expect(clickTimes()).toEqual([0, 100]);
    engine.stop();
    engine.configure(config);
    expect(rig.rebuild).toHaveBeenCalledTimes(2);
  });

  it('follows the current pulse subscription when the panel opens mid-step', async () => {
    const engine = new TabPlaybackEngine();
    engine.configure({
      ...options, bars: [createEmptyBar(0, 4, 1)],
      readerPractice: {
        sourceBpm: 120, countInBars: 0,
        pulsesForBar: () => [
          { fraction: 0, tick: 0, state: 'accent' },
          { fraction: 0.25, tick: 24, state: 'normal' },
          { fraction: 0.5, tick: 48, state: 'normal' },
          { fraction: 0.75, tick: 72, state: 'off' },
        ],
      },
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(210);
    const tick = vi.fn();
    engine.onPracticeTick = tick;
    await vi.advanceTimersByTimeAsync(500);
    engine.onPracticeTick = null;
    await vi.advanceTimersByTimeAsync(500);
    engine.onPracticeTick = tick;
    await vi.advanceTimersByTimeAsync(500);
    expect(tick.mock.calls.flat()).toEqual([24, 72]);
    expect(clickTimes()).toEqual([0, 500, 1000]);
    engine.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replaces future pulses in a slow step on a live edit without replaying earlier notes or ticks', async () => {
    const engine = new TabPlaybackEngine();
    const cursor = vi.fn(), tick = vi.fn();
    engine.onCursor = cursor;
    engine.onPracticeTick = tick;
    const config = {
      ...options, bars: [createEmptyBar(0, 4, 1)],
      readerPractice: {
        sourceBpm: 120, countInBars: 1,
        pulsesForBar: () => [
          { fraction: 0, tick: 0, state: 'accent' },
          { fraction: 0.25, tick: 24, state: 'normal' },
          { fraction: 0.5, tick: 48, state: 'normal' },
        ] as const,
      },
    };
    engine.configure(config);
    engine.start({ bar: 0, step: 0 }, { skipCountIn: true });
    await vi.advanceTimersByTimeAsync(210);
    expect(clickTimes()).toEqual([0, 500, 1000]);
    const bus = vi.mocked(triggerMetronomeClick).mock.calls[0]![1];
    engine.configure({ ...config, activeTrackMuted: true });
    expect(bus.disconnect).not.toHaveBeenCalled();
    engine.configure({ ...config, clickEnabled: false });
    expect(bus.disconnect).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    expect(tick.mock.calls.flat()).toEqual([0, 24]);
    engine.configure({
      ...config, readerPractice: {
        ...config.readerPractice, pulsesForBar: () => [
          { fraction: 0, tick: 0, state: 'accent' },
          { fraction: 0.375, tick: 36, state: 'normal' },
        ],
      },
    });
    expect(clickTimes()).toEqual([0, 500, 1000, 750]);
    expect(vi.mocked(triggerMetronomeClick).mock.calls.at(-1)![1]).not.toBe(bus);
    await vi.advanceTimersByTimeAsync(500);
    expect(tick.mock.calls.flat()).toEqual([0, 24, 36]);
    expect(cursor).toHaveBeenCalledOnce();
    engine.stop();
  });

  it('keeps a dotted-quarter exercise at two beats per 6/8 bar through count-in and playback', async () => {
    const engine = new TabPlaybackEngine();
    engine.configure({
      ...options, baseBpm: 60, bars: [createEmptyBar(0, 6, 6, { beatType: 8 })],
      readerPractice: {
        sourceBpm: 60, quartersPerBeat: 1.5, countInBars: 1,
        pulsesForBar: () => [
          { fraction: 0, tick: 0, state: 'accent' },
          { fraction: 0.5, tick: 36, state: 'normal' },
        ],
      },
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(3100);
    expect(clickTimes()).toEqual([0, 1000, 2000, 3000]);
    engine.stop();
  });

  it.each([[20, 0.25, 12000], [400, 1.5, 100]])(
    'scales a written opening BPM to reader tempo %i and speed %f',
    async (baseBpm, speedRatio, beatMs) => {
      const engine = new TabPlaybackEngine();
      engine.configure({
        ...options, baseBpm, speedRatio, bars: [createEmptyBar(0, 4, 4, { bpm: 120 })],
        readerPractice: {
          sourceBpm: 120, countInBars: 0,
          pulsesForBar: () => [
            { fraction: 0, tick: 0, state: 'normal' },
            { fraction: 0.25, tick: 24, state: 'normal' },
          ],
        },
      });
      engine.start();
      await vi.advanceTimersByTimeAsync(beatMs + 80);
      expect(clickTimes()).toEqual([0, beatMs]);
      engine.stop();
    },
  );

  it('keeps backing guitar chugs, metronome clicks, and tab cursor phase-locked across a 90 ms UI stall', async () => {
    // Model the 88 BPM 17-step djent displacement bar (16 sixteenth steps, ~170.45 ms/step) with
    // downbeat chug + click on step 0 and displaced chugs + beat-2 click on step 4.
    const bar = createEmptyBar(0, 4, 4);
    bar.stepsPerBar = 16;
    bar.columns = Array.from({ length: 16 }, (_, stepInBar) => ({
      id: `0-${stepInBar}`,
      barIndex: 0,
      stepInBar,
      isPalmMuted: true,
      notes: [0, 1, 3, 4].includes(stepInBar)
        ? [{ midiNote: 39, stringIndex: 5, fret: 0, durationSteps: 1 }]
        : [],
    }));
    const engine = new TabPlaybackEngine();
    const pluck = vi.fn(), cursor = vi.fn();
    Object.assign(engine, { pluckMidi: pluck });
    engine.onCursor = cursor;
    engine.configure({
      ...options,
      baseBpm: 88,
      bars: [bar],
      readerPractice: {
        sourceBpm: 88,
        countInBars: 0,
        pulsesForBar: () => [0, 1, 2, 3].map(b => ({ fraction: b / 4, tick: b * 24, state: b === 0 ? 'accent' : 'normal' })),
      },
    });
    engine.start();
    // Advance normally through steps 0..3 (`t0 = 1.06`, `step 4` / beat 2 due at `≈ 1.7418 s`).
    await vi.advanceTimersByTimeAsync(560);
    // Simulate a ~90 ms UI-thread stall across beat 2 (`now = 1.832 s` vs `nextStepTime ≈ 1.7418 s`).
    vi.setSystemTime(1832);
    await vi.advanceTimersByTimeAsync(25);

    // Beat 2 (step 4) has BOTH a guitar chug AND a quarter-note metronome click: they must be
    // scheduled at the exact same AudioContext timestamp (zero click-to-note skew, click not dropped).
    const beat2Click = vi.mocked(triggerMetronomeClick).mock.calls[1];
    expect(beat2Click).toBeDefined();
    const beat2ClickTime = beat2Click![2];
    const pluckTimes = pluck.mock.calls.map(([, t]) => t as number);
    expect(pluckTimes.some(t => Math.abs(t - beat2ClickTime) < 1e-6)).toBe(true);
    const afterStall = pluckTimes.filter(t => t >= 1.832);
    expect(afterStall[0]).toBeCloseTo(beat2ClickTime, 6);
    engine.stop();
  });
});

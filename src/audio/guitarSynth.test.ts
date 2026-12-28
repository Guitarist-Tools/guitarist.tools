import { describe, expect, it, vi } from 'vitest';
import { createEmptyBar } from '../domain/tabBars';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { isAudioContextInterrupted } from './audioContext';
import {
  getBackingColumnsForStep,
  getMetronomeClicksForStep,
  TabPlaybackEngine,
  tiedDurationSec,
  resolvePlaybackOrderIndex,
  resolvePlayStartPos,
  resolveSeekWithLoop,
  resolveTrackSynthInstrument,
  shouldUseBassPluckSynth,
  type TabLoopRange,
} from './guitarSynth';

const LOOP_BARS_2_TO_4: TabLoopRange = {
  startBar: 1,
  startStep: 0,
  endBar: 3,
  endStep: 7,
};

describe('resolveSeekWithLoop', () => {
  it('seeks freely when loop mode is off or no loop range is selected', () => {
    expect(resolveSeekWithLoop({ bar: 5, step: 3 }, false, null)).toEqual({
      startPos: { bar: 5, step: 3 },
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
    expect(resolveSeekWithLoop({ bar: 5, step: 3 }, true, null)).toEqual({
      startPos: { bar: 5, step: 3 },
      nextLoopEnabled: true,
      nextLoopRange: null,
    });
  });

  it('keeps loop active when clicking inside the loop range', () => {
    expect(resolveSeekWithLoop({ bar: 2, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 2, step: 4 },
      nextLoopEnabled: true,
      nextLoopRange: LOOP_BARS_2_TO_4,
    });
  });

  it('keeps loop active as a lead-in when clicking before the loop start', () => {
    expect(resolveSeekWithLoop({ bar: 0, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 0, step: 4 },
      nextLoopEnabled: true,
      nextLoopRange: LOOP_BARS_2_TO_4,
    });
  });

  it('exits loop mode cleanly when clicking after the loop end so playback does not snap back', () => {
    expect(resolveSeekWithLoop({ bar: 4, step: 0 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 4, step: 0 },
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
  });
});

describe('resolvePlayStartPos', () => {
  it('starts from activeCursor when placed inside or before an active loop range', () => {
    expect(resolvePlayStartPos({ bar: 2, step: 5 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 2,
      step: 5,
    });
    expect(resolvePlayStartPos({ bar: 0, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 0,
      step: 4,
    });
  });

  it('falls back to loop start when cursor is unset or past the loop end', () => {
    expect(resolvePlayStartPos(null, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 1,
      step: 0,
    });
    expect(resolvePlayStartPos({ bar: 5, step: 0 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 1,
      step: 0,
    });
  });

  it('resumes from active cursor when loop mode is off or has no range', () => {
    expect(resolvePlayStartPos({ bar: 6, step: 2 }, false, null)).toEqual({
      bar: 6,
      step: 2,
    });
    expect(resolvePlayStartPos(null, false, null)).toEqual({
      bar: 0,
      step: 0,
    });
  });
});

describe('getMetronomeClicksForStep', () => {
  const collectBarClicks = (stepsPerBar: number, clicksPerBar: number) => {
    const fired: Array<{ step: number; fracInStep: number; isAccent: boolean; beatNumber: number }> = [];
    for (let s = 0; s < stepsPerBar; s++) {
      for (const c of getMetronomeClicksForStep(s, stepsPerBar, clicksPerBar)) {
        fired.push({ step: s, ...c });
      }
    }
    return fired;
  };

  it('schedules exact configured click count per bar across 1, 2, 3, 4, 6, and 8 beats', () => {
    const fourOn16 = collectBarClicks(16, 4);
    expect(fourOn16.map((c) => c.step)).toEqual([0, 4, 8, 12]);
    expect(fourOn16[0]!.isAccent).toBe(true);
    expect(fourOn16.slice(1).every((c) => !c.isAccent)).toBe(true);

    const twoOn16 = collectBarClicks(16, 2);
    expect(twoOn16.map((c) => c.step)).toEqual([0, 8]);

    const oneOn16 = collectBarClicks(16, 1);
    expect(oneOn16.map((c) => c.step)).toEqual([0]);

    const eightOn16 = collectBarClicks(16, 8);
    expect(eightOn16.map((c) => c.step)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);

    // Non-power-of-two click counts (e.g., 3 or 6 beats across a 16-step bar) schedule exact count with sub-step offsets
    const threeOn16 = collectBarClicks(16, 3);
    expect(threeOn16).toHaveLength(3);
    expect(threeOn16[0]!.step).toBe(0);
    expect(threeOn16[1]!.step).toBe(5);
    expect(threeOn16[1]!.fracInStep).toBeCloseTo(1 / 3, 5);

    // Dense clicks (e.g. 16 clicks on an 8-step bar) emit multiple sub-step clicks per step cleanly
    const sixteenOn8 = collectBarClicks(8, 16);
    expect(sixteenOn8).toHaveLength(16);
  });
});

describe('shouldUseBassPluckSynth', () => {
  it('keeps Drop D / 7-string / 8-string guitar rigs on guitar synthesis and routes bass rigs or explicit bass tracks to bassSynth', () => {
    expect(shouldUseBassPluckSynth(undefined)).toBe(false);
    expect(shouldUseBassPluckSynth('guitar')).toBe(false);
    expect(shouldUseBassPluckSynth('guitar', false)).toBe(false);
    expect(shouldUseBassPluckSynth('bass')).toBe(true);
    expect(shouldUseBassPluckSynth('guitar', true)).toBe(true);
    expect(shouldUseBassPluckSynth(undefined, true)).toBe(true);
    // Explicit per-track instrument overrides global rig voicing for multi-track Guitar + Bass playback
    expect(resolveTrackSynthInstrument('guitar', 'bass')).toBe('bass');
    expect(resolveTrackSynthInstrument('bass', 'guitar')).toBe('guitar');
    expect(shouldUseBassPluckSynth('bass', false, 'guitar')).toBe(false);
    expect(shouldUseBassPluckSynth('guitar', false, 'bass')).toBe(true);
  });
});

describe('isAudioContextInterrupted', () => {
  it('treats both standard suspended and iOS/WebKit interrupted states as needing wake-up', () => {
    expect(isAudioContextInterrupted('suspended')).toBe(true);
    expect(isAudioContextInterrupted('interrupted')).toBe(true);
    expect(isAudioContextInterrupted('running')).toBe(false);
    expect(isAudioContextInterrupted('closed')).toBe(false);
  });
});

describe('tiedDurationSec', () => {
  it('follows long ties across different clocks, stopping at a study range or loop end', () => {
    const note = { fret: 5, midiNote: 69, stringIndex: 0, durationSteps: 2 };
    const bars = Array.from({ length: 10 }, (_, index) => {
      const bar = createEmptyBar(index, 2, 2);
      bar.columns[0]!.notes = [{ ...note, tied: index > 0 }];
      return bar;
    });
    const start = { bar: 0, step: 0 };
    expect(tiedDurationSec(bars, start, note, b => b.index ? .1 : .2)).toBeCloseTo(2.2);
    expect(tiedDurationSec(bars, start, note, b => b.index < 3 ? .1 : undefined)).toBeCloseTo(.6);
    expect(tiedDurationSec(bars, start, note, () => .1, { bar: 1, step: 0 })).toBeCloseTo(.3);
  });

  it('ends a tie at an explicit rest or an attack on another string', () => {
    const bar = createEmptyBar(0, 4, 4);
    const note = { fret: 5, midiNote: 69, stringIndex: 0, durationSteps: 1 };
    bar.columns[0]!.notes = [note];
    bar.columns[1]!.notes = [{ ...note, tied: true }];
    bar.columns[2]!.notes = [{ ...note, stringIndex: 1, tied: true }];
    const start = { bar: 0, step: 0 };
    expect(tiedDurationSec([bar], start, note, () => .2)).toBeCloseTo(.4);
    bar.columns[1]!.notes = [];
    bar.columns[1]!.restDurationSteps = 1;
    expect(tiedDurationSec([bar], start, note, () => .2)).toBeCloseTo(.2);
  });

  it('stops at unwritten trailing blank bars and bridges blank bars only when followed by a matching tie', () => {
    const note = { fret: 5, midiNote: 69, stringIndex: 0, durationSteps: 4 };
    const bar0 = createEmptyBar(0, 4, 4);
    bar0.columns[0]!.notes = [note];
    const blank1 = createEmptyBar(1, 4, 4);
    const blank2 = createEmptyBar(2, 4, 4);

    // Trailing blank bars do not ring forever
    expect(tiedDurationSec([bar0, blank1, blank2], { bar: 0, step: 0 }, note, () => 0.25)).toBeCloseTo(1.0);

    // Blank bar bridged into an explicit tied continuation sustains across all three bars
    const tiedRelease = createEmptyBar(2, 4, 4);
    tiedRelease.columns[0]!.notes = [{ ...note, durationSteps: 2, tied: true }];
    expect(tiedDurationSec([bar0, blank1, tiedRelease], { bar: 0, step: 0 }, note, () => 0.25)).toBeCloseTo(2.5);
  });
});

it('keeps tremolo picking and cross-bar ties on the new study pass clock', () => {
  const first = createEmptyBar(0, 4, 4), second = createEmptyBar(1, 4, 4);
  const held = { stringIndex: 1, fret: 5, midiNote: 64, durationSteps: 4 };
  first.columns[0]!.notes = [
    { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 1, tremoloPick: '1/8' },
    held,
  ];
  second.columns[0]!.notes = [{ ...held, tied: true, durationSteps: 2 }];
  const engine = new TabPlaybackEngine();
  const bars = [first, second];
  engine.configure({
    bars, studyBarSeconds: new Map([[0, 2], [1, 2]]),
    baseBpm: 120, speedRatio: 1, pedalboard: createDefaultPedalboard(),
    volume: .8, loopEnabled: false, loopRange: null,
  });
  const pluckMidi = vi.fn();
  Object.assign(engine, { ctx: { currentTime: 0 }, studyGateOpen: true, pluckMidi });
  engine.syncStudyPass(bars, new Map([[0, 1], [1, .8]]));
  engine.playStudyColumn(first, first.columns[0]!, 1, .25);
  expect(pluckMidi.mock.calls.filter(([midi]) => midi === 69).map(([, time]) => time)).toEqual([1, 1.125]);
  expect(pluckMidi.mock.calls.find(([midi]) => midi === 64)?.[2]).toBeCloseTo(1.4);
});

describe('resolvePlaybackOrderIndex', () => {
  it('advances monotonically across multi-bar loops so clearing a loop never jumps playback backward', () => {
    const linearOrder = Array.from({ length: 24 }, (_, i) => i);
    // Starting on bar 8, advancing through bars 9 and 10 inside a multi-bar loop
    const idx9 = resolvePlaybackOrderIndex(linearOrder, 8, 9);
    const idx10 = resolvePlaybackOrderIndex(linearOrder, idx9, 10);
    expect(idx9).toBe(9);
    expect(idx10).toBe(10);
    // Clearing loop on bar 10 advances to bar 11 (idx10 + 1), never jumping back to bar 9
    expect(linearOrder[idx10 + 1]).toBe(11);
  });

  it('prefers the current or next forward occurrence in repeat-expanded playback orders', () => {
    const repeatedOrder = [0, 1, 2, 1, 2, 3];
    expect(resolvePlaybackOrderIndex(repeatedOrder, 3, 1)).toBe(3);
    expect(resolvePlaybackOrderIndex(repeatedOrder, 3, 2)).toBe(4);
    expect(resolvePlaybackOrderIndex(repeatedOrder, 4, 3)).toBe(5);
    // Wrapping back to an earlier bar finds its first occurrence cleanly
    expect(resolvePlaybackOrderIndex(repeatedOrder, 5, 1)).toBe(1);
  });
});

describe('getBackingColumnsForStep & multi-grid TabPlaybackEngine scheduling (AUD-035)', () => {
  function makePopulatedBar(stepsPerBar: number, baseMidi: number) {
    const bar = createEmptyBar(0, 4, stepsPerBar);
    bar.columns.forEach((col, step) => {
      col.notes = [{ stringIndex: 5, fret: step, midiNote: baseMidi + step, durationSteps: 1 }];
    });
    return bar;
  }

  function scheduleAllActiveSteps(activeStepsPerBar: number, backingStepsPerBar: number, barSec: number) {
    const activeBar = createEmptyBar(0, 4, activeStepsPerBar);
    const backingBar = makePopulatedBar(backingStepsPerBar, 40);
    const engine = new TabPlaybackEngine();
    engine.configure({
      bars: [activeBar],
      backingTracks: [{ bars: [backingBar], volume: 1, instrument: 'bass' }],
      baseBpm: 120,
      speedRatio: 1,
      pedalboard: createDefaultPedalboard(),
      volume: 0.8,
      loopEnabled: false,
      loopRange: null,
    });

    const scheduled: Array<{ midi: number; time: number }> = [];
    const internal = engine as unknown as {
      ctx: { currentTime: number };
      studyGateOpen: boolean;
      ensureSecondaryBus: () => void;
      pluckMidi: (midi: number, time: number) => void;
    };
    internal.ctx = { currentTime: 0 };
    internal.studyGateOpen = true;
    internal.ensureSecondaryBus = vi.fn();
    internal.pluckMidi = vi.fn((midi: number, time: number) => {
      scheduled.push({ midi, time });
    });

    const stepSec = barSec / activeStepsPerBar;
    for (let s = 0; s < activeStepsPerBar; s += 1) {
      engine.playStudyColumn(activeBar, activeBar.columns[s]!, s * stepSec, stepSec);
    }
    return scheduled;
  }

  it('schedules every backing note at its exact timestamp when active stepsPerBar=8 and backing stepsPerBar=16', () => {
    const backingBar = makePopulatedBar(16, 40);
    const fromHelper: Array<{ stepInBar: number; barFrac: number }> = [];
    for (let s = 0; s < 8; s += 1) {
      for (const entry of getBackingColumnsForStep(s, 8, backingBar)) {
        fromHelper.push({
          stepInBar: entry.column.stepInBar,
          barFrac: (s + entry.fracInStep) / 8,
        });
      }
    }
    expect(fromHelper.map((e) => e.stepInBar)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    fromHelper.forEach((entry, idx) => {
      expect(entry.barFrac).toBeCloseTo(idx / 16, 8);
    });

    const barSec = 2.0;
    const scheduled = scheduleAllActiveSteps(8, 16, barSec);
    expect(scheduled).toHaveLength(16);
    scheduled.forEach((ev, idx) => {
      expect(ev.midi).toBe(40 + idx);
      expect(ev.time).toBeCloseTo((idx / 16) * barSec, 8);
    });
  });

  it('schedules every backing note at its exact timestamp when active stepsPerBar=12 (triplets) and backing stepsPerBar=16', () => {
    const barSec = 2.4;
    const scheduled = scheduleAllActiveSteps(12, 16, barSec);
    expect(scheduled).toHaveLength(16);
    scheduled.forEach((ev, idx) => {
      expect(ev.midi).toBe(40 + idx);
      expect(ev.time).toBeCloseTo((idx / 16) * barSec, 8);
    });
  });
});

describe('TabPlaybackEngine count-in on loop wrap', () => {
  function runLoopSchedule({
    countInOnLoop,
    loopRange,
    onBeforeStop,
  }: {
    countInOnLoop: boolean;
    loopRange: { startBar: number; startStep: number; endBar: number; endStep: number } | null;
    onBeforeStop?: () => void;
  }) {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    try {
      const bars = [createEmptyBar(0, 4, 4), createEmptyBar(1, 4, 4)];
      bars.forEach((b) => {
        b.columns[0]!.notes = [{ stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 1 }];
      });

      const engine = new TabPlaybackEngine();
      engine.configure({
        bars,
        baseBpm: 120,
        speedRatio: 1,
        pedalboard: createDefaultPedalboard(),
        volume: 0.8,
        loopEnabled: true,
        loopRange,
        metronome: {
          enabled: false,
          beatsPerBar: 4,
          countInBeats: 4,
          countInWithoutClick: true,
          countInOnLoop,
        },
      });

      const clicks: Array<{ time: number; accent: boolean }> = [];
      const countInTargets: Array<{ beat: number | null; total: number; targetBar?: number; targetStep?: number }> = [];
      engine.onCountInBeat = (beat, total, targetBar, targetStep) => {
        countInTargets.push({ beat, total, targetBar, targetStep });
      };
      const internal = engine as unknown as {
        ctx: { currentTime: number };
        isPlaying: boolean;
        curBar: number;
        curStep: number;
        curOrderIdx: number;
        loopIteration: number;
        nextStepTime: number;
        triggerClick: (time: number, accent: boolean) => void;
        scheduleColumn: () => void;
        scheduleLoop: () => void;
        timerId: number | null;
      };

      const started = Date.now();
      let scheduledTime = 0;
      const clock = {
        get currentTime() { return scheduledTime + (vi.isFakeTimers() ? (Date.now() - started) / 1000 : 0); },
        set currentTime(time: number) { scheduledTime = time; },
      };
      internal.ctx = clock;
      internal.isPlaying = true;
      internal.curBar = loopRange ? loopRange.startBar : 0;
      internal.curStep = loopRange ? loopRange.startStep : 0;
      internal.curOrderIdx = 0;
      internal.loopIteration = 0;
      internal.nextStepTime = 0;
      internal.triggerClick = vi.fn((time: number, accent: boolean) => {
        clicks.push({ time, accent });
      });
      internal.scheduleColumn = vi.fn();

      const scheduledSteps = loopRange ? loopRange.endStep - loopRange.startStep + 1 : 8;
      // Advance clock through the full first pass (each step is 0.5s at 120 BPM with 4 steps/bar)
      for (let s = 0; s < scheduledSteps; s += 1) {
        clock.currentTime = s * 0.5;
        internal.scheduleLoop();
        if (internal.timerId !== null) {
          window.clearTimeout(internal.timerId);
          internal.timerId = null;
        }
      }

      onBeforeStop?.();
      const capturedCountInTargets = [...countInTargets];
      engine.stop();
      return {
        clicks,
        countInTargets: capturedCountInTargets,
        nextStepTime: internal.nextStepTime,
        loopIteration: internal.loopIteration,
      };
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it('replays count-in clicks and delays the next pass on exact loop-range wrap when countInOnLoop is true', () => {
    const res = runLoopSchedule({
      countInOnLoop: true,
      loopRange: { startBar: 0, startStep: 0, endBar: 0, endStep: 3 },
    });

    expect(res.loopIteration).toBe(1);
    // Pass 1 is 2.0s (4 steps * 0.5s), followed by a 4-beat count-in at 2.0, 2.5, 3.0, 3.5s
    expect(res.clicks).toEqual([
      { time: 2.0, accent: true },
      { time: 2.5, accent: false },
      { time: 3.0, accent: false },
      { time: 3.5, accent: false },
    ]);
    // Next pass starts cleanly at 4.0s right after the 4-beat count-in
    expect(res.nextStepTime).toBeCloseTo(4.0, 6);
  });

  it('passes loopRange.startBar and loopRange.startStep to onCountInBeat when wrapping across bars', () => {
    vi.useFakeTimers();
    try {
      const res = runLoopSchedule({
        countInOnLoop: true,
        loopRange: { startBar: 1, startStep: 2, endBar: 1, endStep: 3 },
        onBeforeStop: () => {
          vi.advanceTimersByTime(4500);
        },
      });
      expect(res.countInTargets).toEqual([
        { beat: 1, total: 4, targetBar: 1, targetStep: 2 },
        { beat: 2, total: 4, targetBar: 1, targetStep: 2 },
        { beat: 3, total: 4, targetBar: 1, targetStep: 2 },
        { beat: 4, total: 4, targetBar: 1, targetStep: 2 },
        { beat: null, total: 0, targetBar: undefined, targetStep: undefined },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('replays count-in on full-song loop wrap when countInOnLoop is true and skips it when false', () => {
    const withLoopCountIn = runLoopSchedule({ countInOnLoop: true, loopRange: null });
    expect(withLoopCountIn.loopIteration).toBe(1);
    expect(withLoopCountIn.clicks).toHaveLength(4);
    expect(withLoopCountIn.clicks[0]!.time).toBeCloseTo(4.0, 6);
    expect(withLoopCountIn.nextStepTime).toBeCloseTo(6.0, 6);

    const withoutLoopCountIn = runLoopSchedule({ countInOnLoop: false, loopRange: null });
    expect(withoutLoopCountIn.loopIteration).toBe(1);
    expect(withoutLoopCountIn.clicks).toHaveLength(0);
    expect(withoutLoopCountIn.nextStepTime).toBeCloseTo(4.0, 6);
  });
});

interface GainScheduleEvent {
  readonly kind: 'set' | 'linear' | 'exp';
  readonly value: number;
  readonly time: number;
}

function createRecordingGainAudioParam(events: GainScheduleEvent[]): AudioParam {
  return {
    value: 0,
    setValueAtTime(value: number, startTime: number) {
      events.push({ kind: 'set', value, time: startTime });
      return this as unknown as AudioParam;
    },
    linearRampToValueAtTime(value: number, endTime: number) {
      events.push({ kind: 'linear', value, time: endTime });
      return this as unknown as AudioParam;
    },
    exponentialRampToValueAtTime(value: number, endTime: number) {
      events.push({ kind: 'exp', value, time: endTime });
      return this as unknown as AudioParam;
    },
    cancelScheduledValues: vi.fn(),
  } as unknown as AudioParam;
}

function createSimpleParam(): AudioParam {
  return {
    value: 1,
    setValueAtTime: vi.fn().mockReturnThis(),
    linearRampToValueAtTime: vi.fn().mockReturnThis(),
    exponentialRampToValueAtTime: vi.fn().mockReturnThis(),
    cancelScheduledValues: vi.fn().mockReturnThis(),
  } as unknown as AudioParam;
}

function scheduleShortFadeNoteWithMockCtx(
  stepSec: number,
  fade: 'in' | 'swell',
  dead = false,
): Array<{ events: GainScheduleEvent[]; stopTime: number }> {
  const voices: Array<{ events: GainScheduleEvent[]; stopTime: number }> = [];
  const mockCtx = {
    currentTime: 0,
    sampleRate: 48_000,
    createBuffer: vi.fn((_ch: number, len: number, sr: number) => ({
      length: len,
      sampleRate: sr,
      getChannelData: () => new Float32Array(len),
    })),
    createBufferSource: vi.fn(() => {
      const voice = { events: [] as GainScheduleEvent[], stopTime: 0 };
      voices.push(voice);
      return {
        buffer: null,
        playbackRate: createSimpleParam(),
        detune: createSimpleParam(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn((when: number) => {
          voice.stopTime = when;
        }),
        addEventListener: vi.fn(),
        onended: null,
      };
    }),
    createGain: vi.fn(() => {
      const currentVoice = voices[voices.length - 1] ?? { events: [], stopTime: 0 };
      return {
        gain: createRecordingGainAudioParam(currentVoice.events),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    }),
  };

  const bar = createEmptyBar(0, 4, 4);
  bar.columns[0]!.notes = [{ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 1, fade, dead }];

  const engine = new TabPlaybackEngine();
  engine.configure({
    bars: [bar],
    baseBpm: 120,
    speedRatio: 1,
    pedalboard: createDefaultPedalboard(),
    volume: 0.8,
    loopEnabled: false,
    loopRange: null,
  });

  const internal = engine as unknown as {
    ctx: unknown;
    chain: { input: unknown; setOutputGate: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> };
    studyGateOpen: boolean;
  };
  internal.ctx = mockCtx;
  internal.chain = { input: {}, setOutputGate: vi.fn(), dispose: vi.fn() };
  internal.studyGateOpen = true;

  engine.playStudyColumn(bar, bar.columns[0]!, 1.0, stepSec);
  return voices;
}

describe('TabPlaybackEngine short-note fade gain scheduling (AUD-005)', () => {
  it.each([0.03, 0.05, 0.08, 0.12])(
    'keeps fade: "in" gain ramp timestamps strictly non-decreasing and within note bounds for %ss notes',
    (durSec) => {
      // Arrange & Act
      const voices = scheduleShortFadeNoteWithMockCtx(durSec, 'in');

      // Assert
      expect(voices.length).toBeGreaterThanOrEqual(1);
      for (const { events, stopTime } of voices) {
        expect(events.length).toBeGreaterThanOrEqual(5);
        for (let i = 1; i < events.length; i += 1) {
          expect(events[i]!.time).toBeGreaterThanOrEqual(events[i - 1]!.time);
        }
        const noteStart = events[1]!.time;
        const rampEvents = events.filter((e) => e.kind !== 'set');
        expect(rampEvents[0]!.time).toBeGreaterThan(noteStart);
        expect(events[events.length - 1]!.time).toBeLessThanOrEqual(stopTime);
        expect(rampEvents[0]!.value).toBeGreaterThan(0.5);
        expect(events[events.length - 1]!.value).toBe(0);
      }
    },
  );

  it.each([0.03, 0.05, 0.08, 0.12])(
    'keeps fade: "swell" gain ramp timestamps strictly increasing and swells up then down for %ss notes',
    (durSec) => {
      // Arrange & Act
      const voices = scheduleShortFadeNoteWithMockCtx(durSec, 'swell');

      // Assert
      expect(voices.length).toBeGreaterThanOrEqual(1);
      for (const { events, stopTime } of voices) {
        const noteStart = events[1]!.time;
        const ramps = events.filter((e) => e.kind !== 'set');
        expect(ramps).toHaveLength(4);
        for (let i = 1; i < events.length; i += 1) {
          expect(events[i]!.time).toBeGreaterThanOrEqual(events[i - 1]!.time);
        }
        expect(ramps[0]!.time).toBeGreaterThan(noteStart);
        expect(ramps[1]!.time).toBeGreaterThan(ramps[0]!.time);
        expect(ramps[2]!.time).toBeGreaterThan(ramps[1]!.time);
        expect(ramps[3]!.time).toBeGreaterThan(ramps[2]!.time);
        expect(ramps[3]!.time).toBeLessThanOrEqual(stopTime);
        expect(ramps[0]!.value).toBeGreaterThan(0.5);
        expect(ramps[1]!.value).toBe(0.01);
        expect(ramps[2]!.value).toBe(0.0005);
        expect(ramps[3]!.value).toBe(0);
      }
    },
  );

  it('keeps dead short notes monotonic for both fade: "in" and fade: "swell"', () => {
    // Arrange & Act
    const fadeInVoices = scheduleShortFadeNoteWithMockCtx(0.03, 'in', true);
    const swellVoices = scheduleShortFadeNoteWithMockCtx(0.03, 'swell', true);

    // Assert
    for (const { events, stopTime } of [...fadeInVoices, ...swellVoices]) {
      for (let i = 1; i < events.length; i += 1) {
        expect(events[i]!.time).toBeGreaterThanOrEqual(events[i - 1]!.time);
      }
      expect(events[events.length - 1]!.time).toBeLessThanOrEqual(stopTime);
      expect(events[events.length - 1]!.value).toBe(0);
    }
    for (const { events } of swellVoices) {
      const swellRamps = events.filter((e) => e.kind !== 'set');
      expect(swellRamps[1]!.time).toBeGreaterThan(swellRamps[0]!.time);
    }
  });

  it('preserves full fade-in and swell timing on long notes', () => {
    // Arrange & Act
    const fadeInVoices = scheduleShortFadeNoteWithMockCtx(1.0, 'in');
    const swellVoices = scheduleShortFadeNoteWithMockCtx(1.0, 'swell');

    // Assert
    const fadeInRamp = fadeInVoices[0]!.events.find((e) => e.kind === 'linear' && e.value > 0.5)!;
    expect(fadeInRamp.time).toBeCloseTo(1.78, 5);
    const swellPeak = swellVoices[0]!.events.find((e) => e.kind === 'linear' && e.value > 0.5)!;
    expect(swellPeak.time).toBeCloseTo(1.5, 5);
  });
});

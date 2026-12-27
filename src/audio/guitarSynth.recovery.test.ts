import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { createEmptyBar } from '../domain/tabBars';
import { getSharedAudioContext } from './audioContext';
import { acquirePlaybackOutput, releasePlaybackOutput } from './playbackOutput';
import { TabPlaybackEngine } from './guitarSynth';
import { MetronomeEngine, stopAllWebMetronomes } from './metronome';

vi.mock('./guitarSampleBank', () => ({ getGuitarDiSampleBank: () => ({ preload: async () => {} }) }));
vi.mock('./pedalboardGraph', () => ({
  PedalboardAudioChain: class {
    setVolume = vi.fn();
    setOutputGate = vi.fn();
    setNamStatusListener = vi.fn();
    rebuild = vi.fn();
    waitUntilReady = async () => {};
    dispose = vi.fn();
  },
}));

const contexts: FakeContext[] = [];
let freezeReplacement = false;

class FakeContext extends EventTarget {
  state = 'running';
  destination = {};
  clicks: number[] = [];
  private readonly created = Date.now();
  private frozenAt?: number;

  constructor() {
    super();
    contexts.push(this);
    if (freezeReplacement && contexts.length > 1) this.freeze();
  }

  get currentTime() {
    return this.frozenAt ?? (Date.now() - this.created) / 1000;
  }

  freeze(state = 'running') {
    this.frozenAt = this.currentTime;
    this.state = state;
  }

  resume = vi.fn(() => this.state === 'interrupted'
    ? Promise.reject(new Error('interrupted'))
    : new Promise<void>(() => {}));
  async close() { this.state = 'closed'; }
  createBuffer(_channels: number, length: number) {
    return { length, duration: length / 48_000, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const source = {
      buffer: null as AudioBuffer | null,
      connect: vi.fn(), disconnect: vi.fn(),
      start: (at: number) => {
        // The one-frame buffer only wakes the output.
        if (source.buffer && source.buffer.length > 1) this.clicks.push(at);
      },
    };
    return source;
  }
  createGain() {
    return {
      connect: vi.fn(), disconnect: vi.fn(),
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
    };
  }
}

function player(mode: 'reader' | 'editor' | 'studio') {
  const failure = vi.fn();
  const pluckMidi = vi.fn();
  const cursor = vi.fn();
  if (mode === 'studio') {
    const engine = new MetronomeEngine({ tempo: 120 });
    engine.onStop = failure;
    engine.onTick = cursor;
    return { engine, failure, pluckMidi, cursor };
  }
  const engine = new TabPlaybackEngine();
  Object.assign(engine, { pluckMidi });
  engine.onError = failure;
  engine.onCursor = cursor;
  const bar = createEmptyBar(0, 4, 4);
  bar.columns[0]!.notes = [{ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 1 }];
  engine.configure({
    bars: [bar], baseBpm: 120, speedRatio: 1, volume: 0.85, pedalboard: createDefaultPedalboard(),
    loopEnabled: true, loopRange: null, clickEnabled: true, activeTrackMuted: mode === 'reader',
    readerPractice: mode === 'reader' ? {
      sourceBpm: 120, countInBars: 0,
      pulsesForBar: () => [0, 1, 2, 3].map(beat => ({ fraction: beat / 4, tick: beat * 24, state: 'normal' })),
    } : undefined,
  });
  return { engine, failure, pluckMidi, cursor };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    AudioContext: FakeContext, setTimeout, clearTimeout, setInterval, clearInterval,
  }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', { mediaDevices: new EventTarget() });
  acquirePlaybackOutput(contexts);
  // A warm, nonzero clock survives a short pause.
  await vi.advanceTimersByTimeAsync(90_000);
  releasePlaybackOutput(contexts);
});

afterEach(async () => {
  stopAllWebMetronomes();
  for (const context of contexts) await context.close();
  contexts.length = 0;
  freezeReplacement = false;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(['reader', 'studio'] as const)('%s click recovery', mode => {
  it.each(['running', 'interrupted', 'suspended'])('recovers a stalled %s clock after idle', async state => {
    const { engine, failure, pluckMidi, cursor } = player(mode);
    contexts[0]!.freeze(state);
    engine.start();
    await vi.advanceTimersByTimeAsync(6000);

    expect(contexts).toHaveLength(2);
    const fresh = contexts[1]!;
    const played = fresh.clicks.filter(at => at <= fresh.currentTime);
    expect(played.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < played.length; i++) expect(played[i]! - played[i - 1]!).toBeCloseTo(0.5);
    expect(cursor.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(pluckMidi).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
    engine.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after one failed replacement', async () => {
    freezeReplacement = true;
    contexts[0]!.freeze();
    const { engine, failure } = player(mode);
    engine.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(failure).toHaveBeenCalledOnce();
    expect(contexts).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels pending recovery when stopped', async () => {
    contexts[0]!.freeze('suspended');
    const { engine, failure, cursor } = player(mode);
    engine.start();
    await vi.advanceTimersByTimeAsync(10);
    engine.stop();
    failure.mockClear();
    await vi.advanceTimersByTimeAsync(6000);
    expect(failure).not.toHaveBeenCalled();
    expect(cursor).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('recovers the Tab editor when a previously healthy clock stops mid-play', async () => {
  const { engine, failure, pluckMidi } = player('editor');
  engine.start();
  await vi.advanceTimersByTimeAsync(1500);
  expect(contexts).toHaveLength(1);
  expect(pluckMidi).toHaveBeenCalled();
  pluckMidi.mockClear();
  contexts[0]!.freeze();
  await vi.advanceTimersByTimeAsync(5000);
  expect(contexts).toHaveLength(2);
  expect(contexts[1]!.clicks.length).toBeGreaterThan(2);
  expect(pluckMidi).toHaveBeenCalled();
  expect(failure).not.toHaveBeenCalled();
  engine.stop();
});

it('never revives a superseded Studio metronome', async () => {
  contexts[0]!.freeze();
  const first = player('studio');
  first.engine.start();
  await vi.advanceTimersByTimeAsync(100);
  const next = player('studio');
  next.engine.start();
  first.cursor.mockClear();
  await vi.advanceTimersByTimeAsync(4000);
  expect(first.cursor).not.toHaveBeenCalled();
  expect(first.failure).toHaveBeenCalledOnce();
  expect(next.cursor.mock.calls.length).toBeGreaterThan(2);
  expect(contexts).toHaveLength(2);
  next.engine.stop();
});

it('reuses the recovered Studio clock when a cached Tab reader plays again', async () => {
  const reader = player('reader');
  reader.engine.start();
  await vi.advanceTimersByTimeAsync(1200);
  reader.engine.stop();
  expect(contexts[0]!.clicks.length).toBeGreaterThan(1);
  contexts[0]!.freeze();

  const studio = player('studio');
  studio.engine.start();
  await vi.advanceTimersByTimeAsync(3000);
  studio.engine.stop();
  expect(contexts).toHaveLength(2);
  const recovered = contexts[1]!;
  const before = recovered.clicks.length;

  reader.engine.start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(contexts).toHaveLength(2);
  expect(recovered.clicks.length - before).toBeGreaterThanOrEqual(4);
  expect(reader.failure).not.toHaveBeenCalled();
  reader.engine.stop();
});

it('renews an idle output even if the old render clock still advances, leaving live input alone', async () => {
  const live = getSharedAudioContext();
  const reader = player('reader');
  reader.engine.start();
  await vi.advanceTimersByTimeAsync(1000);
  reader.engine.stop();
  await vi.advanceTimersByTimeAsync(90_000);
  reader.engine.start();
  await vi.advanceTimersByTimeAsync(1000);
  expect(contexts[0]!.state).toBe('closed');
  expect(contexts[2]!.clicks.length).toBeGreaterThan(1);
  expect(live.state).toBe('running');
  expect(getSharedAudioContext()).toBe(live);
  reader.engine.stop();
});

it.each(['studio', 'reader'] as const)('keeps %s visuals on audible beats as output delay changes', async mode => {
  const ctx = contexts[0]!;
  let delay = .14;
  Object.assign(ctx, {
    getOutputTimestamp: () => ({ contextTime: ctx.currentTime - delay, performanceTime: performance.now() }),
  });
  const { engine, cursor } = player(mode);
  const displayed: number[] = [];
  cursor.mockImplementation(() => displayed.push(ctx.currentTime - delay));
  engine.start();
  await vi.advanceTimersByTimeAsync(170);
  expect(cursor).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(100);
  expect(displayed[0]).toBeCloseTo(ctx.clicks[0]!, 2);
  delay = .035;
  await vi.advanceTimersByTimeAsync(450);
  expect(displayed[1]).toBeCloseTo(ctx.clicks[1]!, 2);
  engine.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['studio', 'reader'] as const)('recovers %s if the device clock stalls while rendering continues', async mode => {
  const ctx = contexts[0]!;
  let output = 0;
  Object.assign(ctx, { getOutputTimestamp: () => ({
    contextTime: output || ctx.currentTime - .08, performanceTime: performance.now(),
  }) });
  const { engine, failure } = player(mode);
  engine.start();
  await vi.advanceTimersByTimeAsync(1200);
  expect(contexts).toHaveLength(1);
  output = ctx.currentTime - .08;
  await vi.advanceTimersByTimeAsync(2300);
  expect(ctx.state).toBe('closed');
  expect(contexts[1]!.clicks.length).toBeGreaterThan(1);
  expect(failure).not.toHaveBeenCalled();
  engine.stop();
});

it.each(['focus', 'visibilitychange', 'devicechange'])('refreshes after %s without cutting off active audio', async event => {
  const { engine } = player('studio');
  engine.start();
  await vi.advanceTimersByTimeAsync(100);
  const target = event === 'focus' ? window : event === 'visibilitychange' ? document : navigator.mediaDevices;
  target.dispatchEvent(new Event(event));
  await vi.advanceTimersByTimeAsync(1000);
  expect(contexts).toHaveLength(1);
  expect(contexts[0]!.clicks.length).toBeGreaterThan(1);
  engine.stop();
  engine.start();
  await vi.advanceTimersByTimeAsync(100);
  expect(contexts[0]!.state).toBe('closed');
  expect(contexts[1]!.clicks).toHaveLength(1);
  engine.stop();
});

it('retires a failed output once even when two transports hold it', async () => {
  const studio = player('studio');
  const reader = player('reader');
  studio.engine.start();
  reader.engine.start();
  await vi.advanceTimersByTimeAsync(200);
  contexts[0]!.freeze();
  await vi.advanceTimersByTimeAsync(2000);
  expect(contexts).toHaveLength(2);
  expect(contexts[0]!.state).toBe('closed');
  expect(contexts[1]!.clicks.length).toBeGreaterThan(2);
  expect(studio.failure).not.toHaveBeenCalled();
  expect(reader.failure).not.toHaveBeenCalled();
  studio.engine.stop();
  reader.engine.stop();
});

it('does not skip the entrance if the entire device timestamp freezes before the first click', async () => {
  const ctx = contexts[0]!;
  const stamp = { contextTime: ctx.currentTime - .08, performanceTime: performance.now() };
  Object.assign(ctx, { getOutputTimestamp: () => stamp });
  const { engine, cursor } = player('reader');
  engine.start();
  await vi.advanceTimersByTimeAsync(740);
  expect(cursor).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(400);
  expect(contexts).toHaveLength(2);
  expect(cursor.mock.calls[0]?.slice(0, 2)).toEqual([0, 0]);
  engine.stop();
});

it.each(['studio', 'reader'] as const)('returns %s to stopped if creating the output fails synchronously', async mode => {
  await vi.advanceTimersByTimeAsync(90_000);
  Object.assign(window, { AudioContext: class { constructor() { throw new Error('unavailable'); } } });
  const { engine, failure } = player(mode);
  engine.start();
  if (mode === 'reader') expect(failure).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10);
  expect(failure).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  engine.stop();
});

it('recovers across multiple independent clock stalls in a long session', async () => {
  const { engine, failure, pluckMidi } = player('editor');
  engine.start();
  await vi.advanceTimersByTimeAsync(1200);
  expect(contexts).toHaveLength(1);

  // First stall mid-session -> recovers onto contexts[1] and resets retry budget once healthy.
  contexts[0]!.freeze();
  await vi.advanceTimersByTimeAsync(3000);
  expect(contexts).toHaveLength(2);
  expect(failure).not.toHaveBeenCalled();

  // Second stall later in the same session -> recovers onto contexts[2] instead of giving up.
  pluckMidi.mockClear();
  contexts[1]!.freeze();
  await vi.advanceTimersByTimeAsync(3000);
  expect(contexts).toHaveLength(3);
  expect(pluckMidi).toHaveBeenCalled();
  expect(failure).not.toHaveBeenCalled();
  engine.stop();
});

it('gives a slow-waking replacement device (>750 ms) enough time and resume nudges to start', async () => {
  freezeReplacement = true;
  const { engine, failure } = player('reader');
  contexts[0]!.freeze('interrupted');
  engine.start();
  // Replacement contexts[1] is created around ~768 ms and starts frozen/suspended (`freezeReplacement`).
  await vi.advanceTimersByTimeAsync(820);
  expect(contexts).toHaveLength(2);
  const replacement = contexts[1]!;
  replacement.state = 'suspended';
  // Hold replacement suspended for another 900 ms (>750 ms old cap, <1800 ms new replacement budget).
  await vi.advanceTimersByTimeAsync(900);
  expect(replacement.resume).toHaveBeenCalled();
  // Device finishes clock negotiation at ~950 ms into replacement startup and begins advancing.
  Object.assign(replacement, { state: 'running', frozenAt: undefined });
  await vi.advanceTimersByTimeAsync(1500);
  expect(contexts).toHaveLength(2);
  expect(replacement.clicks.length).toBeGreaterThanOrEqual(2);
  expect(failure).not.toHaveBeenCalled();
  engine.stop();
});

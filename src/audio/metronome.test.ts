import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetronomeEngine, stopAllWebMetronomes } from './metronome';
import { DEFAULT_STUDIO_METRONOME_PATTERN } from '../domain/studioMetronome';
import * as clickSynth from './clickSynth';

function createMockAudioContext() {
  const buses: Array<{
    gain: { setValueAtTime: ReturnType<typeof vi.fn>; exponentialRampToValueAtTime: ReturnType<typeof vi.fn> };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const mockCtx = {
    currentTime: 1.0,
    state: 'running',
    destination: { id: 'dest' },
    resume: vi.fn(() => Promise.resolve()),
    createGain: vi.fn(() => {
      const node = {
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      buses.push(node);
      return node;
    }),
    createBuffer: vi.fn((_channels: number, length: number) => {
      const samples = new Float32Array(length);
      return { duration: length / 48_000, getChannelData: () => samples };
    }),
    createBufferSource: vi.fn(() => ({
      buffer: null as AudioBuffer | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
    })),
  };

  return { mockCtx, buses };
}

vi.mock('./playbackOutput', async () => ({
  acquirePlaybackOutput: (await import('./audioContext')).getSharedAudioContext,
  releasePlaybackOutput: vi.fn(),
}));
vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
  unlockAudioContextSynchronously: vi.fn(),
}));

import { getSharedAudioContext } from './audioContext';

describe('MetronomeEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    const { mockCtx } = createMockAudioContext();
    vi.mocked(getSharedAudioContext).mockReturnValue(mockCtx as unknown as AudioContext);
  });

  afterEach(() => {
    stopAllWebMetronomes();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('stops any previously running MetronomeEngine when a second engine starts', () => {
    const first = new MetronomeEngine({ tempo: 120 });
    const second = new MetronomeEngine({ tempo: 155 });

    first.start();
    expect(first.isPlaying).toBe(true);

    second.start();
    expect(first.isPlaying).toBe(false);
    expect(second.isPlaying).toBe(true);

    second.stop();
    expect(second.isPlaying).toBe(false);
  });

  it('silences and disconnects its output bus and fires onStop when stopAllWebMetronomes is called', () => {
    const { mockCtx, buses } = createMockAudioContext();
    vi.mocked(getSharedAudioContext).mockReturnValue(mockCtx as unknown as AudioContext);

    const onStop = vi.fn();
    const engine = new MetronomeEngine({ tempo: 140 });
    engine.onStop = onStop;
    engine.start();
    expect(engine.isPlaying).toBe(true);
    const masterBus = buses[0];
    expect(masterBus).toBeDefined();

    stopAllWebMetronomes();
    expect(engine.isPlaying).toBe(false);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(masterBus!.disconnect).toHaveBeenCalledTimes(1);
    expect(masterBus!.gain.setValueAtTime).toHaveBeenCalledWith(0, mockCtx.currentTime);
  });

  it('rounds initial and updated Studio tempos to the nearest whole BPM', () => {
    const engine = new MetronomeEngine({ tempo: 62.4 });
    engine.setStudioPattern(DEFAULT_STUDIO_METRONOME_PATTERN);
    expect(engine.tempo).toBe(62);
    engine.setTempo(62.5);
    const onStep = vi.fn();
    engine.onStep = onStep;
    engine.start();
    expect(onStep).toHaveBeenCalledWith(expect.objectContaining({ barDurationSec: 4 * 60 / 63 }));
  });

  it('does not burst or repeat a downbeat after a long gap in the scheduler', () => {
    const { mockCtx } = createMockAudioContext();
    vi.mocked(getSharedAudioContext).mockReturnValue(mockCtx as unknown as AudioContext);
    const engine = new MetronomeEngine({ tempo: 120 });
    const steps = vi.fn();
    engine.onStep = steps;
    engine.start();
    const before = steps.mock.calls.length;
    mockCtx.currentTime += 90;
    vi.advanceTimersByTime(25);
    expect(steps.mock.calls.length - before).toBeLessThanOrEqual(3);
    expect(steps.mock.calls[before]![0]).toMatchObject({ tick: before, barIndex: 0 });
    expect(steps.mock.calls[before]![0].audioTime).toBeGreaterThan(mockCtx.currentTime);
    expect(mockCtx.createBufferSource).toHaveBeenCalledOnce();
    engine.stop();
  });

  it('caps Studio clicks at 300 BPM', () => {
    const engine = new MetronomeEngine();
    engine.setStudioPattern(DEFAULT_STUDIO_METRONOME_PATTERN);
    engine.setTempo(400);
    const onStep = vi.fn();
    engine.onStep = onStep;
    engine.start();
    expect(onStep).toHaveBeenCalledWith(expect.objectContaining({ barDurationSec: 0.8 }));
    engine.stop();
    engine.setStudioPattern(undefined);
    engine.setTempo(400);
    expect(engine.tempo).toBe(300);
  });

  it('uses dotted-quarter BPM in 6/8, lights muted dots silently and accents the chosen subdivision', () => {
    const { mockCtx } = createMockAudioContext();
    const startMs = Date.now();
    Object.defineProperty(mockCtx, 'currentTime', { get: () => 1 + (Date.now() - startMs) / 1000 });
    vi.mocked(getSharedAudioContext).mockReturnValue(mockCtx as unknown as AudioContext);

    const engine = new MetronomeEngine({ tempo: 120, soundType: 'synth', accentSound: 'clave-african' });
    engine.setStudioPattern({ meter: '6/8', note: 'eighth', accent: 1,
      overrides: { 0: 'off', 24: 'accent' } });
    const onTick = vi.fn();
    engine.onTick = onTick;
    const downbeat = engine.start();
    vi.advanceTimersByTime(1000);

    const sources = mockCtx.createBufferSource.mock.results.map(({ value }) => value);
    expect(sources).toHaveLength(5);
    for (const [index, source] of sources.entries()) {
      expect(source.start.mock.calls[0]![0]).toBeCloseTo(downbeat + (index + 1) / 6, 8);
    }
    const [beat, accent] = sources;
    expect(beat.buffer).not.toBe(accent.buffer);
    expect(beat.buffer.duration).toBe(0.05);
    expect(accent.buffer.duration).toBe(0.1);
    expect(sources.map(source => source.buffer)).toEqual([
      beat.buffer, accent.buffer, accent.buffer, beat.buffer, beat.buffer,
    ]);
    expect(onTick.mock.calls.map(([info]) => info.studioTick)).toEqual([0, 12, 24, 36, 48, 60]);
    expect(onTick.mock.calls[0]![0]).toMatchObject({ barIndex: 0, isBeat: true, isAccent: false });
  });

  it('changes and relinks the accent on a running clock while subdivisions keep the normal voice', () => {
    const { mockCtx } = createMockAudioContext();
    const startMs = Date.now();
    Object.defineProperty(mockCtx, 'currentTime', { get: () => 1 + (Date.now() - startMs) / 1000 });
    vi.mocked(getSharedAudioContext).mockReturnValue(mockCtx as unknown as AudioContext);
    const clicks = vi.spyOn(clickSynth, 'triggerMetronomeClick');
    const engine = new MetronomeEngine({
      tempo: 120, beatsPerBar: 2, subdivision: 2, soundType: 'clave-low', accentSound: 'clave-african',
    });
    const start = engine.start();
    vi.advanceTimersByTime(830);
    engine.setSoundType('clave-warm', 'clave-meinl');
    vi.advanceTimersByTime(1000);
    engine.setSoundType('clave-warm');
    vi.advanceTimersByTime(200);
    const calls = clicks.mock.calls;
    clicks.mockRestore();
    expect(calls.map(call => call[4])).toEqual([
      'clave-african', 'clave-low', 'clave-low', 'clave-low',
      'clave-meinl', 'clave-warm', 'clave-warm', 'clave-warm', 'clave-warm',
    ]);
    calls.forEach(([, , time, , , accent, beat], i) => {
      expect(time).toBeCloseTo(start + i / 4);
      expect(accent).toBe(i % 4 === 0);
      expect(beat).toBe(i % 2 === 0);
    });
  });

  it('applies live edits without restarting and resets the accent phase when restarted', () => {
    const { mockCtx } = createMockAudioContext();
    const startMs = Date.now();
    Object.defineProperty(mockCtx, 'currentTime', { get: () => 1 + (Date.now() - startMs) / 1000 });
    vi.mocked(getSharedAudioContext).mockReturnValue(mockCtx as unknown as AudioContext);
    const engine = new MetronomeEngine({ tempo: 120 });
    const pattern = { ...DEFAULT_STUDIO_METRONOME_PATTERN, meter: '3/4', accent: 2 } as const;
    engine.setStudioPattern(pattern);
    const downbeat = engine.start();
    vi.advanceTimersByTime(600);
    engine.setStudioPattern({ ...pattern, overrides: { 48: 'off' } });
    vi.advanceTimersByTime(1000);
    const times = mockCtx.createBufferSource.mock.results.map(({ value }) => value.start.mock.calls[0]![0]);
    expect(times).toHaveLength(3);
    expect(times[0]).toBeCloseTo(downbeat, 8);
    expect(times[1]).toBeCloseTo(downbeat + 0.5, 8);
    expect(times[2]).toBeCloseTo(downbeat + 1.5, 8);
    engine.stop();
    engine.start();
    const restarted = mockCtx.createBufferSource.mock.results.at(-1)!.value;
    expect(restarted.buffer).toBe(mockCtx.createBufferSource.mock.results[0]!.value.buffer);
  });

  it('ignores non-finite tempo, beatsPerBar, and volume values without corrupting state (AUD-039)', () => {
    const engine = new MetronomeEngine({ tempo: 128, beatsPerBar: 5, volume: 0.7 });
    engine.setTempo(Number.NaN);
    engine.setTempo(Number.POSITIVE_INFINITY);
    engine.setTempo(Number.NEGATIVE_INFINITY);
    expect(engine.tempo).toBe(128);

    engine.setBeatsPerBar(Number.NaN);
    engine.setBeatsPerBar(Number.POSITIVE_INFINITY);
    expect(engine.beatsPerBar).toBe(5);

    engine.setVolume(Number.NaN);
    engine.setVolume(Number.POSITIVE_INFINITY);
    engine.setVolume(Number.NEGATIVE_INFINITY);
    expect(engine.volume).toBe(0.7);

    // Constructor also falls back cleanly when given non-finite options
    const badCtor = new MetronomeEngine({
      tempo: Number.NaN,
      beatsPerBar: Number.POSITIVE_INFINITY,
      volume: Number.NaN,
    });
    expect(badCtor.tempo).toBe(120);
    expect(badCtor.beatsPerBar).toBe(4);
    expect(badCtor.volume).toBe(0.85);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
}));

import { getSharedAudioContext } from './audioContext';
import { RhythmInputEngine } from './rhythmInput';
import { tunerEngine } from './tunerEngine';

function createAudioHarness() {
  const track = {
    stop: vi.fn(),
    getSettings: () => ({ deviceId: 'dev-1', channelCount: 1 }),
  };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;

  const ctx = {
    state: 'running',
    sampleRate: 48_000,
    baseLatency: 0.004,
    outputLatency: 0.004,
    destination: { id: 'dest' },
    resume: vi.fn().mockResolvedValue(undefined),
    audioWorklet: {
      addModule: vi.fn().mockRejectedValue(new Error('No worklet in test')),
    },
    createMediaStreamSource: vi.fn(() => ({
      channelCount: 1,
      channelInterpretation: 'speakers',
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createGain: vi.fn(() => ({
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createChannelSplitter: vi.fn(() => ({
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createAnalyser: vi.fn(() => ({
      fftSize: 1024,
      getFloatTimeDomainData: vi.fn(),
      getByteFrequencyData: vi.fn(),
      disconnect: vi.fn(),
    })),
  } as unknown as AudioContext;

  return { stream, ctx };
}

describe('Visibility-aware WebAudio RAF polling (AUD-PERF-005)', () => {
  let docHidden = true;
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  let visibilityListeners = new Set<() => void>();
  let releaseTuner: (() => void) | null = null;
  let activeRhythm: RhythmInputEngine | null = null;

  beforeEach(() => {
    docHidden = true;
    rafQueue = [];
    nextRafId = 1;
    visibilityListeners = new Set();

    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => null,
        setItem: vi.fn(),
        removeItem: vi.fn(),
      },
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.push({ id, cb });
        return id;
      }),
      cancelAnimationFrame: vi.fn((id: number) => {
        rafQueue = rafQueue.filter((item) => item.id !== id);
      }),
    });

    vi.stubGlobal('document', {
      get hidden() {
        return docHidden;
      },
      addEventListener: vi.fn((ev: string, fn: () => void) => {
        if (ev === 'visibilitychange') visibilityListeners.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: () => void) => {
        if (ev === 'visibilitychange') visibilityListeners.delete(fn);
      }),
    });
  });

  afterEach(() => {
    releaseTuner?.();
    releaseTuner = null;
    activeRhythm?.disconnect();
    activeRhythm = null;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('TunerEngine pauses RAF polling while document.hidden, resumes on visibilitychange, and cleans up on stop', async () => {
    const { stream, ctx } = createAudioHarness();
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'dev-1', kind: 'audioinput', label: 'Guitar DI' },
        ]),
      },
    });

    releaseTuner = tunerEngine.acquire();
    await vi.waitFor(() => {
      expect(tunerEngine.getSnapshot().status).toBe('connected');
    });

    // Hidden on connect -> zero RAF scheduled, listener registered
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    expect(visibilityListeners.size).toBe(1);

    // Tab becomes visible -> RAF polling starts cleanly
    docHidden = false;
    visibilityListeners.forEach((fn) => fn());
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(rafQueue).toHaveLength(1);

    // Tab hidden again -> pending RAF is cancelled immediately
    docHidden = true;
    visibilityListeners.forEach((fn) => fn());
    expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);
    expect(rafQueue).toHaveLength(0);

    // Releasing consumer stops engine & removes visibilitychange listener
    releaseTuner();
    releaseTuner = null;
    expect(visibilityListeners.size).toBe(0);
  });

  it('RhythmInputEngine fallback analyser pauses RAF polling while document.hidden, resumes on reveal, and cleans up on stop', async () => {
    const { stream, ctx } = createAudioHarness();
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    vi.stubGlobal('AudioWorkletNode', class {});
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'dev-1', kind: 'audioinput', label: 'Guitar DI' },
        ]),
      },
    });

    activeRhythm = new RhythmInputEngine();
    await activeRhythm.connect();

    expect(activeRhythm.getSnapshot().status).toBe('connected');
    expect(activeRhythm.getSnapshot().engineMode).toBe('analyser');
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    expect(visibilityListeners.size).toBe(1);

    docHidden = false;
    visibilityListeners.forEach((fn) => fn());
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    docHidden = true;
    visibilityListeners.forEach((fn) => fn());
    expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);

    activeRhythm.disconnect();
    activeRhythm = null;
    expect(visibilityListeners.size).toBe(0);
  });
});

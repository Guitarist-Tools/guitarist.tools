import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetronomeEngine, stopAllWebMetronomes } from './metronome';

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
    createOscillator: vi.fn(() => ({
      type: 'sine',
      frequency: {
        value: 0,
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => ({
      type: 'bandpass',
      Q: { value: 1 },
      frequency: { value: 800 },
      connect: vi.fn(),
    })),
  };

  return { mockCtx, buses };
}

vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
}));

import { getSharedAudioContext } from './audioContext';

describe('MetronomeEngine single-instance exclusivity', () => {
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
});

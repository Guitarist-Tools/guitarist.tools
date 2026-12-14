import { describe, expect, it, vi } from 'vitest';
import { PlayAlongAudioGraph } from './recordingAudioGraph';

function createFakeAudioContext() {
  const created = {
    mediaStreamSource: 0,
    mediaStreamDestination: 0,
    compressor: 0,
    delay: 0,
    analyser: 0,
    gain: 0,
    closed: false,
  };
  const makeNode = (extra: Record<string, unknown> = {}) => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    ...extra,
  });
  const ctx = {
    state: 'running',
    currentTime: 0,
    destination: makeNode(),
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockImplementation(async () => {
      created.closed = true;
    }),
    createMediaStreamSource: vi.fn(() => {
      created.mediaStreamSource += 1;
      return makeNode({ channelCount: 4, channelInterpretation: 'speakers' });
    }),
    createMediaStreamDestination: vi.fn(() => {
      created.mediaStreamDestination += 1;
      return makeNode({ stream: { id: 'recorded-stream' } as unknown as MediaStream });
    }),
    createDynamicsCompressor: vi.fn(() => {
      created.compressor += 1;
      return makeNode({
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
      });
    }),
    createDelay: vi.fn(() => {
      created.delay += 1;
      return makeNode({
        delayTime: { value: 0, setTargetAtTime: vi.fn() },
      });
    }),
    createChannelSplitter: vi.fn(() => makeNode()),
    createChannelMerger: vi.fn(() => makeNode()),
    createGain: vi.fn(() => {
      created.gain += 1;
      return makeNode({
        gain: { value: 1, setTargetAtTime: vi.fn() },
      });
    }),
    createAnalyser: vi.fn(() => {
      created.analyser += 1;
      return makeNode({
        fftSize: 512,
        smoothingTimeConstant: 0.25,
        getFloatTimeDomainData: vi.fn((arr: Float32Array) => {
          arr.fill(0.25);
        }),
      });
    }),
  };
  return { ctx: ctx as unknown as AudioContext, created };
}

function createFakeStream(): MediaStream {
  return {
    getAudioTracks: () => [
      {
        getSettings: () => ({ channelCount: 4 }),
      },
    ],
  } as unknown as MediaStream;
}

describe('PlayAlongAudioGraph', () => {
  it('keeps the live song AudioContext isolated from MediaStream input, limiter, delay, and MediaStreamDestination during preview', () => {
    const song = createFakeAudioContext();
    const meter = createFakeAudioContext();
    const mixOutputBus = song.ctx.createGain();

    const graph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: createFakeStream(),
      channelMode: 'ch1-2',
      guitarGain: 0.8,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 140,
      createMeterContext: () => meter.ctx,
    });

    // Live song context ONLY gets one passive AnalyserNode tap during preview!
    expect(song.created.mediaStreamSource).toBe(0);
    expect(song.created.mediaStreamDestination).toBe(0);
    expect(song.created.compressor).toBe(0);
    expect(song.created.delay).toBe(0);
    expect(song.created.analyser).toBe(1);

    // Guitar metering runs on its own isolated context
    expect(meter.created.mediaStreamSource).toBe(1);
    expect(meter.created.analyser).toBe(1);
    expect(graph.detectedChannels).toBe(4);

    // Live loudness readings work cleanly in preview mode
    const snap = graph.readLoudnessSnapshot();
    expect(snap.rawGuitarPeak).toBeCloseTo(0.25, 3);
    expect(snap.rawBackingRms).toBeCloseTo(0.25, 3);

    // Lazily attaches recording branch ONLY when recording starts
    const recorded = graph.prepareRecordingStream();
    expect(recorded).toBeTruthy();
    expect(song.created.mediaStreamSource).toBe(1);
    expect(song.created.mediaStreamDestination).toBe(1);
    expect(song.created.compressor).toBe(1);
    expect(song.created.delay).toBe(1);

    // Releases recording branch back to isolated preview when recording stops
    graph.releaseRecordingBranch();
    graph.dispose();
    expect(meter.created.closed).toBe(true);
  });

  it('supports previewing with guitarStream=null (zero CoreAudio capture) and lazily attaching guitar later', () => {
    const song = createFakeAudioContext();
    const meter = createFakeAudioContext();
    const createMeterContext = vi.fn(() => meter.ctx);
    const mixOutputBus = song.ctx.createGain();

    const graph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 0.7,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 140,
      createMeterContext,
    });

    // Zero meter context and zero MediaStream nodes while playback runs uninterrupted
    expect(graph.hasGuitarStream).toBe(false);
    expect(createMeterContext).not.toHaveBeenCalled();
    expect(song.created.mediaStreamSource).toBe(0);
    expect(song.created.analyser).toBe(1);

    // Backing track meter still reads live while guitar reads 0
    const beforeArm = graph.readLoudnessSnapshot();
    expect(beforeArm.rawBackingRms).toBeCloseTo(0.25, 3);
    expect(beforeArm.rawGuitarPeak).toBe(0);

    // Attaching guitar stream later spins up isolated metering without touching song AudioContext
    graph.attachGuitarStream(createFakeStream());
    expect(graph.hasGuitarStream).toBe(true);
    expect(createMeterContext).toHaveBeenCalledTimes(1);
    expect(song.created.mediaStreamSource).toBe(0);
    expect(graph.readLoudnessSnapshot().rawGuitarPeak).toBeCloseTo(0.25, 3);

    graph.dispose();
    expect(meter.created.closed).toBe(true);
  });

  it('supports native Rust CoreAudio mode with live levels during preview and AudioWorklet PCM during recording', async () => {
    const song = createFakeAudioContext();
    const mixOutputBus = song.ctx.createGain();
    const postMessage = vi.fn();
    const port: { postMessage: typeof postMessage; onmessage: ((ev: MessageEvent) => void) | null } = {
      postMessage,
      onmessage: null,
    };
    const fakeBridgeNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port,
    } as unknown as AudioWorkletNode;

    const graph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: async () => fakeBridgeNode,
    });

    graph.enableNativeInput(4);
    graph.updateNativeGuitarLevels(0.6, 0.35);

    // Zero MediaStreamAudioSourceNode / compressor / delay on song AudioContext during preview!
    expect(graph.hasGuitarStream).toBe(true);
    expect(graph.detectedChannels).toBe(4);
    expect(song.created.mediaStreamSource).toBe(0);
    expect(song.created.mediaStreamDestination).toBe(0);
    expect(song.created.compressor).toBe(0);
    expect(graph.readGuitarPeakLevel()).toBeCloseTo(0.6, 3);
    expect(graph.readLoudnessSnapshot().rawGuitarRms).toBeCloseTo(0.35, 3);

    // Recording attaches AudioWorklet bridge (still 0 MediaStreamAudioSourceNode!)
    const recorded = await graph.prepareRecordingStreamAsync();
    expect(recorded).toBeTruthy();
    expect(song.created.mediaStreamSource).toBe(0);
    expect(song.created.mediaStreamDestination).toBe(1);

    // Primed handshake resolves immediately once AudioWorklet signals ready
    const waitPrimed = graph.waitForNativeBridgePrimed(500);
    port.onmessage?.({ data: { type: 'primed' } } as MessageEvent);
    expect(await waitPrimed).toBe(true);

    // Post-bridge analyser is used for calibration peak reads (fake analyser fills 0.25)
    expect(graph.readRecordedPathGuitarPeakLevel()).toBeCloseTo(0.25, 3);

    const pcm = new Float32Array([0.25, -0.25]).buffer;
    graph.pushNativeGuitarPcm(48_000, pcm);
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'pcm', sampleRate: 48_000, buffer: pcm },
      [pcm],
    );

    graph.releaseRecordingBranch();
    graph.dispose();
  });

  it('captures synced WAV PCM chunks off safetyLimiter after priming native input and flushes cleanly on stop', async () => {
    const song = createFakeAudioContext();
    const mixOutputBus = song.ctx.createGain();

    const wavPort: {
      onmessage: ((event: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
    } = {
      onmessage: null,
      postMessage: vi.fn((msg: { type?: string }) => {
        if (msg.type === 'flush' && wavPort.onmessage) {
          const tail = new Uint8Array([1, 2, 3, 4, 5, 6]).buffer;
          wavPort.onmessage({ data: { type: 'chunk', buffer: tail } } as MessageEvent);
          wavPort.onmessage({ data: { type: 'flushed' } } as MessageEvent);
        }
      }),
    };
    const fakeWavNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: wavPort,
    } as unknown as AudioWorkletNode;

    const fakeBridgeNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: { onmessage: null, postMessage: vi.fn() },
    } as unknown as AudioWorkletNode;

    const callOrder: string[] = [];
    const graph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 0.85,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: async () => fakeBridgeNode,
      createWavCaptureNode: async () => {
        callOrder.push('createWavCaptureNode');
        return fakeWavNode;
      },
    });

    graph.enableNativeInput(2);
    const received: Uint8Array[] = [];
    await graph.startWavCaptureAsync(
      (bytes) => received.push(bytes),
      async () => {
        callOrder.push('primeNativeBeforeWavConnect');
      },
    );

    expect(callOrder).toEqual(['primeNativeBeforeWavConnect', 'createWavCaptureNode']);

    const liveChunk = new Uint8Array([10, 20, 30, 40, 50, 60]).buffer;
    wavPort.onmessage?.({ data: { type: 'chunk', buffer: liveChunk } } as MessageEvent);
    await graph.flushAndStopWavCapture();

    expect(received.length).toBe(2);
    expect(Array.from(received[0]!)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(Array.from(received[1]!)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(wavPort.postMessage).toHaveBeenCalledWith({ type: 'flush' });
    expect(wavPort.postMessage).toHaveBeenCalledWith({ type: 'dispose' });

    graph.releaseRecordingBranch();
    graph.dispose();
  });

  it('disposes AudioWorklet nodes (postMessage dispose, close port, disconnect) if graph.dispose() runs during pending init', async () => {
    const song = createFakeAudioContext();
    const mixOutputBus = song.ctx.createGain();

    const makeDeferred = <T,>() => {
      let resolve!: (val: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };

    const bridgeEntered = makeDeferred<void>();
    const bridgeDeferred = makeDeferred<AudioWorkletNode>();
    const bridgePort = {
      onmessage: vi.fn() as ((ev: MessageEvent) => void) | null,
      postMessage: vi.fn(),
      close: vi.fn(),
    };
    const fakeBridgeNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: bridgePort,
    } as unknown as AudioWorkletNode;

    const nativeGraph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: () => {
        bridgeEntered.resolve();
        return bridgeDeferred.promise;
      },
    });

    nativeGraph.enableNativeInput(2);
    const prepPromise = nativeGraph.prepareRecordingStreamAsync();
    await bridgeEntered.promise;
    nativeGraph.dispose();
    bridgeDeferred.resolve(fakeBridgeNode);

    await expect(prepPromise).rejects.toThrow(/disposed before native bridge/i);
    expect(bridgePort.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(bridgePort.onmessage).toBeNull();
    expect(bridgePort.close).toHaveBeenCalledTimes(1);
    expect(fakeBridgeNode.disconnect).toHaveBeenCalledTimes(1);

    // Case 2: dispose() while createWavCaptureFactory is pending
    const song2 = createFakeAudioContext();
    const mixOutputBus2 = song2.ctx.createGain();
    const wavEntered = makeDeferred<void>();
    const wavDeferred = makeDeferred<AudioWorkletNode>();
    const wavPort = {
      onmessage: vi.fn() as ((ev: MessageEvent) => void) | null,
      postMessage: vi.fn(),
      close: vi.fn(),
    };
    const fakeWavNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: wavPort,
    } as unknown as AudioWorkletNode;
    const readyBridgeNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: { onmessage: null, postMessage: vi.fn(), close: vi.fn() },
    } as unknown as AudioWorkletNode;

    const wavGraph = new PlayAlongAudioGraph({
      ctx: song2.ctx,
      mixOutputBus: mixOutputBus2,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: async () => readyBridgeNode,
      createWavCaptureNode: () => {
        wavEntered.resolve();
        return wavDeferred.promise;
      },
    });

    wavGraph.enableNativeInput(2);
    const wavPromise = wavGraph.startWavCaptureAsync(() => {});
    await wavEntered.promise;
    wavGraph.dispose();
    wavDeferred.resolve(fakeWavNode);

    await expect(wavPromise).rejects.toThrow(/Recording graph closed before WAV capture/i);
    expect(wavPort.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(wavPort.onmessage).toBeNull();
    expect(wavPort.close).toHaveBeenCalledTimes(1);
    expect(fakeWavNode.disconnect).toHaveBeenCalledTimes(1);

    // Case 3: dispose() while onBranchReady() is pending skips creating WAV capture node altogether
    const song3 = createFakeAudioContext();
    const mixOutputBus3 = song3.ctx.createGain();
    const createWavSpy = vi.fn(async () => fakeWavNode);
    const branchReadyEntered = makeDeferred<void>();
    const branchReadyDeferred = makeDeferred<void>();
    const readyGraph = new PlayAlongAudioGraph({
      ctx: song3.ctx,
      mixOutputBus: mixOutputBus3,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: async () => readyBridgeNode,
      createWavCaptureNode: createWavSpy,
    });
    readyGraph.enableNativeInput(2);
    const readyPromise = readyGraph.startWavCaptureAsync(
      () => {},
      () => {
        branchReadyEntered.resolve();
        return branchReadyDeferred.promise;
      },
    );
    await branchReadyEntered.promise;
    readyGraph.dispose();
    branchReadyDeferred.resolve();

    await expect(readyPromise).rejects.toThrow(/Recording graph closed before WAV capture/i);
    expect(createWavSpy).not.toHaveBeenCalled();
  });

  it('disposes the AudioWorklet bridge and leaves zero recording tap when setMonitorGuitar(false) cancels pending init', async () => {
    const song = createFakeAudioContext();
    const mixOutputBus = song.ctx.createGain();

    let resolveBridge!: (node: AudioWorkletNode) => void;
    const bridgeDeferred = new Promise<AudioWorkletNode>((resolve) => {
      resolveBridge = resolve;
    });
    const bridgePort = {
      onmessage: vi.fn() as ((ev: MessageEvent) => void) | null,
      postMessage: vi.fn(),
      close: vi.fn(),
    };
    const fakeBridgeNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: bridgePort,
    } as unknown as AudioWorkletNode;

    const graph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: () => bridgeDeferred,
    });

    // Only the initial passive backingAnalyser tap exists on mixOutputBus
    expect(mixOutputBus.connect).toHaveBeenCalledTimes(1);

    graph.enableNativeInput(2);
    graph.setMonitorGuitar(true);
    // Cancel monitoring before the async AudioWorklet factory resolves
    graph.setMonitorGuitar(false);

    resolveBridge(fakeBridgeNode);
    await Promise.resolve();
    await Promise.resolve();

    expect(bridgePort.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(bridgePort.onmessage).toBeNull();
    expect(bridgePort.close).toHaveBeenCalledTimes(1);
    expect(fakeBridgeNode.disconnect).toHaveBeenCalledTimes(1);
    expect(fakeBridgeNode.connect).not.toHaveBeenCalled();
    // mixOutputBus still only has the initial backingAnalyser tap (no delay/recording branch tap)
    expect(mixOutputBus.connect).toHaveBeenCalledTimes(1);
    expect(song.created.delay).toBe(0);
    expect(song.created.compressor).toBe(0);
    expect(song.created.mediaStreamDestination).toBe(0);

    graph.dispose();
  });

  it('disposes the AudioWorklet bridge when releaseRecordingBranch() cancels a pending prepareRecordingStreamAsync()', async () => {
    const song = createFakeAudioContext();
    const mixOutputBus = song.ctx.createGain();

    let resolveBridge!: (node: AudioWorkletNode) => void;
    const bridgeDeferred = new Promise<AudioWorkletNode>((resolve) => {
      resolveBridge = resolve;
    });
    const bridgePort = {
      onmessage: vi.fn() as ((ev: MessageEvent) => void) | null,
      postMessage: vi.fn(),
      close: vi.fn(),
    };
    const fakeBridgeNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: bridgePort,
    } as unknown as AudioWorkletNode;

    const graph = new PlayAlongAudioGraph({
      ctx: song.ctx,
      mixOutputBus,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: false,
      syncCompensationMs: 90,
      createNativeBridgeNode: () => bridgeDeferred,
    });

    graph.enableNativeInput(2);
    const prepPromise = graph.prepareRecordingStreamAsync();
    graph.releaseRecordingBranch();

    resolveBridge(fakeBridgeNode);

    await expect(prepPromise).rejects.toThrow(/cancelled before completing/i);
    expect(bridgePort.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(fakeBridgeNode.disconnect).toHaveBeenCalledTimes(1);
    expect(mixOutputBus.connect).toHaveBeenCalledTimes(1);

    graph.dispose();
  });

  it('aborts startWavCaptureAsync and disposes WAV worklet when releaseRecordingBranch() runs while monitorGuitar is true', async () => {
    const makeDeferred = <T,>() => {
      let resolve!: (val: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };

    // Case A: releaseRecordingBranch() during pending onBranchReady() with monitorGuitar=true
    const songA = createFakeAudioContext();
    const mixOutputBusA = songA.ctx.createGain();
    const bridgeA = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: { onmessage: null, postMessage: vi.fn(), close: vi.fn() },
    } as unknown as AudioWorkletNode;
    const onBranchReadyEntered = makeDeferred<void>();
    const onBranchReadyDeferred = makeDeferred<void>();
    const createWavSpyA = vi.fn();

    const graphA = new PlayAlongAudioGraph({
      ctx: songA.ctx,
      mixOutputBus: mixOutputBusA,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: true,
      syncCompensationMs: 90,
      createNativeBridgeNode: async () => bridgeA,
      createWavCaptureNode: createWavSpyA,
    });
    graphA.enableNativeInput(2);
    const wavPromiseA = graphA.startWavCaptureAsync(
      () => {},
      () => {
        onBranchReadyEntered.resolve();
        return onBranchReadyDeferred.promise;
      },
    );
    await onBranchReadyEntered.promise;
    // Monitoring stays active so recordingBranch remains alive, but isRecordingActive flips false
    graphA.releaseRecordingBranch();
    onBranchReadyDeferred.resolve();

    await expect(wavPromiseA).rejects.toThrow(/Recording graph closed before WAV capture/i);
    expect(createWavSpyA).not.toHaveBeenCalled();
    graphA.dispose();

    // Case B: releaseRecordingBranch() during pending createWavCaptureNode() with monitorGuitar=true
    const songB = createFakeAudioContext();
    const mixOutputBusB = songB.ctx.createGain();
    const bridgeB = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: { onmessage: null, postMessage: vi.fn(), close: vi.fn() },
    } as unknown as AudioWorkletNode;
    const wavEntered = makeDeferred<void>();
    const wavDeferred = makeDeferred<AudioWorkletNode>();
    const wavPort = {
      onmessage: vi.fn() as ((ev: MessageEvent) => void) | null,
      postMessage: vi.fn(),
      close: vi.fn(),
    };
    const fakeWavNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: wavPort,
    } as unknown as AudioWorkletNode;

    const graphB = new PlayAlongAudioGraph({
      ctx: songB.ctx,
      mixOutputBus: mixOutputBusB,
      guitarStream: null,
      channelMode: 'ch1-2',
      guitarGain: 1.0,
      backingGain: 1.0,
      monitorGuitar: true,
      syncCompensationMs: 90,
      createNativeBridgeNode: async () => bridgeB,
      createWavCaptureNode: () => {
        wavEntered.resolve();
        return wavDeferred.promise;
      },
    });
    graphB.enableNativeInput(2);
    const wavPromiseB = graphB.startWavCaptureAsync(() => {});
    await wavEntered.promise;
    const gainCountBeforeResolve = songB.created.gain;
    graphB.releaseRecordingBranch();
    wavDeferred.resolve(fakeWavNode);

    await expect(wavPromiseB).rejects.toThrow(/Recording graph closed before WAV capture/i);
    expect(wavPort.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(wavPort.onmessage).toBeNull();
    expect(wavPort.close).toHaveBeenCalledTimes(1);
    expect(fakeWavNode.disconnect).toHaveBeenCalledTimes(1);
    expect(fakeWavNode.connect).not.toHaveBeenCalled();
    // Zero silentSink GainNode leaked after cancellation
    expect(songB.created.gain).toBe(gainCountBeforeResolve);
    graphB.dispose();
  });
});

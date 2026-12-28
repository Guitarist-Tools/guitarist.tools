import { ensureWebAudioPlaybackSession } from '../audio/webAudioSession';
import { createNativeGuitarBridgeNode } from './nativeGuitarBridgeWorklet';
import { createStereoWavCaptureNode } from './wavCaptureWorklet';
import { resolveChannelIndices, type RecordingChannelMode } from './recordingUtils';
import { clampSyncCompensationMs } from './recordingSyncCalibration';

export interface PlayAlongAudioGraphOptions {
  readonly ctx: AudioContext;
  readonly mixOutputBus: GainNode;
  /** Optional Web MediaStream; null when using native Rust CoreAudio capture or before arming. */
  readonly guitarStream: MediaStream | null;
  readonly channelMode: RecordingChannelMode;
  readonly guitarGain: number;
  readonly backingGain: number;
  readonly monitorGuitar: boolean;
  readonly syncCompensationMs: number;
  /** Optional isolated AudioContext factory (defaults to a dedicated playback-hint context). */
  readonly createMeterContext?: () => AudioContext;
  /** Optional AudioWorklet bridge factory for unit testing native PCM mode. */
  readonly createNativeBridgeNode?: (ctx: AudioContext) => Promise<AudioWorkletNode | null>;
  /** Optional AudioWorklet WAV capture factory for unit testing audio-only WAV capture. */
  readonly createWavCaptureNode?: (ctx: AudioContext) => Promise<AudioWorkletNode | null>;
}

export interface PlayAlongLoudnessSnapshot {
  /** Post-slider guitar peak (0..1) for live recording meter. */
  readonly guitarPeak: number;
  /** Post-slider guitar RMS (0..1). */
  readonly guitarRms: number;
  /** Pre-fader raw guitar peak (0..1), unaffected by Recorded Guitar slider. */
  readonly rawGuitarPeak: number;
  /** Pre-fader raw guitar RMS (0..1), unaffected by Recorded Guitar slider. */
  readonly rawGuitarRms: number;
  /** Post-slider backing track peak (0..1) for live recording meter. */
  readonly backingPeak: number;
  /** Post-slider backing track RMS (0..1). */
  readonly backingRms: number;
  /** Pre-fader backing track RMS (0..1) entering Recorded Track slider. */
  readonly rawBackingRms: number;
}

interface RecordingBranchNodes {
  readonly guitarSource: MediaStreamAudioSourceNode | null;
  readonly nativeBridgeNode: AudioWorkletNode | null;
  readonly bridgeAnalyser: AnalyserNode | null;
  readonly bridgeAnalyserBuffer: Float32Array<ArrayBuffer> | null;
  readonly splitter: ChannelSplitterNode | null;
  readonly merger: ChannelMergerNode | null;
  readonly guitarGainNode: GainNode;
  readonly backingSyncDelayNode: DelayNode;
  readonly backingGainNode: GainNode;
  readonly monitorGainNode: GainNode;
  readonly safetyLimiter: DynamicsCompressorNode;
  readonly recordDestination: MediaStreamAudioDestinationNode;
  monitorConnected: boolean;
}

interface GuitarMeterNodes {
  readonly meterCtx: AudioContext;
  readonly ownsMeterCtx: boolean;
  readonly guitarSource: MediaStreamAudioSourceNode;
  readonly splitter: ChannelSplitterNode;
  readonly merger: ChannelMergerNode;
  readonly guitarAnalyser: AnalyserNode;
  readonly silentSink: GainNode;
  readonly buffer: Float32Array<ArrayBuffer>;
}

interface WavCaptureBranch {
  readonly node: AudioWorkletNode;
  readonly silentSink: GainNode;
  flushResolver: (() => void) | null;
}

const ANALYSER_FFT_SIZE = 512;
const NATIVE_LEVEL_STALE_MS = 350;

function measureBufferStats(buf: Float32Array): { readonly peak: number; readonly rms: number } {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const v = buf[i]!;
    const abs = v < 0 ? -v : v;
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }
  const rms = buf.length > 0 ? Math.sqrt(sumSq / buf.length) : 0;
  return { peak: Math.min(1, peak), rms: Math.min(1, rms) };
}

function createIsolatedMeterContext(factory?: () => AudioContext): AudioContext | null {
  try {
    if (!factory) ensureWebAudioPlaybackSession();
    return factory ? factory() : new AudioContext({ latencyHint: 'playback' });
  } catch {
    return null;
  }
}

function safeDisconnect(node: AudioNode | null | undefined, target?: AudioNode): void {
  if (!node) return;
  try {
    if (target) {
      node.disconnect(target);
    } else {
      node.disconnect();
    }
  } catch {
    // Node was already disconnected during teardown.
  }
}

function disposeWorkletNode(node: AudioWorkletNode): void {
  try {
    node.port.postMessage({ type: 'dispose' });
  } catch {
    // Port may already be closed.
  }
  try {
    node.port.onmessage = null;
    if (typeof node.port.close === 'function') {
      node.port.close();
    }
  } catch {
    // Port may already be closed.
  }
  safeDisconnect(node);
}

function wireSplitterToStereoMerger(
  splitter: ChannelSplitterNode,
  merger: ChannelMergerNode,
  mode: RecordingChannelMode,
  sourceChannels: number,
): void {
  safeDisconnect(splitter);
  const [leftCh, rightCh] = resolveChannelIndices(mode, sourceChannels);
  splitter.connect(merger, leftCh, 0);
  splitter.connect(merger, rightCh, 1);
}

/**
 * Web Audio routing graph for Play-Along Video Recording.
 *
 * - **Native Desktop mode (macOS/Windows/Linux Tauri):** Guitar/mic capture runs in Rust via
 *   input-only `cpal` CoreAudio (`HALOutput`) — never touching WebKit's `getUserMedia({ audio })`
 *   or `VoiceProcessingIO`. During preview, only a single passive `backingAnalyser` taps the song
 *   mix bus while Rust streams 16-byte level packets; during recording, calibration, or monitoring,
 *   Rust streams lossless 32-bit Float stereo PCM into a lazy `NativeGuitarBridgeProcessor`
 *   AudioWorkletNode with Hermite cubic resampling and PI clock-drift lock.
 * - **Web fallback mode:** Isolates `MediaStreamAudioSourceNode` metering onto a dedicated
 *   `AudioContext` during preview and lazily attaches the recording branch only while capturing.
 */
export class PlayAlongAudioGraph {
  private readonly ctx: AudioContext;
  private readonly mixOutputBus: GainNode;
  private readonly createMeterContextFactory?: () => AudioContext;
  private readonly createNativeBridgeFactory: (ctx: AudioContext) => Promise<AudioWorkletNode | null>;
  private readonly createWavCaptureFactory: (ctx: AudioContext) => Promise<AudioWorkletNode | null>;
  private readonly backingAnalyser: AnalyserNode;
  private readonly backingBuffer: Float32Array<ArrayBuffer>;

  private guitarStream: MediaStream | null = null;
  private guitarMeter: GuitarMeterNodes | null = null;
  private wavCapture: WavCaptureBranch | null = null;
  private hasNativeInput = false;
  private nativeGuitarPeak = 0;
  private nativeGuitarRms = 0;
  private nativeLevelUpdatedAt = 0;
  private nativeBridgePrimed = false;
  private nativePrimedResolvers: Array<(primed: boolean) => void> = [];

  private sourceChannels = 2;
  private currentChannelMode: RecordingChannelMode;
  private currentGuitarGain: number;
  private currentBackingGain: number;
  private currentMonitorGuitar: boolean;
  private currentSyncCompensationMs: number;
  private isRecordingActive = false;
  private recordingBranch: RecordingBranchNodes | null = null;
  private pendingNativeBranch: Promise<RecordingBranchNodes> | null = null;
  private disposed = false;

  constructor(options: PlayAlongAudioGraphOptions) {
    const { ctx, mixOutputBus, guitarStream } = options;
    this.ctx = ctx;
    this.mixOutputBus = mixOutputBus;
    this.createMeterContextFactory = options.createMeterContext;
    this.createNativeBridgeFactory = options.createNativeBridgeNode ?? createNativeGuitarBridgeNode;
    this.createWavCaptureFactory = options.createWavCaptureNode ?? createStereoWavCaptureNode;
    this.currentChannelMode = options.channelMode;
    this.currentGuitarGain = Math.max(0, Math.min(2, options.guitarGain));
    this.currentBackingGain = Math.max(0, Math.min(2, options.backingGain));
    this.currentMonitorGuitar = options.monitorGuitar;
    this.currentSyncCompensationMs = clampSyncCompensationMs(options.syncCompensationMs);

    // Single passive pre-fader analyser tap on the song mix bus (zero latency, zero DSP overhead)
    this.backingAnalyser = ctx.createAnalyser();
    this.backingAnalyser.fftSize = ANALYSER_FFT_SIZE;
    this.backingAnalyser.smoothingTimeConstant = 0.25;
    this.backingBuffer = new Float32Array(new ArrayBuffer(this.backingAnalyser.fftSize * 4));
    this.mixOutputBus.connect(this.backingAnalyser);

    if (guitarStream) {
      this.attachGuitarStream(guitarStream);
    }
  }

  public get detectedChannels(): number {
    return this.sourceChannels;
  }

  public get hasGuitarStream(): boolean {
    return this.hasNativeInput || this.guitarStream !== null;
  }

  /** Enables native Rust CoreAudio/WASAPI/ALSA input mode (zero WebKit getUserMedia audio). */
  public enableNativeInput(channels: number): void {
    if (this.disposed) return;
    this.teardownGuitarMeter();
    this.guitarStream = null;
    this.hasNativeInput = true;
    this.sourceChannels = Math.max(1, Math.min(8, Math.round(channels || 2)));
    if (this.currentMonitorGuitar) {
      void this.ensureNativeRecordingBranch()
        .then((branch) => {
          if (this.disposed || !this.currentMonitorGuitar || this.recordingBranch !== branch) return;
          this.connectMonitorGain(branch);
        })
        .catch(() => {});
    }
  }

  /** Feeds pre-fader guitar peak/RMS computed in Rust (zero WebAudio work during preview). */
  public updateNativeGuitarLevels(peak: number, rms: number): void {
    if (this.disposed) return;
    this.nativeGuitarPeak = Math.max(0, Math.min(1, peak));
    this.nativeGuitarRms = Math.max(0, Math.min(1, rms));
    this.nativeLevelUpdatedAt = performance.now();
  }

  /** Transfers a raw stereo Int16 PCM chunk from Rust directly into the AudioWorklet ring buffer. */
  public pushNativeGuitarPcm(sampleRate: number, pcmBuffer: ArrayBuffer): void {
    if (this.disposed) return;
    const bridge = this.recordingBranch?.nativeBridgeNode;
    if (!bridge) return;
    bridge.port.postMessage({ type: 'pcm', sampleRate, buffer: pcmBuffer }, [pcmBuffer]);
  }

  /**
   * Attaches (or swaps) a Web MediaStream on an isolated metering AudioContext (browser fallback).
   */
  public attachGuitarStream(guitarStream: MediaStream): void {
    if (this.disposed) return;
    if (this.guitarStream === guitarStream && this.guitarMeter !== null) return;

    const wasRecording = this.isRecordingActive;
    this.hasNativeInput = false;
    this.teardownRecordingBranch();
    this.teardownGuitarMeter();

    this.guitarStream = guitarStream;

    const isolatedCtx = createIsolatedMeterContext(this.createMeterContextFactory);
    const meterCtx = isolatedCtx ?? this.ctx;
    const ownsMeterCtx = isolatedCtx !== null && isolatedCtx !== this.ctx;
    if (ownsMeterCtx && meterCtx.state === 'suspended') {
      void meterCtx.resume().catch(() => {});
    }

    const guitarSource = meterCtx.createMediaStreamSource(guitarStream);
    guitarSource.channelInterpretation = 'discrete';

    const trackChannels = guitarStream.getAudioTracks()[0]?.getSettings().channelCount ?? 2;
    this.sourceChannels = Math.max(
      1,
      Math.min(8, Math.max(guitarSource.channelCount, trackChannels)),
    );

    const splitter = meterCtx.createChannelSplitter(this.sourceChannels);
    const merger = meterCtx.createChannelMerger(2);

    const guitarAnalyser = meterCtx.createAnalyser();
    guitarAnalyser.fftSize = ANALYSER_FFT_SIZE;
    guitarAnalyser.smoothingTimeConstant = 0.25;
    const buffer = new Float32Array(new ArrayBuffer(guitarAnalyser.fftSize * 4));

    const silentSink = meterCtx.createGain();
    silentSink.gain.value = 0;

    guitarSource.connect(splitter);
    wireSplitterToStereoMerger(splitter, merger, this.currentChannelMode, this.sourceChannels);
    merger.connect(guitarAnalyser);
    if (ownsMeterCtx) {
      guitarAnalyser.connect(silentSink);
      silentSink.connect(meterCtx.destination);
    }

    this.guitarMeter = {
      meterCtx,
      ownsMeterCtx,
      guitarSource,
      splitter,
      merger,
      guitarAnalyser,
      silentSink,
      buffer,
    };

    if (wasRecording || this.currentMonitorGuitar) {
      this.ensureWebRecordingBranch();
    }
  }

  /** Lazily attaches the mixed backing+guitar recording pipeline (native or Web) and returns its MediaStream. */
  public async prepareRecordingStreamAsync(): Promise<MediaStream> {
    if (!this.hasGuitarStream) {
      throw new Error('Guitar audio input must be active before recording.');
    }
    this.isRecordingActive = true;
    const branch = this.hasNativeInput
      ? await this.ensureNativeRecordingBranch()
      : this.ensureWebRecordingBranch();
    if (this.disposed || !this.isRecordingActive || this.recordingBranch !== branch) {
      throw new Error('Recording was cancelled before stream was ready.');
    }
    if (branch.nativeBridgeNode) {
      this.nativeBridgePrimed = false;
      this.resolvePrimedWaiters(false);
      branch.nativeBridgeNode.port.postMessage({ type: 'reset' });
    }
    return branch.recordDestination.stream;
  }

  /**
   * Resolves once the native AudioWorklet ring buffer has pre-filled to its locked target depth
   * (typically ~25 ms) so `MediaRecorder.start()` or sync calibration begins with zero initial
   * silence gap and deterministic latency.
   */
  public waitForNativeBridgePrimed(timeoutMs = 120): Promise<boolean> {
    if (this.disposed || !this.hasNativeInput || !this.recordingBranch?.nativeBridgeNode) {
      return Promise.resolve(false);
    }
    if (this.nativeBridgePrimed) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (primed: boolean) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timerId);
        this.nativePrimedResolvers = this.nativePrimedResolvers.filter((fn) => fn !== done);
        resolve(primed);
      };
      const timerId = globalThis.setTimeout(
        () => done(this.nativeBridgePrimed),
        Math.max(10, timeoutMs),
      );
      this.nativePrimedResolvers.push(done);
    });
  }

  /** Synchronous convenience wrapper for Web MediaStream recording (used by existing tests). */
  public prepareRecordingStream(): MediaStream {
    if (!this.guitarStream) {
      throw new Error('Guitar audio input must be armed before recording.');
    }
    this.isRecordingActive = true;
    const branch = this.ensureWebRecordingBranch();
    return branch.recordDestination.stream;
  }

  /**
   * Starts lossless 24-bit stereo PCM capture tapped directly off the post-limiter recording bus
   * (preserving exact guitar/backing gain balance and `backingSyncDelayNode` latency alignment).
   * Pass `onBranchReady` to prime native PCM streaming BEFORE connecting the WAV capture node
   * so zero pre-prime backing-track lead-in leaks into the WAV file.
   */
  public async startWavCaptureAsync(
    onPcmChunk: (bytes: Uint8Array) => void,
    onBranchReady?: () => Promise<void>,
  ): Promise<void> {
    await this.prepareRecordingStreamAsync();
    const branch = this.recordingBranch;
    if (!branch) {
      throw new Error('Recording audio mixer failed to initialize.');
    }
    this.teardownWavCapture();

    if (onBranchReady) {
      await onBranchReady();
      if (this.disposed || !this.isRecordingActive || this.recordingBranch !== branch) {
        throw new Error('Recording graph closed before WAV capture could start.');
      }
    }

    const node = await this.createWavCaptureFactory(this.ctx);
    if (!node) {
      throw new Error('AudioWorklet WAV capture is unavailable in this runtime.');
    }
    if (this.disposed || !this.isRecordingActive || this.recordingBranch !== branch) {
      disposeWorkletNode(node);
      throw new Error('Recording graph closed before WAV capture could start.');
    }

    const silentSink = this.ctx.createGain();
    silentSink.gain.value = 0;

    const capture: WavCaptureBranch = {
      node,
      silentSink,
      flushResolver: null,
    };

    node.port.onmessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; buffer?: ArrayBuffer } | null;
      if (!msg) return;
      if (msg.type === 'chunk' && msg.buffer instanceof ArrayBuffer) {
        onPcmChunk(new Uint8Array(msg.buffer));
      } else if (msg.type === 'flushed') {
        capture.flushResolver?.();
        capture.flushResolver = null;
      }
    };

    branch.safetyLimiter.connect(node);
    node.connect(silentSink);
    silentSink.connect(this.ctx.destination);
    this.wavCapture = capture;
  }

  /** Flushes any remaining PCM samples from the WAV capture worklet and detaches it cleanly. */
  public async flushAndStopWavCapture(): Promise<void> {
    const capture = this.wavCapture;
    if (!capture) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timerId);
        resolve();
      };
      const timerId = globalThis.setTimeout(done, 350);
      capture.flushResolver = done;
      try {
        capture.node.port.postMessage({ type: 'flush' });
      } catch {
        done();
      }
    });
    this.teardownWavCapture();
  }

  /** Detaches the recording pipeline from the live song AudioContext once recording stops. */
  public releaseRecordingBranch(): void {
    this.teardownWavCapture();
    this.isRecordingActive = false;
    if (!this.currentMonitorGuitar) {
      this.teardownRecordingBranch();
    }
  }

  public setChannelMode(mode: RecordingChannelMode): void {
    if (this.disposed) return;
    this.currentChannelMode = mode;
    if (this.guitarMeter) {
      wireSplitterToStereoMerger(
        this.guitarMeter.splitter,
        this.guitarMeter.merger,
        mode,
        this.sourceChannels,
      );
    }
    if (this.recordingBranch?.splitter && this.recordingBranch.merger) {
      wireSplitterToStereoMerger(
        this.recordingBranch.splitter,
        this.recordingBranch.merger,
        mode,
        this.sourceChannels,
      );
    }
  }

  public setGuitarGain(value: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(2, value));
    this.currentGuitarGain = clamped;
    if (this.recordingBranch) {
      this.recordingBranch.guitarGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.012);
    }
  }

  public setBackingGain(value: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(2, value));
    this.currentBackingGain = clamped;
    if (this.recordingBranch) {
      this.recordingBranch.backingGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.012);
    }
  }

  public setMonitorGuitar(enabled: boolean): void {
    if (this.disposed) return;
    this.currentMonitorGuitar = enabled;
    if (enabled) {
      if (!this.hasGuitarStream) return;
      if (this.hasNativeInput) {
        void this.ensureNativeRecordingBranch()
          .then((branch) => {
            if (this.disposed || !this.currentMonitorGuitar || this.recordingBranch !== branch) {
              return;
            }
            this.connectMonitorGain(branch);
          })
          .catch(() => {});
        return;
      }
      const branch = this.ensureWebRecordingBranch();
      this.connectMonitorGain(branch);
      return;
    }

    if (this.recordingBranch) {
      if (this.recordingBranch.monitorConnected) {
        safeDisconnect(this.recordingBranch.monitorGainNode, this.ctx.destination);
        this.recordingBranch.monitorConnected = false;
      }
      this.recordingBranch.monitorGainNode.gain.setTargetAtTime(0, this.ctx.currentTime, 0.012);
      if (!this.isRecordingActive) {
        this.teardownRecordingBranch();
      }
    }
  }

  public setSyncCompensationMs(ms: number): void {
    if (this.disposed) return;
    const clamped = clampSyncCompensationMs(ms);
    this.currentSyncCompensationMs = clamped;
    if (this.recordingBranch) {
      this.recordingBranch.backingSyncDelayNode.delayTime.setTargetAtTime(
        clamped / 1000,
        this.ctx.currentTime,
        0.015,
      );
    }
  }

  public readGuitarPeakLevel(): number {
    if (this.disposed) return 0;
    if (this.hasNativeInput) {
      return performance.now() - this.nativeLevelUpdatedAt <= NATIVE_LEVEL_STALE_MS
        ? this.nativeGuitarPeak
        : 0;
    }
    if (!this.guitarMeter) return 0;
    this.guitarMeter.guitarAnalyser.getFloatTimeDomainData(this.guitarMeter.buffer);
    return measureBufferStats(this.guitarMeter.buffer).peak;
  }

  /**
   * Reads the peak level at the exact recorded guitar mixer input (after the native AudioWorklet
   * bridge when active) so sync calibration measures real end-to-end recording latency instead of
   * pre-bridge Rust meter packets.
   */
  public readRecordedPathGuitarPeakLevel(): number {
    if (this.disposed) return 0;
    const branch = this.recordingBranch;
    if (branch?.bridgeAnalyser && branch.bridgeAnalyserBuffer) {
      branch.bridgeAnalyser.getFloatTimeDomainData(branch.bridgeAnalyserBuffer);
      return measureBufferStats(branch.bridgeAnalyserBuffer).peak;
    }
    return this.readGuitarPeakLevel();
  }

  public readLoudnessSnapshot(): PlayAlongLoudnessSnapshot {
    if (this.disposed) {
      return {
        guitarPeak: 0,
        guitarRms: 0,
        rawGuitarPeak: 0,
        rawGuitarRms: 0,
        backingPeak: 0,
        backingRms: 0,
        rawBackingRms: 0,
      };
    }
    this.backingAnalyser.getFloatTimeDomainData(this.backingBuffer);
    const b = measureBufferStats(this.backingBuffer);

    let g: { readonly peak: number; readonly rms: number };
    if (this.hasNativeInput) {
      const fresh = performance.now() - this.nativeLevelUpdatedAt <= NATIVE_LEVEL_STALE_MS;
      g = fresh
        ? { peak: this.nativeGuitarPeak, rms: this.nativeGuitarRms }
        : { peak: 0, rms: 0 };
    } else if (this.guitarMeter) {
      this.guitarMeter.guitarAnalyser.getFloatTimeDomainData(this.guitarMeter.buffer);
      g = measureBufferStats(this.guitarMeter.buffer);
    } else {
      g = { peak: 0, rms: 0 };
    }

    return {
      guitarPeak: Math.min(1, g.peak * this.currentGuitarGain),
      guitarRms: Math.min(1, g.rms * this.currentGuitarGain),
      rawGuitarPeak: g.peak,
      rawGuitarRms: g.rms,
      backingPeak: Math.min(1, b.peak * this.currentBackingGain),
      backingRms: Math.min(1, b.rms * this.currentBackingGain),
      rawBackingRms: b.rms,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isRecordingActive = false;
    this.hasNativeInput = false;
    this.teardownRecordingBranch();
    this.teardownGuitarMeter();
    this.guitarStream = null;
    safeDisconnect(this.mixOutputBus, this.backingAnalyser);
    safeDisconnect(this.backingAnalyser);
  }

  private connectMonitorGain(branch: RecordingBranchNodes): void {
    if (!branch.monitorConnected) {
      branch.monitorGainNode.connect(this.ctx.destination);
      branch.monitorConnected = true;
    }
    branch.monitorGainNode.gain.setTargetAtTime(1, this.ctx.currentTime, 0.012);
  }

  private teardownGuitarMeter(): void {
    const meter = this.guitarMeter;
    if (!meter) return;
    this.guitarMeter = null;
    safeDisconnect(meter.guitarSource);
    safeDisconnect(meter.splitter);
    safeDisconnect(meter.merger);
    safeDisconnect(meter.guitarAnalyser);
    safeDisconnect(meter.silentSink);
    if (meter.ownsMeterCtx && meter.meterCtx.state !== 'closed') {
      void meter.meterCtx.close().catch(() => {});
    }
  }

  private buildSharedBranchTail(): {
    readonly guitarGainNode: GainNode;
    readonly backingSyncDelayNode: DelayNode;
    readonly backingGainNode: GainNode;
    readonly monitorGainNode: GainNode;
    readonly safetyLimiter: DynamicsCompressorNode;
    readonly recordDestination: MediaStreamAudioDestinationNode;
    readonly monitorConnected: boolean;
  } {
    const ctx = this.ctx;
    const guitarGainNode = ctx.createGain();
    guitarGainNode.gain.value = this.currentGuitarGain;

    const backingSyncDelayNode = ctx.createDelay(1.0);
    backingSyncDelayNode.delayTime.value = this.currentSyncCompensationMs / 1000;

    const backingGainNode = ctx.createGain();
    backingGainNode.gain.value = this.currentBackingGain;

    const monitorGainNode = ctx.createGain();
    monitorGainNode.gain.value = this.currentMonitorGuitar ? 1 : 0;

    const safetyLimiter = ctx.createDynamicsCompressor();
    safetyLimiter.threshold.value = -1.5;
    safetyLimiter.knee.value = 6;
    safetyLimiter.ratio.value = 10;
    safetyLimiter.attack.value = 0.002;
    safetyLimiter.release.value = 0.06;

    const recordDestination = ctx.createMediaStreamDestination();

    guitarGainNode.connect(safetyLimiter);
    guitarGainNode.connect(monitorGainNode);

    let monitorConnected = false;
    if (this.currentMonitorGuitar) {
      monitorGainNode.connect(ctx.destination);
      monitorConnected = true;
    }

    this.mixOutputBus.connect(backingSyncDelayNode);
    backingSyncDelayNode.connect(backingGainNode);
    backingGainNode.connect(safetyLimiter);
    safetyLimiter.connect(recordDestination);

    return {
      guitarGainNode,
      backingSyncDelayNode,
      backingGainNode,
      monitorGainNode,
      safetyLimiter,
      recordDestination,
      monitorConnected,
    };
  }

  private resolvePrimedWaiters(primed: boolean): void {
    if (this.nativePrimedResolvers.length === 0) return;
    const waiters = this.nativePrimedResolvers;
    this.nativePrimedResolvers = [];
    for (const resolve of waiters) {
      resolve(primed);
    }
  }

  private async ensureNativeRecordingBranch(): Promise<RecordingBranchNodes> {
    if (this.recordingBranch?.nativeBridgeNode) return this.recordingBranch;
    if (this.pendingNativeBranch) return this.pendingNativeBranch;

    const init = (async () => {
      const bridge = await this.createNativeBridgeFactory(this.ctx);
      if (!bridge) {
        throw new Error('AudioWorklet bridge is unavailable for native audio recording.');
      }
      if (
        this.disposed ||
        !this.hasNativeInput ||
        (!this.isRecordingActive && !this.currentMonitorGuitar)
      ) {
        disposeWorkletNode(bridge);
        throw new Error(
          this.disposed || !this.hasNativeInput
            ? 'Recording graph was disposed before native bridge initialized.'
            : 'Native bridge initialization was cancelled before completing.',
        );
      }
      this.teardownRecordingBranch();
      this.nativeBridgePrimed = false;
      bridge.port.onmessage = (event: MessageEvent) => {
        if (event.data && (event.data as { type?: string }).type === 'primed') {
          this.nativeBridgePrimed = true;
          this.resolvePrimedWaiters(true);
        }
      };

      const tail = this.buildSharedBranchTail();
      const bridgeAnalyser = this.ctx.createAnalyser();
      bridgeAnalyser.fftSize = ANALYSER_FFT_SIZE;
      bridgeAnalyser.smoothingTimeConstant = 0;
      const bridgeAnalyserBuffer = new Float32Array(new ArrayBuffer(bridgeAnalyser.fftSize * 4));

      bridge.connect(tail.guitarGainNode);
      bridge.connect(bridgeAnalyser);
      const branch: RecordingBranchNodes = {
        guitarSource: null,
        nativeBridgeNode: bridge,
        bridgeAnalyser,
        bridgeAnalyserBuffer,
        splitter: null,
        merger: null,
        ...tail,
      };
      this.recordingBranch = branch;
      return branch;
    })().finally(() => {
      if (this.pendingNativeBranch === init) {
        this.pendingNativeBranch = null;
      }
    });

    this.pendingNativeBranch = init;
    return init;
  }

  private ensureWebRecordingBranch(): RecordingBranchNodes {
    if (this.recordingBranch?.guitarSource) return this.recordingBranch;
    if (!this.guitarStream) {
      throw new Error('Cannot wire recording branch before guitar stream is attached.');
    }

    const ctx = this.ctx;
    const guitarSource = ctx.createMediaStreamSource(this.guitarStream);
    guitarSource.channelInterpretation = 'discrete';
    const splitter = ctx.createChannelSplitter(this.sourceChannels);
    const merger = ctx.createChannelMerger(2);

    const tail = this.buildSharedBranchTail();
    guitarSource.connect(splitter);
    wireSplitterToStereoMerger(splitter, merger, this.currentChannelMode, this.sourceChannels);
    merger.connect(tail.guitarGainNode);

    this.recordingBranch = {
      guitarSource,
      nativeBridgeNode: null,
      bridgeAnalyser: null,
      bridgeAnalyserBuffer: null,
      splitter,
      merger,
      ...tail,
    };
    return this.recordingBranch;
  }

  private teardownWavCapture(): void {
    const capture = this.wavCapture;
    if (!capture) return;
    this.wavCapture = null;
    capture.flushResolver?.();
    capture.flushResolver = null;
    safeDisconnect(this.recordingBranch?.safetyLimiter, capture.node);
    disposeWorkletNode(capture.node);
    safeDisconnect(capture.silentSink);
  }

  private teardownRecordingBranch(): void {
    this.teardownWavCapture();
    const branch = this.recordingBranch;
    this.nativeBridgePrimed = false;
    this.resolvePrimedWaiters(false);
    if (!branch) return;
    this.recordingBranch = null;
    if (branch.nativeBridgeNode) {
      disposeWorkletNode(branch.nativeBridgeNode);
    }
    safeDisconnect(this.mixOutputBus, branch.backingSyncDelayNode);
    safeDisconnect(branch.monitorGainNode, this.ctx.destination);
    safeDisconnect(branch.guitarSource);
    safeDisconnect(branch.bridgeAnalyser);
    safeDisconnect(branch.splitter);
    safeDisconnect(branch.merger);
    safeDisconnect(branch.guitarGainNode);
    safeDisconnect(branch.backingSyncDelayNode);
    safeDisconnect(branch.backingGainNode);
    safeDisconnect(branch.monitorGainNode);
    safeDisconnect(branch.safetyLimiter);
  }
}

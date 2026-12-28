import { deriveAudioInputConfig, type AudioInputDspConfig } from '../domain/dspConfig';
import { getSharedAudioContext } from './audioContext';
import { acquireAudioInputLease } from './playbackClock';
import { acquireWebAudioRecordSessionLease } from './webAudioSession';
import { selectChannelBuffer, type WebInputChannelMode } from './channelSelection';
import { detectDecimatedGuitarPitch, SpectralFluxOnsetDetector } from './harmonicComb';
import {
  acquirePreferredAudioStream,
  disconnectAudioNode,
  mapMediaInputError,
  readStoredChannelMode,
  readStoredString,
  removeStoredKey,
  startVisibilityAwareRafLoop,
  stopMediaStream,
  writeStoredString,
} from './webAudioInputHelpers';
import type { PolyTunerEngineConfig, PolyTunerSnapshot } from './polyTunerTypes';
import type { PolyTunerWorkletHandle } from './polyTunerWorklet';

export interface TunerPitch {
  midiNote: number;
  frequency: number;
  cents: number;
}

export interface TunerSnapshot {
  status: 'idle' | 'connecting' | 'connected' | 'error';
  error: string | null;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  activeDeviceLabel: string | null;
  detectedChannelCount: number;
  channelMode: WebInputChannelMode;
  inputLevel: number;
  pitch: TunerPitch | null;
  polySnapshot?: PolyTunerSnapshot | null;
}

export type TunerOnsetListener = (atMs: number, strength: number) => void;
export type TunerPolyListener = (snapshot: PolyTunerSnapshot | null) => void;
export type TunerAudioFrameListener = (
  samples: Float32Array,
  sampleRate: number,
  atMs: number,
) => void;

const STORAGE_CHANNEL_MODE = 'gt_tuner_channel_mode';
const STORAGE_DEVICE_ID = 'gt_tuner_device_id';
const MAX_ANALYSED_CHANNELS = 4;
const MIN_RMS = 0.004; // Sensitive enough for unpicked legato hammer-ons & pull-offs on Dry DI

function readSavedDeviceId(): string {
  const raw = readStoredString(STORAGE_DEVICE_ID);
  return raw && raw.trim().length > 0 ? raw : '';
}

function saveDeviceId(deviceId: string): void {
  if (deviceId) writeStoredString(STORAGE_DEVICE_ID, deviceId);
  else removeStoredKey(STORAGE_DEVICE_ID);
}

/**
 * Web Audio (`getUserMedia`) chromatic pitch & pick-onset engine powering the browser
 * Chromatic Tuner and providing seamless web-mode fallback for Bend, Legato, CAGED, and Tab Matching.
 */
export class TunerEngine {
  private snapshot: TunerSnapshot = {
    status: 'idle',
    error: null,
    devices: [],
    selectedDeviceId: readSavedDeviceId(),
    activeDeviceLabel: null,
    detectedChannelCount: 1,
    channelMode: readStoredChannelMode(STORAGE_CHANNEL_MODE),
    inputLevel: 0,
    pitch: null,
    polySnapshot: null,
  };
  private listeners = new Set<() => void>();
  private onsetListeners = new Set<TunerOnsetListener>();
  private frameListeners = new Set<TunerAudioFrameListener>();
  private polyListeners = new Set<TunerPolyListener>();
  private polyConfig: PolyTunerEngineConfig | null = null;
  private polyWorklet: PolyTunerWorkletHandle | null = null;
  private polySinkGain: GainNode | null = null;
  private polyChannelIdx = 0;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private analysers: AnalyserNode[] = [];
  private activeCtx: AudioContext | null = null;
  private activeFftSize = 4096;
  private dspConfig: AudioInputDspConfig = deriveAudioInputConfig('guitar');
  private fluxDetector: SpectralFluxOnsetDetector | null = null;
  private cleanupLoop: (() => void) | null = null;
  private releaseInputLease: (() => void) | null = null;
  private releaseRecordSessionLease: (() => void) | null = null;
  private activeLeases = 0;
  private connectEpoch = 0;

  /**
   * Updates instrument/tuning DSP bounds live. Re-sizes AnalyserNodes and restarts the
   * RAF buffer loop cleanly if the required FFT window grows (e.g. Guitar -> 5-str Bass or 96 kHz).
   */
  public setDspConfig(config: AudioInputDspConfig): void {
    this.dspConfig = config;
    this.fluxDetector?.setBand(config.fluxLoHz, config.fluxHiHz);
    if (this.activeCtx && this.analysers.length > 0) {
      const neededFft = config.analyserFftSizeForSampleRate(this.activeCtx.sampleRate);
      if (neededFft !== this.activeFftSize) {
        this.activeFftSize = neededFft;
        for (const analyser of this.analysers) {
          analyser.fftSize = neededFft;
        }
        if (this.cleanupLoop !== null) {
          this.cleanupLoop();
          this.cleanupLoop = null;
          this.startLoop(this.activeCtx);
        }
      }
    }
  }

  public getSnapshot = (): TunerSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public subscribeOnset = (listener: TunerOnsetListener): (() => void) => {
    this.onsetListeners.add(listener);
    return () => this.onsetListeners.delete(listener);
  };

  public subscribeAudioFrame = (listener: TunerAudioFrameListener): (() => void) => {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  };

  public subscribePoly = (listener: TunerPolyListener): (() => void) => {
    this.polyListeners.add(listener);
    if (this.activeCtx && this.splitter && !this.polyWorklet) {
      void this.attachPolyWorklet(this.activeCtx);
    }
    return () => {
      this.polyListeners.delete(listener);
      if (this.polyListeners.size === 0) {
        this.disposePolyWorklet();
      }
    };
  };

  public configurePolyTuner(cfg: PolyTunerEngineConfig): void {
    this.polyConfig = cfg;
    this.polyWorklet?.configure(cfg);
  }

  private disposePolyWorklet(): void {
    if (this.polyWorklet) {
      this.polyWorklet.dispose();
      this.polyWorklet = null;
    }
    if (this.polySinkGain) {
      disconnectAudioNode(this.polySinkGain);
      this.polySinkGain = null;
    }
    this.snapshot = { ...this.snapshot, polySnapshot: null };
  }

  private async attachPolyWorklet(ctx: AudioContext): Promise<void> {
    if (!this.splitter || this.polyWorklet || this.polyListeners.size === 0) return;
    const { ensurePolyTunerWorkletLoaded, createPolyTunerWorkletNode } = await import(
      './polyTunerWorklet'
    );
    const loaded = await ensurePolyTunerWorkletLoaded(ctx);
    if (!loaded || !this.splitter || this.activeCtx !== ctx || this.polyWorklet) return;
    if (this.polyListeners.size === 0) return;

    const initialCfg: PolyTunerEngineConfig = this.polyConfig ?? {
      targets: [40, 45, 50, 55, 59, 64].map((m) => ({
        targetHz: 440 * 2 ** ((m - 69) / 12),
        inharmonicityB: 0.00004,
        captureCents: 75,
      })),
      a4Hz: 440,
      mode: 'auto',
    };
    try {
      const handle = createPolyTunerWorkletNode(ctx, initialCfg, (snap) => {
        if (this.polyWorklet !== handle) return;
        this.snapshot = { ...this.snapshot, polySnapshot: snap };
        this.polyListeners.forEach((fn) => fn(snap));
      });
      const sink = ctx.createGain();
      sink.gain.value = 0;
      const ch = Math.max(0, Math.min(this.analysers.length - 1, this.polyChannelIdx));
      this.splitter.connect(handle.node, ch);
      handle.node.connect(sink);
      sink.connect(ctx.destination);
      this.polyWorklet = handle;
      this.polySinkGain = sink;
    } catch {
      // Gracefully keep monophonic AnalyserNode fallback if AudioWorkletNode fails.
    }
  }

  /** Reference-counted lease so web-mode drills cleanly release `getUserMedia` when stopped. */
  public acquire(): () => void {
    this.activeLeases++;
    if (this.snapshot.status !== 'connected' && this.snapshot.status !== 'connecting') {
      void this.connect();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeLeases = Math.max(0, this.activeLeases - 1);
      if (this.activeLeases === 0) {
        this.disconnect();
      }
    };
  }

  public async connect(deviceId = this.snapshot.selectedDeviceId): Promise<void> {
    const epoch = ++this.connectEpoch;
    this.teardown();
    this.update({ status: 'connecting', error: null, inputLevel: 0 });

    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Continue; getUserMedia grant may still allow resume below.
      }
    }
    if (epoch !== this.connectEpoch) return;

    let activeStream: MediaStream | null = null;
    let localSource: MediaStreamAudioSourceNode | null = null;
    let localRecordSessionLease: (() => void) | null = null;
    try {
      localRecordSessionLease = acquireWebAudioRecordSessionLease();
      const acquired = await acquirePreferredAudioStream({
        requestedDeviceId: deviceId,
        idealChannelCount: MAX_ANALYSED_CHANNELS,
        isStale: () => epoch !== this.connectEpoch,
      });
      if (!acquired || epoch !== this.connectEpoch) {
        stopMediaStream(acquired?.stream ?? null);
        return;
      }

      activeStream = acquired.stream;
      localSource = ctx.createMediaStreamSource(activeStream);
      const detectedChannelCount = Math.max(
        1,
        acquired.trackChannelCount ?? localSource.channelCount ?? 1,
      );
      this.attachChannelAnalysers(ctx, localSource, detectedChannelCount);
      this.releaseInputLease = acquireAudioInputLease(ctx);
      this.releaseRecordSessionLease = localRecordSessionLease;
      localRecordSessionLease = null;
      this.stream = activeStream;
      this.source = localSource;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      this.update({
        status: 'connected',
        devices: acquired.devices,
        selectedDeviceId: acquired.activeId,
        activeDeviceLabel: acquired.trackLabel,
        detectedChannelCount,
        inputLevel: 0,
      });
      if (this.polyListeners.size > 0) {
        void this.attachPolyWorklet(ctx);
      }
      this.startLoop(ctx);
    } catch (err) {
      disconnectAudioNode(localSource);
      stopMediaStream(activeStream);
      if (epoch !== this.connectEpoch) return;
      this.teardown();
      this.update({
        status: 'error',
        error: mapMediaInputError(
          err,
          'No audio input device found. Connect a microphone or audio interface.',
        ),
        pitch: null,
        activeDeviceLabel: null,
        detectedChannelCount: 1,
        inputLevel: 0,
      });
    } finally {
      localRecordSessionLease?.();
    }
  }

  public disconnect(): void {
    this.connectEpoch += 1;
    this.teardown();
    this.update({
      status: 'idle',
      pitch: null,
      error: null,
      activeDeviceLabel: null,
      detectedChannelCount: 1,
      inputLevel: 0,
    });
  }

  public selectDevice(deviceId: string): void {
    saveDeviceId(deviceId);
    this.update({ selectedDeviceId: deviceId });
    if (
      this.snapshot.status === 'connected' ||
      this.snapshot.status === 'connecting' ||
      this.snapshot.status === 'error'
    ) {
      void this.connect(deviceId);
    }
  }

  public setChannelMode(mode: WebInputChannelMode): void {
    writeStoredString(STORAGE_CHANNEL_MODE, mode);
    this.update({ channelMode: mode });
  }

  private attachChannelAnalysers(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode,
    channelCount: number,
  ): void {
    this.activeCtx = ctx;
    this.activeFftSize = this.dspConfig.analyserFftSizeForSampleRate(ctx.sampleRate);
    const chCount = Math.min(MAX_ANALYSED_CHANNELS, Math.max(1, channelCount));
    const splitter = ctx.createChannelSplitter(chCount);
    splitter.channelCount = chCount;
    splitter.channelCountMode = 'explicit';
    splitter.channelInterpretation = 'discrete';
    source.connect(splitter);
    this.splitter = splitter;

    const analysers: AnalyserNode[] = [];
    for (let ch = 0; ch < chCount; ch++) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = this.activeFftSize;
      splitter.connect(analyser, ch);
      analysers.push(analyser);
    }
    this.analysers = analysers;
  }

  private startLoop(ctx: AudioContext): void {
    this.cleanupLoop?.();
    this.cleanupLoop = null;
    if (this.analysers.length === 0) return;
    const fftSize = this.activeFftSize;
    const channelBuffers = this.analysers.map(() => new Float32Array(fftSize));
    const freqByteBuf = new Uint8Array(fftSize / 2);
    const freqLinearBuf = new Float32Array(fftSize / 2);
    const fluxDetector = new SpectralFluxOnsetDetector({
      debounceMs: 48,
      thresholdK: 1.85,
      loHz: this.dspConfig.fluxLoHz,
      hiHz: this.dspConfig.fluxHiHz,
    });
    this.fluxDetector = fluxDetector;
    let lastLevelEmitMs = 0;

    this.cleanupLoop = startVisibilityAwareRafLoop(
      () => this.analysers.length > 0,
      () => {
        lastLevelEmitMs = this.processAudioFrame(
          ctx,
          fftSize,
          channelBuffers,
          freqByteBuf,
          freqLinearBuf,
          fluxDetector,
          lastLevelEmitMs,
        );
      },
    );
  }

  private processAudioFrame(
    ctx: AudioContext,
    fftSize: number,
    channelBuffers: Float32Array<ArrayBuffer>[],
    freqByteBuf: Uint8Array<ArrayBuffer>,
    freqLinearBuf: Float32Array,
    fluxDetector: SpectralFluxOnsetDetector,
    lastLevelEmitMs: number,
  ): number {
    for (let ch = 0; ch < this.analysers.length; ch++) {
      this.analysers[ch]!.getFloatTimeDomainData(channelBuffers[ch]!);
    }
    const buffer = selectChannelBuffer(channelBuffers, this.snapshot.channelMode);
    const activeIdx = Math.max(0, channelBuffers.findIndex((b) => b === buffer));
    if (this.polyWorklet && this.splitter && activeIdx !== this.polyChannelIdx) {
      try {
        this.splitter.disconnect(this.polyWorklet.node, this.polyChannelIdx);
      } catch {
        // Ignore if not connected on old index.
      }
      try {
        this.splitter.connect(this.polyWorklet.node, activeIdx);
        this.polyChannelIdx = activeIdx;
      } catch {
        // Ignore invalid channel index.
      }
    }
    const activeAnalyser = this.analysers[activeIdx] ?? this.analysers[0]!;

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < buffer.length; i++) {
      const sample = buffer[i] ?? 0;
      sumSq += sample * sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, buffer.length));
    const normalizedLevel = Math.min(1, Math.round((peak / 0.18) * 100) / 100);
    const nowMs = performance.now();

    if (this.onsetListeners.size > 0) {
      activeAnalyser.getByteFrequencyData(freqByteBuf);
      for (let i = 0; i < freqByteBuf.length; i++) {
        freqLinearBuf[i] = (freqByteBuf[i] ?? 0) / 255;
      }
      const onset = fluxDetector.processLinearSpectrum(freqLinearBuf, ctx.sampleRate, fftSize, nowMs, rms);
      if (onset.isOnset) {
        this.onsetListeners.forEach((fn) => fn(nowMs - 22, Math.max(peak, onset.strength * 0.1)));
      }
    }
    if (this.frameListeners.size > 0 && rms >= MIN_RMS) {
      this.frameListeners.forEach((fn) => fn(buffer, ctx.sampleRate, nowMs - 28));
    }

    const detected = rms > MIN_RMS
      ? detectDecimatedGuitarPitch(buffer, ctx.sampleRate, MIN_RMS, this.dspConfig.minPitchHz)
      : null;
    const pitch: TunerPitch | null = detected
      ? { midiNote: detected.midiNote, frequency: detected.frequency, cents: detected.cents }
      : null;

    const levelChanged =
      nowMs - lastLevelEmitMs >= 80 && Math.abs(normalizedLevel - this.snapshot.inputLevel) >= 0.03;
    if (pitch || this.snapshot.pitch || levelChanged) {
      this.update({ pitch, inputLevel: normalizedLevel });
      return levelChanged ? nowMs : lastLevelEmitMs;
    }
    return lastLevelEmitMs;
  }

  private teardown(): void {
    this.cleanupLoop?.();
    this.cleanupLoop = null;
    this.releaseInputLease?.();
    this.releaseInputLease = null;
    stopMediaStream(this.stream);
    this.stream = null;
    this.releaseRecordSessionLease?.();
    this.releaseRecordSessionLease = null;
    disconnectAudioNode(this.splitter);
    this.splitter = null;
    this.analysers.forEach((a) => disconnectAudioNode(a));
    this.analysers = [];
    this.activeCtx = null;
    this.fluxDetector = null;
    disconnectAudioNode(this.source);
    this.source = null;
    this.disposePolyWorklet();
    this.polyChannelIdx = 0;
    this.polyListeners.forEach((fn) => fn(null));
  }

  private update(patch: Partial<TunerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}

export const tunerEngine = new TunerEngine();

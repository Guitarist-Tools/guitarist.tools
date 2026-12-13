import { deriveAudioInputConfig, type AudioInputDspConfig } from '../domain/dspConfig';
import { getSharedAudioContext } from './audioContext';
import {
  findBetterGuitarInterfaceId,
  isValidWebChannelMode,
  resolvePreferredInputDeviceId,
  selectChannelBuffer,
  type WebInputChannelMode,
} from './channelSelection';
import {
  detectDecimatedGuitarPitch,
  SpectralFluxOnsetDetector,
} from './harmonicComb';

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
}

export type TunerOnsetListener = (atMs: number, strength: number) => void;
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
  try {
    return window.localStorage.getItem(STORAGE_DEVICE_ID) ?? '';
  } catch {
    return '';
  }
}

function saveDeviceId(deviceId: string): void {
  try {
    if (deviceId) window.localStorage.setItem(STORAGE_DEVICE_ID, deviceId);
    else window.localStorage.removeItem(STORAGE_DEVICE_ID);
  } catch {
    // Storage failures fail gracefully.
  }
}

function readSavedChannelMode(): WebInputChannelMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_CHANNEL_MODE);
    if (isValidWebChannelMode(raw)) return raw;
  } catch {
    // Ignore storage read errors.
  }
  return 'auto';
}

function saveChannelMode(mode: WebInputChannelMode): void {
  try {
    window.localStorage.setItem(STORAGE_CHANNEL_MODE, mode);
  } catch {
    // Storage failures fail gracefully.
  }
}

function mapAudioError(err: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Audio input is not supported in this browser.';
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone permission was blocked. Allow microphone access in browser settings.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No audio input device found. Connect a microphone or audio interface.';
  }
  return 'Could not connect to the audio input.';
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
    channelMode: readSavedChannelMode(),
    inputLevel: 0,
    pitch: null,
  };
  private listeners = new Set<() => void>();
  private onsetListeners = new Set<TunerOnsetListener>();
  private frameListeners = new Set<TunerAudioFrameListener>();
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private analysers: AnalyserNode[] = [];
  private activeCtx: AudioContext | null = null;
  private activeFftSize = 4096;
  private dspConfig: AudioInputDspConfig = deriveAudioInputConfig('guitar');
  private fluxDetector: SpectralFluxOnsetDetector | null = null;
  private rafId: number | null = null;
  private cleanupLoop: (() => void) | null = null;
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
        if (this.cleanupLoop !== null || this.rafId !== null) {
          this.cleanupLoop?.();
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
    if (this.snapshot.status === 'connecting') return;
    const epoch = ++this.connectEpoch;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Continue; getUserMedia grant may still allow resume below.
      }
    }
    if (epoch !== this.connectEpoch) return;

    this.teardown();
    this.update({ status: 'connecting', error: null, inputLevel: 0 });

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      const targetDeviceId = await resolvePreferredInputDeviceId(deviceId);
      if (epoch !== this.connectEpoch) return;

      const openStream = (id: string) =>
        navigator.mediaDevices.getUserMedia({
          audio: {
            ...(id ? { deviceId: { ideal: id } } : {}),
            channelCount: { ideal: MAX_ANALYSED_CHANNELS },
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression: false,
          },
        });

      const acquiredStream = await openStream(targetDeviceId);
      if (epoch !== this.connectEpoch) {
        acquiredStream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = acquiredStream;

      const allDevices = await navigator.mediaDevices.enumerateDevices();
      // Disconnect already released this stream. A newer lease may own another one.
      if (epoch !== this.connectEpoch) return;
      const inputs = allDevices.filter((d) => d.kind === 'audioinput');
      let track = this.stream.getAudioTracks()[0];
      let activeId = track?.getSettings().deviceId ?? targetDeviceId;

      if (!deviceId) {
        const betterId = findBetterGuitarInterfaceId(inputs, activeId);
        if (betterId) {
          this.stream.getTracks().forEach((t) => t.stop());
          const upgradedStream = await openStream(betterId);
          if (epoch !== this.connectEpoch) {
            upgradedStream.getTracks().forEach((t) => t.stop());
            return;
          }
          this.stream = upgradedStream;
          track = this.stream.getAudioTracks()[0];
          activeId = track?.getSettings().deviceId ?? betterId;
        }
      }

      const matchedDev = inputs.find((d) => d.deviceId === activeId);
      const activeDeviceLabel = matchedDev?.label || track?.label || null;

      this.source = ctx.createMediaStreamSource(this.stream);
      const detectedChannelCount = Math.max(
        1,
        track?.getSettings().channelCount ?? this.source.channelCount ?? 1,
      );
      this.attachChannelAnalysers(ctx, detectedChannelCount);

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      this.update({
        status: 'connected',
        devices: inputs,
        selectedDeviceId: activeId,
        activeDeviceLabel,
        detectedChannelCount,
        inputLevel: 0,
      });
      this.startLoop(ctx);
    } catch (err) {
      if (epoch !== this.connectEpoch) return;
      this.teardown();
      this.update({
        status: 'error',
        error: mapAudioError(err),
        pitch: null,
        activeDeviceLabel: null,
        detectedChannelCount: 1,
        inputLevel: 0,
      });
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
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'error') {
      void this.connect(deviceId);
    }
  }

  public setChannelMode(mode: WebInputChannelMode): void {
    saveChannelMode(mode);
    this.update({ channelMode: mode });
  }

  private attachChannelAnalysers(ctx: AudioContext, channelCount: number): void {
    if (!this.source) return;
    this.activeCtx = ctx;
    this.activeFftSize = this.dspConfig.analyserFftSizeForSampleRate(ctx.sampleRate);
    const chCount = Math.min(MAX_ANALYSED_CHANNELS, Math.max(1, channelCount));
    const splitter = ctx.createChannelSplitter(chCount);
    splitter.channelCount = chCount;
    splitter.channelCountMode = 'explicit';
    splitter.channelInterpretation = 'discrete';
    this.source.connect(splitter);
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

    const scheduleTick = () => {
      if (this.rafId !== null || this.analysers.length === 0) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      this.rafId = window.requestAnimationFrame(tick);
    };

    const tick = () => {
      this.rafId = null;
      if (this.analysers.length === 0) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      for (let ch = 0; ch < this.analysers.length; ch++) {
        this.analysers[ch]!.getFloatTimeDomainData(channelBuffers[ch]!);
      }
      const buffer = selectChannelBuffer(channelBuffers, this.snapshot.channelMode);
      const activeIdx = Math.max(0, channelBuffers.findIndex((b) => b === buffer));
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
        const onset = fluxDetector.processLinearSpectrum(
          freqLinearBuf,
          ctx.sampleRate,
          fftSize,
          nowMs,
          rms,
        );
        if (onset.isOnset) {
          this.onsetListeners.forEach((fn) => fn(nowMs - 22, Math.max(peak, onset.strength * 0.1)));
        }
      }

      if (this.frameListeners.size > 0 && rms >= MIN_RMS) {
        this.frameListeners.forEach((fn) => fn(buffer, ctx.sampleRate, nowMs - 28));
      }

      let pitch: TunerPitch | null = null;
      if (rms > MIN_RMS) {
        const detected = detectDecimatedGuitarPitch(
          buffer,
          ctx.sampleRate,
          MIN_RMS,
          this.dspConfig.minPitchHz,
        );
        if (detected) {
          pitch = {
            midiNote: detected.midiNote,
            frequency: detected.frequency,
            cents: detected.cents,
          };
        }
      }

      const levelChanged =
        nowMs - lastLevelEmitMs >= 80 && Math.abs(normalizedLevel - this.snapshot.inputLevel) >= 0.03;
      if (pitch || this.snapshot.pitch || levelChanged) {
        if (levelChanged) lastLevelEmitMs = nowMs;
        this.update({ pitch, inputLevel: normalizedLevel });
      }
      scheduleTick();
    };

    const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (this.rafId !== null) {
          window.cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      } else {
        scheduleTick();
      }
    };
    if (hasDoc) {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    this.cleanupLoop = () => {
      if (hasDoc) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };
    scheduleTick();
  }

  private teardown(): void {
    this.cleanupLoop?.();
    this.cleanupLoop = null;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.splitter?.disconnect();
    this.splitter = null;
    this.analysers.forEach((a) => a.disconnect());
    this.analysers = [];
    this.activeCtx = null;
    this.fluxDetector = null;
    this.source?.disconnect();
    this.source = null;
  }

  private update(patch: Partial<TunerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}

export const tunerEngine = new TunerEngine();

import { getSharedAudioContext } from './audioContext';
import { selectChannelBuffer, type WebInputChannelMode } from './channelSelection';
import { ONSET_WORKLET_SOURCE } from './onsetWorkletSource';
import { acquireAudioInputLease } from './playbackClock';
import { acquireWebAudioRecordSessionLease } from './webAudioSession';
import {
  acquirePreferredAudioStream,
  disconnectAudioNode,
  mapMediaInputError,
  readClampedStoredNumber,
  readStoredChannelMode,
  startVisibilityAwareRafLoop,
  stopMediaStream,
  writeStoredString,
} from './webAudioInputHelpers';

export type InputChannelMode = WebInputChannelMode;

export interface RhythmInputSnapshot {
  status: 'idle' | 'connecting' | 'connected' | 'error';
  error: string | null;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  threshold: number;
  latencyMs: number;
  detectedChannelCount: number;
  channelMode: InputChannelMode;
  engineMode: 'worklet' | 'analyser' | 'idle';
  hardwareLatencyMs: number;
  sampleRate: number;
}

export type RhythmFrameListener = (rms: number, peak: number, audioTime: number) => void;
export type RhythmAttackListener = (compensatedAudioTime: number, strength: number, rawAudioTime: number) => void;

const STORAGE_THRESHOLD = 'gt_rhythm_threshold';
const STORAGE_LATENCY = 'gt_rhythm_latency_ms';
const STORAGE_CHANNEL_MODE = 'gt_rhythm_channel_mode';
const THRESHOLD_MIN = 0.01;
const THRESHOLD_MAX = 0.25;
const DEFAULT_THRESHOLD = 0.045;
const LATENCY_MS_MIN = -80;
const LATENCY_MS_MAX = 180;
const DEFAULT_LATENCY_MS = 25;
const IDEAL_CHANNELS = 4;

/** Clamps and rounds onset detection threshold into `[0.01, 0.25]`. */
export function clampRhythmThreshold(value: number, fallback = DEFAULT_THRESHOLD): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(THRESHOLD_MIN, Math.min(THRESHOLD_MAX, Math.round(value * 1000) / 1000));
}

/** Clamps and rounds input latency offset in ms into `[-80, 180]`. */
export function clampRhythmLatencyMs(ms: number, fallback = DEFAULT_LATENCY_MS): number {
  if (!Number.isFinite(ms)) return fallback;
  return Math.max(LATENCY_MS_MIN, Math.min(LATENCY_MS_MAX, Math.round(ms) || 0));
}

function disposeWorkletNode(
  node: AudioWorkletNode | null,
  silentGain: GainNode | null,
): void {
  if (node) {
    try {
      node.port.postMessage({ type: 'dispose' });
    } catch {
      // Ignore port dispose errors during failed worklet setup.
    }
    try {
      node.port.onmessage = null;
      if (typeof node.port.close === 'function') {
        node.port.close();
      }
    } catch {
      // Ignore port close errors during failed worklet setup.
    }
    disconnectAudioNode(node);
  }
  disconnectAudioNode(silentGain);
}

/**
 * Low-latency guitar onset & envelope engine powered by AudioWorklet (128-sample / 2.67ms @ 48kHz),
 * with multi-channel support for USB-C audio interfaces like Fractal AM4 (Ch 1-2 Wet / Ch 3-4 Dry DI).
 */
export class RhythmInputEngine {
  private snapshot: RhythmInputSnapshot = {
    status: 'idle',
    error: null,
    devices: [],
    selectedDeviceId: '',
    threshold: readClampedStoredNumber(STORAGE_THRESHOLD, DEFAULT_THRESHOLD, clampRhythmThreshold),
    latencyMs: readClampedStoredNumber(STORAGE_LATENCY, DEFAULT_LATENCY_MS, clampRhythmLatencyMs),
    detectedChannelCount: 1,
    channelMode: readStoredChannelMode(STORAGE_CHANNEL_MODE),
    engineMode: 'idle',
    hardwareLatencyMs: 0,
    sampleRate: 48000,
  };

  private stateListeners = new Set<() => void>();
  private frameListeners = new Set<RhythmFrameListener>();
  private attackListeners = new Set<RhythmAttackListener>();

  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;
  private fallbackSplitter: ChannelSplitterNode | null = null;
  private fallbackAnalysers: AnalyserNode[] = [];
  private cleanupLoop: (() => void) | null = null;
  private releaseInputLease: (() => void) | null = null;
  private releaseRecordSessionLease: (() => void) | null = null;
  private workletLoadedCtx: WeakSet<AudioContext> = new WeakSet();
  private minDebounceSec = 0.045;
  private onsetProfile: 'guitar' | 'bass' = 'guitar';
  private connectEpoch = 0;

  public getSnapshot = (): RhythmInputSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };

  public onFrame = (listener: RhythmFrameListener): (() => void) => {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  };

  public onAttack = (listener: RhythmAttackListener): (() => void) => {
    this.attackListeners.add(listener);
    return () => this.attackListeners.delete(listener);
  };

  public setMinDebounceSec(sec: number): void {
    this.minDebounceSec = Math.max(0.028, Math.min(0.12, sec));
    this.workletNode?.port.postMessage({ minDebounceSec: this.minDebounceSec });
  }

  public setOnsetProfile(profile: 'guitar' | 'bass'): void {
    this.onsetProfile = profile;
    this.workletNode?.port.postMessage({ onsetProfile: profile });
  }

  public setThreshold(value: number): void {
    const clamped = clampRhythmThreshold(value, this.snapshot.threshold);
    writeStoredString(STORAGE_THRESHOLD, String(clamped));
    this.workletNode?.port.postMessage({ threshold: clamped });
    this.update({ threshold: clamped });
  }

  public setLatencyMs(ms: number): void {
    const clamped = clampRhythmLatencyMs(ms, this.snapshot.latencyMs);
    writeStoredString(STORAGE_LATENCY, String(clamped));
    this.update({ latencyMs: clamped });
  }

  public setChannelMode(mode: InputChannelMode): void {
    writeStoredString(STORAGE_CHANNEL_MODE, mode);
    this.workletNode?.port.postMessage({ channelMode: mode });
    this.update({ channelMode: mode });
  }

  public async connect(deviceId = this.snapshot.selectedDeviceId): Promise<void> {
    const epoch = ++this.connectEpoch;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') void ctx.resume();

    this.teardown();
    this.update({ status: 'connecting', error: null });

    let activeStream: MediaStream | null = null;
    let localSource: MediaStreamAudioSourceNode | null = null;
    let localRecordSessionLease: (() => void) | null = null;

    try {
      localRecordSessionLease = acquireWebAudioRecordSessionLease();
      const acquired = await acquirePreferredAudioStream({
        requestedDeviceId: deviceId,
        idealChannelCount: IDEAL_CHANNELS,
        isStale: () => epoch !== this.connectEpoch,
      });
      if (!acquired || epoch !== this.connectEpoch) {
        stopMediaStream(acquired?.stream ?? null);
        return;
      }

      activeStream = acquired.stream;
      localSource = ctx.createMediaStreamSource(activeStream);
      const detectedChannels = Math.max(
        1,
        acquired.trackChannelCount ?? localSource.channelCount ?? 1,
      );
      const hwLatencyMs = Math.round(((ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0)) * 1000);
      const usedWorklet = await this.attachWorklet(ctx, localSource, detectedChannels, epoch);
      if (epoch !== this.connectEpoch) {
        disconnectAudioNode(localSource);
        stopMediaStream(activeStream);
        return;
      }

      this.releaseInputLease = acquireAudioInputLease(ctx);
      this.releaseRecordSessionLease = localRecordSessionLease;
      localRecordSessionLease = null;
      this.stream = activeStream;
      this.source = localSource;
      if (!usedWorklet) {
        this.attachFallbackAnalyser(ctx, detectedChannels);
      }

      this.update({
        status: 'connected',
        devices: acquired.devices,
        selectedDeviceId: acquired.activeId,
        detectedChannelCount: detectedChannels,
        engineMode: usedWorklet ? 'worklet' : 'analyser',
        hardwareLatencyMs: hwLatencyMs,
        sampleRate: ctx.sampleRate,
      });
    } catch (err) {
      disconnectAudioNode(localSource);
      stopMediaStream(activeStream);
      if (epoch !== this.connectEpoch) return;
      this.teardown();
      this.update({
        status: 'error',
        error: mapMediaInputError(err, 'No microphone or audio interface detected.'),
        engineMode: 'idle',
      });
    } finally {
      localRecordSessionLease?.();
    }
  }

  public disconnect(): void {
    this.connectEpoch += 1;
    this.teardown();
    this.update({ status: 'idle', error: null, engineMode: 'idle' });
  }

  public selectDevice(deviceId: string): void {
    this.update({ selectedDeviceId: deviceId });
    if (
      this.snapshot.status === 'connected' ||
      this.snapshot.status === 'connecting' ||
      this.snapshot.status === 'error'
    ) {
      void this.connect(deviceId);
    }
  }

  private async ensureWorkletModuleLoaded(ctx: AudioContext): Promise<void> {
    if (this.workletLoadedCtx.has(ctx)) return;
    const blob = new Blob([ONSET_WORKLET_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(url);
      this.workletLoadedCtx.add(ctx);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private async attachWorklet(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode,
    channelCount: number,
    epoch: number,
  ): Promise<boolean> {
    if (!ctx.audioWorklet) return false;
    let node: AudioWorkletNode | null = null;
    let silentGain: GainNode | null = null;
    try {
      await this.ensureWorkletModuleLoaded(ctx);
      if (epoch !== this.connectEpoch) return false;
      node = new AudioWorkletNode(ctx, 'guitar-onset-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: Math.max(1, channelCount),
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete',
      });
      this.configureWorkletNode(node);

      // Zero-gain sink keeps Web Audio pulling the worklet graph without monitoring feedback.
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(node);
      node.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.silentGain = silentGain;
      this.workletNode = node;
      return true;
    } catch {
      disposeWorkletNode(node, silentGain);
      return false;
    }
  }

  private configureWorkletNode(node: AudioWorkletNode): void {
    node.port.postMessage({
      threshold: this.snapshot.threshold,
      minDebounceSec: this.minDebounceSec,
      channelMode: this.snapshot.channelMode,
      onsetProfile: this.onsetProfile,
    });
    node.port.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type: 'frame'; rms: number; peak: number; audioTime: number }
        | { type: 'attack'; audioTime: number; strength: number };
      if (!msg) return;
      if (msg.type === 'frame') {
        this.frameListeners.forEach((fn) => fn(msg.rms, msg.peak, msg.audioTime));
      } else if (msg.type === 'attack') {
        const compensated = msg.audioTime - this.snapshot.latencyMs / 1000;
        this.attackListeners.forEach((fn) => fn(compensated, msg.strength, msg.audioTime));
      }
    };
  }

  private attachFallbackAnalyser(ctx: AudioContext, channelCount: number): void {
    this.cleanupLoop?.();
    this.cleanupLoop = null;
    if (!this.source) return;
    const chCount = Math.min(IDEAL_CHANNELS, Math.max(1, channelCount));
    const splitter = ctx.createChannelSplitter(chCount);
    splitter.channelCount = chCount;
    splitter.channelCountMode = 'explicit';
    splitter.channelInterpretation = 'discrete';
    this.source.connect(splitter);
    this.fallbackSplitter = splitter;

    const analysers: AnalyserNode[] = [];
    const buffers: Float32Array<ArrayBuffer>[] = [];
    for (let ch = 0; ch < chCount; ch++) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      splitter.connect(analyser, ch);
      analysers.push(analyser);
      buffers.push(new Float32Array(new ArrayBuffer(analyser.fftSize * 4)));
    }
    this.fallbackAnalysers = analysers;

    let prevRms = 0;
    let lastAttack = -Infinity;
    this.cleanupLoop = startVisibilityAwareRafLoop(
      () => this.fallbackAnalysers.length > 0,
      () => {
        for (let ch = 0; ch < this.fallbackAnalysers.length; ch++) {
          this.fallbackAnalysers[ch]!.getFloatTimeDomainData(buffers[ch]!);
        }
        const buf = selectChannelBuffer(buffers, this.snapshot.channelMode);
        const { rms, peak } = computeFrameRmsAndPeak(buf);
        const now = ctx.currentTime;
        this.frameListeners.forEach((fn) => fn(rms, peak, now));
        if (rms >= this.snapshot.threshold && rms > prevRms * 1.35 && now - lastAttack >= this.minDebounceSec) {
          lastAttack = now;
          const compensated = now - this.snapshot.latencyMs / 1000;
          this.attackListeners.forEach((fn) => fn(compensated, Math.min(1, rms * 4), now));
        }
        prevRms = rms;
      },
    );
  }

  private teardown(): void {
    this.cleanupLoop?.();
    this.cleanupLoop = null;
    this.releaseInputLease?.();
    this.releaseInputLease = null;
    disposeWorkletNode(this.workletNode, this.silentGain);
    this.workletNode = null;
    this.silentGain = null;
    disconnectAudioNode(this.fallbackSplitter);
    this.fallbackSplitter = null;
    this.fallbackAnalysers.forEach((a) => disconnectAudioNode(a));
    this.fallbackAnalysers = [];
    disconnectAudioNode(this.source);
    this.source = null;
    stopMediaStream(this.stream);
    this.stream = null;
    this.releaseRecordSessionLease?.();
    this.releaseRecordSessionLease = null;
  }

  private update(patch: Partial<RhythmInputSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.stateListeners.forEach((l) => l());
  }
}

function computeFrameRmsAndPeak(buf: Float32Array): { rms: number; peak: number } {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const s = buf[i] ?? 0;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    sumSq += s * s;
  }
  return { rms: Math.sqrt(sumSq / Math.max(1, buf.length)), peak };
}

export const rhythmInput = new RhythmInputEngine();

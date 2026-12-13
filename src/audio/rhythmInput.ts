import { getSharedAudioContext } from './audioContext';
import {
  findBetterGuitarInterfaceId,
  isValidWebChannelMode,
  resolvePreferredInputDeviceId,
  selectChannelBuffer,
  type WebInputChannelMode,
} from './channelSelection';
import { ONSET_WORKLET_SOURCE } from './onsetWorkletSource';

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

function readNumber(key: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const val = raw !== null ? Number(raw) : NaN;
    return Number.isFinite(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

function readChannelMode(): InputChannelMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_CHANNEL_MODE);
    if (isValidWebChannelMode(raw)) return raw;
  } catch {
    // Ignore storage read errors.
  }
  return 'auto';
}

function writeString(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage failures fail gracefully.
  }
}

function mapInputError(err: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Audio input is not supported in this browser.';
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone permission was blocked. Allow microphone access in browser settings.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone or audio interface detected.';
  }
  return 'Could not connect to the audio input.';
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
    threshold: readNumber(STORAGE_THRESHOLD, 0.045),
    latencyMs: readNumber(STORAGE_LATENCY, 25),
    detectedChannelCount: 1,
    channelMode: readChannelMode(),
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
  private rafId: number | null = null;
  private cleanupLoop: (() => void) | null = null;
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
    const clamped = Math.max(0.01, Math.min(0.25, Math.round(value * 1000) / 1000));
    writeString(STORAGE_THRESHOLD, String(clamped));
    this.workletNode?.port.postMessage({ threshold: clamped });
    this.update({ threshold: clamped });
  }

  public setLatencyMs(ms: number): void {
    const clamped = Math.max(-80, Math.min(180, Math.round(ms)));
    writeString(STORAGE_LATENCY, String(clamped));
    this.update({ latencyMs: clamped });
  }

  public setChannelMode(mode: InputChannelMode): void {
    writeString(STORAGE_CHANNEL_MODE, mode);
    this.workletNode?.port.postMessage({ channelMode: mode });
    this.update({ channelMode: mode });
  }

  public async connect(deviceId = this.snapshot.selectedDeviceId): Promise<void> {
    if (this.snapshot.status === 'connecting') return;
    const epoch = ++this.connectEpoch;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') void ctx.resume();

    this.teardown();
    this.update({ status: 'connecting', error: null });

    let activeStream: MediaStream | null = null;
    let localSource: MediaStreamAudioSourceNode | null = null;
    const stopStream = (stream: MediaStream | null) => {
      stream?.getTracks().forEach((t) => t.stop());
    };
    const disconnectSource = (source: MediaStreamAudioSourceNode | null) => {
      try {
        source?.disconnect();
      } catch {
        // Ignore stale source disconnect errors.
      }
    };

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      const targetDeviceId = await resolvePreferredInputDeviceId(deviceId);
      if (epoch !== this.connectEpoch) return;

      const openStream = (id: string) =>
        navigator.mediaDevices.getUserMedia({
          audio: {
            ...(id ? { deviceId: { ideal: id } } : {}),
            channelCount: { ideal: 4 },
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression: false,
          },
        });

      // Request up to 4 channels so USB interfaces (Focusrite Scarlett, Fractal AM4, etc.) expose all inputs.
      activeStream = await openStream(targetDeviceId);
      if (epoch !== this.connectEpoch) {
        stopStream(activeStream);
        return;
      }

      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      if (epoch !== this.connectEpoch) {
        stopStream(activeStream);
        return;
      }
      let trackSettings = activeStream.getAudioTracks()[0]?.getSettings();
      let activeId = trackSettings?.deviceId ?? targetDeviceId;

      if (!deviceId) {
        const betterId = findBetterGuitarInterfaceId(devices, activeId);
        if (betterId) {
          stopStream(activeStream);
          activeStream = null;
          const upgradedStream = await openStream(betterId);
          if (epoch !== this.connectEpoch) {
            stopStream(upgradedStream);
            return;
          }
          activeStream = upgradedStream;
          trackSettings = activeStream.getAudioTracks()[0]?.getSettings();
          activeId = trackSettings?.deviceId ?? betterId;
        }
      }

      localSource = ctx.createMediaStreamSource(activeStream);
      const detectedChannels = Math.max(1, trackSettings?.channelCount ?? localSource.channelCount ?? 1);
      const hwLatencyMs = Math.round(((ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0)) * 1000);
      const usedWorklet = await this.attachWorklet(ctx, localSource, detectedChannels, epoch);
      if (epoch !== this.connectEpoch) {
        disconnectSource(localSource);
        stopStream(activeStream);
        return;
      }

      this.stream = activeStream;
      this.source = localSource;
      if (!usedWorklet) {
        this.attachFallbackAnalyser(ctx, detectedChannels);
      }

      this.update({
        status: 'connected',
        devices,
        selectedDeviceId: activeId,
        detectedChannelCount: detectedChannels,
        engineMode: usedWorklet ? 'worklet' : 'analyser',
        hardwareLatencyMs: hwLatencyMs,
        sampleRate: ctx.sampleRate,
      });
    } catch (err) {
      disconnectSource(localSource);
      stopStream(activeStream);
      if (epoch !== this.connectEpoch) return;
      this.teardown();
      this.update({ status: 'error', error: mapInputError(err), engineMode: 'idle' });
    }
  }

  public disconnect(): void {
    this.connectEpoch += 1;
    this.teardown();
    this.update({ status: 'idle', error: null, engineMode: 'idle' });
  }

  public selectDevice(deviceId: string): void {
    this.update({ selectedDeviceId: deviceId });
    if (this.snapshot.status === 'connected') {
      void this.connect(deviceId);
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
      if (!this.workletLoadedCtx.has(ctx)) {
        const blob = new Blob([ONSET_WORKLET_SOURCE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(url);
          this.workletLoadedCtx.add(ctx);
        } finally {
          URL.revokeObjectURL(url);
        }
      }

      if (epoch !== this.connectEpoch) return false;
      node = new AudioWorkletNode(ctx, 'guitar-onset-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: Math.max(1, channelCount),
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete',
      });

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

      // Connect through a zero-gain sink so Web Audio keeps pulling the worklet graph without monitoring feedback.
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(node);
      node.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.silentGain = silentGain;
      this.workletNode = node;
      return true;
    } catch {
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
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors during failed worklet setup.
        }
      }
      try {
        silentGain?.disconnect();
      } catch {
        // Ignore disconnect errors during failed worklet setup.
      }
      return false;
    }
  }

  private attachFallbackAnalyser(ctx: AudioContext, channelCount: number): void {
    this.cleanupLoop?.();
    this.cleanupLoop = null;
    if (!this.source) return;
    const chCount = Math.min(4, Math.max(1, channelCount));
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

    const scheduleTick = () => {
      if (this.rafId !== null || this.fallbackAnalysers.length === 0) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      this.rafId = window.requestAnimationFrame(tick);
    };

    const tick = () => {
      this.rafId = null;
      if (this.fallbackAnalysers.length === 0) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      for (let ch = 0; ch < this.fallbackAnalysers.length; ch++) {
        this.fallbackAnalysers[ch]!.getFloatTimeDomainData(buffers[ch]!);
      }
      const buf = selectChannelBuffer(buffers, this.snapshot.channelMode);
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const s = buf[i] ?? 0;
        if (Math.abs(s) > peak) peak = Math.abs(s);
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, buf.length));
      const now = ctx.currentTime;
      this.frameListeners.forEach((fn) => fn(rms, peak, now));
      if (rms >= this.snapshot.threshold && rms > prevRms * 1.35 && now - lastAttack >= this.minDebounceSec) {
        lastAttack = now;
        const compensated = now - this.snapshot.latencyMs / 1000;
        this.attackListeners.forEach((fn) => fn(compensated, Math.min(1, rms * 4), now));
      }
      prevRms = rms;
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
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'dispose' });
        this.workletNode.port.onmessage = null;
        this.workletNode.port.close();
        this.workletNode.disconnect();
      } catch {
        // Ignore teardown errors
      }
      this.workletNode = null;
    }
    this.silentGain?.disconnect();
    this.silentGain = null;
    this.fallbackSplitter?.disconnect();
    this.fallbackSplitter = null;
    this.fallbackAnalysers.forEach((a) => a.disconnect());
    this.fallbackAnalysers = [];
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private update(patch: Partial<RhythmInputSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.stateListeners.forEach((l) => l());
  }
}

export const rhythmInput = new RhythmInputEngine();

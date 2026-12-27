import './namWorkletPolyfill';
import { createNamModule, NamWasmModule } from '@opendaw/nam-wasm';

// Minimal ambient declarations for the AudioWorkletGlobalScope
declare const sampleRate: number;
declare function registerProcessor(name: string, processorCtor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: Record<string, unknown> });
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

type WorkletInMsg =
  | { type: 'loadModel'; modelJson: string; requestId: number }
  | { type: 'unloadModel' }
  | {
      type: 'setParams';
      inputDb: number;
      outputDb: number;
      normalize: boolean;
      gateThresholdDb: number;
      enabled: boolean;
      stereoMode: boolean;
    }
  | { type: 'reset' }
  | { type: 'dispose' };

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Real-time Dual-Mono Stereo Neural Amp Modeler (NAM) AudioWorkletProcessor powered by
 * Steven Atkinson's NeuralAmpModelerCore compiled to WebAssembly (@opendaw/nam-wasm).
 * Supports independent Left/Right neural amp instances for authentic stereo double-tracking.
 */
export class NamAudioWorkletProcessor extends AudioWorkletProcessor {
  private nam: NamWasmModule | null = null;
  private readonly monoOnly: boolean;
  private instanceL = -1;
  private instanceR = -1;
  private disposed = false;
  private pendingModel: { modelJson: string; requestId: number } | null = null;

  private enabled = true;
  private stereoMode = true;
  private inputGain = 1.0;
  private outputGain = 1.0;
  private normalize = true;
  private loudnessCompGain = 1.0;
  private gateThresholdLin = 0;
  private gateEnvL = 0;
  private gateEnvR = 0;
  private dcPrevInL = 0;
  private dcPrevOutL = 0;
  private dcPrevInR = 0;
  private dcPrevOutR = 0;
  private fadeInProgress = 0;
  private fadeInLength = 0;

  private inScratch = new Float32Array(128);
  private outScratch = new Float32Array(128);

  constructor(options?: { processorOptions?: Record<string, unknown> }) {
    super(options);
    const wasmBinary = options?.processorOptions?.wasmBinary as ArrayBuffer | undefined;
    this.monoOnly = Boolean(options?.processorOptions?.monoOnly);
    this.port.onmessage = (event: MessageEvent<WorkletInMsg>) => this.onMessage(event.data);
    void this.initWasm(wasmBinary);
  }

  private async initWasm(wasmBinary?: ArrayBuffer): Promise<void> {
    try {
      // Passing `locateFile` bypasses Emscripten's `new URL('nam.wasm', import.meta.url)`
      // so our pre-fetched `wasmBinary` instantiates directly with zero network/URL calls.
      const emModule = await createNamModule({
        ...(wasmBinary ? { wasmBinary } : {}),
        locateFile: (file: string) => file,
      });
      const nam = NamWasmModule.fromModule(emModule, 128);
      if (this.disposed) {
        nam.dispose();
        return;
      }
      nam.setSampleRate(sampleRate);
      nam.setMaxBufferSize(128);
      this.nam = nam;
      this.instanceL = nam.createInstance();
      this.instanceR = this.monoOnly ? -1 : nam.createInstance();
      this.port.postMessage({ type: 'ready', sampleRate });

      if (this.pendingModel) {
        const pending = this.pendingModel;
        this.pendingModel = null;
        this.applyModelLoad(pending.modelJson, pending.requestId);
      }
    } catch (err) {
      this.port.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private applyModelLoad(modelJson: string, requestId: number): void {
    if (!this.nam || this.instanceL < 0) {
      this.pendingModel = { modelJson, requestId };
      return;
    }
    try {
      const successL = Boolean(this.nam.loadModel(this.instanceL, modelJson));
      if (successL && this.instanceR >= 0) {
        this.nam.loadModel(this.instanceR, modelJson);
      }
      if (successL) {
        // Prewarm newly loaded WASM instances with silent blocks so JIT & WaveNet state settle
        // before `modelLoaded` signals readiness to the main thread.
        this.inScratch.fill(0);
        for (let w = 0; w < 4; w++) {
          this.nam.process(this.instanceL, this.inScratch, this.outScratch);
          if (this.instanceR >= 0 && this.nam.hasModel(this.instanceR)) {
            this.nam.process(this.instanceR, this.inScratch, this.outScratch);
          }
        }
      }
      const hasLoudness = successL && Boolean(this.nam.hasModelLoudness(this.instanceL));
      const loudnessDb = hasLoudness ? this.nam.getModelLoudness(this.instanceL) : -18;
      // Match standard NAM plugin -18 dB reference loudness when normalize is active
      this.loudnessCompGain = hasLoudness
        ? Math.max(0.12, Math.min(8.0, dbToLinear(-18 - loudnessDb)))
        : 1.0;
      this.resetFilterState();
      this.triggerSoftFadeIn();
      this.port.postMessage({ type: 'modelLoaded', requestId, success: successL, hasLoudness, loudnessDb });
    } catch (err) {
      this.port.postMessage({
        type: 'modelLoaded',
        requestId,
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private resetFilterState(): void {
    this.dcPrevInL = 0;
    this.dcPrevOutL = 0;
    this.dcPrevInR = 0;
    this.dcPrevOutR = 0;
    this.gateEnvL = 0;
    this.gateEnvR = 0;
  }

  private triggerSoftFadeIn(): void {
    // 14ms fade-in prevents DC/impulse clicks when switching models or re-enabling NAM
    this.fadeInLength = Math.max(64, Math.round(sampleRate * 0.014));
    this.fadeInProgress = 0;
  }

  private onMessage(msg: WorkletInMsg): void {
    switch (msg.type) {
      case 'loadModel':
        this.applyModelLoad(msg.modelJson, msg.requestId);
        break;
      case 'unloadModel':
        if (this.nam && this.instanceL >= 0) this.nam.unloadModel(this.instanceL);
        if (this.nam && this.instanceR >= 0) this.nam.unloadModel(this.instanceR);
        this.loudnessCompGain = 1.0;
        this.resetFilterState();
        this.triggerSoftFadeIn();
        break;
      case 'setParams': {
        const toggledEnable = this.enabled !== msg.enabled;
        this.enabled = msg.enabled;
        this.stereoMode = msg.stereoMode;
        this.inputGain = dbToLinear(Math.max(-24, Math.min(24, msg.inputDb)));
        this.outputGain = dbToLinear(Math.max(-24, Math.min(24, msg.outputDb)));
        this.normalize = msg.normalize;
        this.gateThresholdLin = msg.gateThresholdDb <= -79 ? 0 : dbToLinear(msg.gateThresholdDb);
        if (toggledEnable) this.triggerSoftFadeIn();
        break;
      }
      case 'reset':
        if (this.nam && this.instanceL >= 0) this.nam.reset(this.instanceL);
        if (this.nam && this.instanceR >= 0) this.nam.reset(this.instanceR);
        this.resetFilterState();
        this.triggerSoftFadeIn();
        break;
      case 'dispose':
        this.disposed = true;
        this.pendingModel = null;
        if (this.nam) {
          try {
            if (this.instanceL >= 0) {
              this.nam.unloadModel(this.instanceL);
              this.nam.destroyInstance(this.instanceL);
            }
            if (this.instanceR >= 0) {
              this.nam.unloadModel(this.instanceR);
              this.nam.destroyInstance(this.instanceR);
            }
            this.nam.dispose();
          } catch {
            // Ignore WASM teardown errors
          }
          this.nam = null;
        }
        this.instanceL = -1;
        this.instanceR = -1;
        this.port.onmessage = null;
        this.port.close?.();
        break;
    }
  }

  private prepareChannelInput(src: Float32Array, inView: Float32Array, isRight: boolean): void {
    const gateThr = this.gateThresholdLin;
    let gateEnv = isRight ? this.gateEnvR : this.gateEnvL;
    for (let i = 0; i < src.length; i++) {
      let s = src[i]! * this.inputGain;
      if (gateThr > 0) {
        const abs = Math.abs(s);
        gateEnv = abs > gateEnv ? 0.25 * abs + 0.75 * gateEnv : 0.996 * gateEnv;
        const gateGain = gateEnv >= gateThr ? 1 : (gateEnv / gateThr) * (gateEnv / gateThr);
        s *= gateGain;
      }
      inView[i] = s;
    }
    if (isRight) {
      this.gateEnvR = gateEnv;
    } else {
      this.gateEnvL = gateEnv;
    }
  }

  private writeChannelOutput(
    outView: Float32Array,
    dst: Float32Array,
    isRight: boolean,
    fadeStartPos: number,
  ): number {
    const totalOut = this.outputGain * (this.normalize ? this.loudnessCompGain : 1.0);
    // 1st-order DC blocker (~28 Hz @ 48 kHz) eliminates neural-net bias offsets that cause start/stop pops
    let prevIn = isRight ? this.dcPrevInR : this.dcPrevInL;
    let prevOut = isRight ? this.dcPrevOutR : this.dcPrevOutL;
    const dcAlpha = 0.996;
    const fadeLen = this.fadeInLength;
    let fadePos = fadeStartPos;

    for (let i = 0; i < dst.length; i++) {
      const raw = outView[i]! * totalOut;
      const clamped = Number.isFinite(raw) ? Math.max(-2.5, Math.min(2.5, raw)) : 0;
      const blocked = clamped - prevIn + dcAlpha * prevOut;
      prevIn = clamped;
      prevOut = blocked;
      const fadeGain = fadeLen > 0 && fadePos < fadeLen ? fadePos / fadeLen : 1;
      if (fadePos < fadeLen) fadePos++;
      dst[i] = blocked * fadeGain;
    }

    if (isRight) {
      this.dcPrevInR = prevIn;
      this.dcPrevOutR = prevOut;
    } else {
      this.dcPrevInL = prevIn;
      this.dcPrevOutL = prevOut;
    }
    return fadePos;
  }

  private processChannel(
    instanceId: number,
    src: Float32Array,
    dst: Float32Array,
    isRight: boolean,
    fadeStartPos: number,
  ): number {
    const n = src.length;
    const inView = n === this.inScratch.length ? this.inScratch : this.inScratch.subarray(0, n);
    const outView = n === this.outScratch.length ? this.outScratch : this.outScratch.subarray(0, n);

    this.prepareChannelInput(src, inView, isRight);
    this.nam!.process(instanceId, inView, outView);
    return this.writeChannelOutput(outView, dst, isRight, fadeStartPos);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.disposed) return false;
    const inBus = inputs[0];
    const outBus = outputs[0];
    const outL = outBus?.[0];
    const outR = outBus?.[1];
    if (!outL) return true;

    const inL = inBus?.[0];
    const inR = inBus?.[1];
    if (!inL) {
      outL.fill(0);
      outR?.fill(0);
      if (this.fadeInProgress < this.fadeInLength) {
        this.fadeInProgress = Math.min(this.fadeInLength, this.fadeInProgress + outL.length);
      }
      return true;
    }

    const n = inL.length;
    if (!this.enabled || !this.nam || this.instanceL < 0 || !this.nam.hasModel(this.instanceL)) {
      outL.set(inL);
      if (outR) outR.set(inR ?? inL);
      return true;
    }

    if (this.inScratch.length < n) {
      this.inScratch = new Float32Array(n);
      this.outScratch = new Float32Array(n);
      this.nam.setMaxBufferSize(n);
    }

    const fadeStart = this.fadeInProgress;
    const nextFadePos = this.processChannel(this.instanceL, inL, outL, false, fadeStart);

    if (outR) {
      const canRunRight =
        this.stereoMode &&
        inR !== undefined &&
        this.instanceR >= 0 &&
        this.nam.hasModel(this.instanceR);
      if (canRunRight) {
        this.processChannel(this.instanceR, inR, outR, true, fadeStart);
      } else {
        outR.set(outL);
      }
    }

    this.fadeInProgress = nextFadePos;
    return true;
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('nam-audio-processor', NamAudioWorkletProcessor);
}

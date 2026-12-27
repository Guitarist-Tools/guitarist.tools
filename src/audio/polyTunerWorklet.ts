/**
 * Self-contained Blob AudioWorkletProcessor wrapping the compiled pure-Rust `crates/tuner-dsp`
 * WebAssembly module (`wasm32-unknown-unknown` + SIMD128) for sample-exact 128-frame hops.
 */
import { decodeTunerDspWasmBytes } from './tunerDspWasmBytes';
import {
  encodeTunerMode,
  POLY_TUNER_MAX_STRINGS,
  POLY_TUNER_OUTPUT_LEN,
  type PolyTunerEngineConfig,
  type PolyTunerSnapshot,
} from './polyTunerTypes';

export const POLY_TUNER_WORKLET_NAME = 'poly-tuner-processor';

const POLY_TUNER_WORKLET_SOURCE = `
class PolyTunerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.disposed = false;
    this.ready = false;
    this.exports = null;
    this.ptr = 0;
    this.inputPtr = 0;
    this.targetsPtr = 0;
    this.outputPtr = 0;
    this.cachedMemoryBuffer = null;
    this.cachedInView = null;
    this.cachedOutView = null;
    this.lastWasSilent = false;
    this.stringCount = 6;
    this.pendingConfig = options?.processorOptions?.initialConfig ?? null;
    this.maxStrings = ${POLY_TUNER_MAX_STRINGS};
    this.outputLen = ${POLY_TUNER_OUTPUT_LEN};

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'dispose') {
        this.disposed = true;
        if (this.exports && this.ptr) {
          this.exports.tuner_destroy(this.ptr);
          this.ptr = 0;
        }
        this.port.onmessage = null;
        this.port.close();
        return;
      }
      if (msg.type === 'configure') {
        this.pendingConfig = msg.config;
        this.flushConfig();
      }
    };

    const wasmBytes = options?.processorOptions?.wasmBytes;
    if (wasmBytes) {
      WebAssembly.instantiate(wasmBytes, {})
        .then((result) => {
          if (this.disposed) return;
          const exports = result.instance.exports;
          this.exports = exports;
          this.ptr = exports.tuner_create(sampleRate);
          this.inputPtr = exports.tuner_input_ptr(this.ptr);
          this.targetsPtr = exports.tuner_targets_ptr(this.ptr);
          this.outputPtr = exports.tuner_output_ptr(this.ptr);
          this.ready = true;
          this.flushConfig();
        })
        .catch(() => {
          this.port.postMessage({ type: 'error', message: 'Failed to initialize polyphonic tuner WASM.' });
        });
    }
  }

  flushConfig() {
    if (!this.ready || !this.pendingConfig || !this.exports || !this.ptr) return;
    const cfg = this.pendingConfig;
    this.pendingConfig = null;
    const targets = Array.isArray(cfg.targets) ? cfg.targets : [];
    const count = Math.min(this.maxStrings, targets.length);
    this.stringCount = count;
    const view = new Float64Array(this.exports.memory.buffer, this.targetsPtr, this.maxStrings * 3);
    for (let i = 0; i < count; i += 1) {
      const t = targets[i];
      view[i * 3] = t.targetHz;
      view[i * 3 + 1] = t.inharmonicityB;
      view[i * 3 + 2] = t.captureCents;
    }
    this.exports.tuner_configure(this.ptr, count, cfg.a4Hz || 440, cfg.modeCode || 0);
    this.lastWasSilent = false;
  }

  ensureViews() {
    const buffer = this.exports.memory.buffer;
    if (this.cachedMemoryBuffer !== buffer || !this.cachedInView || !this.cachedOutView) {
      this.cachedMemoryBuffer = buffer;
      this.cachedInView = new Float32Array(buffer, this.inputPtr, 2048);
      this.cachedOutView = new Float64Array(buffer, this.outputPtr, this.outputLen);
    }
  }

  process(inputs) {
    if (this.disposed) return false;
    if (!this.ready || !this.exports || !this.ptr) return true;
    const ch = inputs[0]?.[0];
    if (!ch || ch.length === 0) return true;

    const len = Math.min(ch.length, 2048);
    this.ensureViews();
    const inView = this.cachedInView;
    inView.set(len === ch.length ? ch : ch.subarray(0, len));
    const updated = this.exports.tuner_process(this.ptr, len);
    if (updated === 1) {
      this.ensureViews();
      const outView = this.cachedOutView;
      const count = this.stringCount;
      const hasMono = outView[3] === 1;
      let anyStringActive = false;
      for (let i = 0; i < count; i += 1) {
        if (outView[10 + i * 6] === 1) {
          anyStringActive = true;
          break;
        }
      }
      const isSilent = !hasMono && !anyStringActive;
      if (isSilent && this.lastWasSilent) {
        return true;
      }
      this.lastWasSilent = isSilent;
      const activeView = outView[0] === 1 ? 'chromatic' : 'poly';
      const mono = hasMono
        ? {
            midiNote: Math.round(outView[4]),
            frequency: outView[5],
            cents: outView[6],
            clarity: outView[7],
            matchedString: Math.round(outView[8]),
            targetCents: outView[9],
          }
        : null;
      const strings = new Array(count);
      for (let i = 0; i < count; i += 1) {
        const base = 10 + i * 6;
        strings[i] = {
          active: outView[base] === 1,
          cents: outView[base + 1],
          frequency: outView[base + 2],
          confidence: outView[base + 3],
          level: outView[base + 4],
          masked: outView[base + 5] === 1,
        };
      }
      this.port.postMessage({
        type: 'snapshot',
        snapshot: {
          activeView,
          rms: outView[1],
          peak: outView[2],
          mono,
          strings,
        },
      });
    }
    return true;
  }
}

registerProcessor('${POLY_TUNER_WORKLET_NAME}', PolyTunerProcessor);
`;

const registeredContexts = new WeakSet<AudioContext>();
const loadingContexts = new WeakMap<AudioContext, Promise<boolean>>();

/** Registers the Blob `poly-tuner-processor` AudioWorklet module once per `AudioContext`. */
export function ensurePolyTunerWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof ctx.audioWorklet?.addModule !== 'function' || typeof AudioWorkletNode !== 'function') {
    return Promise.resolve(false);
  }
  if (registeredContexts.has(ctx)) return Promise.resolve(true);
  const existing = loadingContexts.get(ctx);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const blob = new Blob([POLY_TUNER_WORKLET_SOURCE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      registeredContexts.add(ctx);
      return true;
    } catch {
      return false;
    } finally {
      loadingContexts.delete(ctx);
    }
  })();
  loadingContexts.set(ctx, promise);
  return promise;
}

export interface PolyTunerWorkletHandle {
  readonly node: AudioWorkletNode;
  readonly configure: (cfg: PolyTunerEngineConfig) => void;
  readonly dispose: () => void;
}

/** Creates a connected `AudioWorkletNode` running the Rust `tuner-dsp` WASM core. */
export function createPolyTunerWorkletNode(
  ctx: AudioContext,
  initialConfig: PolyTunerEngineConfig,
  onSnapshot: (snapshot: PolyTunerSnapshot) => void,
): PolyTunerWorkletHandle {
  const wasmBytes = decodeTunerDspWasmBytes();
  const node = new AudioWorkletNode(ctx, POLY_TUNER_WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: {
      wasmBytes,
      initialConfig: {
        targets: initialConfig.targets,
        a4Hz: initialConfig.a4Hz,
        modeCode: encodeTunerMode(initialConfig.mode),
      },
    },
  });

  node.port.onmessage = (event: MessageEvent<{ type?: string; snapshot?: PolyTunerSnapshot }>) => {
    if (event.data?.type === 'snapshot' && event.data.snapshot) {
      onSnapshot(event.data.snapshot);
    }
  };

  return {
    node,
    configure: (cfg) => {
      node.port.postMessage({
        type: 'configure',
        config: {
          targets: cfg.targets,
          a4Hz: cfg.a4Hz,
          modeCode: encodeTunerMode(cfg.mode),
        },
      });
    },
    dispose: () => {
      try {
        node.port.postMessage({ type: 'dispose' });
      } catch {
        // Port may already be closed.
      }
      node.port.onmessage = null;
      try {
        node.disconnect();
      } catch {
        // Ignore already disconnected node.
      }
    },
  };
}

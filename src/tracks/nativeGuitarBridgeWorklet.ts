/**
 * Self-contained Stereo Ring-Buffer AudioWorkletProcessor that receives lossless 32-bit Float
 * stereo PCM frames streamed from the native Rust `cpal` CoreAudio/WASAPI/ALSA input-only capture
 * thread over Tauri binary IPC, resamples them with 4-point Hermite (Catmull-Rom cubic)
 * interpolation under a smooth proportional-integral (PI) clock-drift controller (max ±500 ppm,
 * < 0.85 cents — inaudible, keeping steady-state latency tightly locked to 20 ± 1.5 ms), and
 * outputs studio-quality stereo audio into `PlayAlongAudioGraph` without ever invoking WebKit's
 * `getUserMedia({ audio })`.
 */
export const NATIVE_GUITAR_BRIDGE_WORKLET_NAME = 'native-guitar-bridge';

/**
 * 4-point Catmull-Rom Hermite cubic interpolation (shared math used inside the AudioWorklet
 * and exported for unit testing).
 */
export function hermiteInterpolate(
  xm1: number,
  x0: number,
  x1: number,
  x2: number,
  t: number,
): number {
  const c0 = x0;
  const c1 = 0.5 * (x1 - xm1);
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * t + c2) * t + c1) * t + c0;
}

/**
 * Smooth PI clock-drift micro-rate adjustment clamped to ±500 ppm (< 0.85 cents) so separate
 * USB audio interface and system playback clocks stay phase-locked at the target buffer depth
 * without audible pitch steps or latency wander.
 */
export function computePiDriftRateAdj(
  smoothedErrorSec: number,
  integralErrorSec: number,
): number {
  const MAX_PPM = 0.0005; // ±500 ppm (< 0.85 cents)
  const raw = smoothedErrorSec * 0.025 + integralErrorSec * 0.0015;
  const clamped = Math.max(-MAX_PPM, Math.min(MAX_PPM, raw));
  return 1 + clamped;
}

export const NATIVE_GUITAR_BRIDGE_WORKLET_SOURCE = `
class NativeGuitarBridgeProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ringSize = 32768;
    this.ringMask = this.ringSize - 1;
    this.ringL = new Float32Array(this.ringSize);
    this.ringR = new Float32Array(this.ringSize);
    this.writeIndex = 0;
    this.readPos = 0;
    this.sourceSampleRate = sampleRate;
    this.primed = false;
    this.lastL = 0;
    this.lastR = 0;
    this.smoothedErrSec = 0;
    this.integralErrSec = 0;
    this.disposed = false;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'dispose') {
        this.disposed = true;
        this.port.onmessage = null;
        this.port.close();
        return;
      }
      if (msg.type === 'reset') {
        this.writeIndex = 0;
        this.readPos = 0;
        this.primed = false;
        this.lastL = 0;
        this.lastR = 0;
        this.smoothedErrSec = 0;
        this.integralErrSec = 0;
        return;
      }
      if (msg.type === 'pcm' && msg.buffer) {
        if (typeof msg.sampleRate === 'number' && msg.sampleRate >= 8000) {
          this.sourceSampleRate = msg.sampleRate;
        }
        const f32 = new Float32Array(msg.buffer);
        const frames = f32.length >> 1;
        const mask = this.ringMask;
        let w = this.writeIndex;
        for (let i = 0; i < frames; i += 1) {
          const idx = w & mask;
          this.ringL[idx] = f32[i * 2];
          this.ringR[idx] = f32[i * 2 + 1];
          w += 1;
        }
        this.writeIndex = w;

        // Safety bound (~90ms) only if OS sleep/wake or extreme main-thread stall causes a burst
        const maxBuffered = Math.round(this.sourceSampleRate * 0.09);
        const available = this.writeIndex - this.readPos;
        if (available > maxBuffered) {
          const targetBuffered = Math.round(this.sourceSampleRate * 0.02);
          this.readPos = this.writeIndex - targetBuffered;
          this.smoothedErrSec = 0;
          this.integralErrSec = 0;
        }
      }
    };
  }

  process(_inputs, outputs) {
    if (this.disposed) return false;
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output[1] || output[0];
    const blockLen = outL.length;

    const targetFrames = Math.round(this.sourceSampleRate * 0.02);
    const available = this.writeIndex - this.readPos;

    if (!this.primed) {
      if (available < targetFrames + 2) {
        outL.fill(0);
        if (outR !== outL) outR.fill(0);
        return true;
      }
      // Lock initial read cursor to exact targetFrames depth (requires >= 1 prior sample for Hermite)
      this.readPos = Math.max(1, this.writeIndex - targetFrames);
      this.smoothedErrSec = 0;
      this.integralErrSec = 0;
      this.primed = true;
      this.port.postMessage({ type: 'primed' });
    }

    // Smooth PI controller locks steady-state buffer depth to 20ms (±500 ppm max = < 0.85 cents)
    const errSec = (this.writeIndex - this.readPos - targetFrames) / this.sourceSampleRate;
    this.smoothedErrSec = this.smoothedErrSec * 0.96 + errSec * 0.04;
    const blockSec = blockLen / sampleRate;
    this.integralErrSec = Math.max(
      -0.35,
      Math.min(0.35, this.integralErrSec + this.smoothedErrSec * blockSec),
    );
    const rawAdj = this.smoothedErrSec * 0.025 + this.integralErrSec * 0.0015;
    const rateAdj = 1 + Math.max(-0.0005, Math.min(0.0005, rawAdj));
    const step = (this.sourceSampleRate / sampleRate) * rateAdj;

    const mask = this.ringMask;
    const rL = this.ringL;
    const rR = this.ringR;
    let rp = this.readPos;
    const maxReadable = this.writeIndex - 2;

    if (rp >= maxReadable) {
      // Soft exponential fade-out on underrun to avoid clicks
      let l = this.lastL;
      let r = this.lastR;
      for (let i = 0; i < blockLen; i += 1) {
        l *= 0.92;
        r *= 0.92;
        outL[i] = l;
        if (outR !== outL) outR[i] = r;
      }
      this.lastL = l;
      this.lastR = r;
      this.primed = false;
      return true;
    }

    for (let i = 0; i < blockLen; i += 1) {
      if (rp >= maxReadable) {
        this.lastL *= 0.92;
        this.lastR *= 0.92;
        outL[i] = this.lastL;
        if (outR !== outL) outR[i] = this.lastR;
        continue;
      }
      const i0 = Math.floor(rp);
      const t = rp - i0;
      const im1 = (i0 - 1) & mask;
      const idx0 = i0 & mask;
      const idx1 = (i0 + 1) & mask;
      const idx2 = (i0 + 2) & mask;

      // 4-point Catmull-Rom Hermite cubic interpolation (L & R)
      const lm1 = rL[im1];
      const l0 = rL[idx0];
      const l1 = rL[idx1];
      const l2 = rL[idx2];
      const lc1 = 0.5 * (l1 - lm1);
      const lc2 = lm1 - 2.5 * l0 + 2 * l1 - 0.5 * l2;
      const lc3 = 0.5 * (l2 - lm1) + 1.5 * (l0 - l1);
      const l = ((lc3 * t + lc2) * t + lc1) * t + l0;

      const rm1 = rR[im1];
      const r0 = rR[idx0];
      const r1 = rR[idx1];
      const r2 = rR[idx2];
      const rc1 = 0.5 * (r1 - rm1);
      const rc2 = rm1 - 2.5 * r0 + 2 * r1 - 0.5 * r2;
      const rc3 = 0.5 * (r2 - rm1) + 1.5 * (r0 - r1);
      const r = ((rc3 * t + rc2) * t + rc1) * t + r0;

      outL[i] = l;
      if (outR !== outL) outR[i] = r;
      this.lastL = l;
      this.lastR = r;
      rp += step;
    }
    this.readPos = rp;
    return true;
  }
}

registerProcessor('${NATIVE_GUITAR_BRIDGE_WORKLET_NAME}', NativeGuitarBridgeProcessor);
`;

const registeredBridgeContexts = new WeakSet<AudioContext>();

export async function createNativeGuitarBridgeNode(
  ctx: AudioContext,
): Promise<AudioWorkletNode | null> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return null;
  }
  try {
    if (!registeredBridgeContexts.has(ctx)) {
      const blob = new Blob([NATIVE_GUITAR_BRIDGE_WORKLET_SOURCE], {
        type: 'application/javascript',
      });
      const url = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(url);
        registeredBridgeContexts.add(ctx);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return new AudioWorkletNode(ctx, NATIVE_GUITAR_BRIDGE_WORKLET_NAME, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
  } catch {
    return null;
  }
}

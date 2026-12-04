/**
 * Self-contained Stereo Ring-Buffer AudioWorkletProcessor that receives raw stereo Int16 PCM
 * frames streamed from the native Rust `cpal` CoreAudio/WASAPI/ALSA input-only capture thread
 * over Tauri binary IPC, linearly resamples them to the Web Audio AudioContext sample rate
 * with gentle drift-adaptive rate nudging, and outputs clean glitch-free stereo audio into
 * `PlayAlongAudioGraph` without ever invoking WebKit's `getUserMedia({ audio })`.
 */
export const NATIVE_GUITAR_BRIDGE_WORKLET_NAME = 'native-guitar-bridge';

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

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'reset') {
        this.writeIndex = 0;
        this.readPos = 0;
        this.primed = false;
        this.lastL = 0;
        this.lastR = 0;
        return;
      }
      if (msg.type === 'pcm' && msg.buffer) {
        if (typeof msg.sampleRate === 'number' && msg.sampleRate >= 8000) {
          this.sourceSampleRate = msg.sampleRate;
        }
        const i16 = new Int16Array(msg.buffer);
        const frames = i16.length >> 1;
        const scale = 1 / 32768;
        const mask = this.ringMask;
        let w = this.writeIndex;
        for (let i = 0; i < frames; i += 1) {
          const idx = w & mask;
          this.ringL[idx] = i16[i * 2] * scale;
          this.ringR[idx] = i16[i * 2 + 1] * scale;
          w += 1;
        }
        this.writeIndex = w;

        // Bound maximum latency (~140ms) if IPC bursts after a pause or wake
        const maxBuffered = Math.round(this.sourceSampleRate * 0.14);
        const available = this.writeIndex - this.readPos;
        if (available > maxBuffered) {
          const targetBuffered = Math.round(this.sourceSampleRate * 0.032);
          this.readPos = this.writeIndex - targetBuffered;
        }
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output[1] || output[0];
    const blockLen = outL.length;

    const targetBuffer = Math.round(this.sourceSampleRate * 0.028);
    const available = this.writeIndex - this.readPos;

    if (!this.primed) {
      if (available < targetBuffer) {
        outL.fill(0);
        if (outR !== outL) outR.fill(0);
        return true;
      }
      this.primed = true;
    }

    const baseStep = this.sourceSampleRate / sampleRate;
    const highWater = Math.round(this.sourceSampleRate * 0.065);
    const lowWater = Math.round(this.sourceSampleRate * 0.012);
    let rateAdj = 1.0;
    if (available > highWater) {
      rateAdj = 1.0015;
    } else if (available < lowWater) {
      rateAdj = 0.9985;
    }
    const step = baseStep * rateAdj;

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
      const frac = rp - i0;
      const idx0 = i0 & mask;
      const idx1 = (i0 + 1) & mask;
      const l = rL[idx0] + (rL[idx1] - rL[idx0]) * frac;
      const r = rR[idx0] + (rR[idx1] - rR[idx0]) * frac;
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

/**
 * Self-contained AudioWorkletProcessor that captures lossless 24-bit stereo PCM audio
 * directly from `PlayAlongAudioGraph`'s post-limiter output (preserving exact guitar/backing
 * mix balance and latency-sync alignment) and streams fixed-size byte chunks to disk.
 */
export const STEREO_WAV_CAPTURE_WORKLET_NAME = 'stereo-wav-capture';

const WAV_HEADER_BYTES = 44;
const PCM24_MAX = 8_388_607;
const PCM24_MIN = -8_388_608;
const BYTES_PER_SAMPLE_24 = 3;

/** Builds a standard 44-byte 24-bit little-endian PCM RIFF/WAVE header. */
export function buildPcm24WavHeader(
  sampleRate: number,
  channels: number,
  dataBytes = 0,
): Uint8Array {
  const safeRate = Math.max(8_000, Math.round(sampleRate));
  const safeChannels = Math.max(1, Math.min(2, Math.round(channels)));
  const blockAlign = safeChannels * BYTES_PER_SAMPLE_24;
  const byteRate = safeRate * blockAlign;
  const safeDataBytes = Math.max(0, Math.min(0xffff_ffff - 36, Math.floor(dataBytes)));

  const buf = new ArrayBuffer(WAV_HEADER_BYTES);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeTag = (offset: number, tag: string) => {
    for (let i = 0; i < 4; i += 1) {
      bytes[offset + i] = tag.charCodeAt(i);
    }
  };

  writeTag(0, 'RIFF');
  view.setUint32(4, 36 + safeDataBytes, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // Format 1 = Linear PCM
  view.setUint16(22, safeChannels, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 24, true); // Bits per sample
  writeTag(36, 'data');
  view.setUint32(40, safeDataBytes, true);

  return bytes;
}

/** Encodes stereo Float32 [-1, 1] channel arrays into packed 24-bit little-endian PCM bytes. */
export function encodeStereoFloatToPcm24(left: Float32Array, right: Float32Array): Uint8Array {
  const frames = Math.min(left.length, right.length);
  const out = new Uint8Array(frames * 2 * BYTES_PER_SAMPLE_24);
  let offset = 0;

  for (let i = 0; i < frames; i += 1) {
    offset = writeSample24(out, offset, left[i]!);
    offset = writeSample24(out, offset, right[i]!);
  }
  return out;
}

function writeSample24(target: Uint8Array, offset: number, sample: number): number {
  const clamped = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
  const scaled = Math.max(PCM24_MIN, Math.min(PCM24_MAX, Math.round(clamped * PCM24_MAX)));
  const unsigned = scaled < 0 ? scaled + 0x1_000_000 : scaled;
  target[offset] = unsigned & 0xff;
  target[offset + 1] = (unsigned >> 8) & 0xff;
  target[offset + 2] = (unsigned >> 16) & 0xff;
  return offset + 3;
}

const STEREO_WAV_CAPTURE_WORKLET_SOURCE = `
class StereoWavCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.batchFrames = 8192;
    this.byteBuf = new Uint8Array(this.batchFrames * 6);
    this.byteOffset = 0;
    this.disposed = false;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'flush') {
        this.flushRemaining(true);
        return;
      }
      if (msg.type === 'dispose') {
        this.disposed = true;
        this.port.onmessage = null;
        this.port.close();
      }
    };
  }

  flushRemaining(markFinal) {
    if (this.byteOffset > 0) {
      const slice = this.byteBuf.slice(0, this.byteOffset);
      this.byteOffset = 0;
      this.port.postMessage({ type: 'chunk', buffer: slice.buffer }, [slice.buffer]);
    }
    if (markFinal) {
      this.port.postMessage({ type: 'flushed' });
    }
  }

  process(inputs) {
    if (this.disposed) return false;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const inL = input[0];
    const inR = input[1] || inL;
    if (!inL) return true;

    const len = inL.length;
    const out = this.byteBuf;
    let off = this.byteOffset;

    for (let i = 0; i < len; i += 1) {
      const rawL = inL[i];
      const cL = rawL > 1 ? 1 : rawL < -1 ? -1 : Number.isFinite(rawL) ? rawL : 0;
      let vL = Math.round(cL * 8388607);
      if (vL < -8388608) vL = -8388608;
      if (vL > 8388607) vL = 8388607;
      const uL = vL < 0 ? vL + 16777216 : vL;
      out[off] = uL & 255;
      out[off + 1] = (uL >> 8) & 255;
      out[off + 2] = (uL >> 16) & 255;

      const rawR = inR[i];
      const cR = rawR > 1 ? 1 : rawR < -1 ? -1 : Number.isFinite(rawR) ? rawR : 0;
      let vR = Math.round(cR * 8388607);
      if (vR < -8388608) vR = -8388608;
      if (vR > 8388607) vR = 8388607;
      const uR = vR < 0 ? vR + 16777216 : vR;
      out[off + 3] = uR & 255;
      out[off + 4] = (uR >> 8) & 255;
      out[off + 5] = (uR >> 16) & 255;
      off += 6;

      if (off >= out.length) {
        const chunk = out.slice(0, off);
        off = 0;
        this.port.postMessage({ type: 'chunk', buffer: chunk.buffer }, [chunk.buffer]);
      }
    }

    this.byteOffset = off;
    return true;
  }
}

registerProcessor('${STEREO_WAV_CAPTURE_WORKLET_NAME}', StereoWavCaptureProcessor);
`;

const loadedContexts = new WeakSet<AudioContext>();
const loadingContexts = new WeakMap<AudioContext, Promise<boolean>>();

async function ensureWavCaptureWorklet(ctx: AudioContext): Promise<boolean> {
  if (loadedContexts.has(ctx)) return true;
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) return false;

  const existing = loadingContexts.get(ctx);
  if (existing) return existing;

  const loadPromise = (async () => {
    const blob = new Blob([STEREO_WAV_CAPTURE_WORKLET_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(url);
      loadedContexts.add(ctx);
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
      loadingContexts.delete(ctx);
    }
  })();

  loadingContexts.set(ctx, loadPromise);
  return loadPromise;
}

/** Instantiates a stereo 24-bit PCM capture AudioWorkletNode on the provided AudioContext. */
export async function createStereoWavCaptureNode(
  ctx: AudioContext,
): Promise<AudioWorkletNode | null> {
  const ready = await ensureWavCaptureWorklet(ctx);
  if (!ready) return null;
  try {
    return new AudioWorkletNode(ctx, STEREO_WAV_CAPTURE_WORKLET_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
      outputChannelCount: [2],
    });
  } catch {
    return null;
  }
}

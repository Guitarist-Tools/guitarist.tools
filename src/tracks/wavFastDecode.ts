/**
 * Fast-path PCM / IEEE-Float RIFF WAV decoder with single-pass waveform peak extraction.
 *
 * Bypasses `AudioContext.decodeAudioData()` for standard uncompressed WAV stems so
 * 44.1 kHz stems on 48 kHz Windows WASAPI (or USB interface) audio contexts do not
 * undergo slow upfront sinc resampling across hundreds of millions of samples.
 */
import {
  parsePcmWavHeader,
  type ParsedPcmWavHeader,
  type WavSampleEncoding,
} from './wavHeaderParser';

export { parsePcmWavHeader, type ParsedPcmWavHeader, type WavSampleEncoding };

export const DEFAULT_WAV_PEAK_BARS = 2400;

export interface DecodedWavChannels {
  readonly channels: readonly Float32Array<ArrayBuffer>[];
  readonly peaks: Float32Array<ArrayBuffer>;
  readonly sampleRate: number;
}

export interface DecodedAudioStem {
  readonly buffer: AudioBuffer;
  readonly peaks: Float32Array;
}

const MIN_PEAK_FLOOR = 0.001;
const INV_INT8 = 1 / 128;
const INV_INT16 = 1 / 32_768;
const INV_INT24 = 1 / 8_388_608;
const INV_INT32 = 1 / 2_147_483_648;

const IS_LITTLE_ENDIAN_HOST = (() => {
  const probe = new Uint16Array([0x00ff]);
  return new Uint8Array(probe.buffer)[0] === 0xff;
})();

function normalizePeaks(peaks: Float32Array<ArrayBuffer>, maxPeak: number): Float32Array<ArrayBuffer> {
  const denom = maxPeak > MIN_PEAK_FLOOR ? maxPeak : MIN_PEAK_FLOOR;
  for (let i = 0; i < peaks.length; i += 1) {
    peaks[i] = (peaks[i] ?? 0) / denom;
  }
  return peaks;
}

function unpackStereoInt16Aligned(
  samples: Int16Array,
  left: Float32Array,
  right: Float32Array,
  frameCount: number,
  peaks: Float32Array<ArrayBuffer>,
): Float32Array<ArrayBuffer> {
  const bars = peaks.length;
  const blockSize = Math.max(1, Math.floor(frameCount / bars));
  let maxPeak = MIN_PEAK_FLOOR;
  let frame = 0;

  for (let b = 0; b < bars && frame < frameCount; b += 1) {
    const end = Math.min(frame + blockSize, frameCount);
    let peak = 0;
    for (; frame < end; frame += 1) {
      const base = frame * 2;
      const l = samples[base]! * INV_INT16;
      left[frame] = l;
      right[frame] = samples[base + 1]! * INV_INT16;
      const abs = l < 0 ? -l : l;
      if (abs > peak) peak = abs;
    }
    peaks[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  let tailPeak = peaks[bars - 1] ?? 0;
  for (; frame < frameCount; frame += 1) {
    const base = frame * 2;
    const l = samples[base]! * INV_INT16;
    left[frame] = l;
    right[frame] = samples[base + 1]! * INV_INT16;
    const abs = l < 0 ? -l : l;
    if (abs > tailPeak) tailPeak = abs;
  }
  if (bars > 0) {
    peaks[bars - 1] = tailPeak;
    if (tailPeak > maxPeak) maxPeak = tailPeak;
  }
  return normalizePeaks(peaks, maxPeak);
}

function unpackMonoInt16Aligned(
  samples: Int16Array,
  mono: Float32Array,
  frameCount: number,
  peaks: Float32Array<ArrayBuffer>,
): Float32Array<ArrayBuffer> {
  const bars = peaks.length;
  const blockSize = Math.max(1, Math.floor(frameCount / bars));
  let maxPeak = MIN_PEAK_FLOOR;
  let frame = 0;

  for (let b = 0; b < bars && frame < frameCount; b += 1) {
    const end = Math.min(frame + blockSize, frameCount);
    let peak = 0;
    for (; frame < end; frame += 1) {
      const s = samples[frame]! * INV_INT16;
      mono[frame] = s;
      const abs = s < 0 ? -s : s;
      if (abs > peak) peak = abs;
    }
    peaks[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  let tailPeak = peaks[bars - 1] ?? 0;
  for (; frame < frameCount; frame += 1) {
    const s = samples[frame]! * INV_INT16;
    mono[frame] = s;
    const abs = s < 0 ? -s : s;
    if (abs > tailPeak) tailPeak = abs;
  }
  if (bars > 0) {
    peaks[bars - 1] = tailPeak;
    if (tailPeak > maxPeak) maxPeak = tailPeak;
  }
  return normalizePeaks(peaks, maxPeak);
}

function readSampleViaDataView(view: DataView, byteOffset: number, encoding: WavSampleEncoding): number {
  switch (encoding) {
    case 'pcm8':
      return (view.getUint8(byteOffset) - 128) * INV_INT8;
    case 'pcm16':
      return view.getInt16(byteOffset, true) * INV_INT16;
    case 'pcm24': {
      const b0 = view.getUint8(byteOffset);
      const b1 = view.getUint8(byteOffset + 1);
      const b2 = view.getInt8(byteOffset + 2);
      return ((b2 << 16) | (b1 << 8) | b0) * INV_INT24;
    }
    case 'pcm32':
      return view.getInt32(byteOffset, true) * INV_INT32;
    case 'float32': {
      const value = view.getFloat32(byteOffset, true);
      return Number.isFinite(value) ? value : 0;
    }
  }
}

function unpackViaDataView(
  view: DataView,
  header: ParsedPcmWavHeader,
  targets: readonly Float32Array[],
  peaks: Float32Array<ArrayBuffer>,
): Float32Array<ArrayBuffer> {
  const { encoding, channels, blockAlign, dataOffset, frameCount } = header;
  const bytesPerSample = header.bitsPerSample / 8;
  const bars = peaks.length;
  const blockSize = Math.max(1, Math.floor(frameCount / bars));
  let maxPeak = MIN_PEAK_FLOOR;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const frameOffset = dataOffset + frame * blockAlign;
    const ch0 = readSampleViaDataView(view, frameOffset, encoding);
    targets[0]![frame] = ch0;
    for (let ch = 1; ch < channels; ch += 1) {
      targets[ch]![frame] = readSampleViaDataView(view, frameOffset + ch * bytesPerSample, encoding);
    }
    const barIdx = Math.min(bars - 1, Math.floor(frame / blockSize));
    const abs = ch0 < 0 ? -ch0 : ch0;
    if (abs > peaks[barIdx]!) {
      peaks[barIdx] = abs;
      if (abs > maxPeak) maxPeak = abs;
    }
  }
  return normalizePeaks(peaks, maxPeak);
}

/**
 * Unpacks PCM/float WAV samples directly into pre-allocated target channel buffers and
 * computes normalized peak bars in one pass.
 */
export function decodePcmWavIntoChannels(
  buffer: ArrayBuffer,
  header: ParsedPcmWavHeader,
  targets: readonly Float32Array[],
  peakBars = DEFAULT_WAV_PEAK_BARS,
): Float32Array<ArrayBuffer> {
  const peaks = new Float32Array(new ArrayBuffer(peakBars * 4));
  const useAlignedInt16 =
    IS_LITTLE_ENDIAN_HOST && header.encoding === 'pcm16' && header.dataOffset % 2 === 0;

  if (useAlignedInt16) {
    const samples = new Int16Array(buffer, header.dataOffset, header.frameCount * header.channels);
    if (header.channels === 2) {
      return unpackStereoInt16Aligned(samples, targets[0]!, targets[1]!, header.frameCount, peaks);
    }
    return unpackMonoInt16Aligned(samples, targets[0]!, header.frameCount, peaks);
  }

  return unpackViaDataView(new DataView(buffer), header, targets, peaks);
}

/**
 * Allocates fresh `Float32Array` channel buffers and unpacks a PCM/float WAV (used by workers).
 */
export function decodePcmWavToChannels(
  buffer: ArrayBuffer,
  peakBars = DEFAULT_WAV_PEAK_BARS,
): DecodedWavChannels | null {
  const header = parsePcmWavHeader(buffer);
  if (!header) return null;

  const channels: Float32Array<ArrayBuffer>[] = [];
  for (let ch = 0; ch < header.channels; ch += 1) {
    channels.push(new Float32Array(new ArrayBuffer(header.frameCount * 4)));
  }
  const peaks = decodePcmWavIntoChannels(buffer, header, channels, peakBars);
  return { channels, peaks, sampleRate: header.sampleRate };
}

function allocateAudioBuffer(
  ctx: AudioContext,
  numberOfChannels: number,
  length: number,
  sampleRate: number,
): AudioBuffer {
  if (typeof AudioBuffer === 'function') {
    try {
      return new AudioBuffer({ numberOfChannels, length, sampleRate });
    } catch {
      // Fall back to AudioContext.createBuffer when AudioBuffer constructor is restricted.
    }
  }
  return ctx.createBuffer(numberOfChannels, length, sampleRate);
}

/**
 * Wraps decoded channel arrays into a standalone `AudioBuffer` decoupled from `AudioContext` teardown.
 */
export function createAudioBufferFromChannels(
  ctx: AudioContext,
  channels: readonly Float32Array<ArrayBuffer>[],
  sampleRate: number,
): AudioBuffer {
  const frameCount = channels[0]?.length ?? 0;
  const audioBuffer = allocateAudioBuffer(ctx, channels.length, frameCount, sampleRate);
  for (let ch = 0; ch < channels.length; ch += 1) {
    const data = channels[ch]!;
    if (typeof audioBuffer.copyToChannel === 'function') {
      audioBuffer.copyToChannel(data, ch);
    } else {
      audioBuffer.getChannelData(ch).set(data);
    }
  }
  return audioBuffer;
}

/**
 * Zero-extra-copy direct PCM WAV decode straight into `AudioBuffer` backing memory.
 * Preferred on memory-constrained mobile devices and environments without Web Workers.
 */
export function decodePcmWavDirectlyToAudioBuffer(
  ctx: AudioContext,
  buffer: ArrayBuffer,
  peakBars = DEFAULT_WAV_PEAK_BARS,
): DecodedAudioStem | null {
  const header = parsePcmWavHeader(buffer);
  if (!header) return null;

  const audioBuffer = allocateAudioBuffer(ctx, header.channels, header.frameCount, header.sampleRate);
  const targets: Float32Array[] = [];
  for (let ch = 0; ch < header.channels; ch += 1) {
    targets.push(audioBuffer.getChannelData(ch));
  }
  const peaks = decodePcmWavIntoChannels(buffer, header, targets, peakBars);
  return { buffer: audioBuffer, peaks };
}

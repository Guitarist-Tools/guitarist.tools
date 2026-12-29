/**
 * Strict RIFF/WAVE header parser for uncompressed PCM and IEEE-Float audio containers.
 * Returns `null` for non-WAV, compressed, multi-channel (>2), or truncated payloads so
 * callers can safely fall back to `AudioContext.decodeAudioData()`.
 */

export type WavSampleEncoding = 'pcm8' | 'pcm16' | 'pcm24' | 'pcm32' | 'float32';

export interface ParsedPcmWavHeader {
  readonly encoding: WavSampleEncoding;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly blockAlign: number;
  readonly dataOffset: number;
  readonly dataByteLength: number;
  readonly frameCount: number;
}

const WAV_FORMAT_PCM = 1;
const WAV_FORMAT_IEEE_FLOAT = 3;
const WAV_FORMAT_EXTENSIBLE = 0xfffe;
const MIN_WEB_AUDIO_SAMPLE_RATE = 8_000;
const MAX_WEB_AUDIO_SAMPLE_RATE = 192_000;
const MAX_FAST_CHANNELS = 2;

// Standard KSDATAFORMAT_SUBTYPE tail bytes after the 2-byte format tag (bytes 2..15).
const EXTENSIBLE_GUID_TAIL = [
  0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
] as const;

interface ParsedFmtChunk {
  readonly encoding: WavSampleEncoding;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly blockAlign: number;
}

function readFourCc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function resolveExtensibleFormatTag(view: DataView, fmtOffset: number, fmtSize: number): number | null {
  if (fmtSize < 40) return null;
  const subFormatOffset = fmtOffset + 24;
  if (subFormatOffset + 16 > view.byteLength) return null;
  for (let i = 0; i < EXTENSIBLE_GUID_TAIL.length; i += 1) {
    if (view.getUint8(subFormatOffset + 2 + i) !== EXTENSIBLE_GUID_TAIL[i]) {
      return null;
    }
  }
  return view.getUint16(subFormatOffset, true);
}

function resolveSampleEncoding(formatTag: number, bitsPerSample: number): WavSampleEncoding | null {
  if (formatTag === WAV_FORMAT_PCM) {
    if (bitsPerSample === 8) return 'pcm8';
    if (bitsPerSample === 16) return 'pcm16';
    if (bitsPerSample === 24) return 'pcm24';
    if (bitsPerSample === 32) return 'pcm32';
    return null;
  }
  if (formatTag === WAV_FORMAT_IEEE_FLOAT && bitsPerSample === 32) {
    return 'float32';
  }
  return null;
}

function parseFmtChunk(view: DataView, chunkDataOffset: number, chunkSize: number): ParsedFmtChunk | null {
  if (chunkSize < 16 || chunkDataOffset + chunkSize > view.byteLength) return null;
  const rawFormat = view.getUint16(chunkDataOffset, true);
  const channels = view.getUint16(chunkDataOffset + 2, true);
  const sampleRate = view.getUint32(chunkDataOffset + 4, true);
  const blockAlign = view.getUint16(chunkDataOffset + 12, true);
  const bitsPerSample = view.getUint16(chunkDataOffset + 14, true);

  const effectiveFormat =
    rawFormat === WAV_FORMAT_EXTENSIBLE
      ? resolveExtensibleFormatTag(view, chunkDataOffset, chunkSize)
      : rawFormat;
  if (effectiveFormat === null) return null;

  const encoding = resolveSampleEncoding(effectiveFormat, bitsPerSample);
  if (!encoding) return null;

  if (channels < 1 || channels > MAX_FAST_CHANNELS) return null;
  if (sampleRate < MIN_WEB_AUDIO_SAMPLE_RATE || sampleRate > MAX_WEB_AUDIO_SAMPLE_RATE) return null;
  const expectedBlockAlign = channels * (bitsPerSample / 8);
  if (blockAlign !== expectedBlockAlign || blockAlign <= 0) return null;

  return { encoding, channels, sampleRate, bitsPerSample, blockAlign };
}

/**
 * Inspects a RIFF/WAVE container and returns header metadata when it can be decoded
 * cleanly via the direct PCM/float fast path; otherwise returns `null` for fallback decoding.
 */
export function parsePcmWavHeader(buffer: ArrayBuffer): ParsedPcmWavHeader | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  if (readFourCc(view, 0) !== 'RIFF' || readFourCc(view, 8) !== 'WAVE') return null;

  let offset = 12;
  let fmt: ParsedFmtChunk | null = null;
  let dataOffset = -1;
  let dataByteLength = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = readFourCc(view, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataOffset = offset + 8;

    if (chunkDataOffset + chunkSize > buffer.byteLength) return null;

    if (chunkId === 'fmt ') {
      fmt = parseFmtChunk(view, chunkDataOffset, chunkSize);
      if (!fmt) return null;
    } else if (chunkId === 'data') {
      dataOffset = chunkDataOffset;
      dataByteLength = chunkSize;
      if (fmt) break;
    }

    const paddedSize = chunkSize + (chunkSize & 1);
    const nextOffset = chunkDataOffset + paddedSize;
    if (nextOffset <= offset) return null;
    offset = nextOffset;
  }

  if (!fmt || dataOffset < 0 || dataByteLength <= 0) return null;
  const frameCount = Math.floor(dataByteLength / fmt.blockAlign);
  if (frameCount <= 0) return null;

  return {
    encoding: fmt.encoding,
    channels: fmt.channels,
    sampleRate: fmt.sampleRate,
    bitsPerSample: fmt.bitsPerSample,
    blockAlign: fmt.blockAlign,
    dataOffset,
    dataByteLength: frameCount * fmt.blockAlign,
    frameCount,
  };
}

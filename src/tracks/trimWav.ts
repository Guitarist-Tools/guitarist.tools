const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;
// Suffix of the PCM and IEEE float subtype GUIDs, in WAVE byte order.
const SUBTYPE_SUFFIX = [0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];

function readFormat(fmt: DataView) {
  if (fmt.byteLength < 16) throw new Error('Incomplete WAV format');
  let codec = fmt.getUint16(0, true);
  const channels = fmt.getUint16(2, true);
  const rate = fmt.getUint32(4, true);
  const byteRate = fmt.getUint32(8, true);
  const frameSize = fmt.getUint16(12, true);
  const bits = fmt.getUint16(14, true);
  if (codec === EXTENSIBLE) {
    if (fmt.byteLength !== 40 || fmt.getUint16(16, true) !== 22
      || fmt.getUint16(18, true) > bits
      || !SUBTYPE_SUFFIX.every((byte, i) => fmt.getUint8(28 + i) === byte)) {
      throw new Error('Unsupported extensible WAV format');
    }
    codec = fmt.getUint32(24, true);
  } else if (fmt.byteLength !== 16 && !(fmt.byteLength === 18 && fmt.getUint16(16, true) === 0)) {
    throw new Error('Unsupported WAV format extension');
  }
  const pcm = codec === PCM && [8, 16, 24, 32].includes(bits);
  const floating = codec === FLOAT && [32, 64].includes(bits);
  if ((!pcm && !floating) || !rate || !channels || frameSize !== channels * bits / 8
    || byteRate !== rate * frameSize) throw new Error('Invalid or compressed WAV');
  return { rate, frameSize, floating };
}

// Reapplying saved edges must not add a frame through floating-point rounding.
function frameAt(seconds: number, rate: number) {
  const frame = seconds * rate;
  const nearest = Math.round(frame);
  return nearest / rate === seconds ? nearest : frame;
}

/** Copy complete interleaved frames at source resolution. Returned seconds are the actual clip edges. */
export function trimWav(bytes: ArrayBuffer, start: number, end: number): {
  bytes: ArrayBuffer; start: number; end: number;
} {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new RangeError('Invalid clip range');
  const input = new DataView(bytes);
  const tag = (at: number) => String.fromCharCode(...new Uint8Array(bytes, at, 4));
  if (bytes.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE'
    || input.getUint32(4, true) + 8 !== bytes.byteLength) throw new Error('Invalid WAV container');

  let fmt: DataView | undefined;
  let data: Uint8Array | undefined;
  let fact = false;
  for (let at = 12; at < bytes.byteLength;) {
    if (at + 8 > bytes.byteLength) throw new Error('Incomplete WAV chunk header');
    const id = tag(at);
    const size = input.getUint32(at + 4, true);
    const body = at + 8;
    if (body + size > bytes.byteLength) throw new Error('Incomplete WAV chunk');
    if (id === 'fmt ') {
      if (fmt) throw new Error('Duplicate WAV format');
      fmt = new DataView(bytes, body, size);
    } else if (id === 'data') {
      if (data) throw new Error('Multiple WAV audio chunks');
      data = new Uint8Array(bytes, body, size);
    } else if (id === 'fact') {
      if (size < 4 || fact) throw new Error('Invalid WAV sample count');
      fact = true;
    }
    // Some encoders omit the pad byte after the very last audio sample.
    at = body + size + (size & 1);
    if (at > bytes.byteLength && id !== 'data') throw new Error('Missing WAV padding');
  }
  if (!fmt || !data) throw new Error('Missing WAV format or audio');
  const { rate, frameSize, floating } = readFormat(fmt);
  if (data.byteLength % frameSize) throw new Error('Incomplete WAV frame');
  const frames = data.byteLength / frameSize;
  const first = Math.max(0, Math.floor(frameAt(start, rate)));
  const last = Math.min(frames, Math.ceil(frameAt(end, rate)));
  if (last <= first) throw new RangeError('Empty clip');

  // Cues, loops, embedded waveforms and recording metadata refer to the original.
  // Keep only the format, a corrected sample count and the requested audio.
  const clip = data.subarray(first * frameSize, last * frameSize);
  const includeFact = fact || floating;
  const dataHeader = 20 + fmt.byteLength + (includeFact ? 12 : 0);
  const result = new Uint8Array(dataHeader + 8 + clip.byteLength + (clip.byteLength & 1));
  const output = new DataView(result.buffer);
  result.set(new Uint8Array(bytes, 0, 12));
  output.setUint32(4, result.byteLength - 8, true);
  result.set(new Uint8Array(bytes, fmt.byteOffset - 8, fmt.byteLength + 8), 12);
  if (includeFact) {
    result.set(new TextEncoder().encode('fact'), dataHeader - 12);
    output.setUint32(dataHeader - 8, 4, true);
    output.setUint32(dataHeader - 4, last - first, true);
  }
  result.set(new TextEncoder().encode('data'), dataHeader);
  output.setUint32(dataHeader + 4, clip.byteLength, true);
  result.set(clip, dataHeader + 8);
  return { bytes: result.buffer, start: first / rate, end: last / rate };
}

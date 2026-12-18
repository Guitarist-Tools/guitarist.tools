export interface WaveWindow {
  readonly start: number;
  readonly span: number;
}

/** The zoom limit is one second, even in a very long recording. */
export function waveWindow(duration: number, start: number, span: number): WaveWindow {
  const length = Math.min(duration, Math.max(1, span));
  return { start: Math.min(duration - length, Math.max(0, start)), span: length };
}

export function zoomWaveWindow(duration: number, view: WaveWindow, factor: number, anchor: number) {
  const span = waveWindow(duration, 0, view.span / factor).span;
  const ratio = Math.min(1, Math.max(0, anchor));
  return waveWindow(duration, view.start + ratio * (view.span - span), span);
}

type WheelDelta = Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

export function waveWheel(event: WheelDelta, width: number): { pan: number } | { factor: number } | null {
  const { deltaMode, deltaX, deltaY, ctrlKey, metaKey, shiftKey } = event;
  if (width <= 0 || (!deltaX && !deltaY)) return null;
  // Browser wheel units are pixels, lines or pages. Pan a page by one viewport.
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? width : 1;
  const pinch = ctrlKey || metaKey;
  const horizontal = Math.abs(deltaX) > Math.abs(deltaY);
  if (!pinch && (shiftKey || horizontal)) {
    return { pan: (horizontal ? deltaX : deltaY) * unit };
  }
  if (!deltaY) return null;
  // Roughly 1.32× per 100 px wheel notch, with finer steps for a trackpad.
  const amount = deltaY * unit * (pinch ? 0.01 : 0.0028);
  const limit = pinch ? 1 : 0.35;
  return { factor: Math.exp(-Math.max(-limit, Math.min(limit, amount))) };
}

export function waveTicks({ start, span }: WaveWindow, width: number) {
  if (width <= 0 || span <= 0) return [];
  const target = span / Math.max(1, Math.floor(width / 82));
  const steps = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = steps.find((n) => n >= target) ?? Math.ceil(target / 600) * 600;
  const ticks: number[] = [];
  for (let i = Math.ceil(start / step); i * step < start + span; i++) {
    ticks.push(Math.round(i * step * 1000) / 1000);
  }
  return ticks;
}

// Reuse min/max blocks while panning. Scan the edges of each pixel exactly so a
// narrow transient never bleeds across a beat, even in just one stereo channel.
const BLOCK = 128;
const envelopes = new WeakMap<AudioBuffer, Float32Array>();

function bufferEnvelope(buffer: AudioBuffer) {
  let cached = envelopes.get(buffer);
  if (!cached) {
    cached = new Float32Array(Math.ceil(buffer.length / BLOCK) * 2).fill(NaN);
    envelopes.set(buffer, cached);
  }
  return cached;
}

/** Interleaved low/high extrema of all selected stems at native waveform resolution. */
export function waveEnvelope(buffers: readonly AudioBuffer[], view: WaveWindow, width: number) {
  const peaks = new Float32Array(width * 2);
  if (!width || !view.span) return peaks;
  for (const buffer of buffers) {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, n) => buffer.getChannelData(n));
    const origin = view.start * buffer.sampleRate;
    const step = (view.span * buffer.sampleRate) / width;
    const cache = step >= BLOCK ? bufferEnvelope(buffer) : null;
    for (let col = 0; col < width; col++) {
      let cursor = Math.floor(origin + col * step);
      if (cursor >= buffer.length) break;
      const end = Math.min(buffer.length, Math.max(cursor + 1, Math.floor(origin + (col + 1) * step)));
      let lo = peaks[col * 2]!;
      let hi = peaks[col * 2 + 1]!;
      while (cursor < end) {
        const stop = cache ? Math.min(end, cursor + BLOCK - (cursor % BLOCK)) : end;
        const full = cache && stop - cursor === BLOCK;
        const key = (cursor / BLOCK) * 2;
        if (full && !Number.isNaN(cache[key])) {
          lo = Math.min(lo, cache[key]!);
          hi = Math.max(hi, cache[key + 1]!);
        } else {
          let low = 0;
          let high = 0;
          for (const data of channels) {
            for (let i = cursor; i < stop; i++) {
              low = Math.min(low, data[i]!);
              high = Math.max(high, data[i]!);
            }
          }
          if (full) {
            cache[key] = low;
            cache[key + 1] = high;
          }
          lo = Math.min(lo, low);
          hi = Math.max(hi, high);
        }
        cursor = stop;
      }
      peaks[col * 2] = lo;
      peaks[col * 2 + 1] = hi;
    }
  }
  return peaks;
}

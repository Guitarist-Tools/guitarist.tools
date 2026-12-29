/**
 * High-resolution passive DI envelope recorder for play-along takes and offline WAV decoding.
 * Captures ~8-10 ms bins tagged with exact song-timeline coordinates and playback rate while
 * skipping count-in bars so the Recorded Take Analyzer stays aligned across loops and pauses.
 */

export interface DiEnvelopeBin {
  /** Song-timeline coordinate in 1x song seconds. */
  readonly songTimeSec: number;
  /** Monotonic elapsed recording wall-clock seconds since take start. */
  readonly wallTimeSec: number;
  /** Pre-fader DI peak amplitude (0..1). */
  readonly peak: number;
  /** Pre-fader DI RMS amplitude (0..1). */
  readonly rms: number;
  /** Concurrent backing-track RMS (0..1) for stop-gap mute-bleed detection when no tab is linked. */
  readonly backingRms: number;
  /** Active playback rate at capture time (e.g. 0.75 or 1.0). */
  readonly playbackRate: number;
}

export interface CapturedDiEnvelope {
  readonly id: string;
  readonly label: string;
  readonly recordedAtIso: string;
  readonly sampleIntervalMs: number;
  readonly durationSec: number;
  readonly songStartSec: number;
  readonly songEndSec: number;
  readonly bins: readonly DiEnvelopeBin[];
}

const MAX_CAPTURE_BINS = 60_000;

/** Bounded in-memory collector that records raw DI envelope bins during an active song take. */
export class DiEnvelopeRecorder {
  private bins: DiEnvelopeBin[] = [];
  private active = false;
  private startPerfMs = 0;
  private lastWallSec = -1;
  private label = '';

  public start(label: string): void {
    this.bins = [];
    this.active = true;
    this.startPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastWallSec = -1;
    this.label = label.trim() || 'Recorded Take';
  }

  public isActive(): boolean {
    return this.active;
  }

  public push(sample: {
    readonly songTimeSec: number;
    readonly peak: number;
    readonly rms: number;
    readonly backingRms?: number;
    readonly playbackRate: number;
    readonly isCountInActive?: boolean;
    readonly wallTimeSec?: number;
  }): void {
    if (!this.active || sample.isCountInActive) return;
    if (this.bins.length >= MAX_CAPTURE_BINS) return;
    if (!Number.isFinite(sample.songTimeSec) || sample.songTimeSec < 0) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const wallTimeSec =
      sample.wallTimeSec !== undefined && Number.isFinite(sample.wallTimeSec)
        ? Math.max(0, sample.wallTimeSec)
        : Math.max(0, (nowMs - this.startPerfMs) / 1000);

    // Avoid duplicate sub-4 ms bursts when native and timer sources overlap.
    if (this.lastWallSec >= 0 && wallTimeSec - this.lastWallSec < 0.004) return;
    this.lastWallSec = wallTimeSec;

    const safeRate =
      Number.isFinite(sample.playbackRate) && sample.playbackRate > 0.1
        ? sample.playbackRate
        : 1.0;

    this.bins.push({
      songTimeSec: Math.round(sample.songTimeSec * 10_000) / 10_000,
      wallTimeSec: Math.round(wallTimeSec * 10_000) / 10_000,
      peak: clamp01(sample.peak),
      rms: clamp01(sample.rms),
      backingRms: clamp01(sample.backingRms ?? 0),
      playbackRate: Math.round(safeRate * 1000) / 1000,
    });
  }

  public finish(): CapturedDiEnvelope | null {
    this.active = false;
    if (this.bins.length < 20) {
      this.bins = [];
      return null;
    }

    const first = this.bins[0]!;
    const last = this.bins[this.bins.length - 1]!;
    const durationSec = Math.max(0.1, last.wallTimeSec - first.wallTimeSec);
    const intervalMs = Math.max(
      4,
      Math.min(50, Math.round((durationSec * 1000) / Math.max(1, this.bins.length - 1))),
    );
    let minSong = first.songTimeSec;
    let maxSong = first.songTimeSec;
    for (const bin of this.bins) {
      if (bin.songTimeSec < minSong) minSong = bin.songTimeSec;
      if (bin.songTimeSec > maxSong) maxSong = bin.songTimeSec;
    }

    const snapshot: CapturedDiEnvelope = {
      id: `di-take-${Date.now().toString(36)}`,
      label: this.label,
      recordedAtIso: new Date().toISOString(),
      sampleIntervalMs: intervalMs,
      durationSec: Math.round(durationSec * 100) / 100,
      songStartSec: minSong,
      songEndSec: maxSong,
      bins: this.bins,
    };
    this.bins = [];
    return snapshot;
  }

  public cancel(): void {
    this.active = false;
    this.bins = [];
  }
}

/** Converts a decoded AudioBuffer (e.g. an imported DI WAV file) into a 10 ms CapturedDiEnvelope. */
export function buildDiEnvelopeFromAudioBuffer(
  buffer: Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>,
  options: {
    readonly label: string;
    readonly songStartSec?: number;
    readonly playbackRate?: number;
    readonly binMs?: number;
  },
): CapturedDiEnvelope | null {
  const sr = buffer.sampleRate;
  if (!Number.isFinite(sr) || sr <= 0 || buffer.length <= 0 || buffer.numberOfChannels <= 0) {
    return null;
  }
  const binMs = Math.max(5, Math.min(25, Math.round(options.binMs ?? 10)));
  const hop = Math.max(1, Math.round((sr * binMs) / 1000));
  const songStartSec = Math.max(0, options.songStartSec ?? 0);
  const playbackRate =
    options.playbackRate !== undefined && Number.isFinite(options.playbackRate) && options.playbackRate > 0.1
      ? options.playbackRate
      : 1.0;

  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const binCount = Math.min(MAX_CAPTURE_BINS, Math.floor(buffer.length / hop));
  if (binCount < 10) return null;

  const bins: DiEnvelopeBin[] = [];
  for (let i = 0; i < binCount; i += 1) {
    const start = i * hop;
    const end = Math.min(buffer.length, start + hop);
    let peak = 0;
    let sumSq = 0;
    const count = end - start;
    for (let s = start; s < end; s += 1) {
      const v0 = ch0[s] ?? 0;
      const v = ch1 ? (v0 + (ch1[s] ?? 0)) * 0.5 : v0;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sumSq += v * v;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const wallTimeSec = (start / sr);
    bins.push({
      songTimeSec: Math.round((songStartSec + wallTimeSec * playbackRate) * 10_000) / 10_000,
      wallTimeSec: Math.round(wallTimeSec * 10_000) / 10_000,
      peak: clamp01(peak),
      rms: clamp01(rms),
      backingRms: 0,
      playbackRate,
    });
  }

  const last = bins[bins.length - 1]!;
  return {
    id: `di-wav-${Date.now().toString(36)}`,
    label: options.label.trim() || 'Imported WAV',
    recordedAtIso: new Date().toISOString(),
    sampleIntervalMs: binMs,
    durationSec: Math.round(last.wallTimeSec * 100) / 100,
    songStartSec,
    songEndSec: last.songTimeSec,
    bins,
  };
}

/** Fetches and decodes a recorded audio URL (e.g. mobile dry DI / wet WAV) into a DI envelope. */
export async function decodeDiEnvelopeFromUrl(
  url: string,
  options: {
    readonly label: string;
    readonly songStartSec?: number;
    readonly playbackRate?: number;
    readonly binMs?: number;
  },
): Promise<CapturedDiEnvelope | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const arrayBuffer = await response.arrayBuffer();
  const AudioCtx = window.AudioContext;
  if (!AudioCtx) return null;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return buildDiEnvelopeFromAudioBuffer(decoded, options);
  } finally {
    await ctx.close().catch(() => {});
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 1 ? 1 : Math.round(v * 10_000) / 10_000;
}

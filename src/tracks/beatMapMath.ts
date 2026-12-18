import type { FixedMetronome } from '../domain/trackStudioPrefs';
import type { Subdivision } from '../domain/types';
import type { BeatMap, BeatMapOverrides, BeatMarker, GridAccent } from './types';

export interface EffectiveBeat {
  readonly time: number;
  readonly barIndex: number;
  readonly beatInBar: number;
  readonly isDownbeat: boolean;
  readonly localBpm: number;
  readonly beatsPerBar: number;
  readonly beatUnit?: number;
  readonly fixed?: boolean;
  readonly unmeasured?: boolean;
  readonly accent?: GridAccent | null;
  readonly groupStart?: boolean;
  readonly groupOnly?: boolean;
}

export interface ScheduledClickEvent {
  readonly time: number;
  readonly isBeat: boolean;
  readonly isAccent: boolean;
  readonly barIndex: number;
  readonly beatInBar: number;
}

export type ActiveBeatState = Omit<EffectiveBeat, 'time'>;

/** Custom meter accents take precedence over the mixer's default downbeat preference. */
export function beatClick(beat: ActiveBeatState, accentDownbeat = true): GridAccent {
  if (beat.groupOnly && !beat.groupStart) return 'off';
  return beat.accent ?? (accentDownbeat && beat.isDownbeat ? 'accent' : 'normal');
}

/** Allow exactly 45 ms spacing even after subtracting floating-point clock values. */
export const MIN_CLICK_SPACING_SEC = 0.045 - 1e-9;

const MIN_BPM = 30;
const MAX_BPM = 300;
const MIN_SUBDIVISION_INTERVAL_SEC = 0.08;
const MAX_SUBDIVISION_INTERVAL_SEC = 3.0;

/** Steady playback grid in source time. Always measure from beat one to avoid cumulative drift. */
export function buildFixedBeats(
  { bpm, firstDownbeat, beatsPerBar, beatUnit }: Omit<FixedMetronome, 'enabled'>,
  duration: number,
): readonly EffectiveBeat[] {
  if (!(bpm >= MIN_BPM && bpm <= MAX_BPM && beatsPerBar >= 1 &&
        firstDownbeat >= 0 && firstDownbeat < duration && Number.isFinite(duration))) return [];
  const beats: EffectiveBeat[] = [];
  for (let i = 0; ; i++) {
    const time = firstDownbeat + i * 60 / bpm;
    if (time >= duration) break;
    beats.push({
      time, barIndex: Math.floor(i / beatsPerBar), beatInBar: i % beatsPerBar + 1,
      isDownbeat: i % beatsPerBar === 0, localBpm: bpm, beatsPerBar, beatUnit, fixed: true,
    });
  }
  return beats;
}

/**
 * Filters spurious neural beat-tracker artifacts from persisted or fresh beat arrays:
 * 1. Drops isolated intro orphan beats separated from the real groove by a long silence gap.
 * 2. Drops clustered double-hit / ghost beats closer than 56% of the song's median beat interval.
 */
export function sanitizeRawBeatMarkers(
  beats: readonly BeatMarker[],
  medianBpm: number,
): readonly BeatMarker[] {
  if (beats.length < 3) return beats;
  const safeBpm = Number.isFinite(medianBpm) && medianBpm >= MIN_BPM ? Math.min(MAX_BPM, medianBpm) : 120;
  const expectedInterval = 60 / safeBpm;
  const minInterval = Math.max(0.18, expectedInterval * 0.56);
  const maxLeadingGap = Math.max(1.8, expectedInterval * 3.5);

  // Drop isolated leading intro beats before a large silence gap (e.g. 1–3 clicks in quiet intro)
  let startIdx = 0;
  const maxIntroScan = Math.min(4, beats.length - 2);
  for (let i = 0; i < maxIntroScan; i++) {
    const gap = beats[i + 1]!.time - beats[i]!.time;
    if (gap > maxLeadingGap) {
      startIdx = i + 1;
    }
  }

  const kept: BeatMarker[] = [beats[startIdx]!];
  for (let i = startIdx + 1; i < beats.length; i++) {
    const candidate = beats[i]!;
    const prev = kept[kept.length - 1]!;
    if (candidate.time - prev.time < minInterval) {
      continue;
    }
    kept.push(candidate);
  }
  return kept;
}

/**
 * Applies tempo multiplier (1/2x, 1x, 2x), downbeat phase shift, and millisecond offset
 * to a raw BeatMap to produce the playback-ready beat sequence.
 */
export function buildEffectiveBeats(
  beatMap: BeatMap | null,
  overrides?: BeatMapOverrides,
): readonly EffectiveBeat[] {
  if (!beatMap || beatMap.beats.length === 0) return [];

  // A saved grid already contains the corrected timing and any interpolated written pulses.
  // Neither the detector's ghost-hit filter nor legacy phase/feel controls apply here.
  if (beatMap.grid) return beatMap.beats.map(toEffectiveBeat);

  const sanitized = sanitizeRawBeatMarkers(beatMap.beats, beatMap.median_bpm);
  const resolved = overrides ?? beatMap.overrides;
  const scaled = applyTempoMultiplier(
    sanitized,
    resolved.tempo_multiplier,
    beatMap.dominant_beats_per_bar,
  );
  const shifted = applyDownbeatShift(scaled, resolved.downbeat_shift);
  const offsetSec = resolved.offset_ms / 1000;

  if (offsetSec === 0) return shifted;
  return shifted.map((beat) => ({
    ...beat,
    time: Math.max(0, beat.time + offsetSec),
  }));
}

function toEffectiveBeat(beat: BeatMarker): EffectiveBeat {
  return {
    time: beat.time,
    barIndex: beat.bar_index,
    beatInBar: beat.beat_in_bar,
    isDownbeat: beat.is_downbeat,
    localBpm: beat.local_bpm,
    beatsPerBar: beat.beats_per_bar,
    beatUnit: beat.beat_unit ?? 4,
    unmeasured: beat.unmeasured,
    accent: beat.accent,
    groupStart: beat.group_start,
    groupOnly: beat.group_only,
  };
}

function applyTempoMultiplier(
  beats: readonly BeatMarker[],
  multiplier: 0.5 | 1 | 2,
  dominantMeter: number,
): EffectiveBeat[] {
  if (multiplier === 1) return beats.map(toEffectiveBeat);

  const meter = Math.max(1, dominantMeter || 4);
  if (multiplier === 2) {
    return buildDoubleTimeBeats(beats, meter);
  }
  return buildHalfTimeBeats(beats, meter);
}

function buildDoubleTimeBeats(beats: readonly BeatMarker[], meter: number): EffectiveBeat[] {
  const expanded: { time: number; bpm: number }[] = [];
  for (let i = 0; i < beats.length; i++) {
    const current = beats[i]!;
    const doubledBpm = Math.min(MAX_BPM, Math.round(current.local_bpm * 20) / 10);
    expanded.push({ time: current.time, bpm: doubledBpm });
    const next = beats[i + 1];
    if (next) {
      expanded.push({ time: (current.time + next.time) / 2, bpm: doubledBpm });
    }
  }
  const firstDownbeatIdx = Math.max(
    0,
    beats.findIndex((b) => b.is_downbeat),
  );
  return assignUniformBars(expanded, firstDownbeatIdx * 2, meter);
}

function buildHalfTimeBeats(beats: readonly BeatMarker[], meter: number): EffectiveBeat[] {
  const firstDownbeatIdx = Math.max(
    0,
    beats.findIndex((b) => b.is_downbeat),
  );
  const parity = firstDownbeatIdx % 2;
  const kept: { time: number; bpm: number }[] = [];
  let newFirstDownbeat = 0;

  for (let i = 0; i < beats.length; i++) {
    if (i % 2 !== parity) continue;
    const beat = beats[i]!;
    if (i === firstDownbeatIdx) newFirstDownbeat = kept.length;
    kept.push({
      time: beat.time,
      bpm: Math.max(MIN_BPM, Math.round(beat.local_bpm * 5) / 10),
    });
  }
  return assignUniformBars(kept, newFirstDownbeat, meter);
}

function assignUniformBars(
  points: readonly { time: number; bpm: number }[],
  firstDownbeatIdx: number,
  meter: number,
): EffectiveBeat[] {
  const hasPickup = firstDownbeatIdx > 0;
  return points.map((pt, idx) => {
    const rel = idx - firstDownbeatIdx;
    if (rel < 0) {
      const beatInBar = (((rel % meter) + meter) % meter) + 1;
      return {
        time: pt.time,
        barIndex: 0,
        beatInBar,
        isDownbeat: false,
        localBpm: pt.bpm,
        beatsPerBar: meter,
      };
    }
    const barIndex = (hasPickup ? 1 : 0) + Math.floor(rel / meter);
    const beatInBar = (rel % meter) + 1;
    return {
      time: pt.time,
      barIndex,
      beatInBar,
      isDownbeat: beatInBar === 1,
      localBpm: pt.bpm,
      beatsPerBar: meter,
    };
  });
}

function applyDownbeatShift(beats: EffectiveBeat[], shift: number): EffectiveBeat[] {
  if (shift === 0 || beats.length === 0) return beats;

  let currentBar = 0;
  let seenDownbeat = false;
  return beats.map((beat) => {
    const meter = Math.max(1, beat.beatsPerBar);
    const normShift = ((shift % meter) + meter) % meter;
    const nextBeatInBar = (((beat.beatInBar - 1 - normShift) % meter) + meter) % meter + 1;
    const isDownbeat = nextBeatInBar === 1;
    if (isDownbeat) {
      if (seenDownbeat) {
        currentBar += 1;
      } else {
        seenDownbeat = true;
        if (beats[0] && beat !== beats[0]) currentBar = 1;
      }
    }
    return {
      ...beat,
      barIndex: currentBar,
      beatInBar: nextBeatInBar,
      isDownbeat,
    };
  });
}

/**
 * Returns all beat and interpolated subdivision click events falling inside
 * [windowStartSec, windowEndSec) in song time.
 */
export function buildScheduledClickEvents(
  effectiveBeats: readonly EffectiveBeat[],
  subdivision: Subdivision,
  windowStartSec: number,
  windowEndSec: number,
  accentDownbeat = true,
  playbackRate = 1,
): ScheduledClickEvent[] {
  if (effectiveBeats.length === 0 || windowEndSec <= windowStartSec) return [];

  const firstIdx = Math.max(0, lowerBoundBeatIndex(effectiveBeats, windowStartSec) - 1);
  const events: ScheduledClickEvent[] = [];

  for (let i = firstIdx; i < effectiveBeats.length; i++) {
    const beat = effectiveBeats[i]!;
    if (beat.time >= windowEndSec) break;

    const click = beatClick(beat, accentDownbeat);
    if (click === 'off') continue;

    if (beat.time >= windowStartSec) {
      events.push({
        time: beat.time,
        isBeat: true,
        isAccent: click === 'accent',
        barIndex: beat.barIndex,
        beatInBar: beat.beatInBar,
      });
    }

    if (!beat.groupOnly && subdivision > 1 && (beat.fixed || i + 1 < effectiveBeats.length)) {
      const interval = beat.fixed ? 60 / beat.localBpm : effectiveBeats[i + 1]!.time - beat.time;
      // Omit subdivisions that would crowd out the next written beat at practice speed.
      if (interval >= MIN_SUBDIVISION_INTERVAL_SEC && interval <= MAX_SUBDIVISION_INTERVAL_SEC &&
          interval / subdivision >= MIN_CLICK_SPACING_SEC * playbackRate) {
        for (let k = 1; k < subdivision; k++) {
          const subTime = beat.time + (k / subdivision) * interval;
          if (subTime >= windowStartSec && subTime < windowEndSec) {
            events.push({
              time: subTime,
              isBeat: false,
              isAccent: false,
              barIndex: beat.barIndex,
              beatInBar: beat.beatInBar,
            });
          }
        }
      }
    }
  }

  return events;
}

/** Looks up the active bar, beat position, meter, and local BPM for a song playback position. */
export function findBeatStateAtTime(
  effectiveBeats: readonly EffectiveBeat[],
  songTime: number,
): ActiveBeatState | null {
  if (effectiveBeats.length === 0) return null;

  const idx = upperBoundBeatIndex(effectiveBeats, songTime) - 1;
  if (idx < 0 && effectiveBeats[0]?.fixed) return null;
  // Keep a stable reference between pulses for live useSyncExternalStore readouts.
  return effectiveBeats[Math.max(0, idx)]!;
}

/** Finds the nearest downbeat (Beat 1) timestamp for snap-to-bar waveform seeking. */
export function findNearestDownbeatTime(
  effectiveBeats: readonly EffectiveBeat[],
  songTime: number,
): number {
  const downbeats = effectiveBeats.filter((beat) => beat.isDownbeat);
  if (downbeats.length === 0) return Math.max(0, songTime);

  let best = downbeats[0]!.time;
  let bestDist = Math.abs(best - songTime);
  for (let i = 1; i < downbeats.length; i++) {
    const candidate = downbeats[i]!.time;
    const dist = Math.abs(candidate - songTime);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    } else if (candidate > songTime) {
      break;
    }
  }
  return best;
}

function lowerBoundBeatIndex(beats: readonly EffectiveBeat[], targetTime: number): number {
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (beats[mid]!.time < targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function upperBoundBeatIndex(beats: readonly EffectiveBeat[], targetTime: number): number {
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (beats[mid]!.time <= targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

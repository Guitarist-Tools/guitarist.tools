import type { BeatMarker } from './types';

/** Estimate a steady click, using the detector's first downbeat to resolve offbeat ambiguity. */
export function suggestFixedTempo(
  beats: readonly BeatMarker[],
): { bpm: number; firstDownbeat: number } | null {
  const markers = beats
    .filter(b => Number.isFinite(b.time) && b.time >= 0 && b.time <= Number.MAX_SAFE_INTEGER / 1000)
    .sort((a, b) => a.time - b.time);
  const gaps: number[] = [];
  for (let i = 1; i < markers.length; i++) {
    const gap = markers[i]!.time - markers[i - 1]!.time;
    if (gap > 0) gaps.push(gap);
  }
  if (!gaps.length) return null;

  // The typical gap establishes the tempo octave. Fit half-beats so the detector can
  // switch between beats and offbeats without doubling the suggested tempo.
  gaps.sort((a, b) => a - b);
  let halfBeat = gaps[Math.floor((gaps.length - 1) / 2)]! / 2;

  // Fit elapsed time against the nearest whole number of half-beats. Doubling the
  // span at each pass reduces timing jitter without accumulating missed beats.
  for (let lag = 1; lag * 2 <= markers.length; lag *= 2) {
    let sumStepsTime = 0;
    let sumStepsSquared = 0;
    for (let i = lag; i < markers.length; i++) {
      const elapsed = markers[i]!.time - markers[i - lag]!.time;
      const steps = Math.round(elapsed / halfBeat);
      // Ignore long breaks and ambiguous intervals between two possible step counts.
      if (steps < 1 || steps > 4 * lag || Math.abs(elapsed - steps * halfBeat) > halfBeat / 3) continue;
      sumStepsTime += steps * elapsed;
      sumStepsSquared += steps * steps;
    }
    if (sumStepsSquared) halfBeat = sumStepsTime / sumStepsSquared;
  }

  const bpm = Math.round((30 / halfBeat) * 100) / 100;
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) return null;

  // Align to the actual rounded tempo. Refine the first hit only when most of
  // the recording agrees with that phase. A pickup can precede the first bar.
  halfBeat = 30 / bpm;
  const first = markers.find(b => b.is_downbeat)?.time ?? markers[0]!.time;
  const tolerance = Math.min(0.05, halfBeat / 4);
  let errorSum = 0;
  let matches = 0;
  for (const marker of markers) {
    const elapsed = marker.time - first;
    const error = elapsed - Math.round(elapsed / halfBeat) * halfBeat;
    if (Math.abs(error) > tolerance) continue;
    errorSum += error;
    matches++;
  }
  const correction = matches >= markers.length * 2 / 3 ? errorSum / matches : 0;
  return { bpm, firstDownbeat: Math.max(0, Math.round((first + correction) * 1000) / 1000) };
}

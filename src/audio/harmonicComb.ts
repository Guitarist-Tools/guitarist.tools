import type { TabNote } from '../domain/tabModel';

export interface DecimatedPitchResult {
  readonly midiNote: number;
  readonly frequency: number;
  readonly cents: number;
  readonly clarity: number;
}

export interface HarmonicCombNoteScore {
  readonly midiNote: number;
  readonly matched: boolean;
  readonly snr: number;
  readonly centsError: number;
  readonly fundamentalRatio: number;
}

export interface HarmonicCombColumnResult {
  readonly notes: readonly HarmonicCombNoteScore[];
  readonly hitCount: number;
  readonly totalCount: number;
  readonly isHit: boolean;
}

const HARD_MIN_FREQ_HZ = 20.0;
const DEFAULT_MIN_FREQ_HZ = 30.0;
const MAX_FREQ_HZ = 1400.0;
const MIN_CLARITY = 0.65;
const YIN_THRESHOLD = 0.25;
const TARGET_INTERNAL_RATE_HZ = 16000;
const AA_CUTOFF_HZ = 2200;
const BUTTERWORTH_Q1 = 0.5411961;
const BUTTERWORTH_Q2 = 1.30656296;

const TARGET_FFT_BIN_HZ = 6.0;
const MAX_FFT_SIZE = 8192;
const COMB_HARMONICS = 5;
const DEFAULT_HARMONIC_SNR = 3.2;
const SOFT_ATTACK_HARMONIC_SNR = 2.2;
const DEFAULT_FUNDAMENTAL_RATIO = 0.16;
const DEFAULT_CENTS_TOLERANCE = 55;
const BEND_SLIDE_CENTS_TOLERANCE = 220;

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designLowpassBiquad(cutoffHz: number, sampleRate: number, q: number): BiquadCoeffs {
  const clamped = Math.max(20, Math.min(sampleRate * 0.45, cutoffHz));
  const w0 = (2 * Math.PI * clamped) / sampleRate;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cosW0) * 0.5) / a0,
    b1: (1 - cosW0) / a0,
    b2: ((1 - cosW0) * 0.5) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function parabolicMinimum(
  arr: Float64Array,
  idx: number,
): { lag: number; value: number } {
  if (idx <= 1 || idx + 1 >= arr.length) {
    return { lag: idx, value: arr[idx] ?? 1 };
  }
  const s0 = arr[idx - 1]!;
  const s1 = arr[idx]!;
  const s2 = arr[idx + 1]!;
  const denom = s0 - 2 * s1 + s2;
  if (denom <= 1e-12) {
    return { lag: idx, value: s1 };
  }
  const offset = Math.max(-0.5, Math.min(0.5, (s0 - s2) / (2 * denom)));
  const value = Math.max(0, s1 - 0.25 * (s0 - s2) * offset);
  return { lag: idx + offset, value };
}

/**
 * Refines a short decimated lag (< 32 samples, i.e. > ~250 Hz) directly on the
 * undecimated full-rate signal in a tiny local window around `approxRawTau` so
 * high-fret notes (F5..E6) achieve sub-cent accuracy without 8 kHz parabolic bias.
 */
function refineHighFreqLag(
  samples: Float32Array,
  mean: number,
  approxRawTau: number,
  decimFactor: number,
): number {
  const rawN = samples.length;
  const rawHalf = Math.min(2048, Math.floor(rawN / 2));
  const center = Math.round(approxRawTau);
  const radius = Math.max(2, decimFactor + 1);
  const lo = Math.max(2, center - radius);
  const hi = Math.min(rawHalf - 2, center + radius);
  if (hi - lo < 2) return approxRawTau;

  const len = hi - lo + 1;
  const diff = new Float64Array(len);
  let bestLocal = 0;
  let bestVal = Infinity;
  for (let k = 0; k < len; k++) {
    const tau = lo + k;
    let d = 0;
    for (let j = 0; j < rawHalf; j++) {
      const delta = (samples[j]! - mean) - (samples[j + tau]! - mean);
      d += delta * delta;
    }
    diff[k] = d;
    if (d < bestVal) {
      bestVal = d;
      bestLocal = k;
    }
  }

  if (bestLocal > 0 && bestLocal + 1 < len) {
    const s0 = diff[bestLocal - 1]!;
    const s1 = diff[bestLocal]!;
    const s2 = diff[bestLocal + 1]!;
    const denom = s0 - 2 * s1 + s2;
    if (denom > 1e-12) {
      const offset = Math.max(-0.5, Math.min(0.5, (s0 - s2) / (2 * denom)));
      return lo + bestLocal + offset;
    }
  }
  return lo + bestLocal;
}

/**
 * Decimated 16 kHz YIN pitch detector with 4th-order Butterworth anti-aliasing low-pass.
 * Resolves 6/7/8-string guitar and 4/5/6-string bass tunings (down to `minFreqHz`, min 20 Hz).
 */
export function detectDecimatedGuitarPitch(
  samples: Float32Array,
  sampleRate: number,
  minRms = 0.004,
  minFreqHz = DEFAULT_MIN_FREQ_HZ,
): DecimatedPitchResult | null {
  const minFreq = Math.max(HARD_MIN_FREQ_HZ, Math.min(200, minFreqHz));
  const rawN = samples.length;
  if (rawN < 1024 || sampleRate <= 0) return null;

  let sum = 0;
  for (let i = 0; i < rawN; i++) sum += samples[i] ?? 0;
  const mean = sum / rawN;

  let sumSq = 0;
  for (let i = 0; i < rawN; i++) {
    const c = (samples[i] ?? 0) - mean;
    sumSq += c * c;
  }
  const rms = Math.sqrt(sumSq / rawN);
  if (rms < minRms) return null;

  const decimFactor = Math.max(1, Math.ceil(sampleRate / TARGET_INTERNAL_RATE_HZ));
  const internalSr = sampleRate / decimFactor;
  const cutoff = Math.min(AA_CUTOFF_HZ, internalSr * 0.45);

  let signal: Float64Array;
  if (decimFactor > 1) {
    const c1 = designLowpassBiquad(cutoff, sampleRate, BUTTERWORTH_Q1);
    const c2 = designLowpassBiquad(cutoff, sampleRate, BUTTERWORTH_Q2);
    let z11 = 0;
    let z12 = 0;
    let z21 = 0;
    let z22 = 0;
    const rawDecim = new Float64Array(Math.floor(rawN / decimFactor));
    let outIdx = 0;
    for (let i = 0; i < rawN; i++) {
      const x = (samples[i] ?? 0) - mean;
      const y1 = c1.b0 * x + z11;
      z11 = c1.b1 * x - c1.a1 * y1 + z12;
      z12 = c1.b2 * x - c1.a2 * y1;

      const y2 = c2.b0 * y1 + z21;
      z21 = c2.b1 * y1 - c2.a1 * y2 + z22;
      z22 = c2.b2 * y1 - c2.a2 * y2;

      if ((i + 1) % decimFactor === 0 && outIdx < rawDecim.length) {
        rawDecim[outIdx++] = y2;
      }
    }
    const trim = outIdx > 256 ? 16 : 0;
    signal = rawDecim.subarray(trim, outIdx);
  } else {
    signal = new Float64Array(rawN);
    for (let i = 0; i < rawN; i++) signal[i] = (samples[i] ?? 0) - mean;
  }

  const n = signal.length;
  const half = Math.floor(n / 2);
  const minTau = Math.max(2, Math.floor(internalSr / MAX_FREQ_HZ));
  const maxTau = Math.min(half - 2, Math.ceil(internalSr / minFreq));
  if (minTau >= maxTau) return null;

  const cmnd = new Float64Array(maxTau + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let d = 0;
    for (let j = 0; j < half; j++) {
      const delta = signal[j]! - signal[j + tau]!;
      d += delta * delta;
    }
    runningSum += d;
    cmnd[tau] = runningSum > 1e-12 ? (d * tau) / runningSum : 1;
  }

  let tauIdx = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmnd[tau]! < YIN_THRESHOLD) {
      while (tau + 1 < maxTau && cmnd[tau + 1]! < cmnd[tau]!) tau++;
      tauIdx = tau;
      break;
    }
  }
  if (tauIdx < 0) {
    let minVal = cmnd[minTau]!;
    tauIdx = minTau;
    for (let i = minTau + 1; i < maxTau; i++) {
      if (cmnd[i]! < minVal) {
        minVal = cmnd[i]!;
        tauIdx = i;
      }
    }
  }

  // Sub-harmonic check for hammer-ons with strong 2nd harmonic.
  // Compare parabolically interpolated minima (not raw integer samples) so high notes whose
  // fractional period sits near *.5 at 8 kHz (e.g. F5 = 698.5 Hz, tau = 11.45) never falsely
  // drop an octave when 2*tau happens to land near an integer sample.
  const firstMin = parabolicMinimum(cmnd, tauIdx);
  const doubleCenter = Math.round(firstMin.lag * 2);
  if (doubleCenter + 2 < maxTau) {
    const lo = Math.max(minTau, doubleCenter - 2);
    const hi = Math.min(maxTau - 1, doubleCenter + 2);
    let best2x = doubleCenter;
    let best2xVal = cmnd[doubleCenter]!;
    for (let i = lo; i <= hi; i++) {
      if (cmnd[i]! < best2xVal) {
        best2xVal = cmnd[i]!;
        best2x = i;
      }
    }
    const secondMin = parabolicMinimum(cmnd, best2x);
    if (secondMin.value < firstMin.value * 0.55 && firstMin.value - secondMin.value > 0.05) {
      tauIdx = best2x;
    }
  }

  const finalMin = parabolicMinimum(cmnd, tauIdx);
  const clarity = Math.max(0, Math.min(1, 1 - finalMin.value));
  if (clarity < MIN_CLARITY) return null;

  const betterTau = finalMin.lag;
  const frequency =
    decimFactor > 1 && betterTau < 64
      ? sampleRate / refineHighFreqLag(samples, mean, betterTau * decimFactor, decimFactor)
      : internalSr / betterTau;
  if (frequency < minFreq || frequency > MAX_FREQ_HZ) return null;

  const midiNote = Math.round(69 + 12 * Math.log2(frequency / 440));
  const exactFreq = 440 * Math.pow(2, (midiNote - 69) / 12);
  const cents = 1200 * Math.log2(frequency / exactFreq);
  return { midiNote, frequency, cents, clarity };
}

/** Fast in-place radix-2 Cooley-Tukey FFT on real/imag arrays of power-of-two length. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]!;
        const uIm = im[i + j]!;
        const vRe = re[i + j + half]! * wRe - im[i + j + half]! * wIm;
        const vIm = re[i + j + half]! * wIm + im[i + j + half]! * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

const hannWindowCache = new Map<number, Float64Array>();
let fftScratchSize = 0;
let fftReScratch = new Float64Array(0);
let fftImScratch = new Float64Array(0);

function getHannWindow(length: number): Float64Array {
  let cached = hannWindowCache.get(length);
  if (!cached) {
    cached = new Float64Array(length);
    const invDen = length > 1 ? (2 * Math.PI) / (length - 1) : 0;
    for (let i = 0; i < length; i++) {
      cached[i] = 0.5 * (1 - Math.cos(invDen * i));
    }
    hannWindowCache.set(length, cached);
  }
  return cached;
}

/** Computes Hann-windowed magnitude spectrum zero-padded to <= ~6 Hz bin width. */
export function computeMagnitudeSpectrum(
  samples: Float32Array,
  sampleRate: number,
): { magnitudes: Float64Array; binHz: number; totalEnergy: number } {
  const clampedN = Math.min(samples.length, MAX_FFT_SIZE);
  const resFloor = Math.min(nextPow2(Math.ceil(sampleRate / TARGET_FFT_BIN_HZ)), MAX_FFT_SIZE);
  const fftSize = Math.min(MAX_FFT_SIZE, Math.max(nextPow2(clampedN), resFloor));
  if (fftScratchSize !== fftSize) {
    fftScratchSize = fftSize;
    fftReScratch = new Float64Array(fftSize);
    fftImScratch = new Float64Array(fftSize);
  }
  const re = fftReScratch;
  const im = fftImScratch;
  re.fill(0);
  im.fill(0);

  const win = getHannWindow(clampedN);
  for (let i = 0; i < clampedN; i++) {
    re[i] = (samples[i] ?? 0) * win[i]!;
  }

  fftInPlace(re, im);

  const nBins = (fftSize >> 1) + 1;
  const magnitudes = new Float64Array(nBins);
  let totalEnergy = 0;
  for (let k = 0; k < nBins; k++) {
    const m = Math.hypot(re[k]!, im[k]!);
    magnitudes[k] = m;
    totalEnergy += m * m;
  }
  return { magnitudes, binHz: sampleRate / fftSize, totalEnergy };
}

function peakNearHz(
  magnitudes: Float64Array,
  binHz: number,
  targetHz: number,
): { freq: number; mag: number } {
  const nBins = magnitudes.length;
  const lo = Math.max(0, Math.floor((targetHz * 0.971) / binHz));
  const hi = Math.min(nBins - 1, Math.ceil((targetHz * 1.03) / binHz));
  let pkBin = lo;
  let pk = 0;
  for (let k = lo; k <= hi; k++) {
    const m = magnitudes[k]!;
    if (m > pk) {
      pk = m;
      pkBin = k;
    }
  }
  let delta = 0;
  if (pkBin > 0 && pkBin < nBins - 1) {
    const a = magnitudes[pkBin - 1]!;
    const b = magnitudes[pkBin]!;
    const c = magnitudes[pkBin + 1]!;
    const denom = a - 2 * b + c;
    if (Math.abs(denom) > 1e-12) {
      delta = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom));
    }
  }
  return { freq: (pkBin + delta) * binHz, mag: pk };
}

/** Exact single-frequency Goertzel magnitude on a Hann-windowed signal (zero FFT bin rounding). */
function goertzelMagnitude(
  windowed: Float64Array,
  sampleRate: number,
  freqHz: number,
): number {
  const n = windowed.length;
  if (n === 0 || freqHz <= 0 || freqHz >= sampleRate * 0.49) return 0;
  const omega = (2 * Math.PI * freqHz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const s0 = windowed[i]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
  return Math.sqrt(power);
}

/**
 * Low-register polyphonic Goertzel harmonic-comb scorer for bass double-stops & chords (`< 48` MIDI).
 * Evaluates exact target harmonic frequencies (`k = 2..6`, plus `k = 1` when the window covers >= 2.5
 * cycles) vs off-harmonic midpoints without needing a 512 ms FFT.
 */
export function scoreTargetsWithGoertzelHarmonics(
  samples: Float32Array,
  sampleRate: number,
  targetNotes: readonly TabNote[],
): HarmonicCombColumnResult {
  const n = samples.length;
  if (n < 512 || sampleRate <= 0 || targetNotes.length === 0) {
    return { notes: [], hitCount: 0, totalCount: targetNotes.length, isHit: false };
  }
  const win = getHannWindow(n);
  const windowed = new Float64Array(n);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = (samples[i] ?? 0) * win[i]!;
    windowed[i] = v;
    sumSq += v * v;
  }
  const avgEnergy = (sumSq * n) / Math.max(1, n * 0.5);
  const allTargetHarmonics: number[] = [];
  for (const t of targetNotes) {
    const tf0 = 440 * Math.pow(2, (t.midiNote - 69) / 12);
    for (let k = 1; k <= 6; k++) allTargetHarmonics.push(tf0 * k);
  }
  const collides = (hz: number) =>
    allTargetHarmonics.some((h) => Math.abs(h - hz) <= h * 0.045);

  const windowSec = n / sampleRate;
  const scored: HarmonicCombNoteScore[] = [];
  let hitCount = 0;

  for (const note of targetNotes) {
    const f0 = 440 * Math.pow(2, (note.midiNote - 69) / 12);
    const startH = windowSec * f0 >= 2.5 ? 1 : 2;
    let harmEnergy = 0;
    let harmCount = 0;
    let fundMag = 0;
    let maxMag = 0;
    for (let k = startH; k <= 6; k++) {
      const m = goertzelMagnitude(windowed, sampleRate, f0 * k);
      harmEnergy += m * m;
      harmCount += 1;
      if (k === startH) fundMag = m;
      if (m > maxMag) maxMag = m;
    }

    const floorSamples: number[] = [];
    for (let k = startH; k < 6; k++) {
      for (const offset of [0.35, 0.5, 0.65]) {
        const probe = f0 * (k + offset);
        if (collides(probe)) continue;
        const m = goertzelMagnitude(windowed, sampleRate, probe);
        floorSamples.push(m * m);
      }
    }
    floorSamples.sort((a, b) => a - b);
    const floorAvg =
      floorSamples.length > 0
        ? floorSamples[Math.floor(floorSamples.length * 0.5)]!
        : avgEnergy / Math.max(1, n);

    const harmAvg = harmEnergy / Math.max(1, harmCount);
    const snr = harmAvg / Math.max(floorAvg, 1e-18);
    const fundamentalRatio = maxMag > 1e-12 ? fundMag / maxMag : 0;

    // Verify exact pitch peak at upper harmonics (k = 3..5) against ±1-semitone neighbors so
    // adjacent semitones (e.g. F1 instead of E1) cannot pass inside the low-f0 Hann main lobe.
    const isBendOrSlide = note.technique === 'b' || note.technique === 's' || note.technique === 'v';
    const isHarmonic = Boolean(note.harmonic);
    let targetUpperEnergy = 0;
    let adjDownEnergy = 0;
    let adjUpEnergy = 0;
    const semiDown = Math.pow(2, -1 / 12);
    const semiUp = Math.pow(2, 1 / 12);
    for (let k = 3; k <= 5; k++) {
      const m0 = goertzelMagnitude(windowed, sampleRate, f0 * k);
      const mDown = goertzelMagnitude(windowed, sampleRate, f0 * semiDown * k);
      const mUp = goertzelMagnitude(windowed, sampleRate, f0 * semiUp * k);
      targetUpperEnergy += m0 * m0;
      adjDownEnergy += mDown * mDown;
      adjUpEnergy += mUp * mUp;
    }
    const peakDominatesNeighbors =
      isBendOrSlide ||
      isHarmonic ||
      targetUpperEnergy >= Math.max(adjDownEnergy, adjUpEnergy) * 0.95;

    const minSnr = note.technique === 'h' || note.technique === 'p' || note.technique === 'pm' ? 2.4 : 3.2;
    const minFundRatio = isHarmonic || isBendOrSlide ? 0.05 : 0.12;
    const matched = snr >= minSnr && fundamentalRatio >= minFundRatio && peakDominatesNeighbors;
    if (matched) hitCount += 1;
    scored.push({
      midiNote: note.midiNote,
      matched,
      snr: Math.round(snr * 100) / 100,
      centsError: peakDominatesNeighbors ? 0 : 100,
      fundamentalRatio: Math.round(fundamentalRatio * 1000) / 1000,
    });
  }

  const requiredHits = targetNotes.length <= 3 ? targetNotes.length : Math.ceil(targetNotes.length * 0.75);
  return {
    notes: scored,
    hitCount,
    totalCount: targetNotes.length,
    isHit: hitCount >= requiredHits,
  };
}

/**
 * Target-guided harmonic-comb scorer for single notes, double-stops, power chords, and full chords.
 * Automatically dispatches low-register bass notes (`midiNote < 48`) to time-domain decimated YIN
 * (single notes, <10¢ accuracy at 80–115 ms latency) or exact Goertzel harmonics (`k = 2..6`,
 * polyphonic bass double-stops), while guitar register uses the fast FFT harmonic comb.
 */
export function scoreTargetsWithHarmonicComb(
  samples: Float32Array,
  sampleRate: number,
  targetNotes: readonly TabNote[],
): HarmonicCombColumnResult {
  if (samples.length < 512 || sampleRate <= 0 || targetNotes.length === 0) {
    return { notes: [], hitCount: 0, totalCount: targetNotes.length, isHit: false };
  }

  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms < 0.003) {
    return {
      notes: targetNotes.map((n) => ({
        midiNote: n.midiNote,
        matched: false,
        snr: 0,
        centsError: Infinity,
        fundamentalRatio: 0,
      })),
      hitCount: 0,
      totalCount: targetNotes.length,
      isHit: false,
    };
  }

  // Monophonic sub-guitar bass register (< E2 / MIDI 40): use low-latency time-domain decimated YIN
  if (targetNotes.length === 1 && targetNotes[0]!.midiNote < 40) {
    const target = targetNotes[0]!;
    const pitch = detectDecimatedGuitarPitch(samples, sampleRate, 0.003, HARD_MIN_FREQ_HZ);
    const isBendOrSlide =
      target.technique === 'b' || target.technique === 's' || target.technique === 'v';
    const maxCents = isBendOrSlide ? BEND_SLIDE_CENTS_TOLERANCE : DEFAULT_CENTS_TOLERANCE;
    if (pitch) {
      const targetHz = 440 * Math.pow(2, (target.midiNote - 69) / 12);
      const harmonicMatch =
        Boolean(target.harmonic) &&
        (pitch.midiNote === target.midiNote + 12 || pitch.midiNote === target.midiNote + 24);
      const centsErr = 1200 * Math.log2(pitch.frequency / targetHz);
      const matched = harmonicMatch || Math.abs(centsErr) <= maxCents;
      const syntheticSnr = matched ? Math.round((4 + pitch.clarity * 6) * 100) / 100 : 0;
      return {
        notes: [
          {
            midiNote: target.midiNote,
            matched,
            snr: syntheticSnr,
            centsError: Math.round(centsErr * 10) / 10,
            fundamentalRatio: matched ? Math.round(pitch.clarity * 1000) / 1000 : 0,
          },
        ],
        hitCount: matched ? 1 : 0,
        totalCount: 1,
        isHit: matched,
      };
    }
    return {
      notes: [
        {
          midiNote: target.midiNote,
          matched: false,
          snr: 0,
          centsError: Infinity,
          fundamentalRatio: 0,
        },
      ],
      hitCount: 0,
      totalCount: 1,
      isHit: false,
    };
  }

  // Polyphonic bass double-stops / low chords (< E2 / MIDI 40): exact Goertzel harmonics (k = 2..6)
  if (targetNotes.length > 1 && targetNotes.some((n) => n.midiNote < 40)) {
    return scoreTargetsWithGoertzelHarmonics(samples, sampleRate, targetNotes);
  }

  const spectrum = computeMagnitudeSpectrum(samples, sampleRate);
  return scoreTargetsFromSpectrum(spectrum.magnitudes, spectrum.binHz, spectrum.totalEnergy, targetNotes);
}

/**
 * Scores target notes directly against a precomputed magnitude spectrum so callers that also
 * run chroma analysis (e.g., polyphonic chord evaluators) avoid computing a duplicate FFT.
 */
export function scoreTargetsFromSpectrum(
  magnitudes: Float64Array,
  binHz: number,
  totalEnergy: number,
  targetNotes: readonly TabNote[],
): HarmonicCombColumnResult {
  if (magnitudes.length === 0 || binHz <= 0 || targetNotes.length === 0) {
    return { notes: [], hitCount: 0, totalCount: targetNotes.length, isHit: false };
  }
  const avgBinEnergy = totalEnergy / Math.max(1, magnitudes.length);

  // Precompute sibling note harmonic frequencies so power-chord fifths (1.5*f0) and chord tones
  // don't artificially inflate a note's off-harmonic noise floor estimate.
  const allTargetHarmonics: number[] = [];
  for (const n of targetNotes) {
    const nf0 = 440 * Math.pow(2, (n.midiNote - 69) / 12);
    for (let h = 1; h <= COMB_HARMONICS; h++) {
      allTargetHarmonics.push(nf0 * h);
    }
  }
  const collidesWithChordHarmonic = (freqHz: number): boolean =>
    allTargetHarmonics.some((hFreq) => Math.abs(hFreq - freqHz) <= hFreq * 0.045);

  const scored: HarmonicCombNoteScore[] = [];
  let hitCount = 0;

  for (const note of targetNotes) {
    const f0 = 440 * Math.pow(2, (note.midiNote - 69) / 12);
    let harmEnergy = 0;
    let fundMag = 0;
    let fundFreq = f0;
    let maxHarmMag = 0;

    for (let h = 1; h <= COMB_HARMONICS; h++) {
      const pk = peakNearHz(magnitudes, binHz, f0 * h);
      harmEnergy += pk.mag * pk.mag;
      if (h === 1) {
        fundMag = pk.mag;
        fundFreq = pk.freq;
      }
      if (pk.mag > maxHarmMag) maxHarmMag = pk.mag;
    }

    // Off-harmonic floor: sample non-integer harmonic midpoints (h + 0.35, h + 0.5, h + 0.65),
    // skipping probes that collide with another note's harmonics in the same chord, and take the median.
    const floorSamples: number[] = [];
    for (let h = 1; h < COMB_HARMONICS; h++) {
      for (const offset of [0.35, 0.5, 0.65]) {
        const probeHz = f0 * (h + offset);
        if (collidesWithChordHarmonic(probeHz)) continue;
        const pk = peakNearHz(magnitudes, binHz, probeHz);
        floorSamples.push(pk.mag * pk.mag);
      }
    }
    floorSamples.sort((a, b) => a - b);
    const floorAvg =
      floorSamples.length > 0
        ? floorSamples[Math.floor(floorSamples.length * 0.5)]!
        : avgBinEnergy;

    const harmAvg = harmEnergy / COMB_HARMONICS;
    const denom = Math.max(floorAvg, avgBinEnergy * 0.35, 1e-18);
    const snr = harmAvg / denom;
    const fundamentalRatio = maxHarmMag > 1e-12 ? fundMag / maxHarmMag : 0;
    const centsError = fundFreq > 0 ? 1200 * Math.log2(fundFreq / f0) : Infinity;

    const isSoftAttack = note.technique === 'h' || note.technique === 'p' || note.technique === 'pm';
    const isBendOrSlide = note.technique === 'b' || note.technique === 's' || note.technique === 'v';
    const isHarmonic = Boolean(note.harmonic);

    const minSnr = isSoftAttack ? SOFT_ATTACK_HARMONIC_SNR : DEFAULT_HARMONIC_SNR;
    const maxCents = isHarmonic
      ? Infinity
      : isBendOrSlide
        ? BEND_SLIDE_CENTS_TOLERANCE
        : DEFAULT_CENTS_TOLERANCE;
    const minFundRatio = isHarmonic || isBendOrSlide ? 0.05 : DEFAULT_FUNDAMENTAL_RATIO;

    const matched =
      snr >= minSnr && fundamentalRatio >= minFundRatio && Math.abs(centsError) <= maxCents;
    if (matched) hitCount += 1;

    scored.push({
      midiNote: note.midiNote,
      matched,
      snr: Math.round(snr * 100) / 100,
      centsError: Math.round(centsError * 10) / 10,
      fundamentalRatio: Math.round(fundamentalRatio * 1000) / 1000,
    });
  }

  // Single notes, double-stops, and power chords require all notes; 4+ string open chords allow 75%+ strings
  const requiredHits = targetNotes.length <= 3 ? targetNotes.length : Math.ceil(targetNotes.length * 0.75);
  return {
    notes: scored,
    hitCount,
    totalCount: targetNotes.length,
    isHit: hitCount >= requiredHits,
  };
}

/**
 * Spectral-flux pick/pluck-attack detector with configurable frequency band (`loHz..hiHz`)
 * and adaptive trailing mean threshold.
 */
export class SpectralFluxOnsetDetector {
  private prevMag: Float32Array | null = null;
  private fluxHistory: number[] = [];
  private fluxA = 0;
  private fluxB = 0;
  private lastOnsetMs = -Infinity;
  private readonly debounceMs: number;
  private readonly thresholdK: number;
  private loHz: number;
  private hiHz: number;

  constructor(opts?: { debounceMs?: number; thresholdK?: number; loHz?: number; hiHz?: number }) {
    this.debounceMs = opts?.debounceMs ?? 48;
    this.thresholdK = opts?.thresholdK ?? 1.85;
    this.loHz = opts?.loHz ?? 70;
    this.hiHz = opts?.hiHz ?? 3000;
  }

  public setBand(loHz: number, hiHz: number): void {
    const nextLo = Math.max(15, loHz);
    const nextHi = Math.max(nextLo + 100, hiHz);
    if (nextLo !== this.loHz || nextHi !== this.hiHz) {
      this.loHz = nextLo;
      this.hiHz = nextHi;
      this.prevMag = null;
    }
  }

  public reset(): void {
    this.prevMag = null;
    this.fluxHistory = [];
    this.fluxA = 0;
    this.fluxB = 0;
    this.lastOnsetMs = -Infinity;
  }

  /** Consumes an FFT magnitude slice (e.g., AnalyserNode `getByteFrequencyData` or linear magnitudes). */
  public processLinearSpectrum(
    magnitudes: ArrayLike<number>,
    sampleRate: number,
    fftSize: number,
    nowMs: number,
    rms: number,
  ): { isOnset: boolean; strength: number } {
    const binHz = sampleRate / Math.max(1, fftSize);
    const loBin = Math.max(1, Math.floor(this.loHz / binHz));
    const hiBin = Math.min(magnitudes.length - 1, Math.ceil(this.hiHz / binHz));
    const span = Math.max(1, hiBin - loBin + 1);

    if (!this.prevMag || this.prevMag.length !== span) {
      this.prevMag = new Float32Array(span);
      for (let i = 0; i < span; i++) this.prevMag[i] = magnitudes[loBin + i] ?? 0;
      return { isOnset: false, strength: 0 };
    }

    let flux = 0;
    for (let i = 0; i < span; i++) {
      const cur = magnitudes[loBin + i] ?? 0;
      const diff = cur - this.prevMag[i]!;
      if (diff > 0) flux += diff;
      this.prevMag[i] = cur;
    }

    this.fluxHistory.push(flux);
    if (this.fluxHistory.length > 24) this.fluxHistory.shift();
    let mean = 0;
    for (let i = 0; i < this.fluxHistory.length; i++) mean += this.fluxHistory[i]!;
    mean /= this.fluxHistory.length;

    const prevB = this.fluxB;
    const isPeak = prevB > this.fluxA && prevB >= flux;
    this.fluxA = this.fluxB;
    this.fluxB = flux;

    const adaptiveFloor = Math.max(0.08, mean * this.thresholdK);
    const isOnset =
      isPeak &&
      rms >= 0.012 &&
      prevB > adaptiveFloor &&
      nowMs - this.lastOnsetMs >= this.debounceMs;

    if (isOnset) {
      this.lastOnsetMs = nowMs;
      return { isOnset: true, strength: prevB };
    }
    return { isOnset: false, strength: 0 };
  }
}

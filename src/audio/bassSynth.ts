import type { GuitarPickupId } from '../domain/pedalboard';

export interface BassPluckOptions {
  readonly durationSec?: number;
  readonly palmMuted?: boolean;
  readonly legato?: boolean;
  readonly pickup?: GuitarPickupId;
}

/**
 * Karplus-Strong bass pluck synthesizer with a 22 Hz sub-rumble HPF (preserving 5-string B0 = 30.87 Hz
 * and 4-string E1 = 41.2 Hz fundamentals intact), fingerstyle/pick attack shaping, and bass magnetic
 * pickup coloration (`p-bass`, `j-bass`, `bass-active-hb`).
 */
export function synthesizeBassPluckBuffer(
  ctx: BaseAudioContext,
  midiNote: number,
  opts: BassPluckOptions = {},
): AudioBuffer {
  const sr = ctx.sampleRate;
  const freq = Math.max(20, 440 * Math.pow(2, (midiNote - 69) / 12));
  const palmMuted = opts.palmMuted === true;
  const legato = opts.legato === true;
  const pickup = opts.pickup ?? 'p-bass';
  const durationSec = Math.max(0.25, opts.durationSec ?? (palmMuted ? 0.45 : 2.1));
  const length = Math.max(1024, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  const exactPeriod = sr / freq;
  const intPeriod = Math.max(4, Math.floor(exactPeriod));
  const frac = exactPeriod - intPeriod;
  const bufSize = intPeriod + 4;
  const ring = new Float32Array(bufSize);

  // Warm fingerstyle pluck excitation (less high-frequency pick grit than guitar)
  const excitation = new Float32Array(intPeriod);
  const pluckRatio = pickup === 'j-bass' ? 0.16 : pickup === 'bass-active-hb' ? 0.21 : 0.28;
  const pluckIdx = Math.max(1, Math.floor(intPeriod * pluckRatio));
  const noiseMix = legato ? 0.05 : palmMuted ? 0.22 : 0.16;
  let noiseLp = 0;
  for (let i = 0; i < intPeriod; i++) {
    const tri = i <= pluckIdx ? i / pluckIdx : (intPeriod - i) / Math.max(1, intPeriod - pluckIdx);
    const white = Math.random() * 2 - 1;
    noiseLp = noiseLp + 0.35 * (white - noiseLp);
    excitation[i] = (tri * 2 - 1) * (1 - noiseMix) + noiseLp * noiseMix;
  }

  // Bass pickup position comb filter
  const pickupPos = pickup === 'j-bass' ? 0.14 : pickup === 'bass-active-hb' ? 0.19 : 0.27;
  const pickupDelay = Math.max(1, Math.round(intPeriod * pickupPos));
  for (let i = 0; i < intPeriod; i++) {
    const delayed = excitation[(i - pickupDelay + intPeriod) % intPeriod]!;
    ring[i] = excitation[i]! - delayed * 0.42;
  }

  const targetDecaySec = palmMuted ? 0.18 : midiNote < 36 ? 2.8 : 2.3;
  const decayFactor = Math.max(
    0.88,
    Math.min(0.9992, Math.pow(palmMuted ? 0.015 : 0.025, exactPeriod / (sr * targetDecaySec))),
  );
  const dampAlpha = palmMuted
    ? 0.2
    : pickup === 'p-bass'
      ? 0.44
      : pickup === 'j-bass'
        ? 0.62
        : 0.68;

  // 2nd-order bass pickup low-pass resonance
  const resHz = pickup === 'bass-active-hb' ? 2800 : pickup === 'j-bass' ? 2200 : 1550;
  const q = pickup === 'bass-active-hb' ? 1.55 : pickup === 'j-bass' ? 1.4 : 1.15;
  const w0 = (2 * Math.PI * resHz) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const nb0 = (1 - cosW0) / (2 * a0);
  const nb1 = (1 - cosW0) / a0;
  const nb2 = nb0;
  const na1 = (-2 * cosW0) / a0;
  const na2 = (1 - alpha) / a0;

  // 22 Hz sub-rumble / DC blocker preserves 5-string B0 (30.87 Hz) and 4-string E1 (41.2 Hz)
  const hpCoeff = Math.exp((-2 * Math.PI * 22) / sr);
  const attackSamples = Math.floor(sr * (palmMuted ? 0.008 : 0.005));
  const attackGain = legato ? 0.015 : palmMuted ? 0.16 : 0.09;

  let writePtr = 0;
  let lpPrev = 0;
  let atkLp = 0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let hpX = 0;
  let hpY = 0;

  for (let i = 0; i < length; i++) {
    const readA = (writePtr - intPeriod + bufSize) % bufSize;
    const readB = (writePtr - intPeriod - 1 + bufSize) % bufSize;
    const delayed = ring[readA]! * (1 - frac) + ring[readB]! * frac;

    const damped = decayFactor * (dampAlpha * delayed + (1 - dampAlpha) * lpPrev);
    lpPrev = damped;
    ring[writePtr] = damped;
    writePtr = (writePtr + 1) % bufSize;

    let thumbClick = 0;
    if (i < attackSamples) {
      const env = 1 - i / attackSamples;
      const w = Math.random() * 2 - 1;
      atkLp = atkLp + 0.28 * (w - atkLp);
      thumbClick = atkLp * env * env * attackGain;
    }

    const raw = delayed + thumbClick;
    const picked = nb0 * raw + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = raw;
    y2 = y1;
    y1 = picked;

    hpY = hpCoeff * (hpY + picked - hpX);
    hpX = picked;
    out[i] = hpY;
  }

  let peak = 0;
  for (let i = 0; i < length; i++) {
    const a = Math.abs(out[i]!);
    if (a > peak) peak = a;
  }
  const targetPeak = pickup === 'bass-active-hb' ? 0.28 : 0.24;
  if (peak > 1e-4) {
    const scale = targetPeak / peak;
    for (let i = 0; i < length; i++) out[i] = out[i]! * scale;
  }
  return buffer;
}

/**
 * Plays a pitch-accurate tuner reference tone. For sub-90 Hz bass open strings (B0, E1, A1, D2),
 * layers audible 2nd and 3rd harmonics alongside the fundamental so laptop & phone speakers
 * project a clear, tunable pitch instead of inaudible sub-bass.
 */
export function playTunerReferenceTone(
  ctx: AudioContext,
  freqHz: number,
  durationSec = 1.6,
): void {
  if (!Number.isFinite(freqHz) || freqHz < 20) return;
  const safeDurationSec = Math.max(0.08, Number.isFinite(durationSec) ? durationSec : 1.6);
  const now = ctx.currentTime + 0.01;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.24, now + 0.025);
  master.gain.exponentialRampToValueAtTime(0.0001, now + safeDurationSec);
  master.connect(ctx.destination);

  const partials: ReadonlyArray<{ mult: number; gain: number }> =
    freqHz < 90
      ? [
          { mult: 1, gain: 0.72 },
          { mult: 2, gain: 0.55 },
          { mult: 3, gain: 0.22 },
        ]
      : [
          { mult: 1, gain: 0.85 },
          { mult: 2, gain: 0.16 },
        ];

  let remaining = partials.length;
  for (const partial of partials) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz * partial.mult, now);
    g.gain.setValueAtTime(partial.gain, now);
    osc.connect(g);
    g.connect(master);
    osc.onended = () => {
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      remaining -= 1;
      if (remaining <= 0) {
        try {
          master.disconnect();
        } catch {
          // Ignore already-disconnected master gain
        }
      }
    };
    osc.start(now);
    osc.stop(now + safeDurationSec + 0.03);
  }
}

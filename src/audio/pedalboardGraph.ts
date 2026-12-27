import type { InstrumentFamily } from '../domain/modes/types';
import type {
  GuitarPickupId,
  NamConfig,
  PedalboardConfig,
  PedalInstance,
} from '../domain/pedalboard';
import { NamNodeController } from './namNodeManager';
import { loadCabinetIrBytes } from './namLibraryDb';

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Asymmetric soft/hard waveshaper curve simulating tube stages and diode clipping pedals. */
function makeClippingCurve(drive: number, asymmetry = 0.15, hardClip = false): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  if (drive <= 0.05) {
    for (let i = 0; i < samples; i++) curve[i] = (i * 2) / samples - 1;
    return curve;
  }
  const k = drive;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    const shifted = x + asymmetry * 0.14;
    let y: number;
    if (hardClip) {
      y = Math.max(-0.82, Math.min(0.82, Math.tanh(shifted * k * 1.45) * 1.15));
    } else {
      y = Math.tanh(shifted * k);
    }
    const dcZero = hardClip
      ? Math.max(-0.82, Math.min(0.82, Math.tanh(asymmetry * 0.14 * k * 1.45) * 1.15))
      : Math.tanh(asymmetry * 0.14 * k);
    curve[i] = y - dcZero;
  }
  return curve;
}

export interface GuitarPluckOptions {
  durationSec?: number;
  palmMuted?: boolean;
  legato?: boolean;
}

/**
 * Generates a realistic electric-guitar DI plucked-string buffer tuned to concert pitch
 * with fractional-delay waveguide synthesis, distinct open vs physical palm-mute damping,
 * crisp steel-string pick transient, magnetic pickup comb & RLC resonance, and NAM-calibrated DI level.
 */
export function synthesizeGuitarPluckBuffer(
  ctx: AudioContext,
  midiNote: number,
  pickup: GuitarPickupId,
  optsOrDuration: number | GuitarPluckOptions = 1.8,
): AudioBuffer {
  const opts: GuitarPluckOptions =
    typeof optsOrDuration === 'number' ? { durationSec: optsOrDuration } : optsOrDuration;
  const palmMuted = Boolean(opts.palmMuted);
  const legato = Boolean(opts.legato) && !palmMuted;
  const durationSec = palmMuted ? Math.min(opts.durationSec ?? 0.35, 0.38) : (opts.durationSec ?? 1.8);

  const sr = ctx.sampleRate;
  const freq = midiToHz(midiNote);
  const length = Math.max(2048, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  // Exact fractional delay length eliminates detuning on upper frets
  const exactPeriod = sr / freq;
  const intPeriod = Math.max(8, Math.floor(exactPeriod));
  const frac = exactPeriod - intPeriod;
  const bufSize = intPeriod + 4;
  const ring = new Float32Array(bufSize);

  // Bridge-side pluck geometry gives bright steel-string upper harmonics required by NAM amps
  const pluckRatio = pickup === 'humbucker-bridge' ? 0.12 : pickup === 'single-coil' ? 0.17 : 0.24;
  const pickIndex = Math.max(1, Math.min(intPeriod - 1, Math.round(intPeriod * pluckRatio)));
  const excitation = new Float32Array(intPeriod);
  let noiseLp = 0;
  let noisePrev = 0;
  const noiseMix = legato ? 0.08 : palmMuted ? 0.32 : 0.34;

  for (let i = 0; i < intPeriod; i++) {
    const tri =
      i <= pickIndex
        ? i / pickIndex
        : (intPeriod - i) / Math.max(1, intPeriod - pickIndex);
    const centeredTri = tri * 2 - 1;
    // High-passed crisp steel-string plectrum texture (removes low-end noise mud)
    const white = Math.random() * 2 - 1;
    const hpWhite = white - 0.65 * noisePrev;
    noisePrev = white;
    noiseLp = noiseLp + 0.62 * (hpWhite - noiseLp);
    excitation[i] = centeredTri * (1 - noiseMix) + noiseLp * noiseMix;
  }

  // Magnetic pickup position comb filter (simulates where pickup coils sense the vibrating string)
  const pickupPos = pickup === 'humbucker-bridge' ? 0.11 : pickup === 'single-coil' ? 0.18 : 0.26;
  const pickupDelay = Math.max(1, Math.round(intPeriod * pickupPos));
  for (let i = 0; i < intPeriod; i++) {
    const delayed = excitation[(i - pickupDelay + intPeriod) % intPeriod]!;
    ring[i] = excitation[i]! - delayed * 0.62;
  }

  // Pitch-normalized per-period decay: tight percussive bridge choke for palm mutes vs natural sustain for open notes
  const targetDecaySec = palmMuted
    ? midiNote < 48
      ? 0.13
      : 0.10
    : midiNote < 48
      ? 2.2
      : midiNote < 62
        ? 1.7
        : 1.3;
  const decayFactor = Math.max(
    0.86,
    Math.min(0.9988, Math.pow(palmMuted ? 0.012 : 0.02, exactPeriod / (sr * targetDecaySec))),
  );
  // Open strings keep rich 2-5 kHz harmonic bite; palm mutes heavily damp upper overtones inside the loop
  const dampAlpha = palmMuted
    ? 0.24
    : pickup === 'humbucker-neck'
      ? 0.56
      : pickup === 'humbucker-bridge'
        ? 0.76
        : 0.82;

  // 2nd-order RLC magnetic pickup resonant low-pass filter
  const pickupResHz =
    pickup === 'single-coil' ? 4100 : pickup === 'humbucker-bridge' ? 3100 : 2400;
  const pickupQ = pickup === 'single-coil' ? 2.2 : pickup === 'humbucker-bridge' ? 1.9 : 1.5;
  const w0 = (2 * Math.PI * pickupResHz) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * pickupQ);
  const b0 = (1 - cosW0) / 2;
  const b1 = 1 - cosW0;
  const b2 = (1 - cosW0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;
  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  // Pre-NAM high-pass filter: 22 Hz for sub-65 Hz bass fundamentals vs 85/105 Hz for guitar
  const isBassPluck =
    freq < 65 || pickup === 'p-bass' || pickup === 'j-bass' || pickup === 'bass-active-hb';
  const hpHz = isBassPluck ? 22 : palmMuted ? 105 : 85;
  const hpCoeff = Math.exp((-2 * Math.PI * hpHz) / sr);

  const pickBurstSamples = Math.floor(sr * (palmMuted ? 0.007 : 0.0045));
  const pickBurstGain = legato ? 0.02 : palmMuted ? 0.26 : 0.14;

  let writePtr = 0;
  let lpPrev = 0;
  let pickPrev = 0;
  let pickLp = 0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let hpX = 0;
  let hpY = 0;

  for (let i = 0; i < length; i++) {
    const readA = (writePtr - intPeriod + bufSize) % bufSize;
    const readB = (writePtr - intPeriod - 1 + bufSize) % bufSize;
    const delayedSample = ring[readA]! * (1 - frac) + ring[readB]! * frac;

    const damped = decayFactor * (dampAlpha * delayedSample + (1 - dampAlpha) * lpPrev);
    lpPrev = damped;
    ring[writePtr] = damped;
    writePtr = (writePtr + 1) % bufSize;

    // Band-limited plectrum attack click (gives unmistakable metal palm-mute "chug" & pick definition)
    let pickClick = 0;
    if (i < pickBurstSamples) {
      const env = 1 - i / pickBurstSamples;
      const w = Math.random() * 2 - 1;
      const hp = w - 0.72 * pickPrev;
      pickPrev = w;
      pickLp = pickLp + 0.48 * (hp - pickLp);
      pickClick = pickLp * env * env * pickBurstGain;
    }

    const rawString = delayedSample + pickClick;

    // Magnetic pickup RLC biquad coloration
    const picked = nb0 * rawString + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = rawString;
    y2 = y1;
    y1 = picked;

    // Tight high-pass / DC blocker
    hpY = hpCoeff * (hpY + picked - hpX);
    hpX = picked;
    out[i] = hpY;
  }

  // Calibrate to authentic electric guitar DI level for NAM (-15 to -12 dBFS peak)
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const a = Math.abs(out[i]!);
    if (a > peak) peak = a;
  }
  const targetPeak = palmMuted ? 0.25 : pickup === 'single-coil' ? 0.19 : 0.23;
  if (peak > 1e-4) {
    const scale = targetPeak / peak;
    for (let i = 0; i < length; i++) out[i] = out[i]! * scale;
  }

  return buffer;
}

/** Generates a synthetic stereo spring/hall reverb impulse response buffer. */
function createReverbImpulse(ctx: BaseAudioContext, decaySec: number, tone01: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(sr * Math.max(0.35, Math.min(3.5, decaySec))));
  const impulse = ctx.createBuffer(2, length, sr);
  const lpAlpha = 0.12 + tone01 * 0.55;

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.6);
      const white = Math.random() * 2 - 1;
      lp = lp + lpAlpha * (white - lp);
      data[i] = lp * env;
    }
  }
  return impulse;
}

export interface NodeChainPair {
  input: AudioNode;
  output: AudioNode;
  dispose: () => void;
}

/**
 * Builds one stompbox's node graph. Exported so the desktop live rig's native port
 * (`src-tauri/src/audio/rig/pedals.rs`) can be checked against it; keep the two in step.
 */
export function buildPedalNodes(
  ctx: BaseAudioContext,
  pedal: PedalInstance,
  voicing: InstrumentFamily = 'guitar',
): NodeChainPair {
  const isBass = voicing === 'bass';
  const p = pedal.params;
  const cleanups: Array<() => void> = [];
  const dispose = () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // Ignore already-stopped nodes
      }
    }
  };

  switch (pedal.type) {
    case 'nam': {
      // Handled directly via persistent mono `NamNodeController` instances inside `PedalboardAudioChain`.
      const pass = ctx.createGain();
      cleanups.push(() => pass.disconnect());
      return { input: pass, output: pass, dispose };
    }

    case 'comp': {
      const comp = ctx.createDynamicsCompressor();
      const sustain = (p.sustain ?? 55) / 100;
      const level = (p.level ?? 65) / 100;
      comp.threshold.value = -8 - sustain * 30;
      comp.knee.value = 14;
      comp.ratio.value = 2.5 + sustain * 6.5;
      comp.attack.value = 0.004;
      comp.release.value = 0.16;
      const out = ctx.createGain();
      out.gain.value = 0.65 + level * 1.1;
      comp.connect(out);
      cleanups.push(() => {
        comp.disconnect();
        out.disconnect();
      });
      return { input: comp, output: out, dispose };
    }

    case 'ts808': {
      const drive = (p.drive ?? 25) / 100;
      const tone = (p.tone ?? 65) / 100;
      const level = (p.level ?? 70) / 100;

      // Authentic TS808 pre-boost voicing: 85 Hz sub-rumble cut on guitar, 28 Hz on bass
      const subHp = ctx.createBiquadFilter();
      subHp.type = 'highpass';
      subHp.frequency.value = isBass ? 28 : 85;
      subHp.Q.value = 0.71;
      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = isBass ? 120 : 220;
      lowShelf.gain.value = isBass ? -1.2 : -4.2;
      const midHump = ctx.createBiquadFilter();
      midHump.type = 'peaking';
      midHump.frequency.value = 740;
      midHump.Q.value = 1.05;
      midHump.gain.value = 3.2 + drive * 2.8;
      const preGain = ctx.createGain();
      preGain.gain.value = 0.95 + drive * 2.4;
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeClippingCurve(0.65 + drive * 8.0, 0.08, false);
      shaper.oversample = '2x';
      const toneLp = ctx.createBiquadFilter();
      toneLp.type = 'lowpass';
      toneLp.frequency.value = 2800 + tone * 5200;
      const out = ctx.createGain();
      out.gain.value = 0.62 + level * 0.68;

      subHp.connect(lowShelf);
      lowShelf.connect(midHump);
      midHump.connect(preGain);
      preGain.connect(shaper);
      shaper.connect(toneLp);
      toneLp.connect(out);
      cleanups.push(() => {
        subHp.disconnect();
        lowShelf.disconnect();
        midHump.disconnect();
        preGain.disconnect();
        shaper.disconnect();
        toneLp.disconnect();
        out.disconnect();
      });
      return { input: subHp, output: out, dispose };
    }

    case 'klon': {
      const gain = (p.gain ?? 40) / 100;
      const treble = (p.treble ?? 58) / 100;
      const output = (p.output ?? 70) / 100;

      // Centaur clean-blend + germanium soft clip + high shelf
      const input = ctx.createGain();
      const dry = ctx.createGain();
      dry.gain.value = Math.max(0.15, 0.72 - gain * 0.48);
      const wetDrive = ctx.createGain();
      wetDrive.gain.value = 1.0 + gain * 4.2;
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeClippingCurve(1.8 + gain * 8.0, 0.18, false);
      shaper.oversample = '2x';
      const wetMix = ctx.createGain();
      wetMix.gain.value = 0.45 + gain * 0.55;
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.value = 2600;
      shelf.gain.value = (treble - 0.5) * 12;
      const out = ctx.createGain();
      out.gain.value = 0.55 + output * 1.25;

      input.connect(dry);
      dry.connect(shelf);
      input.connect(wetDrive);
      wetDrive.connect(shaper);
      shaper.connect(wetMix);
      wetMix.connect(shelf);
      shelf.connect(out);
      cleanups.push(() => {
        input.disconnect();
        dry.disconnect();
        wetDrive.disconnect();
        shaper.disconnect();
        wetMix.disconnect();
        shelf.disconnect();
        out.disconnect();
      });
      return { input, output: out, dispose };
    }

    case 'ds1':
    case 'rat':
    case 'metal-dist': {
      const driveAmt =
        pedal.type === 'ds1'
          ? (p.dist ?? 65) / 100
          : pedal.type === 'rat'
            ? (p.distortion ?? 70) / 100
            : (p.gain ?? 80) / 100;
      const levelAmt =
        pedal.type === 'rat' ? (p.volume ?? 68) / 100 : (p.level ?? 65) / 100;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = isBass
        ? pedal.type === 'metal-dist'
          ? 30
          : 25
        : pedal.type === 'metal-dist'
          ? 115
          : 95;
      const pre = ctx.createGain();
      pre.gain.value = 1.6 + driveAmt * (pedal.type === 'metal-dist' ? 8.5 : 6.0);
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeClippingCurve(
        4 + driveAmt * (pedal.type === 'metal-dist' ? 28 : 18),
        pedal.type === 'rat' ? 0.25 : 0.14,
        true,
      );
      shaper.oversample = '2x';

      const eq = ctx.createBiquadFilter();
      if (pedal.type === 'metal-dist') {
        eq.type = 'peaking';
        eq.frequency.value = 820;
        eq.Q.value = 1.2;
        eq.gain.value = -((p.scoop ?? 65) / 100) * 11;
      } else if (pedal.type === 'rat') {
        eq.type = 'lowpass';
        // Classic Rat filter works in reverse: higher filter = darker
        eq.frequency.value = 5600 - ((p.filter ?? 45) / 100) * 3900;
      } else {
        eq.type = 'lowpass';
        eq.frequency.value = 1900 + ((p.tone ?? 50) / 100) * 4400;
      }

      const out = ctx.createGain();
      out.gain.value = 0.35 + levelAmt * 0.9;

      hp.connect(pre);
      pre.connect(shaper);
      shaper.connect(eq);
      eq.connect(out);
      cleanups.push(() => {
        hp.disconnect();
        pre.disconnect();
        shaper.disconnect();
        eq.disconnect();
        out.disconnect();
      });
      return { input: hp, output: out, dispose };
    }

    case 'eq7': {
      const bass = ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = isBass ? 80 : 140;
      bass.gain.value = (((p.bass ?? 55) - 50) / 50) * 10;

      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 850;
      mid.Q.value = 1.0;
      mid.gain.value = (((p.mid ?? 45) - 50) / 50) * 10;

      const treble = ctx.createBiquadFilter();
      treble.type = 'highshelf';
      treble.frequency.value = 2800;
      treble.gain.value = (((p.treble ?? 60) - 50) / 50) * 10;

      bass.connect(mid);
      mid.connect(treble);
      cleanups.push(() => {
        bass.disconnect();
        mid.disconnect();
        treble.disconnect();
      });
      return { input: bass, output: treble, dispose };
    }

    case 'chorus': {
      const rate = 0.25 + ((p.rate ?? 35) / 100) * 3.8;
      const depth = 0.001 + ((p.depth ?? 55) / 100) * 0.0055;
      const mix = (p.mix ?? 45) / 100;

      const input = ctx.createGain();
      const dry = ctx.createGain();
      dry.gain.value = 1 - mix * 0.45;
      const wet = ctx.createGain();
      wet.gain.value = mix * 0.8;
      const delay = ctx.createDelay(0.05);
      delay.delayTime.value = 0.015;
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = rate;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = depth;
      const out = ctx.createGain();

      lfo.connect(lfoGain);
      lfoGain.connect(delay.delayTime);
      lfo.start();

      input.connect(dry);
      dry.connect(out);
      input.connect(delay);
      delay.connect(wet);
      wet.connect(out);

      cleanups.push(() => {
        lfo.stop();
        lfo.disconnect();
        lfoGain.disconnect();
        input.disconnect();
        dry.disconnect();
        delay.disconnect();
        wet.disconnect();
        out.disconnect();
      });
      return { input, output: out, dispose };
    }

    case 'delay': {
      const timeSec = Math.max(0.06, Math.min(0.85, (p.time ?? 320) / 1000));
      const feedbackAmt = Math.min(0.82, (p.feedback ?? 35) / 100);
      const mix = (p.mix ?? 28) / 100;

      const input = ctx.createGain();
      const dry = ctx.createGain();
      dry.gain.value = 1;
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = timeSec;
      const analogLp = ctx.createBiquadFilter();
      analogLp.type = 'lowpass';
      analogLp.frequency.value = 3200;
      const fb = ctx.createGain();
      fb.gain.value = feedbackAmt;
      const wet = ctx.createGain();
      wet.gain.value = mix * 0.78;
      const out = ctx.createGain();

      input.connect(dry);
      dry.connect(out);
      input.connect(delay);
      delay.connect(analogLp);
      analogLp.connect(fb);
      fb.connect(delay);
      analogLp.connect(wet);
      wet.connect(out);

      cleanups.push(() => {
        input.disconnect();
        dry.disconnect();
        delay.disconnect();
        analogLp.disconnect();
        fb.disconnect();
        wet.disconnect();
        out.disconnect();
      });
      return { input, output: out, dispose };
    }

    case 'blues-driver': {
      const gain = (p.gain ?? 48) / 100;
      const tone = (p.tone ?? 55) / 100;
      const level = (p.level ?? 68) / 100;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = isBass ? 24 : 72;
      const preGain = ctx.createGain();
      preGain.gain.value = 1.1 + gain * 4.4;
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeClippingCurve(1.4 + gain * 10.5, 0.22, false);
      shaper.oversample = '2x';
      const toneFilter = ctx.createBiquadFilter();
      toneFilter.type = 'highshelf';
      toneFilter.frequency.value = 1800;
      toneFilter.gain.value = (tone - 0.5) * 14;
      const out = ctx.createGain();
      out.gain.value = 0.52 + level * 0.9;

      hp.connect(preGain);
      preGain.connect(shaper);
      shaper.connect(toneFilter);
      toneFilter.connect(out);
      cleanups.push(() => {
        hp.disconnect();
        preGain.disconnect();
        shaper.disconnect();
        toneFilter.disconnect();
        out.disconnect();
      });
      return { input: hp, output: out, dispose };
    }

    case 'fuzz': {
      const sustain = (p.sustain ?? 75) / 100;
      const tone = (p.tone ?? 50) / 100;
      const volume = (p.volume ?? 65) / 100;

      const preGain = ctx.createGain();
      preGain.gain.value = 2.4 + sustain * 12.0;
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeClippingCurve(8 + sustain * 32, 0.06, true);
      shaper.oversample = '4x';
      // Classic Big Muff passive mid-scoop + tilt tone stack
      const midScoop = ctx.createBiquadFilter();
      midScoop.type = 'peaking';
      midScoop.frequency.value = 950;
      midScoop.Q.value = 0.85;
      midScoop.gain.value = -7.5;
      const toneTilt = ctx.createBiquadFilter();
      toneTilt.type = 'lowpass';
      toneTilt.frequency.value = 1400 + tone * 5400;
      const out = ctx.createGain();
      out.gain.value = 0.34 + volume * 0.72;

      preGain.connect(shaper);
      shaper.connect(midScoop);
      midScoop.connect(toneTilt);
      toneTilt.connect(out);
      cleanups.push(() => {
        preGain.disconnect();
        shaper.disconnect();
        midScoop.disconnect();
        toneTilt.disconnect();
        out.disconnect();
      });
      return { input: preGain, output: out, dispose };
    }

    case 'phaser': {
      const speed = (p.speed ?? 35) / 100;
      const depth = (p.depth ?? 70) / 100;

      const input = ctx.createGain();
      const dry = ctx.createGain();
      dry.gain.value = 0.65;
      const wet = ctx.createGain();
      wet.gain.value = 0.35 + depth * 0.45;
      const out = ctx.createGain();

      // 4-stage cascaded all-pass filter bank modulated by LFO (Phase 90 topology)
      const stages = [420, 920, 1850, 3400].map((baseFreq) => {
        const ap = ctx.createBiquadFilter();
        ap.type = 'allpass';
        ap.frequency.value = baseFreq;
        ap.Q.value = 1.6;
        return ap;
      });
      for (let i = 0; i < stages.length - 1; i++) {
        stages[i]!.connect(stages[i + 1]!);
      }
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.18 + speed * 5.2;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 260 + depth * 1100;
      lfo.connect(lfoGain);
      stages.forEach((ap) => lfoGain.connect(ap.frequency));
      lfo.start();

      input.connect(dry);
      dry.connect(out);
      input.connect(stages[0]!);
      stages[stages.length - 1]!.connect(wet);
      wet.connect(out);

      cleanups.push(() => {
        lfo.stop();
        lfo.disconnect();
        lfoGain.disconnect();
        stages.forEach((ap) => ap.disconnect());
        input.disconnect();
        dry.disconnect();
        wet.disconnect();
        out.disconnect();
      });
      return { input, output: out, dispose };
    }

    case 'tremolo': {
      const rate = (p.rate ?? 45) / 100;
      const depth = (p.depth ?? 55) / 100;

      const ampMod = ctx.createGain();
      ampMod.gain.value = 1 - depth * 0.42;
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 1.2 + rate * 9.5;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = depth * 0.42;
      lfo.connect(lfoDepth);
      lfoDepth.connect(ampMod.gain);
      lfo.start();

      cleanups.push(() => {
        lfo.stop();
        lfo.disconnect();
        lfoDepth.disconnect();
        ampMod.disconnect();
      });
      return { input: ampMod, output: ampMod, dispose };
    }

    case 'reverb': {
      const decaySec = 0.4 + ((p.decay ?? 45) / 100) * 2.4;
      const tone01 = (p.tone ?? 60) / 100;
      const mix = (p.mix ?? 26) / 100;

      const input = ctx.createGain();
      const dry = ctx.createGain();
      dry.gain.value = 1 - mix * 0.3;
      const convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx, decaySec, tone01);
      const wet = ctx.createGain();
      wet.gain.value = mix * 0.9;
      const out = ctx.createGain();

      input.connect(dry);
      dry.connect(out);
      input.connect(convolver);
      convolver.connect(wet);
      wet.connect(out);

      cleanups.push(() => {
        input.disconnect();
        dry.disconnect();
        convolver.disconnect();
        wet.disconnect();
        out.disconnect();
      });
      return { input, output: out, dispose };
    }
  }
}

/**
 * Shapes the raw dry electric guitar DI with authentic passive magnetic pickup RLC inductance
 * and calibrated output drive before hitting pedals and Neural Amp Modeler.
 */
function buildPickupVoicingNodes(ctx: AudioContext, pickup: GuitarPickupId): NodeChainPair {
  const nodes: AudioNode[] = [];
  const trim = ctx.createGain();

  if (pickup === 'humbucker-bridge') {
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 235;
    body.Q.value = 0.9;
    body.gain.value = 2.0;

    const resonance = ctx.createBiquadFilter();
    resonance.type = 'peaking';
    resonance.frequency.value = 2650;
    resonance.Q.value = 1.35;
    resonance.gain.value = 2.2;

    const coilLp = ctx.createBiquadFilter();
    coilLp.type = 'lowpass';
    coilLp.frequency.value = 5100;
    coilLp.Q.value = 0.85;

    trim.gain.value = 1.38; // Hotter passive bridge humbucker output (+2.8 dB)
    nodes.push(body, resonance, coilLp, trim);
  } else if (pickup === 'humbucker-neck') {
    const warmth = ctx.createBiquadFilter();
    warmth.type = 'peaking';
    warmth.frequency.value = 310;
    warmth.Q.value = 0.85;
    warmth.gain.value = 2.4;

    const coilLp = ctx.createBiquadFilter();
    coilLp.type = 'lowpass';
    coilLp.frequency.value = 2250;
    coilLp.Q.value = 1.15;

    trim.gain.value = 1.24;
    nodes.push(warmth, coilLp, trim);
  } else if (pickup === 'p-bass') {
    const lowPunch = ctx.createBiquadFilter();
    lowPunch.type = 'peaking';
    lowPunch.frequency.value = 110;
    lowPunch.Q.value = 0.85;
    lowPunch.gain.value = 2.6;

    const growl = ctx.createBiquadFilter();
    growl.type = 'peaking';
    growl.frequency.value = 720;
    growl.Q.value = 1.05;
    growl.gain.value = 1.8;

    const coilLp = ctx.createBiquadFilter();
    coilLp.type = 'lowpass';
    coilLp.frequency.value = 3400;
    coilLp.Q.value = 0.8;

    trim.gain.value = 1.18;
    nodes.push(lowPunch, growl, coilLp, trim);
  } else if (pickup === 'j-bass') {
    const scoop = ctx.createBiquadFilter();
    scoop.type = 'peaking';
    scoop.frequency.value = 480;
    scoop.Q.value = 1.0;
    scoop.gain.value = -1.6;

    const clank = ctx.createBiquadFilter();
    clank.type = 'peaking';
    clank.frequency.value = 2400;
    clank.Q.value = 1.1;
    clank.gain.value = 2.2;

    trim.gain.value = 1.08;
    nodes.push(scoop, clank, trim);
  } else if (pickup === 'bass-active-hb') {
    const subTight = ctx.createBiquadFilter();
    subTight.type = 'lowshelf';
    subTight.frequency.value = 95;
    subTight.gain.value = 2.2;

    const bite = ctx.createBiquadFilter();
    bite.type = 'peaking';
    bite.frequency.value = 1900;
    bite.Q.value = 1.0;
    bite.gain.value = 2.5;

    trim.gain.value = 1.32;
    nodes.push(subTight, bite, trim);
  } else {
    // Crisp bridge/middle single-coil sparkle
    const chime = ctx.createBiquadFilter();
    chime.type = 'peaking';
    chime.frequency.value = 4100;
    chime.Q.value = 1.1;
    chime.gain.value = 1.6;

    trim.gain.value = 1.0;
    nodes.push(chime, trim);
  }

  for (let i = 0; i < nodes.length - 1; i++) {
    nodes[i]!.connect(nodes[i + 1]!);
  }

  return {
    input: nodes[0]!,
    output: nodes[nodes.length - 1]!,
    dispose: () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    },
  };
}

function buildNamPostEqAndCabNodes(
  ctx: AudioContext,
  nam: NamConfig,
  decodedIrBuffer: AudioBuffer | null,
  voicing: InstrumentFamily = 'guitar',
): NodeChainPair {
  const isBass = voicing === 'bass';
  const nodes: AudioNode[] = [];

  if (nam.eqEnabled) {
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = isBass ? 85 : 135;
    bass.gain.value = ((nam.bass - 50) / 50) * 9;

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 820;
    mid.Q.value = 1.05;
    mid.gain.value = ((nam.mid - 50) / 50) * 10;

    const treble = ctx.createBiquadFilter();
    treble.type = 'highshelf';
    treble.frequency.value = 2600;
    treble.gain.value = ((nam.treble - 50) / 50) * 9;

    nodes.push(bass, mid, treble);
  }

  if (nam.cabEnabled && decodedIrBuffer) {
    const conv = ctx.createConvolver();
    conv.normalize = true;
    conv.buffer = decodedIrBuffer;

    // Subtle studio cab-mic polish: 82 Hz HPF for guitar vs 25 Hz for bass (preserves B0 = 30.87 Hz)
    const cabHp = ctx.createBiquadFilter();
    cabHp.type = 'highpass';
    cabHp.frequency.value = isBass ? 25 : 82;
    cabHp.Q.value = 0.71;

    const mudCut = ctx.createBiquadFilter();
    mudCut.type = 'peaking';
    mudCut.frequency.value = isBass ? 180 : 250;
    mudCut.Q.value = 1.05;
    mudCut.gain.value = isBass ? -1.0 : -1.6;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3000;
    presence.Q.value = 0.85;
    presence.gain.value = 1.2;

    const cabLp = ctx.createBiquadFilter();
    cabLp.type = 'lowpass';
    cabLp.frequency.value = 8600;
    cabLp.Q.value = 0.71;

    nodes.push(conv, cabHp, mudCut, presence, cabLp);
  } else if (nam.cabEnabled) {
    // Gentle safety rolloff while the .wav cabinet IR decodes asynchronously
    const safetyLp = ctx.createBiquadFilter();
    safetyLp.type = 'lowpass';
    safetyLp.frequency.value = 5200;
    nodes.push(safetyLp);
  }

  if (nodes.length === 0) {
    const pass = ctx.createGain();
    return { input: pass, output: pass, dispose: () => pass.disconnect() };
  }

  for (let i = 0; i < nodes.length - 1; i++) {
    nodes[i]!.connect(nodes[i + 1]!);
  }

  return {
    input: nodes[0]!,
    output: nodes[nodes.length - 1]!,
    dispose: () => {
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // Ignore
        }
      }
    },
  };
}

function rampGainSmoothly(param: AudioParam, now: number, targetValue: number, rampSec: number): void {
  const paramWithHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof paramWithHold.cancelAndHoldAtTime === 'function') {
    paramWithHold.cancelAndHoldAtTime(now);
  } else {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
  }
  param.linearRampToValueAtTime(targetValue, now + Math.max(0.002, rampSec));
}

function buildNamPedalConfig(pedal: PedalInstance): NamConfig {
  return {
    enabled: pedal.enabled && Boolean(pedal.namProfileId),
    activeProfileId: pedal.namProfileId ?? null,
    activeProfileName: pedal.namProfileName ?? null,
    inputDb: pedal.params.inputDb ?? 0,
    outputDb: pedal.params.outputDb ?? 0,
    normalize: pedal.namNormalize !== false,
    gateThresholdDb: -80,
    eqEnabled: false,
    bass: 50,
    mid: 50,
    treble: 50,
    cabEnabled: false,
    activeIrId: null,
    activeIrName: null,
    doubleTrack: false,
  };
}

/**
 * Manages the live Web Audio DSP signal chain for a configured guitar Pedalboard + NAM WASM + Cab IR.
 */
export class PedalboardAudioChain {
  private readonly ctx: AudioContext;
  public readonly input: GainNode;
  public readonly masterGain: GainNode;
  private readonly preLimiterGain: GainNode;
  private readonly outputGate: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly namController: NamNodeController;
  private readonly namPedalControllers = new Map<string, NamNodeController>();
  private activeDisposables: Array<() => void> = [];
  private isDisposed = false;
  private isGateOpen = false;
  private gateDipTimerId: number | null = null;

  private loadedIrId: string | null = null;
  private loadedIrBuffer: AudioBuffer | null = null;
  private loadingIrId: string | null = null;
  private loadingIrPromise: Promise<void> | null = null;
  private latestBoard: PedalboardConfig | null = null;
  private readyPromise: Promise<void> = Promise.resolve();

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.namController = new NamNodeController(ctx);
    // Clean +6 dB post-cab makeup gain before the -3 dBFS safety limiter to match mastered songs
    this.preLimiterGain = ctx.createGain();
    this.preLimiterGain.gain.value = 10 ** (6 / 20);
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.08;
    // Output gate starts closed (0) and ramps open cleanly on playback/audition so startup/rebuild never pops
    this.outputGate = ctx.createGain();
    this.outputGate.gain.value = 0;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.78;

    this.preLimiterGain.connect(this.limiter);
    this.limiter.connect(this.outputGate);
    this.outputGate.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);
    this.input.connect(this.preLimiterGain);
  }

  public setNamStatusListener(
    listener: ((status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void) | null,
  ): void {
    this.namController.onStatusChange = listener;
  }

  public setVolume(volume: number): void {
    if (this.isDisposed) return;
    this.masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * 0.9, this.ctx.currentTime, 0.015);
  }

  /** Smoothly opens or closes the click-free output gate (eliminates start/stop & Cab IR swap pops). */
  public setOutputGate(open: boolean, rampSec = open ? 0.008 : 0.018): void {
    if (this.isDisposed) return;
    this.isGateOpen = open;
    if (this.gateDipTimerId !== null) {
      window.clearTimeout(this.gateDipTimerId);
      this.gateDipTimerId = null;
    }
    rampGainSmoothly(this.outputGate.gain, this.ctx.currentTime, open ? 1 : 0, rampSec);
  }

  public async waitUntilReady(): Promise<void> {
    // Follow chained rebuilds (e.g. Cabinet IR decode completing and re-triggering `rebuild()`)
    // until `readyPromise` settles without being replaced, so cold first-play never drops notes.
    while (!this.isDisposed) {
      const current = this.readyPromise;
      await current;
      if (this.readyPromise === current) return;
    }
  }

  public rebuild(board: PedalboardConfig): void {
    if (this.isDisposed) return;
    this.latestBoard = board;
    const wasOpen = this.isGateOpen;
    if (wasOpen) {
      // Soft-mute output across graph swap so async Cab IR / pedal rebuilds never click
      rampGainSmoothly(this.outputGate.gain, this.ctx.currentTime, 0, 0.004);
    }
    this.teardownChain();

    const voicing: InstrumentFamily = board.voicing ?? 'guitar';
    const stages: NodeChainPair[] = [];
    const pendingTasks: Array<Promise<void>> = [];

    // Dispose controllers only for NAM pedals deleted from the board (bypassed pedals stay warm).
    const presentNamPedalIds = new Set(
      board.pedals.filter((p) => p.type === 'nam').map((p) => p.id),
    );
    for (const [id, ctrl] of this.namPedalControllers.entries()) {
      if (!presentNamPedalIds.has(id)) {
        ctrl.dispose();
        this.namPedalControllers.delete(id);
      }
    }

    const createNamPedalStage = (pedal: PedalInstance): NodeChainPair => {
      let ctrl = this.namPedalControllers.get(pedal.id);
      if (!ctrl) {
        ctrl = new NamNodeController(this.ctx, { monoOnly: true });
        this.namPedalControllers.set(pedal.id, ctrl);
      }
      const cfg = buildNamPedalConfig(pedal);
      pendingTasks.push(ctrl.syncConfig(cfg, cfg.enabled));
      return {
        input: ctrl.input,
        output: ctrl.output,
        dispose: () => {
          try {
            ctrl.output.disconnect();
          } catch {
            // Ignore
          }
        },
      };
    };

    // Keep bypassed NAM pedal worklets warm and synced to bypassed state.
    for (const pedal of board.pedals) {
      if (pedal.type === 'nam' && !pedal.enabled) {
        const existing = this.namPedalControllers.get(pedal.id);
        if (existing) {
          pendingTasks.push(existing.syncConfig(buildNamPedalConfig(pedal), false));
        }
      }
    }

    // 0. Passive Magnetic Pickup RLC Voicing & DI Calibration
    stages.push(buildPickupVoicingNodes(this.ctx, board.pickup));

    // 1. Pre-Amp Pedals (in exact signal-chain order)
    for (const pedal of board.pedals) {
      if (pedal.enabled && pedal.position === 'pre') {
        stages.push(
          pedal.type === 'nam'
            ? createNamPedalStage(pedal)
            : buildPedalNodes(this.ctx, pedal, voicing),
        );
      }
    }

    // 2. Neural Amp Modeler (NAM WASM) + Post-NAM EQ + Real Convolver .wav Speaker Cabinet IR
    const useNam = board.nam.enabled;
    pendingTasks.push(this.namController.syncConfig(board.nam, useNam));

    if (!useNam) {
      const gentle = this.ctx.createBiquadFilter();
      gentle.type = 'lowpass';
      gentle.frequency.value = 7200;
      stages.push({ input: gentle, output: gentle, dispose: () => gentle.disconnect() });
    } else {
      stages.push({
        input: this.namController.input,
        output: this.namController.output,
        dispose: () => {
          try {
            this.namController.output.disconnect();
          } catch {
            // Ignore
          }
        },
      });
      const irBufForActive =
        board.nam.cabEnabled && board.nam.activeIrId && board.nam.activeIrId === this.loadedIrId
          ? this.loadedIrBuffer
          : null;
      stages.push(buildNamPostEqAndCabNodes(this.ctx, board.nam, irBufForActive, voicing));

      if (board.nam.cabEnabled && board.nam.activeIrId && board.nam.activeIrId !== this.loadedIrId) {
        pendingTasks.push(this.loadCabinetIrAndRebuild(board.nam.activeIrId));
      }
    }

    // 3. FX Loop / Post-Amp Pedals (in exact signal-chain order)
    for (const pedal of board.pedals) {
      if (pedal.enabled && pedal.position === 'post') {
        stages.push(
          pedal.type === 'nam'
            ? createNamPedalStage(pedal)
            : buildPedalNodes(this.ctx, pedal, voicing),
        );
      }
    }

    this.readyPromise = Promise.all(pendingTasks).then(() => undefined);

    // Wire everything sequentially: input -> stage[0] -> ... -> limiter -> masterGain -> destination
    let cursor: AudioNode = this.input;
    for (const stage of stages) {
      cursor.connect(stage.input);
      cursor = stage.output;
      this.activeDisposables.push(stage.dispose);
    }
    cursor.connect(this.preLimiterGain);
    if (wasOpen) {
      if (this.gateDipTimerId !== null) window.clearTimeout(this.gateDipTimerId);
      this.gateDipTimerId = window.setTimeout(() => {
        this.gateDipTimerId = null;
        if (!this.isDisposed && this.isGateOpen) {
          rampGainSmoothly(this.outputGate.gain, this.ctx.currentTime, 1, 0.012);
        }
      }, 14);
    }
  }

  private loadCabinetIrAndRebuild(irId: string): Promise<void> {
    if (this.loadingIrId === irId && this.loadingIrPromise) {
      return this.loadingIrPromise;
    }
    const task = (async () => {
      const raw = await loadCabinetIrBytes(irId);
      if (!raw || this.isDisposed) return;
      try {
        const decoded = await this.ctx.decodeAudioData(raw);
        if (this.isDisposed) return;
        this.loadedIrId = irId;
        this.loadedIrBuffer = decoded;
        if (this.latestBoard && this.latestBoard.nam.activeIrId === irId) {
          this.rebuild(this.latestBoard);
        }
      } catch {
        // Ignore corrupt IR WAV decode errors
      }
    })().finally(() => {
      if (this.loadingIrPromise === task) {
        this.loadingIrPromise = null;
        this.loadingIrId = null;
      }
    });
    this.loadingIrId = irId;
    this.loadingIrPromise = task;
    return task;
  }

  private teardownChain(): void {
    try {
      this.input.disconnect();
    } catch {
      // Ignore
    }
    for (const fn of this.activeDisposables) {
      fn();
    }
    this.activeDisposables = [];
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.isGateOpen = false;
    if (this.gateDipTimerId !== null) {
      window.clearTimeout(this.gateDipTimerId);
      this.gateDipTimerId = null;
    }

    const now = this.ctx.currentTime;
    try {
      rampGainSmoothly(this.outputGate.gain, now, 0, 0.016);
    } catch {
      // Ignore if AudioContext already closed
    }

    // Wait one render cycle after ramping to 0 before disconnecting so speakers never hear a pop
    const finalize = () => {
      this.teardownChain();
      this.namController.dispose();
      for (const ctrl of this.namPedalControllers.values()) {
        ctrl.dispose();
      }
      this.namPedalControllers.clear();
      try {
        this.preLimiterGain.disconnect();
        this.limiter.disconnect();
        this.outputGate.disconnect();
        this.masterGain.disconnect();
      } catch {
        // Ignore
      }
    };
    if (this.ctx.state === 'running') {
      window.setTimeout(finalize, 28);
    } else {
      finalize();
    }
  }
}

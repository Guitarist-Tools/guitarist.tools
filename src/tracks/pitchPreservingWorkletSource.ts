/**
 * Self-contained Stereo WSOLA (Waveform Similarity Overlap-Add) Pitch-Shifting AudioWorkletProcessor.
 *
 * When multi-track AudioBufferSourceNodes play at `playbackRate = r`, their timing is
 * 100% sample-locked across all stems, while their pitch shifts by `r`. This processor applies
 * `pitchRatio = 2^(semitones / 12) / r` using 4-point cubic Hermite resampling and coarse-to-fine
 * exact-sample phase-locked 50%-overlap Hann grains (exact COLA unity gain, zero per-sample
 * allocations), running in zero-latency bit-exact bypass when `pitchRatio = 1.0`.
 */
export const PITCH_PRESERVING_WORKLET_NAME = 'wsola-pitch-restorer';

const WSOLA_GRAIN_SIZE = 2048;
const WSOLA_HALF_GRAIN = WSOLA_GRAIN_SIZE / 2;
const WSOLA_SONG_SEARCH_RADIUS = 320;
const WSOLA_SONG_SAFETY_MARGIN = 384;
const WSOLA_TRANSCRIPTION_SAFETY_MARGIN = 512;
const WSOLA_BYPASS_EPSILON = 0.002;
const WSOLA_MIN_PITCH_RATIO = 0.25;
const WSOLA_MAX_PITCH_RATIO = 4;
type PitchProfile = 'song' | 'transcription';

/** Converts a semitone offset into its equal-temperament frequency ratio (`2^(semitones / 12)`). */
export function semitonesToPitchMultiplier(semitones: number): number {
  if (!Number.isFinite(semitones) || semitones === 0) return 1;
  return Math.pow(2, Math.max(-12, Math.min(12, semitones)) / 12);
}

/**
 * Computes the combined worklet `pitchRatio` required to both cancel the pitch change from
 * `playbackRate` and apply the requested `pitchSemitones` transpose shift.
 */
export function computeEffectivePitchRatio(
  playbackRate: number,
  pitchSemitones = 0,
  profile: PitchProfile = 'song',
): number {
  const rate = Math.max(profile === 'transcription' ? 0.25 : 0.5, Math.min(2, playbackRate || 1));
  const raw = semitonesToPitchMultiplier(pitchSemitones) / rate;
  return Math.max(WSOLA_MIN_PITCH_RATIO, Math.min(WSOLA_MAX_PITCH_RATIO, raw));
}

function pitchSettings(
  playbackRate: number,
  sampleRate: number,
  profile: PitchProfile,
  pitchSemitones = 0,
) {
  const rate = Math.max(profile === 'transcription' ? 0.25 : 0.5, Math.min(2, playbackRate || 1));
  const pitchRatio = computeEffectivePitchRatio(rate, pitchSemitones, profile);
  if (profile === 'song') {
    return {
      pitchRatio,
      searchRadius: WSOLA_SONG_SEARCH_RADIUS,
      safetyMargin: WSOLA_SONG_SAFETY_MARGIN,
      searchStep: 6,
      templateStride: 6,
    };
  }
  // At quarter speed a low bass B is only 7.7 Hz before correction. Search a
  // full period down to 30 Hz at the original pitch. Scale the scan and
  // comparison strides too, keeping the cost roughly constant across speeds.
  const searchStep = Math.max(1, Math.round(2 / rate));
  const searchRadius = Math.ceil(sampleRate / (2 * 30 * rate * searchStep)) * searchStep;
  return {
    pitchRatio,
    searchRadius,
    safetyMargin: WSOLA_TRANSCRIPTION_SAFETY_MARGIN,
    searchStep,
    templateStride: Math.round(6 / rate),
  };
}

/**
 * Computes the steady-state acoustic group delay (in seconds) introduced by
 * `WsolaPitchRestorerProcessor` at a given stem playback rate and semitone transpose shift.
 *
 * When `effectivePitchRatio === 1.0` (e.g. 1.0x speed and 0 st), the worklet runs in bit-exact
 * 0-latency bypass. Otherwise, both overlapped Hann grains peak at
 * `baseDelay - halfGrain * (pitchRatio - 1)` samples behind the write head. Compensating count-in
 * and metronome scheduling by this exact latency keeps clicks phase-locked to the song audio.
 */
export function computePitchRestorerLatencySec(
  playbackRate: number,
  sampleRate: number,
  profile: PitchProfile = 'song',
  pitchSemitones = 0,
): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  const { pitchRatio, searchRadius, safetyMargin } = pitchSettings(
    playbackRate,
    sampleRate,
    profile,
    pitchSemitones,
  );
  if (Math.abs(pitchRatio - 1.0) < WSOLA_BYPASS_EPSILON) return 0;

  const catchUp = WSOLA_GRAIN_SIZE * Math.max(0, pitchRatio - 1);
  const baseDelay = Math.ceil(catchUp) + searchRadius + safetyMargin;
  const midDelaySamples = baseDelay - WSOLA_HALF_GRAIN * (pitchRatio - 1);
  return Math.max(0, midDelaySamples / sampleRate);
}

export const PITCH_PRESERVING_WORKLET_SOURCE = `
class WsolaPitchRestorerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'pitchRatio',
        defaultValue: 1.0,
        minValue: ${WSOLA_MIN_PITCH_RATIO},
        maxValue: ${WSOLA_MAX_PITCH_RATIO},
        automationRate: 'k-rate',
      },
    ];
  }

  constructor(options) {
    super();
    const settings = options?.processorOptions;
    this.transcription = settings?.profile === 'transcription';
    this.grainSize = ${WSOLA_GRAIN_SIZE};
    this.halfGrain = ${WSOLA_HALF_GRAIN};
    this.searchRadius = settings?.searchRadius ?? ${WSOLA_SONG_SEARCH_RADIUS};
    this.safetyMargin = settings?.safetyMargin ?? (this.transcription ? ${WSOLA_TRANSCRIPTION_SAFETY_MARGIN} : ${WSOLA_SONG_SAFETY_MARGIN});
    this.searchStep = settings?.searchStep ?? 6;
    this.templateStride = settings?.templateStride ?? 6;
    this.templateLength = this.transcription ? 64 : 48;
    // The earliest candidate lies one search radius behind the nominal read
    // head. High sample-rate interfaces may need more than 16k frames.
    this.ringSize = 16384;
    while (this.ringSize <= this.computeBaseDelay(4) + this.searchRadius) this.ringSize *= 2;
    this.ringMask = this.ringSize - 1;

    this.ringL = new Float32Array(this.ringSize);
    this.ringR = new Float32Array(this.ringSize);
    this.hann = new Float32Array(this.grainSize);
    for (let i = 0; i < this.grainSize; i += 1) {
      this.hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / this.grainSize));
    }

    this.writePos = 0;
    // A fresh transcription node starts at its target speed. A dry fade-in
    // would briefly sound the uncorrected pitch before the first grain.
    this.activeWetMix = this.transcription && settings.pitchRatio !== 1 ? 1 : 0;
    this.initialized = false;

    // Two alternating 50%-overlapped grains (exact COLA: hann[p] + hann[p + N/2] === 1)
    this.grainA = { readPos: 0, phase: 0 };
    this.grainB = { readPos: 0, phase: this.halfGrain };
    this.disposed = false;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'dispose') {
        this.disposed = true;
        this.port.onmessage = null;
        this.port.close();
      }
    };
  }

  readInterp(ring, pos) {
    // 4-point cubic Hermite (Catmull-Rom) preserves upper harmonics and pick attack cleanly.
    const idx = Math.floor(pos);
    const t = pos - idx;
    const mask = this.ringMask;
    const xm1 = ring[(idx - 1) & mask];
    const x0 = ring[idx & mask];
    const x1 = ring[(idx + 1) & mask];
    const x2 = ring[(idx + 2) & mask];
    const c1 = 0.5 * (x1 - xm1);
    const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
    const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
    return ((c3 * t + c2) * t + c1) * t + x0;
  }

  scoreCandidate(nomBase, refBase, offset) {
    const rL = this.ringL;
    const rR = this.ringR;
    const mask = this.ringMask;
    let dot = 0;
    let energy = 1e-6;
    const candBase = nomBase + offset;
    for (let k = 0; k < this.templateLength; k += 1) {
      const step = k * this.templateStride;
      const rIdx = (refBase + step) & mask;
      const cIdx = (candBase + step) & mask;
      const rv = rL[rIdx] + rR[rIdx];
      const cv = rL[cIdx] + rR[cIdx];
      dot += rv * cv;
      energy += cv * cv;
    }
    return dot / Math.sqrt(energy) - Math.abs(offset) * 1e-6;
  }

  findBestStart(nominalStart, refPos) {
    const refBase = Math.floor(refPos);
    const nomBase = Math.floor(nominalStart);

    // Coarse scan across the search window, then 1-sample fine refinement for crisp phase lock.
    let bestOffset = 0;
    let bestScore = -1e18;

    for (let offset = -this.searchRadius; offset <= this.searchRadius; offset += this.searchStep) {
      const score = this.scoreCandidate(nomBase, refBase, offset);
      if (score > bestScore) {
        bestScore = score;
        bestOffset = offset;
      }
    }

    if (this.searchStep > 1) {
      const fineMin = Math.max(-this.searchRadius, bestOffset - this.searchStep + 1);
      const fineMax = Math.min(this.searchRadius, bestOffset + this.searchStep - 1);
      for (let offset = fineMin; offset <= fineMax; offset += 1) {
        if (offset === bestOffset) continue;
        const score = this.scoreCandidate(nomBase, refBase, offset);
        if (score > bestScore) {
          bestScore = score;
          bestOffset = offset;
        }
      }
    }

    return nominalStart + bestOffset;
  }

  computeBaseDelay(pitchRatio) {
    // Keep the read head behind the write head for the entire grain.
    const catchUp = this.grainSize * Math.max(0, pitchRatio - 1);
    return Math.ceil(catchUp) + this.searchRadius + this.safetyMargin;
  }

  process(inputs, outputs, parameters) {
    if (this.disposed) return false;
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || output[0];
    const blockLen = outL.length;

    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;

    // Flush the delayed tail even after a non-looping transcription source ends.
    if (!inL && (!this.transcription || !this.activeWetMix)) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    const rawRatio = parameters.pitchRatio[0];
    const pitchRatio = Math.max(
      ${WSOLA_MIN_PITCH_RATIO},
      Math.min(${WSOLA_MAX_PITCH_RATIO}, rawRatio || 1.0),
    );
    const isBypass = Math.abs(pitchRatio - 1.0) < ${WSOLA_BYPASS_EPSILON};
    const targetWet = isBypass ? 0 : 1;

    // Fast 0-latency bit-exact passthrough when settled at 1.0x speed
    if (isBypass && this.activeWetMix <= 0.0001) {
      this.activeWetMix = 0;
      for (let i = 0; i < blockLen; i += 1) {
        const w = this.writePos & this.ringMask;
        const l = inL[i];
        const r = inR[i];
        this.ringL[w] = l;
        this.ringR[w] = r;
        this.writePos += 1;
        outL[i] = l;
        if (outR !== outL) outR[i] = r;
      }
      this.initialized = false;
      return true;
    }

    const baseDelay = this.computeBaseDelay(pitchRatio);

    if (!this.initialized) {
      const midDelay = baseDelay - this.halfGrain * (pitchRatio - 1);
      this.grainA.readPos = this.writePos - baseDelay;
      this.grainA.phase = 0;
      this.grainB.readPos = this.writePos - midDelay;
      this.grainB.phase = this.halfGrain;
      this.initialized = true;
    }

    const gA = this.grainA;
    const gB = this.grainB;
    const hann = this.hann;
    const rL = this.ringL;
    const rR = this.ringR;
    const mask = this.ringMask;
    const fadeStep = 1 / 1024;

    for (let i = 0; i < blockLen; i += 1) {
      const l = inL ? inL[i] : 0;
      const r = inR ? inR[i] : 0;
      const wIdx = this.writePos & mask;
      rL[wIdx] = l;
      rR[wIdx] = r;
      this.writePos += 1;

      if (gA.phase >= this.grainSize || this.writePos - gA.readPos < 4) {
        const nominal = this.writePos - baseDelay;
        gA.readPos = this.findBestStart(nominal, gB.readPos);
        gA.phase = 0;
      }
      if (gB.phase >= this.grainSize || this.writePos - gB.readPos < 4) {
        const nominal = this.writePos - baseDelay;
        gB.readPos = this.findBestStart(nominal, gA.readPos);
        gB.phase = 0;
      }

      const wA = hann[gA.phase];
      const wB = hann[gB.phase];
      const wetL = this.readInterp(rL, gA.readPos) * wA + this.readInterp(rL, gB.readPos) * wB;
      const wetR = this.readInterp(rR, gA.readPos) * wA + this.readInterp(rR, gB.readPos) * wB;

      gA.readPos += pitchRatio;
      gA.phase += 1;
      gB.readPos += pitchRatio;
      gB.phase += 1;

      if (this.activeWetMix < targetWet) {
        this.activeWetMix = Math.min(targetWet, this.activeWetMix + fadeStep);
      } else if (this.activeWetMix > targetWet) {
        this.activeWetMix = Math.max(targetWet, this.activeWetMix - fadeStep);
      }

      const wet = this.activeWetMix;
      const dry = 1 - wet;
      outL[i] = l * dry + wetL * wet;
      if (outR !== outL) {
        outR[i] = r * dry + wetR * wet;
      }
    }

    return true;
  }
}

registerProcessor('${PITCH_PRESERVING_WORKLET_NAME}', WsolaPitchRestorerProcessor);
`;

const registrations = new WeakMap<AudioContext, Promise<void>>();

export async function createPitchPreservingNode(
  ctx: AudioContext,
  initialPlaybackRate: number,
  profile: PitchProfile = 'song',
  initialPitchSemitones = 0,
): Promise<AudioWorkletNode | null> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return null;
  }
  try {
    // A second speed or pitch change may arrive while the first module is still loading.
    let registration = registrations.get(ctx);
    if (!registration) {
      const blob = new Blob([PITCH_PRESERVING_WORKLET_SOURCE], {
        type: 'application/javascript',
      });
      const url = URL.createObjectURL(blob);
      registration = ctx.audioWorklet.addModule(url)
        .catch((error) => { registrations.delete(ctx); throw error; })
        .finally(() => URL.revokeObjectURL(url));
      registrations.set(ctx, registration);
    }
    await registration;
    const settings = pitchSettings(initialPlaybackRate, ctx.sampleRate, profile, initialPitchSemitones);
    const node = new AudioWorkletNode(ctx, PITCH_PRESERVING_WORKLET_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      parameterData: { pitchRatio: settings.pitchRatio },
      processorOptions: { ...settings, profile },
    });
    return node;
  } catch {
    return null;
  }
}

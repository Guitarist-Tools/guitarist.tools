/**
 * Real-time AudioWorkletProcessor source for sample-accurate guitar pick-onset detection.
 * Uses a dual-band ripple-free asymmetric envelope (high-pass pick-click band + 18 ms release
 * full-band envelope) so sustained 82 Hz low-E strings never false-trigger on cycle ripple
 * while rapid 16th-note upstrokes still register with sub-millisecond accuracy.
 */
export const ONSET_WORKLET_SOURCE = `
class GuitarOnsetProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.threshold = 0.045;
    this.minDebounceSec = 0.045;
    this.channelMode = 'auto'; // 'auto' | 'ch1' | 'ch2' | 'ch1-2' | 'ch3' | 'ch4' | 'ch3-4'
    this.onsetProfile = 'guitar'; // 'guitar' | 'bass'
    this.disposed = false;

    this.hp1PrevX = 0;
    this.hp1PrevY = 0;
    this.hp2PrevX = 0;
    this.hp2PrevY = 0;

    this.hfFast = 0;
    this.hfSlow = 0;
    this.hfPeak = 0;
    this.hfValley = 0;
    this.hfArmed = true;

    this.fbFast = 0;
    this.fbSlow = 0;
    this.fbPeak = 0;
    this.fbValley = 0;
    this.fbArmed = true;

    this.lastAttackSample = -1000000;
    this.sampleCounter = 0;
    this.frameBlocks = 0;
    this.accSumSq = 0;
    this.accSamples = 0;
    this.accPeak = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'dispose') {
        this.disposed = true;
        this.port.onmessage = null;
        return;
      }
      if (typeof msg.threshold === 'number') this.threshold = msg.threshold;
      if (typeof msg.minDebounceSec === 'number') this.minDebounceSec = msg.minDebounceSec;
      if (typeof msg.channelMode === 'string') this.channelMode = msg.channelMode;
      if (msg.onsetProfile === 'bass' || msg.onsetProfile === 'guitar') {
        this.onsetProfile = msg.onsetProfile;
      }
    };
  }

  readSample(input, index) {
    const chCount = input.length;
    if (chCount === 0) return 0;
    const mode = this.channelMode;
    if (mode === 'ch1') return input[0] ? input[0][index] || 0 : 0;
    if (mode === 'ch2') return input[Math.min(1, chCount - 1)][index] || 0;
    if (mode === 'ch3') return input[Math.min(2, chCount - 1)][index] || 0;
    if (mode === 'ch4') return input[Math.min(3, chCount - 1)][index] || 0;
    if (mode === 'ch3-4' && chCount >= 3) {
      const c2 = input[2] ? input[2][index] : 0;
      const c3 = input[3] ? input[3][index] : c2;
      return Math.abs(c2) >= Math.abs(c3) ? c2 : c3;
    }
    if (mode === 'ch1-2' && chCount >= 2) {
      const c0 = input[0][index] || 0;
      const c1 = input[1][index] || 0;
      return Math.abs(c0) >= Math.abs(c1) ? c0 : c1;
    }
    let strongest = input[0] ? input[0][index] || 0 : 0;
    let maxAbs = strongest < 0 ? -strongest : strongest;
    const limit = chCount < 8 ? chCount : 8;
    for (let ch = 1; ch < limit; ch++) {
      const sample = input[ch] ? input[ch][index] || 0 : 0;
      const abs = sample < 0 ? -sample : sample;
      if (abs > maxAbs) {
        maxAbs = abs;
        strongest = sample;
      }
    }
    return strongest;
  }

  process(inputs) {
    if (this.disposed) return false;
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;

    const blockLen = input[0].length;
    const sr = sampleRate;
    const isBass = this.onsetProfile === 'bass';
    const hfCutoffHz = isBass ? 480 : 1320;
    const fbRelSec = isBass ? 0.045 : 0.028;
    const hpAlpha = Math.exp((-2 * Math.PI * hfCutoffHz) / sr);
    const hfAtk = Math.exp(-1 / (sr * 0.0008));
    const hfRel = Math.exp(-1 / (sr * 0.018));
    const hfSlowAtk = Math.exp(-1 / (sr * 0.024));
    const hfSlowRel = Math.exp(-1 / (sr * 0.004));
    const fbAtk = Math.exp(-1 / (sr * 0.0008));
    const fbRel = Math.exp(-1 / (sr * fbRelSec));
    const fbSlowAtk = Math.exp(-1 / (sr * fbRelSec));
    const fbSlowRel = Math.exp(-1 / (sr * 0.004));
    const minDebounceSamples = Math.round(this.minDebounceSec * sr);
    const thr = this.threshold;

    for (let i = 0; i < blockLen; i++) {
      const x = this.readSample(input, i);
      const absX = x < 0 ? -x : x;
      this.accSumSq += x * x;
      this.accSamples++;
      if (absX > this.accPeak) this.accPeak = absX;

      const globalSample = this.sampleCounter + i;
      const isDebounced = globalSample - this.lastAttackSample >= minDebounceSamples;

      const hp1 = hpAlpha * (this.hp1PrevY + x - this.hp1PrevX);
      this.hp1PrevX = x;
      this.hp1PrevY = hp1;
      const hp2 = hpAlpha * (this.hp2PrevY + hp1 - this.hp2PrevX);
      this.hp2PrevX = hp1;
      this.hp2PrevY = hp2;

      const hfIn = (hp2 < 0 ? -hp2 : hp2) * 1.6;
      this.hfFast = hfIn > this.hfFast ? hfAtk * this.hfFast + (1 - hfAtk) * hfIn : hfRel * this.hfFast + (1 - hfRel) * hfIn;
      this.hfSlow = this.hfFast > this.hfSlow ? hfSlowAtk * this.hfSlow + (1 - hfSlowAtk) * this.hfFast : hfSlowRel * this.hfSlow + (1 - hfSlowRel) * this.hfFast;

      this.fbFast = absX > this.fbFast ? fbAtk * this.fbFast + (1 - fbAtk) * absX : fbRel * this.fbFast + (1 - fbRel) * absX;
      this.fbSlow = this.fbFast > this.fbSlow ? fbSlowAtk * this.fbSlow + (1 - fbSlowAtk) * this.fbFast : fbSlowRel * this.fbSlow + (1 - fbSlowRel) * this.fbFast;

      if (!this.hfArmed) {
        if (this.hfFast > this.hfPeak) this.hfPeak = this.hfFast;
        if (isDebounced && (this.hfFast < this.hfPeak * 0.62 || this.hfFast < thr * 0.5)) {
          this.hfArmed = true;
          this.hfValley = this.hfFast;
        }
      } else if (this.hfFast < this.hfValley) {
        this.hfValley = this.hfFast;
      }

      if (!this.fbArmed) {
        if (this.fbFast > this.fbPeak) this.fbPeak = this.fbFast;
        if (isDebounced && (this.fbFast < this.fbPeak * 0.60 || this.fbFast < thr * 0.5)) {
          this.fbArmed = true;
          this.fbValley = this.fbFast;
        }
      } else if (this.fbFast < this.fbValley) {
        this.fbValley = this.fbFast;
      }

      const hfHit = this.hfArmed && this.hfFast >= thr && this.hfFast > this.hfSlow * 1.38 && this.hfFast > this.hfValley * 1.5 + thr * 0.2;
      const fbHit = this.fbArmed && this.fbFast >= thr && this.fbFast > this.fbSlow * 1.38 && this.fbFast > this.fbValley * 1.55 + thr * 0.2;

      if ((hfHit || fbHit) && isDebounced) {
        this.lastAttackSample = globalSample;
        const env = this.fbFast > this.hfFast ? this.fbFast : this.hfFast;
        this.hfPeak = this.hfFast;
        this.hfValley = this.hfFast;
        this.hfArmed = false;
        this.fbPeak = this.fbFast;
        this.fbValley = this.fbFast;
        this.fbArmed = false;
        const exactTime = currentTime + i / sr;
        const strength = Math.min(1, env / Math.max(thr * 3.0, 0.05));
        this.port.postMessage({ type: 'attack', audioTime: exactTime, strength });
      }
    }

    this.sampleCounter += blockLen;
    this.frameBlocks++;

    if (this.frameBlocks >= 4) {
      const rms = Math.sqrt(this.accSumSq / Math.max(1, this.accSamples));
      this.port.postMessage({
        type: 'frame',
        rms,
        peak: this.accPeak,
        audioTime: currentTime + blockLen / sr,
      });
      this.frameBlocks = 0;
      this.accSumSq = 0;
      this.accSamples = 0;
      this.accPeak = 0;
    }

    return true;
  }
}

registerProcessor('guitar-onset-processor', GuitarOnsetProcessor);
`;

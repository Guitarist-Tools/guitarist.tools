import { midiToFrequencyHz, type BendPrompt } from '../domain/bending';
import { getSharedAudioContext } from './audioContext';
import { synthesizeGuitarPluckBuffer } from './pedalboardGraph';

/**
 * Plays a clean, realistic guitar bend demonstration for the active prompt:
 * - Regular bend: plucks base fret, holds briefly, then smoothly bends to exact target pitch.
 * - Unison bend: plucks both anchor string and lower string, bending the lower string into exact unison.
 */
export async function playBendReference(prompt: BendPrompt, signal?: AbortSignal): Promise<void> {
  const ctx = getSharedAudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  if (signal?.aborted) return;
  const now = ctx.currentTime + 0.02;
  const ratio = Math.pow(2, prompt.targetCents / 1200);

  const bendBuf = synthesizeGuitarPluckBuffer(ctx, prompt.baseMidi, 'humbucker-bridge', {
    durationSec: 1.65,
  });
  const bendSrc = ctx.createBufferSource();
  bendSrc.buffer = bendBuf;
  bendSrc.playbackRate.setValueAtTime(1.0, now);
  bendSrc.playbackRate.setValueAtTime(1.0, now + 0.24);
  bendSrc.playbackRate.linearRampToValueAtTime(ratio, now + 0.62);

  const bendGain = ctx.createGain();
  bendGain.gain.setValueAtTime(0.001, now);
  bendGain.gain.linearRampToValueAtTime(0.75, now + 0.01);
  bendGain.gain.setValueAtTime(0.72, now + 1.25);
  bendGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);

  const toneLp = ctx.createBiquadFilter();
  toneLp.type = 'lowpass';
  toneLp.frequency.value = 3400;

  bendSrc.connect(bendGain);
  bendGain.connect(toneLp);
  toneLp.connect(ctx.destination);
  signal?.addEventListener('abort', () => toneLp.disconnect(), { once: true });
  bendSrc.start(now);
  bendSrc.stop(now + 1.58);

  if (prompt.mode === 'unison') {
    const anchorMidi = Math.round(prompt.targetMidiExact);
    const anchorBuf = synthesizeGuitarPluckBuffer(ctx, anchorMidi, 'humbucker-bridge', {
      durationSec: 1.65,
    });
    const anchorSrc = ctx.createBufferSource();
    anchorSrc.buffer = anchorBuf;

    const anchorGain = ctx.createGain();
    anchorGain.gain.setValueAtTime(0.001, now);
    anchorGain.gain.linearRampToValueAtTime(0.68, now + 0.01);
    anchorGain.gain.setValueAtTime(0.65, now + 1.25);
    anchorGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);

    anchorSrc.connect(anchorGain);
    anchorGain.connect(toneLp);
    anchorSrc.start(now);
    anchorSrc.stop(now + 1.58);
  }
}

/**
 * Lightweight continuous target-pitch drone for ear-training bends (bend until beating stops).
 */
export class TargetPitchDrone {
  private osc: OscillatorNode | null = null;
  private overtone: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private startEpoch = 0;

  public async start(targetMidiExact: number): Promise<void> {
    this.stop();
    const epoch = ++this.startEpoch;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (epoch !== this.startEpoch) return;
    const freq = midiToFrequencyHz(targetMidiExact);
    const now = ctx.currentTime;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.08);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, now);
    const overtoneGain = ctx.createGain();
    overtoneGain.gain.value = 0.22;

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    overtone.start(now);
    this.osc = osc;
    this.overtone = overtone;
    this.gain = gain;
  }

  public updatePitch(targetMidiExact: number): void {
    if (!this.osc || !this.overtone) return;
    const ctx = getSharedAudioContext();
    const freq = midiToFrequencyHz(targetMidiExact);
    this.osc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.02);
    this.overtone.frequency.setTargetAtTime(freq * 2, ctx.currentTime, 0.02);
  }

  public stop(): void {
    this.startEpoch += 1;
    const ctx = this.gain ? getSharedAudioContext() : null;
    const now = ctx?.currentTime ?? 0;
    try {
      if (this.gain) {
        this.gain.gain.cancelScheduledValues(now);
        this.gain.gain.setTargetAtTime(0.0001, now, 0.015);
      }
      this.osc?.stop(now + 0.05);
      this.overtone?.stop(now + 0.05);
    } catch {
      // Ignore already stopped oscillators
    }
    this.osc = null;
    this.overtone = null;
    this.gain = null;
  }
}

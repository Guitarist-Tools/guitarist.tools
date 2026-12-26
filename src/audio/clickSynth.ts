import type { MetronomeSound } from '../domain/types';
import woodAccent from '../../crates/rig-core/assets/metronome/woodblock-accent.wav?inline';
import woodBeat from '../../crates/rig-core/assets/metronome/woodblock-beat.wav?inline';
import woodSubdivision from '../../crates/rig-core/assets/metronome/woodblock-subdivision.wav?inline';
import clickAccent from '../../crates/rig-core/assets/metronome/synth-accent.wav?inline';
import clickBeat from '../../crates/rig-core/assets/metronome/synth-beat.wav?inline';
import clickSubdivision from '../../crates/rig-core/assets/metronome/synth-subdivision.wav?inline';
import bellAccent from '../../crates/rig-core/assets/metronome/cowbell-accent.wav?inline';
import bellBeat from '../../crates/rig-core/assets/metronome/cowbell-beat.wav?inline';
import bellSubdivision from '../../crates/rig-core/assets/metronome/cowbell-subdivision.wav?inline';
import warmAccent from '../../crates/rig-core/assets/metronome/clave-warm-accent.wav?inline';
import warmBeat from '../../crates/rig-core/assets/metronome/clave-warm-beat.wav?inline';
import warmSubdivision from '../../crates/rig-core/assets/metronome/clave-warm-subdivision.wav?inline';
import lowAccent from '../../crates/rig-core/assets/metronome/clave-low-accent.wav?inline';
import lowBeat from '../../crates/rig-core/assets/metronome/clave-low-beat.wav?inline';
import lowSubdivision from '../../crates/rig-core/assets/metronome/clave-low-subdivision.wav?inline';
import africanAccent from '../../crates/rig-core/assets/metronome/clave-african-accent.wav?inline';
import africanBeat from '../../crates/rig-core/assets/metronome/clave-african-beat.wav?inline';
import africanSubdivision from '../../crates/rig-core/assets/metronome/clave-african-subdivision.wav?inline';
import meinlAccent from '../../crates/rig-core/assets/metronome/clave-meinl-accent.wav?inline';
import meinlBeat from '../../crates/rig-core/assets/metronome/clave-meinl-beat.wav?inline';
import meinlSubdivision from '../../crates/rig-core/assets/metronome/clave-meinl-subdivision.wav?inline';

const voices: Record<MetronomeSound, { accent: string; beat: string; subdivision: string }> = {
  woodblock: { accent: woodAccent, beat: woodBeat, subdivision: woodSubdivision },
  synth: { accent: clickAccent, beat: clickBeat, subdivision: clickSubdivision },
  cowbell: { accent: bellAccent, beat: bellBeat, subdivision: bellSubdivision },
  'clave-warm': { accent: warmAccent, beat: warmBeat, subdivision: warmSubdivision },
  'clave-low': { accent: lowAccent, beat: lowBeat, subdivision: lowSubdivision },
  'clave-african': { accent: africanAccent, beat: africanBeat, subdivision: africanSubdivision },
  'clave-meinl': { accent: meinlAccent, beat: meinlBeat, subdivision: meinlSubdivision },
};

const buffers = new WeakMap<AudioContext, Map<string, AudioBuffer>>();

// Inline the same mono PCM16 WAVs as rig-core. Synchronous decoding keeps the first
// count-in on time, including when a stalled output is replaced during playback.
function clickBuffer(ctx: AudioContext, url: string): AudioBuffer {
  let bank = buffers.get(ctx);
  if (!bank) {
    bank = new Map();
    buffers.set(ctx, bank);
  }
  const cached = bank.get(url);
  if (cached) return cached;

  const wav = atob(url.slice(url.indexOf(',') + 1));
  // All shared WAVs use a fixed 44-byte header and 48 kHz samples.
  const buffer = ctx.createBuffer(1, (wav.length - 44) / 2, 48_000);
  const samples = buffer.getChannelData(0);
  for (let i = 0, offset = 44; i < samples.length; i++, offset += 2) {
    const value = wav.charCodeAt(offset) | (wav.charCodeAt(offset + 1) << 8);
    samples[i] = (value >= 0x8000 ? value - 0x10000 : value) / 32768;
  }
  bank.set(url, buffer);
  return buffer;
}

/**
 * Schedule one click on the player's clock. Volume is the player's mix level.
 * The sample already includes the relative emphasis. Disconnect the returned
 * gain to cancel a future click without cutting off earlier ones.
 */
export function triggerMetronomeClick(
  ctx: AudioContext,
  destination: AudioNode,
  time: number,
  volume: number,
  soundType: MetronomeSound,
  isAccent: boolean,
  isBeat: boolean,
): GainNode | undefined {
  if (volume <= 0) return;
  const level = isAccent ? 'accent' : isBeat ? 'beat' : 'subdivision';
  const buffer = clickBuffer(ctx, voices[soundType]?.[level] ?? voices.woodblock[level]);
  // A late scheduler refill must never replay a burst of overdue attacks.
  const now = ctx.currentTime;
  if (time + buffer.duration <= now) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume, time);
  source.connect(gain);
  gain.connect(destination);
  source.onended = () => {
    source.onended = null;
    source.disconnect();
    gain.disconnect();
  };
  if (time < now) source.start(now, now - time);
  else source.start(time);
  return gain;
}

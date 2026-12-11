/**
 * Lightweight Web Audio plucked synthesizer for interactive /guitar/ and /bass/
 * landing page micro-drills (fret plucks, chord strums, pitch bends, gallop click).
 * Lazily instantiates a single shared AudioContext on first user gesture.
 */

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume();
  }
  return sharedCtx;
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Play a clean plucked guitar or warm low-end bass note. */
export function playPluck(midi: number, isBass: boolean, delaySec = 0): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime + delaySec;
  const dur = isBass ? 0.95 : 0.72;
  const freq = midiToHz(midi);

  const osc = ctx.createOscillator();
  const sub = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = isBass ? 'triangle' : 'sawtooth';
  osc.frequency.setValueAtTime(freq, start);

  sub.type = 'sine';
  sub.frequency.setValueAtTime(freq, start);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(isBass ? Math.max(420, freq * 4.2) : freq * 5.5, start);
  filter.frequency.exponentialRampToValueAtTime(isBass ? Math.max(150, freq * 1.6) : freq * 1.8, start + dur * 0.7);
  filter.Q.value = isBass ? 1.1 : 1.4;

  const peak = isBass ? 0.34 : 0.2;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(filter);
  sub.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  sub.start(start);
  osc.stop(start + dur + 0.03);
  sub.stop(start + dur + 0.03);
}

/** Play a smooth guitar pitch bend from baseMidi up by targetCents. */
export function playBendPreview(baseMidi: number, targetCents: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime;
  const dur = 1.05;
  const baseHz = midiToHz(baseMidi);
  const targetHz = baseHz * 2 ** (targetCents / 1200);

  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(baseHz, start);
  osc.frequency.linearRampToValueAtTime(baseHz, start + 0.12);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, targetHz), start + 0.48);
  osc.frequency.setValueAtTime(Math.max(40, targetHz), start + 0.9);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(baseHz * 5.2, start);
  filter.frequency.exponentialRampToValueAtTime(baseHz * 2.2, start + dur);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(0.22, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + dur + 0.03);
}

/** Strum an array of MIDI notes with light guitar stagger. */
export function playChordStrum(midis: readonly number[]): void {
  midis.forEach((m, idx) => playPluck(m, false, idx * 0.028));
}

/** Crisp percussive woodblock / gallop click. */
export function playPulseClick(accent: boolean): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(accent ? 1280 : 880, start);
  osc.frequency.exponentialRampToValueAtTime(accent ? 520 : 380, start + 0.045);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(accent ? 0.24 : 0.14, start + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.055);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + 0.06);
}

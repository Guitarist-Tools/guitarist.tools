// Rebuild the shared click samples with `node scripts/render-metronome.mjs`.
// Render offline with the repository's pinned Playwright Chromium. No device output.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const folder = new URL('../crates/rig-core/assets/metronome/', import.meta.url);
const rate = 48_000;

function monoWav(samples) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  samples.forEach((sample, i) => wav.writeInt16LE(Math.round(sample * 32767), 44 + 2 * i));
  return wav;
}

// Preserve the original Web Audio voices. Bake emphasis into the samples once.
// Each player controls its mix volume independently.
async function render({ rate, sound, gain, pitch }) {
  const wood = sound === 'woodblock';
  const bell = sound === 'cowbell';
  const duration = wood ? 0.06 : bell ? 0.1 : 0.05;
  const ctx = new OfflineAudioContext(1, Math.round(rate * duration), rate);
  const envelope = ctx.createGain();
  envelope.connect(ctx.destination);
  envelope.gain.setValueAtTime(gain * (wood ? 0.65 : bell ? 0.35 : 0.6), 0);
  envelope.gain.exponentialRampToValueAtTime(0.001, wood ? 0.055 : bell ? 0.08 : 0.045);
  envelope.gain.linearRampToValueAtTime(0, duration);
  const filter = bell ? ctx.createBiquadFilter() : undefined;
  if (filter) {
    filter.type = 'bandpass';
    filter.Q.value = 3;
    filter.frequency.value = 800 * pitch;
    filter.connect(envelope);
  }
  for (const frequency of bell ? [540 * pitch, 800 * pitch] : [pitch]) {
    const osc = ctx.createOscillator();
    osc.type = wood ? 'sine' : bell ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(frequency, 0);
    if (wood) osc.frequency.exponentialRampToValueAtTime(frequency / 2, 0.015);
    osc.connect(filter ?? envelope);
    osc.start(0);
  }
  return Array.from((await ctx.startRendering()).getChannelData(0));
}

const voices = {
  woodblock: [1480, 1120, 880],
  synth: [1050, 800, 600],
  cowbell: [1.2, 1, 0.85],
};
const levels = { accent: 1, beat: 0.78, subdivision: 0.38 };
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ args: ['--mute-audio'] });
try {
  const page = await browser.newPage();
  for (const [sound, pitches] of Object.entries(voices)) {
    for (const [index, [level, gain]] of Object.entries(levels).entries()) {
      const samples = await page.evaluate(render, { rate, sound, gain, pitch: pitches[index] });
      await writeFile(new URL(`${sound}-${level}.wav`, folder), monoWav(samples));
    }
  }
} finally {
  await browser.close();
}

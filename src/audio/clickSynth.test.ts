import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { METRONOME_SOUNDS } from '../domain/types';
import { triggerMetronomeClick } from './clickSynth';

function audio() {
  const createBuffer = vi.fn((_channels: number, length: number) => {
    const data = new Float32Array(length);
    return { duration: length / 48_000, getChannelData: () => data };
  });
  const createBufferSource = vi.fn(() => ({
    buffer: null as AudioBuffer | null,
    start: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), onended: null as (() => void) | null,
  }));
  const createGain = () => ({
    gain: { setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn(),
  });
  const ctx = { currentTime: 1, createBuffer, createBufferSource, createGain } as unknown as AudioContext;
  return { ctx, createBuffer, createBufferSource };
}

describe('shared metronome voices', () => {
  it.each(METRONOME_SOUNDS)('plays the native %s samples at their original rate', sound => {
    const { ctx, createBufferSource, createBuffer } = audio();
    const peaks: number[] = [];
    for (const level of ['accent', 'beat', 'subdivision']) {
      const wav = readFileSync(`crates/rig-core/assets/metronome/${sound}-${level}.wav`);
      const frames = (wav.length - 44) / 2;
      const gain = triggerMetronomeClick(ctx, ctx.destination, 4.25, .6, sound, level === 'accent', level !== 'subdivision');
      const source = createBufferSource.mock.results.at(-1)!.value;
      expect(createBuffer).toHaveBeenLastCalledWith(1, frames, 48_000);
      const samples = source.buffer.getChannelData(0);
      expect(samples).toEqual(Float32Array.from({ length: frames }, (_, i) => wav.readInt16LE(44 + i * 2) / 32768));
      peaks.push(Math.max(...samples));
      expect(gain?.gain.setValueAtTime).toHaveBeenCalledWith(.6, 4.25);
      expect(source.start).toHaveBeenCalledWith(4.25);
      expect(source.connect).toHaveBeenCalledWith(gain);
      source.onended();
      expect(source.disconnect).toHaveBeenCalledOnce();
      expect(gain?.disconnect).toHaveBeenCalledOnce();
    }
    expect(peaks[0]).toBeGreaterThan(peaks[1]!);
    expect(peaks[1]).toBeGreaterThan(peaks[2]!);
    expect(peaks[2]).toBeGreaterThan(0);
  });

  it('drops expired clicks and plays only the remaining tail after a late refill', () => {
    const { ctx, createBufferSource } = audio();
    const click = (time: number) => triggerMetronomeClick(ctx, ctx.destination, time, 1, 'woodblock', false, true);
    expect(click(0.9)).toBeUndefined();
    expect(createBufferSource).not.toHaveBeenCalled();
    click(0.98);
    expect(createBufferSource.mock.results[0]!.value.start).toHaveBeenCalledWith(1, expect.closeTo(0.02, 8));
  });

  it('reuses samples within an output but schedules independently cancellable sources', () => {
    const a = audio(), b = audio();
    const play = (ctx: AudioContext, time: number, volume = 1) =>
      triggerMetronomeClick(ctx, ctx.destination, time, volume, 'cowbell', false, true);
    expect(play(a.ctx, 1, 0)).toBeUndefined();
    expect(a.createBufferSource).not.toHaveBeenCalled();
    const first = play(a.ctx, 2);
    play(a.ctx, 2.05)?.disconnect();
    expect(first?.disconnect).not.toHaveBeenCalled();
    expect(a.createBufferSource).toHaveBeenCalledTimes(2);
    expect(a.createBuffer).toHaveBeenCalledOnce();
    play(b.ctx, 3);
    expect(b.createBuffer).toHaveBeenCalledOnce();
  });
});

import { expect, it } from 'vitest';
import { waveEnvelope, waveTicks, waveWindow, zoomWaveWindow } from './beatGridWaveformMath';

it('keeps the point under the cursor fixed through zoom, including at the one-second limit', () => {
  const view = waveWindow(214, 12, 20);
  const zoom = zoomWaveWindow(214, view, 64, 0.75);
  expect(zoom).toEqual({ start: 26.25, span: 1 });
  expect(zoomWaveWindow(214, zoom, 1 / 20, 0.75)).toEqual(view);
  expect(zoomWaveWindow(214, zoom, 1 / 300, 0)).toEqual({ start: 0, span: 214 });
  expect(waveWindow(214, 220, 5)).toEqual({ start: 209, span: 5 });
  expect(waveWindow(0.5, -8, 0.2)).toEqual({ start: 0, span: 0.5 });
});

it('places precise time marks on narrow windows without flooding long recordings', () => {
  expect(waveTicks({ start: 35.11, span: 1 }, 500)).toEqual([35.2, 35.4, 35.6, 35.8, 36]);
  expect(waveTicks({ start: 0, span: 10000 }, 400).length).toBeLessThanOrEqual(4);
});

function audio(rate: number, ...channels: Float32Array[]) {
  return {
    numberOfChannels: channels.length,
    getChannelData: (index: number) => channels[index],
    length: channels[0]!.length,
    sampleRate: rate,
  } as AudioBuffer;
}

it('preserves single-sample attacks in either channel at every zoom and combines different stem lengths', () => {
  const right = new Float32Array(1024);
  right[511] = 1;
  right[512] = -0.75;
  const left = new Float32Array(1024);
  left[513] = 0.5;
  const other = new Float32Array(300);
  other[255] = -0.25;
  const buffers = [audio(1024, left, right), audio(512, other)];
  const wide = waveWindow(1, 0, 1);
  expect([...waveEnvelope(buffers, wide, 2)]).toEqual([-0.25, 1, -0.75, 0.5]);
  expect([...waveEnvelope(buffers, wide, 2)]).toEqual([-0.25, 1, -0.75, 0.5]);
  expect([...waveEnvelope(buffers, { start: 511 / 1024, span: 3 / 1024 }, 3)])
    .toEqual([-0.25, 1, -0.75, 0, 0, 0.5]);
  expect([...waveEnvelope(buffers, { start: 13 / 1024, span: 1 }, 2)])
    .toEqual([-0.75, 1, 0, 0]);
});

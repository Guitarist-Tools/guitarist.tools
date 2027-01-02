import { afterEach, expect, it, vi } from 'vitest';
import { buildMasterWaveformLayers } from './timelineCanvasRenderer';

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps bar numbers clear of pins and neighboring labels in a zoomed waveform', () => {
  const labels: string[] = [];
  const context = {
    setTransform() {}, clearRect() {}, fillRect() {}, save() {}, restore() {},
    measureText: () => ({ width: 14 }),
    fillText: (text: string) => { if (text.startsWith('B')) labels.push(text); },
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  const beats = [11, 11.1, 12, 15, 17].map((time, barIndex) => ({
    time, barIndex, beatInBar: 1, isDownbeat: true, localBpm: 120, beatsPerBar: 4,
  }));
  buildMasterWaveformLayers(
    500, 110, 1, undefined, 20, { startRatio: 0.5, endRatio: 1, spanRatio: 0.5 },
    beats, beats.map(beat => beat.time / 20), undefined, [12 / 20, 15.3 / 20],
  );
  // The same labels must survive in the played and unplayed layers.
  expect(labels).toEqual(['B1', 'B5', 'B1', 'B5']);
});

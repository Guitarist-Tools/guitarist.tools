import { describe, expect, it } from 'vitest';
import { createDefaultPedalboard, createPedalInstance } from '../domain/pedalboard';
import {
  buildPedalSpecs,
  buildRigParams,
  getDefaultLiveVolume,
  normalizeBufferFrames,
  peakToMeter,
} from './nativeLiveRig';

describe('buildRigParams', () => {
  it('copies the amp settings and clamps trim and input gate', () => {
    const board = createDefaultPedalboard();
    board.nam = { ...board.nam, inputDb: 2, outputDb: -3, bass: 70, eqEnabled: true, cabEnabled: false };
    const params = buildRigParams(board, 30, -45);
    expect(params).toMatchObject({
      trimDb: 12,
      inputGateDb: -45,
      namEnabled: board.nam.enabled,
      inputDb: 2,
      outputDb: -3,
      bass: 70,
      eqEnabled: true,
      cabEnabled: false,
      volume: 0.85,
    });
    expect(buildRigParams(board, 0).inputGateDb).toBe(-56);
    expect(buildRigParams(board, 0, -150).inputGateDb).toBe(-90);
    expect(buildRigParams(board, 0, -5).inputGateDb).toBe(-20);
    expect(getDefaultLiveVolume(false)).toBe(0.85);
    expect(getDefaultLiveVolume(true)).toBe(1.0);
  });
});

describe('buildPedalSpecs', () => {
  const board = () => ({
    ...createDefaultPedalboard(),
    pedals: [
      createPedalInstance('ts808', { id: 'a', position: 'pre', params: { drive: 40 } }),
      createPedalInstance('chorus', { id: 'b', position: 'post', enabled: false }),
      createPedalInstance('reverb', { id: 'c', position: 'post', params: { mix: 30 } }),
    ],
  });

  it('sends only enabled pedals, in order, with their position, params, and voicing', () => {
    expect(buildPedalSpecs(board())).toEqual([
      { type: 'ts808', position: 'pre', params: expect.objectContaining({ drive: 40 }), voicing: 'guitar' },
      { type: 'reverb', position: 'post', params: expect.objectContaining({ mix: 30 }), voicing: 'guitar' },
    ]);

    const bassBoard = { ...board(), voicing: 'bass' as const };
    expect(buildRigParams(bassBoard, 0).voicing).toBe('bass');
    expect(buildPedalSpecs(bassBoard)[0]?.voicing).toBe('bass');
  });

  it('copies params so later UI edits do not mutate a sent spec', () => {
    const b = board();
    const specs = buildPedalSpecs(b);
    b.pedals[0]!.params.drive = 99;
    expect(specs[0]?.params.drive).toBe(40);
  });
});

describe('peakToMeter', () => {
  it('maps -60…0 dBFS onto 0…1', () => {
    expect(peakToMeter(0)).toBe(0);
    expect(peakToMeter(1)).toBe(1);
    expect(peakToMeter(2)).toBe(1);
    expect(peakToMeter(0.001)).toBeCloseTo(0, 5);
    expect(peakToMeter(10 ** (-30 / 20))).toBeCloseTo(0.5, 5);
  });
});

describe('normalizeBufferFrames', () => {
  it('keeps the offered sizes (including 512 and 1024) and falls back for unknown values', () => {
    for (const n of [8, 16, 32, 64, 128, 256, 512, 1024]) expect(normalizeBufferFrames(n)).toBe(n);
    expect(normalizeBufferFrames(100, 64)).toBe(64);
    expect(normalizeBufferFrames(Number.NaN, 256)).toBe(256);
    expect(normalizeBufferFrames(2048, 64)).toBe(64);
  });
});

describe('iOS low-latency buffer migration', () => {
  it('exports 32 frames as the default buffer target for iOS RemoteIO', async () => {
    const { getDefaultNativeBufferFrames, IOS_DEFAULT_NATIVE_BUFFER_FRAMES } = await import(
      './nativeBufferDefaults'
    );
    expect(IOS_DEFAULT_NATIVE_BUFFER_FRAMES).toBe(32);
    expect(
      getDefaultNativeBufferFrames('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)'),
    ).toBe(32);
  });
});

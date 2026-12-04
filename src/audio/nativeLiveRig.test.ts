import { describe, expect, it } from 'vitest';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { buildRigParams, countBypassedPedals, peakToMeter } from './nativeLiveRig';

describe('buildRigParams', () => {
  it('copies the amp settings and clamps trim', () => {
    const board = createDefaultPedalboard();
    board.nam = { ...board.nam, inputDb: 2, outputDb: -3, bass: 70, eqEnabled: true, cabEnabled: false };
    const params = buildRigParams(board, 30);
    expect(params).toMatchObject({
      trimDb: 12,
      namEnabled: board.nam.enabled,
      inputDb: 2,
      outputDb: -3,
      bass: 70,
      eqEnabled: true,
      cabEnabled: false,
      volume: 0.85,
    });
  });
});

describe('countBypassedPedals', () => {
  it('counts only enabled pedals', () => {
    const board = createDefaultPedalboard();
    const enabled = board.pedals.filter((p) => p.enabled).length;
    expect(countBypassedPedals(board)).toBe(enabled);
    expect(countBypassedPedals({ ...board, pedals: [] })).toBe(0);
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

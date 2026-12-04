import { describe, expect, it } from 'vitest';
import { assessInputLevel, classifyMonitorLatency, clampTrimDb } from './liveMonitorMath';

describe('classifyMonitorLatency', () => {
  it('buckets by feel', () => {
    expect(classifyMonitorLatency(6)).toBe('tight');
    expect(classifyMonitorLatency(10)).toBe('tight');
    expect(classifyMonitorLatency(15)).toBe('playable');
    expect(classifyMonitorLatency(32)).toBe('noticeable');
  });
});

describe('clampTrimDb', () => {
  it('clamps trim to ±12 dB and handles bad input', () => {
    expect(clampTrimDb(20)).toBe(12);
    expect(clampTrimDb(-40)).toBe(-12);
    expect(clampTrimDb(3.5)).toBe(3.5);
    expect(clampTrimDb(Number.NaN)).toBe(0);
  });
});

describe('assessInputLevel', () => {
  const db = (v: number) => 10 ** (v / 20);

  it('waits while nothing is being played', () => {
    expect(assessInputLevel(0, 0).status).toBe('waiting');
    expect(assessInputLevel(db(-60), 0).status).toBe('waiting');
  });

  it('accepts peaks near -12 dBFS', () => {
    expect(assessInputLevel(db(-12), 0)).toMatchObject({ status: 'ok', adjustDb: 0 });
    expect(assessInputLevel(db(-9), 0).status).toBe('ok');
    expect(assessInputLevel(db(-19), 0).status).toBe('ok');
  });

  it('flags a hot interface and says how far down to go (the -2 dBFS Strat case)', () => {
    expect(assessInputLevel(db(-2), 0)).toMatchObject({ status: 'hot', adjustDb: -10 });
  });

  it('counts trim, so compensating with trim clears the hint', () => {
    expect(assessInputLevel(db(-2), -10)).toMatchObject({ status: 'ok', effectiveDb: -12, adjustDb: 0 });
  });

  it('never flags a quiet input: light picking sits well below the target', () => {
    expect(assessInputLevel(db(-26), 0)).toMatchObject({ status: 'ok', adjustDb: 0 });
    expect(assessInputLevel(db(-40), 0).status).toBe('ok');
  });

  it('flags clipping before trim, which trim cannot fix', () => {
    const a = assessInputLevel(db(-0.1), -12);
    expect(a.status).toBe('clipping');
    expect(a.adjustDb).toBe(-12);
  });
});

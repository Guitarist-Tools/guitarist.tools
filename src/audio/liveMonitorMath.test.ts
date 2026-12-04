import { describe, expect, it } from 'vitest';
import { classifyMonitorLatency, clampTrimDb } from './liveMonitorMath';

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

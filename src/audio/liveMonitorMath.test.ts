import { describe, expect, it } from 'vitest';
import {
  assessInputLevel,
  clampInputGateDb,
  clampOutputVolumePct,
  clampTrimDb,
  classifyMonitorLatency,
  computeLearnedGateDb,
  computeLoweredOsGainScalar,
  DEFAULT_INPUT_GATE_DB,
  DEFAULT_OUTPUT_VOLUME_PCT,
  gateThresholdToMeterPos,
  isInputGateEnabled,
  normalizeInputHumFilter,
  outputVolumePctToGain,
} from './liveMonitorMath';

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

describe('input noise gate math', () => {
  it('clamps threshold to -90…-20 dB and falls back to the sane default on bad input', () => {
    expect(clampInputGateDb(-120)).toBe(-90);
    expect(clampInputGateDb(0)).toBe(-20);
    expect(clampInputGateDb(-48.4)).toBe(-48);
    expect(clampInputGateDb(Number.NaN)).toBe(DEFAULT_INPUT_GATE_DB);
  });

  it('treats -89 dB and below as bypassed', () => {
    expect(isInputGateEnabled(-90)).toBe(false);
    expect(isInputGateEnabled(-89)).toBe(false);
    expect(isInputGateEnabled(-88)).toBe(true);
    expect(isInputGateEnabled(DEFAULT_INPUT_GATE_DB)).toBe(true);
  });

  it('maps active thresholds within -60…0 dBFS onto the meter', () => {
    expect(gateThresholdToMeterPos(-90)).toBeNull();
    expect(gateThresholdToMeterPos(-65)).toBeNull();
    expect(gateThresholdToMeterPos(-60)).toBe(0);
    expect(gateThresholdToMeterPos(-30)).toBeCloseTo(0.5, 5);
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

describe('input cleanup and OS gain helpers', () => {
  const db = (v: number) => 10 ** (v / 20);

  it('normalizes hum filter values safely', () => {
    expect(normalizeInputHumFilter('60hz')).toBe('60hz');
    expect(normalizeInputHumFilter('50hz')).toBe('50hz');
    expect(normalizeInputHumFilter('off')).toBe('off');
    expect(normalizeInputHumFilter('invalid')).toBe('off');
    expect(normalizeInputHumFilter(null)).toBe('off');
  });

  it('computes lowered OS input gain scalar using driver dB range and fallback', () => {
    const usbCable = { available: true, scalar: 1.0, db: 0, minDb: -24, maxDb: 0 };
    expect(computeLoweredOsGainScalar(usbCable, 12)).toBeCloseTo(0.5, 5);
    expect(computeLoweredOsGainScalar(usbCable, 18)).toBeCloseTo(0.25, 5);
    expect(computeLoweredOsGainScalar(usbCable, 40)).toBe(0);

    const noDbRange = { available: true, scalar: 0.9, db: null, minDb: null, maxDb: null };
    expect(computeLoweredOsGainScalar(noDbRange, 12)).toBeCloseTo(0.4, 5);
  });

  it('computes learned gate threshold with safety margin above measured noise floor', () => {
    expect(computeLearnedGateDb([])).toBeNull();
    // Completely silent input falls back to sane default gate.
    expect(computeLearnedGateDb([0, 0, 0])).toEqual({ gateDb: DEFAULT_INPUT_GATE_DB, floorDb: -90 });
    // Noisy USB cable peaking around -41 dBFS → gate placed at -36 dB (+5 dB margin).
    const noisy = computeLearnedGateDb([db(-45), db(-41), db(-43)]);
    expect(noisy).toEqual({ gateDb: -36, floorDb: -41 });
    // Very loud continuous noise clamps safely at INPUT_GATE_MAX_DB (-20 dB).
    const extreme = computeLearnedGateDb([db(-10)]);
    expect(extreme).toEqual({ gateDb: -20, floorDb: -10 });
  });
});

describe('live output volume math', () => {
  it('clamps output volume percent to 0–100 and defaults safely on bad input', () => {
    expect(clampOutputVolumePct(-10)).toBe(0);
    expect(clampOutputVolumePct(150)).toBe(100);
    expect(clampOutputVolumePct(42.6)).toBe(43);
    expect(clampOutputVolumePct(Number.NaN)).toBe(DEFAULT_OUTPUT_VOLUME_PCT);
  });

  it('applies a quadratic audio taper from silence at 0% to maxVolume at 100%', () => {
    expect(outputVolumePctToGain(0, 1.0)).toBe(0);
    expect(outputVolumePctToGain(50, 1.0)).toBeCloseTo(0.25, 6);
    expect(outputVolumePctToGain(100, 1.0)).toBe(1.0);
    expect(outputVolumePctToGain(100, 0.85)).toBeCloseTo(0.85, 6);
    expect(outputVolumePctToGain(50, 0.85)).toBeCloseTo(0.2125, 6);
    expect(outputVolumePctToGain(50, Number.NaN)).toBe(0);
  });
});

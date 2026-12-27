/** Shared TypeScript mirror of `crates/tuner-dsp` types (native IPC + Web AudioWorklet WASM). */

export type TunerMode = 'auto' | 'poly' | 'chromatic';
export type ActiveTunerView = 'poly' | 'chromatic';

export interface PolyStringTarget {
  readonly targetHz: number;
  readonly inharmonicityB: number;
  readonly captureCents: number;
}

export interface PolyStringReading {
  readonly active: boolean;
  readonly cents: number;
  readonly frequency: number;
  readonly confidence: number;
  readonly level: number;
  readonly masked: boolean;
}

export interface MonoPitchReading {
  readonly midiNote: number;
  readonly frequency: number;
  readonly cents: number;
  readonly clarity: number;
  readonly matchedString: number;
  readonly targetCents: number;
}

export interface PolyTunerSnapshot {
  readonly activeView: ActiveTunerView;
  readonly rms: number;
  readonly peak: number;
  readonly mono: MonoPitchReading | null;
  readonly strings: readonly PolyStringReading[];
}

export interface PolyTunerEngineConfig {
  readonly targets: readonly PolyStringTarget[];
  readonly a4Hz: number;
  readonly mode: TunerMode;
}

export const POLY_TUNER_MAX_STRINGS = 12;
export const POLY_TUNER_OUTPUT_LEN = 10 + POLY_TUNER_MAX_STRINGS * 6;

export function encodeTunerMode(mode: TunerMode): number {
  if (mode === 'poly') return 1;
  if (mode === 'chromatic') return 2;
  return 0;
}

/** Decodes the raw `Float64Array` snapshot buffer written by `crates/tuner-dsp`'s WASM FFI. */
export function decodeWasmTunerSnapshot(
  output: Float64Array,
  stringCount: number,
): PolyTunerSnapshot {
  const count = Math.max(0, Math.min(POLY_TUNER_MAX_STRINGS, stringCount));
  const activeView: ActiveTunerView = output[0] === 1 ? 'chromatic' : 'poly';
  const rms = output[1] ?? 0;
  const peak = output[2] ?? 0;
  const hasMono = output[3] === 1;
  const mono: MonoPitchReading | null = hasMono
    ? {
        midiNote: Math.round(output[4] ?? 0),
        frequency: output[5] ?? 0,
        cents: output[6] ?? 0,
        clarity: output[7] ?? 0,
        matchedString: Math.round(output[8] ?? -1),
        targetCents: output[9] ?? 0,
      }
    : null;
  const strings: PolyStringReading[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = 10 + i * 6;
    strings.push({
      active: output[base] === 1,
      cents: output[base + 1] ?? 0,
      frequency: output[base + 2] ?? 0,
      confidence: output[base + 3] ?? 0,
      level: output[base + 4] ?? 0,
      masked: output[base + 5] === 1,
    });
  }
  return { activeView, rms, peak, mono, strings };
}

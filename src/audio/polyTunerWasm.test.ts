import { describe, expect, it } from 'vitest';
import { decodeTunerDspWasmBytes } from './tunerDspWasmBytes';
import {
  decodeWasmTunerSnapshot,
  encodeTunerMode,
  POLY_TUNER_MAX_STRINGS,
  POLY_TUNER_OUTPUT_LEN,
  type PolyStringTarget,
} from './polyTunerTypes';

interface TunerWasmExports {
  readonly memory: WebAssembly.Memory;
  readonly tuner_create: (sr: number) => number;
  readonly tuner_destroy: (ptr: number) => void;
  readonly tuner_input_ptr: (ptr: number) => number;
  readonly tuner_targets_ptr: (ptr: number) => number;
  readonly tuner_configure: (ptr: number, count: number, a4Hz: number, mode: number) => void;
  readonly tuner_process: (ptr: number, frames: number) => number;
  readonly tuner_output_ptr: (ptr: number) => number;
}

async function createWasmTuner(sampleRate: number) {
  const bytes = decodeTunerDspWasmBytes();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exports = instance.exports as unknown as TunerWasmExports;
  const ptr = exports.tuner_create(sampleRate);
  const inputPtr = exports.tuner_input_ptr(ptr);
  const targetsPtr = exports.tuner_targets_ptr(ptr);
  const outputPtr = exports.tuner_output_ptr(ptr);

  return {
    configure(targets: readonly PolyStringTarget[], a4Hz: number, mode: 'auto' | 'poly' | 'chromatic') {
      const view = new Float64Array(exports.memory.buffer, targetsPtr, POLY_TUNER_MAX_STRINGS * 3);
      for (let i = 0; i < targets.length; i += 1) {
        view[i * 3] = targets[i]!.targetHz;
        view[i * 3 + 1] = targets[i]!.inharmonicityB;
        view[i * 3 + 2] = targets[i]!.captureCents;
      }
      exports.tuner_configure(ptr, targets.length, a4Hz, encodeTunerMode(mode));
    },
    run(pcm: Float32Array, stringCount: number) {
      let last = null;
      for (let offset = 0; offset < pcm.length; offset += 128) {
        const len = Math.min(128, pcm.length - offset);
        const inView = new Float32Array(exports.memory.buffer, inputPtr, len);
        inView.set(pcm.subarray(offset, offset + len));
        if (exports.tuner_process(ptr, len) === 1) {
          const outView = new Float64Array(exports.memory.buffer, outputPtr, POLY_TUNER_OUTPUT_LEN);
          last = decodeWasmTunerSnapshot(outView, stringCount);
        }
      }
      return last;
    },
    dispose() {
      exports.tuner_destroy(ptr);
    },
  };
}

function addStringWave(
  buf: Float32Array,
  sr: number,
  f0Hz: number,
  targetHz: number,
  b: number,
  amp: number,
  phaseOffset: number,
  harms: readonly number[],
) {
  const kRef =
    targetHz < 55
      ? 5.8 + 1.5 * Math.max(0, Math.min(1, (targetHz - 23) / 32))
      : Math.max(1, Math.min(7.3, 660 / Math.max(18, targetHz)));
  const den = 1 + b * kRef * kRef;
  for (let i = 0; i < buf.length; i += 1) {
    const t = i / sr;
    let s = 0;
    for (let h = 0; h < harms.length; h += 1) {
      const k = h + 1;
      const fk = k * f0Hz * Math.sqrt((1 + b * k * k) / den);
      if (fk < sr * 0.45) {
        s += harms[h]! * Math.sin(2 * Math.PI * fk * t + phaseOffset * k);
      }
    }
    buf[i] = (buf[i] ?? 0) + amp * s;
  }
}

describe('tuner-dsp WASM FFI parity', () => {
  it('tracks a 6-string strum within < 1.0¢ and auto-selects poly view', async () => {
    const sr = 48_000;
    const midis = [40, 45, 50, 55, 59, 64];
    const inharm = [0.00007, 0.00005, 0.00004, 0.00003, 0.00002, 0.000015];
    const detunes = [-10.0, 6.5, -2.5, 11.2, -5.8, 3.4];
    const targets: PolyStringTarget[] = midis.map((m, i) => ({
      targetHz: 440 * 2 ** ((m - 69) / 12),
      inharmonicityB: inharm[i]!,
      captureCents: 75,
    }));

    const pcm = new Float32Array(Math.round(sr * 0.6));
    const harms = [1.0, 0.65, 0.42, 0.3, 0.22, 0.16, 0.12, 0.09];
    targets.forEach((t, i) => {
      addStringWave(
        pcm,
        sr,
        t.targetHz * 2 ** (detunes[i]! / 1200),
        t.targetHz,
        t.inharmonicityB,
        0.14,
        i * 0.7,
        harms,
      );
    });

    const tuner = await createWasmTuner(sr);
    try {
      tuner.configure(targets, 440, 'auto');
      const snap = tuner.run(pcm, targets.length);
      expect(snap).not.toBeNull();
      expect(snap!.activeView).toBe('poly');
      for (let i = 0; i < targets.length; i += 1) {
        expect(snap!.strings[i]!.active).toBe(true);
        expect(Math.abs(snap!.strings[i]!.cents - detunes[i]!)).toBeLessThan(1.0);
      }
    } finally {
      tuner.dispose();
    }
  });

  it('rejects single-string E2 ghosting and tracks A4 = 432 Hz Just Intonation accurately', async () => {
    const sr = 48_000;
    const midis = [40, 45, 50, 55, 59, 64];
    const targets: PolyStringTarget[] = midis.map((m) => ({
      targetHz: 440 * 2 ** ((m - 69) / 12),
      inharmonicityB: 0,
      captureCents: 75,
    }));
    const singlePcm = new Float32Array(Math.round(sr * 0.6));
    addStringWave(
      singlePcm,
      sr,
      targets[0]!.targetHz,
      targets[0]!.targetHz,
      0,
      0.28,
      0,
      [1.0, 0.55, 0.36, 0.25, 0.19, 0.15],
    );

    const tuner = await createWasmTuner(sr);
    try {
      tuner.configure(targets, 440, 'auto');
      const singleSnap = tuner.run(singlePcm, targets.length);
      expect(singleSnap!.activeView).toBe('chromatic');
      expect(singleSnap!.strings[0]!.active).toBe(true);
      for (let i = 1; i < targets.length; i += 1) {
        expect(singleSnap!.strings[i]!.active).toBe(false);
      }

      const jiTarget: PolyStringTarget = { targetHz: 432, inharmonicityB: 0, captureCents: 75 };
      const a432Pcm = new Float32Array(Math.round(sr * 0.35));
      addStringWave(a432Pcm, sr, 432, 432, 0, 0.25, 0, [1.0, 0.3, 0.15]);
      tuner.configure([jiTarget], 432, 'chromatic');
      const monoSnap = tuner.run(a432Pcm, 1);
      expect(monoSnap!.mono?.midiNote).toBe(69);
      expect(Math.abs(monoSnap!.mono!.cents)).toBeLessThan(0.2);
    } finally {
      tuner.dispose();
    }
  });
});

import { describe, expect, it } from 'vitest';
import { createNamModule, NamWasmModule } from '@opendaw/nam-wasm';
import { BUNDLED_NAM_PROFILES, parseNamProfileMetadata } from './namBuiltins';

async function loadNodeFs(): Promise<{
  readFileSync: (url: URL, encoding?: 'utf8') => Uint8Array | string;
}> {
  const fsModName = 'node:fs';
  return (await import(/* @vite-ignore */ fsModName)) as {
    readFileSync: (url: URL, encoding?: 'utf8') => Uint8Array | string;
  };
}

describe('Bundled Real TONE3000 Neural Amp Modeler (.nam) captures', () => {
  it('loads and runs real-time WASM inference on all 6 bundled .nam amp captures', async () => {
    const fs = await loadNodeFs();
    const bytes = fs.readFileSync(
      new URL('../../node_modules/@opendaw/nam-wasm/dist/nam.wasm', import.meta.url),
    ) as Uint8Array;
    const wasmBinary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

    const em = await createNamModule({ wasmBinary });
    const nam = NamWasmModule.fromModule(em, 128);
    nam.setSampleRate(48000);
    const instanceId = nam.createInstance();

    const input = new Float32Array(128);
    for (let i = 0; i < input.length; i++) {
      input[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / 48000);
    }

    for (const profile of BUNDLED_NAM_PROFILES) {
      const json = fs.readFileSync(
        new URL(`../../public/${profile.assetPath!}`, import.meta.url),
        'utf8',
      ) as string;

      const parsedMeta = parseNamProfileMetadata(json, profile.fileName, profile.id);
      expect(parsedMeta.isArch2).toBe(true);

      const loaded = nam.loadModel(instanceId, json);
      expect(Boolean(loaded)).toBe(true);
      expect(Boolean(nam.hasModel(instanceId))).toBe(true);

      const output = new Float32Array(128);
      nam.process(instanceId, input, output);

      let maxAbs = 0;
      for (let i = 0; i < output.length; i++) {
        expect(Number.isFinite(output[i])).toBe(true);
        maxAbs = Math.max(maxAbs, Math.abs(output[i]!));
      }
      expect(maxAbs).toBeGreaterThan(0.01);
    }

    nam.destroyInstance(instanceId);
    nam.dispose();
  });

  it('parses A1 WaveNet, A2 WaveNet, and rejects invalid .nam JSON without a runtime @opendaw/nam-wasm import', async () => {
    // Arrange
    const fs = await loadNodeFs();
    const source = fs.readFileSync(new URL('./namBuiltins.ts', import.meta.url), 'utf8') as string;
    const runtimeImportRe = /^\s*import\s+(?!type\b).*['"]@opendaw\/nam-wasm['"]/m;

    const a1Json = JSON.stringify({
      version: '0.5.4',
      architecture: 'WaveNet',
      config: { layers: [{ gated: true, activation: 'Tanh' }] },
      weights: [0.1, -0.2],
      metadata: { name: 'A1 Crunch', gear_make: 'Marshall', gear_model: 'JCM', loudness: -14.2 },
    });
    const a2Json = JSON.stringify({
      version: '0.6.0',
      architecture: 'WaveNet',
      config: { layers: [{ gating_mode: 'gated', bottleneck: 8 }] },
      weights: [0.1],
      metadata: { gear_make: 'EVH', gear_model: '5150', tone_type: 'hi_gain' },
    });

    // Act
    const a1Meta = parseNamProfileMetadata(a1Json, 'a1.nam', 'id-a1');
    const a2Meta = parseNamProfileMetadata(a2Json, 'a2.nam', 'id-a2');

    // Assert
    expect(source).not.toMatch(runtimeImportRe);
    expect(a1Meta.isArch2).toBe(false);
    expect(a1Meta.architecture).toBe('WaveNet');
    expect(a1Meta.name).toBe('A1 Crunch');
    expect(a1Meta.loudnessDb).toBe(-14.2);

    expect(a2Meta.isArch2).toBe(true);
    expect(a2Meta.architecture).toBe('NAM A2');
    expect(a2Meta.name).toBe('EVH 5150');

    expect(() => parseNamProfileMetadata('{"invalid":true}', 'bad.nam', 'bad')).toThrow(
      /Invalid \.nam file/i,
    );
  });
});

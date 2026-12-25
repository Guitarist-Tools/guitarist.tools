import { describe, expect, it } from 'vitest';
// @ts-expect-error Node ESM build script without ambient .d.ts declaration
import { computeRuntimePackHash, RUNTIME_PACK_INPUT_FILES } from '../../scripts/runtime-pack-hash.mjs';

describe('computeRuntimePackHash', () => {
  it('returns a deterministic 12-char lowercase hex hash for the current repo inputs', () => {
    expect(RUNTIME_PACK_INPUT_FILES).toEqual([
      'src-tauri/tracks-engine/requirements.txt',
      'src-tauri/tracks-engine/pyproject.toml',
      'scripts/build-runtime-pack.mjs',
    ]);
    const first = computeRuntimePackHash();
    const second = computeRuntimePackHash();
    expect(first).toMatch(/^[0-9a-f]{12}$/);
    expect(second).toBe(first);
  });
});

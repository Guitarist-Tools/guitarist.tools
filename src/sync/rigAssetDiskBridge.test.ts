import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  base64ToUtf8,
  bytesToBase64,
  utf8ToBase64,
} from './rigAssetDiskBridge';

describe('rigAssetDiskBridge base64 helpers', () => {
  it('roundtrips UTF-8 .nam JSON metadata including non-ASCII characters', () => {
    const sample = JSON.stringify({
      version: '0.5.4',
      name: 'Mesa Boogie — 5150® Lead (日本語)',
      weights: [0.1, -0.25, 0.75],
    });
    const encoded = utf8ToBase64(sample);
    expect(base64ToUtf8(encoded)).toBe(sample);
  });

  it('roundtrips multi-chunk binary .wav IR buffers without call stack overflow', () => {
    const size = 48_000 * 2; // 96 KB across >10 base64 chunks
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) {
      bytes[i] = (i * 31 + 17) & 0xff;
    }
    const encoded = bytesToBase64(bytes);
    const decoded = base64ToBytes(encoded);
    expect(decoded.length).toBe(bytes.length);
    expect(decoded[0]).toBe(bytes[0]);
    expect(decoded[12_345]).toBe(bytes[12_345]);
    expect(decoded[size - 1]).toBe(bytes[size - 1]);
  });
});

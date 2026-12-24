import { describe, expect, it } from 'vitest';
import { decompressBcfz } from './gpxDecompressor';

describe('gpxDecompressor size guards', () => {
  it('rejects BCFZ headers claiming an uncompressed size above 64 MiB', () => {
    const header = new Uint8Array(12);
    // "BCFZ" magic + expectedLen = 128 MiB (little-endian)
    header.set([0x42, 0x43, 0x46, 0x5a], 0);
    const view = new DataView(header.buffer);
    view.setUint32(4, 128 * 1024 * 1024, true);

    expect(() => decompressBcfz(header)).toThrow(/maximum allowed uncompressed size/i);
  });
});

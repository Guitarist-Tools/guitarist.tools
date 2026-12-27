import { describe, expect, it } from 'vitest';
import { computeCrc32, createStoreZip } from './zipStore';

describe('zipStore', () => {
  it('writes a valid uncompressed PKZIP archive with UTF-8 filenames and matching CRC-32', () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const payloadA = encoder.encode('{"hello":"world"}');
    const payloadB = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x01, 0x02, 0x03]);

    const zip = createStoreZip([
      { name: 'manifest.json', data: payloadA },
      { name: 'irs/mesa-4×12.wav', data: payloadB },
    ]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Local header #1 signature & method 0 (STORE)
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
    expect(view.getUint16(8, true)).toBe(0);
    expect(view.getUint32(14, true)).toBe(computeCrc32(payloadA));
    const nameLen1 = view.getUint16(26, true);
    const size1 = view.getUint32(22, true);
    expect(decoder.decode(zip.slice(30, 30 + nameLen1))).toBe('manifest.json');
    expect(size1).toBe(payloadA.length);
    expect(zip.slice(30 + nameLen1, 30 + nameLen1 + size1)).toEqual(payloadA);

    // End of central directory at end of buffer
    const eocd = zip.length - 22;
    expect(view.getUint32(eocd, true)).toBe(0x06054b50);
    expect(view.getUint16(eocd + 8, true)).toBe(2);
    expect(view.getUint16(eocd + 10, true)).toBe(2);
    const cdOffset = view.getUint32(eocd + 16, true);
    expect(view.getUint32(cdOffset, true)).toBe(0x02014b50);
  });

  it('sanitizes traversal segments, drive letters, backslashes, and NUL bytes in entry names', () => {
    const decoder = new TextDecoder();
    const data = new Uint8Array([1, 2, 3]);
    const zip = createStoreZip([
      { name: 'C:\\..\\secret\\./rig\\tone.json\0', data },
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const nameLen = view.getUint16(26, true);
    expect(decoder.decode(zip.slice(30, 30 + nameLen))).toBe('secret/rig/tone.json');
    expect(() => createStoreZip([{ name: '../../..', data }])).toThrow(/Invalid ZIP entry path/);
  });
});

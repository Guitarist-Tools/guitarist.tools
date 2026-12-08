import { describe, expect, it } from 'vitest';
import { isValidNativeWavBuffer } from './tracksApi';

function makeWavBuffer(byteLength: number, header = 'RIFF', format = 'WAVE'): ArrayBuffer {
  const buf = new ArrayBuffer(byteLength);
  const view = new Uint8Array(buf);
  for (let i = 0; i < Math.min(4, header.length, byteLength); i += 1) {
    view[i] = header.charCodeAt(i);
  }
  for (let i = 0; i < Math.min(4, format.length) && 8 + i < byteLength; i += 1) {
    view[8 + i] = format.charCodeAt(i);
  }
  return buf;
}

describe('isValidNativeWavBuffer', () => {
  it('accepts a valid RIFF/WAVE buffer with audio payload', () => {
    expect(isValidNativeWavBuffer(makeWavBuffer(64))).toBe(true);
  });

  it('rejects empty, truncated, non-RIFF, or non-ArrayBuffer payloads', () => {
    expect(isValidNativeWavBuffer(null)).toBe(false);
    expect(isValidNativeWavBuffer([1, 2, 3])).toBe(false);
    expect(isValidNativeWavBuffer(makeWavBuffer(44))).toBe(false);
    expect(isValidNativeWavBuffer(makeWavBuffer(64, 'ID3\0', 'WAVE'))).toBe(false);
    expect(isValidNativeWavBuffer(makeWavBuffer(64, 'RIFF', 'AVI '))).toBe(false);
  });

  it('rejects buffers exceeding the 200 MiB upload limit so raw compressed audio is uploaded instead', () => {
    const fakeLarge = {
      byteLength: 201 * 1024 * 1024,
    };
    Object.setPrototypeOf(fakeLarge, ArrayBuffer.prototype);
    expect(isValidNativeWavBuffer(fakeLarge)).toBe(false);
  });
});

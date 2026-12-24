/**
 * Pure TypeScript zero-dependency Guitar Pro 6 (.gpx) BCFZ/BCFS container decompressor.
 * Extracts `score.gpif` XML directly from `.gpx` files (Bit-Compressed File Zip / File System).
 */

class BitReader {
  private readonly data: Uint8Array;
  private bytePos = 0;
  private bitPos = 0; // MSB-first within each byte (0..7)

  constructor(data: Uint8Array, offset = 0) {
    this.data = data;
    this.bytePos = offset;
  }

  get eof(): boolean {
    return this.bytePos >= this.data.length;
  }

  readBit(): number {
    if (this.bytePos >= this.data.length) return 0;
    const bit = (this.data[this.bytePos]! >> (7 - this.bitPos)) & 1;
    this.bitPos++;
    if (this.bitPos === 8) {
      this.bitPos = 0;
      this.bytePos++;
    }
    return bit;
  }

  readBits(count: number): number {
    let val = 0;
    for (let i = 0; i < count; i++) {
      val = (val << 1) | this.readBit();
    }
    return val;
  }

  readBitsReversed(count: number): number {
    let val = 0;
    for (let i = 0; i < count; i++) {
      val |= this.readBit() << i;
    }
    return val;
  }

  readBytes(count: number): Uint8Array {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = this.readBits(8);
    }
    return out;
  }
}

function readUint32LE(buf: Uint8Array, off: number): number {
  if (off + 4 > buf.length) return 0;
  return (
    (buf[off]! | (buf[off + 1]! << 8) | (buf[off + 2]! << 16) | (buf[off + 3]! << 24)) >>> 0
  );
}

const MAX_BCFZ_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

/** Decompresses a `BCFZ` LZ77 bitstream into an uncompressed `BCFS` sector filesystem buffer. */
export function decompressBcfz(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) throw new Error('GPX BCFZ buffer is too short.');
  const expectedLen = readUint32LE(bytes, 4);
  if (expectedLen > MAX_BCFZ_DECOMPRESSED_BYTES) {
    throw new Error('GPX archive exceeds maximum allowed uncompressed size.');
  }
  const maxOutLen = Math.min(expectedLen + 4096, MAX_BCFZ_DECOMPRESSED_BYTES);
  const reader = new BitReader(bytes, 8);
  const out: number[] = [];

  while (!reader.eof && out.length < maxOutLen) {
    const flag = reader.readBit();
    if (flag === 1) {
      // Back-reference: wordSize (4 bits), offset (wordSize bits reversed), length (wordSize bits reversed)
      const wordSize = reader.readBits(4);
      const offset = reader.readBitsReversed(wordSize);
      const len = reader.readBitsReversed(wordSize);
      if (offset <= 0 || offset > out.length) break;
      if (out.length + len > MAX_BCFZ_DECOMPRESSED_BYTES) {
        throw new Error('GPX archive exceeds maximum allowed uncompressed size.');
      }
      const start = out.length - offset;
      for (let i = 0; i < len; i++) {
        out.push(out[start + (i % offset)]!);
      }
    } else {
      // Literal run: length (2 bits reversed), then `len` raw bytes
      const len = reader.readBitsReversed(2);
      if (out.length + len > MAX_BCFZ_DECOMPRESSED_BYTES) {
        throw new Error('GPX archive exceeds maximum allowed uncompressed size.');
      }
      const chunk = reader.readBytes(len);
      for (let i = 0; i < chunk.length; i++) out.push(chunk[i]!);
    }
  }
  return new Uint8Array(out);
}

const SECTOR_SIZE = 0x1000;

/** Reads a named file (e.g. `score.gpif`) out of an uncompressed `BCFS` 4KB-sector image. */
export function extractFileFromBcfs(bcfs: Uint8Array, suffix: string): Uint8Array | null {
  if (bcfs.length < SECTOR_SIZE) return null;
  const targetLower = suffix.toLowerCase();
  const decoder = new TextDecoder('utf-8');
  const totalSectors = Math.floor(bcfs.length / SECTOR_SIZE);

  // Sector 0 starts with "BCFS" (4 bytes); data sectors start at offset 4 + sectorIdx * 4096
  for (let sec = 1; sec < totalSectors; sec++) {
    const off = 4 + sec * SECTOR_SIZE;
    if (off + 148 > bcfs.length) break;
    const entryType = readUint32LE(bcfs, off);
    if (entryType !== 2) continue; // 2 = file header sector

    // Null-terminated filename at off+4 .. off+131
    let nameEnd = off + 4;
    while (nameEnd < off + 131 && bcfs[nameEnd] !== 0) nameEnd++;
    const fileName = decoder.decode(bcfs.subarray(off + 4, nameEnd));
    if (!fileName.toLowerCase().endsWith(targetLower)) continue;

    const fileSize = readUint32LE(bcfs, off + 140);
    if (fileSize === 0 || fileSize > 64 * 1024 * 1024) return null;

    const result = new Uint8Array(fileSize);
    let written = 0;
    let ptrOff = off + 148;
    while (written < fileSize && ptrOff + 4 <= off + SECTOR_SIZE) {
      const dataSec = readUint32LE(bcfs, ptrOff);
      ptrOff += 4;
      if (dataSec === 0) break;
      const dataOff = 4 + dataSec * SECTOR_SIZE;
      if (dataOff >= bcfs.length) break;
      const toCopy = Math.min(SECTOR_SIZE, fileSize - written, bcfs.length - dataOff);
      result.set(bcfs.subarray(dataOff, dataOff + toCopy), written);
      written += toCopy;
    }
    return result.subarray(0, written);
  }
  return null;
}

/** Extracts `score.gpif` UTF-8 XML from a Guitar Pro 6 `.gpx` file (`BCFZ` or raw `BCFS`). */
export function extractGpifFromGpx(bytes: Uint8Array): string | null {
  if (bytes.length < 8) return null;
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  let bcfs: Uint8Array;
  if (magic === 'BCFZ') {
    bcfs = decompressBcfz(bytes);
  } else if (magic === 'BCFS') {
    bcfs = bytes;
  } else {
    return null;
  }
  const gpifBytes = extractFileFromBcfs(bcfs, 'score.gpif');
  if (!gpifBytes || gpifBytes.length === 0) return null;
  return new TextDecoder('utf-8').decode(gpifBytes);
}

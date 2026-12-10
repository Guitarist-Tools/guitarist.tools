/**
 * Zero-dependency ISO/IEC 18004 QR Code (EC Level L, Byte mode, Versions 1–6) matrix generator
 * for displaying scannable pairing QR codes (`gt-pair://<ip>:<port>?pin=<6-digits>`) on Desktop.
 */

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecCodewords: number;
  readonly align: readonly number[];
}

const QR_SPECS: readonly QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, align: [] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecCodewords: 18, align: [6, 34] },
];

function gfMul(a: number, b: number): number {
  let x = a;
  let y = b;
  let res = 0;
  while (y > 0) {
    if ((y & 1) !== 0) res ^= x;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
    y >>= 1;
  }
  return res;
}

function rsGenerator(degree: number): number[] {
  let poly = [1];
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j] ?? 0) ^ poly[j]!;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, root);
    }
    poly = next;
    root = gfMul(root, 2);
  }
  return poly;
}

function rsRemainder(data: readonly number[], ecLen: number): number[] {
  const gen = rsGenerator(ecLen);
  const rem = new Array<number>(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    rem.shift();
    rem.push(0);
    for (let j = 0; j < ecLen; j += 1) {
      rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
    }
  }
  return rem;
}

function encodeByteCodewords(text: string, spec: QrVersionSpec): number[] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const totalDataBits = spec.dataCodewords * 8;
  pushBits(0, Math.min(4, totalDataBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j]!;
    codewords.push(byte);
  }
  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < spec.dataCodewords) {
    codewords.push(pads[padIdx % 2]!);
    padIdx += 1;
  }

  // Version 6 EC-L uses 2 equal blocks of 68 data + 18 EC codewords; Versions 1–5 use 1 block.
  if (spec.version === 6) {
    const b1 = codewords.slice(0, 68);
    const b2 = codewords.slice(68, 136);
    const ec1 = rsRemainder(b1, 18);
    const ec2 = rsRemainder(b2, 18);
    const out: number[] = [];
    for (let i = 0; i < 68; i += 1) out.push(b1[i]!, b2[i]!);
    for (let i = 0; i < 18; i += 1) out.push(ec1[i]!, ec2[i]!);
    return out;
  }
  return [...codewords, ...rsRemainder(codewords, spec.ecCodewords)];
}

function drawFinder(grid: (boolean | null)[][], r0: number, c0: number, size: number): void {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || c < 0 || r >= size || c >= size) continue;
      const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
      grid[r]![c] = dist === 0 || dist === 1 || dist === 3;
    }
  }
}

function drawAlignment(grid: (boolean | null)[][], centerR: number, centerC: number): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      grid[centerR + dr]![centerC + dc] = dist !== 1;
    }
  }
}

function writeFormatBits(grid: boolean[][], size: number): void {
  // Format info for EC Level L (01) + Mask 0 (000) -> 0b111011111000100 (0x77c4)
  const format = 0x77c4;
  for (let i = 0; i <= 5; i += 1) grid[8]![i] = ((format >> (14 - i)) & 1) === 1;
  grid[8]![7] = ((format >> 8) & 1) === 1;
  grid[8]![8] = ((format >> 7) & 1) === 1;
  grid[7]![8] = ((format >> 6) & 1) === 1;
  for (let i = 9; i < 15; i += 1) grid[14 - i]![8] = ((format >> (14 - i)) & 1) === 1;

  for (let i = 0; i < 8; i += 1) grid[8]![size - 1 - i] = ((format >> i) & 1) === 1;
  for (let i = 8; i < 15; i += 1) grid[size - 15 + i]![8] = ((format >> i) & 1) === 1;
  grid[size - 8]![8] = true;
}

/** Generates a boolean QR module matrix for short pairing URIs (up to ~130 UTF-8 bytes). */
export function generateQrMatrix(text: string): boolean[][] | null {
  const byteLen = new TextEncoder().encode(text).length;
  const spec = QR_SPECS.find((s) => byteLen + 2 <= s.dataCodewords);
  if (!spec) return null;

  const { size } = spec;
  const reserved: (boolean | null)[][] = Array.from({ length: size }, () =>
    new Array<boolean | null>(size).fill(null),
  );

  drawFinder(reserved, 0, 0, size);
  drawFinder(reserved, 0, size - 7, size);
  drawFinder(reserved, size - 7, 0, size);

  for (let i = 8; i < size - 8; i += 1) {
    reserved[6]![i] = i % 2 === 0;
    reserved[i]![6] = i % 2 === 0;
  }
  for (const r of spec.align) {
    for (const c of spec.align) {
      if (reserved[r]![c] === null) drawAlignment(reserved, r, c);
    }
  }
  // Reserve format info cells
  for (let i = 0; i < 9; i += 1) {
    if (reserved[8]![i] === null) reserved[8]![i] = false;
    if (reserved[i]![8] === null) reserved[i]![8] = false;
  }
  for (let i = size - 8; i < size; i += 1) {
    if (reserved[8]![i] === null) reserved[8]![i] = false;
    if (reserved[i]![8] === null) reserved[i]![8] = false;
  }

  const codewords = encodeByteCodewords(text, spec);
  const grid: boolean[][] = reserved.map((row) => row.map((cell) => cell === true));

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (reserved[row]![c] !== null) continue;
        const cw = codewords[bitIdx >> 3] ?? 0;
        const bit = ((cw >> (7 - (bitIdx & 7))) & 1) === 1;
        // Apply Mask 0: (row + col) % 2 === 0
        grid[row]![c] = (row + c) % 2 === 0 ? !bit : bit;
        bitIdx += 1;
      }
    }
    upward = !upward;
  }

  writeFormatBits(grid, size);
  return grid;
}

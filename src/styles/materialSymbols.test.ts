import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

const WOFF2_KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca',
  'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea',
  'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL',
  'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat',
  'Gloc', 'Feat', 'Sill',
] as const;

function readUIntBase128(buf: Buffer, pos: { o: number }): number {
  let accum = 0;
  for (let i = 0; i < 5; i += 1) {
    const b = buf[pos.o++]!;
    if (i === 0 && b === 0x80) throw new Error('Invalid UIntBase128 leading zero');
    if ((accum & 0xfe000000) !== 0) throw new Error('UIntBase128 overflow');
    accum = (accum << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return accum;
  }
  throw new Error('UIntBase128 exceeds 5 bytes');
}

function parseAsciiCmap(cmap: Buffer): Map<number, string> {
  const gidToChar = new Map<number, string>();
  const numSubtables = cmap.readUInt16BE(2);

  for (let i = 0; i < numSubtables; i += 1) {
    const subOff = cmap.readUInt32BE(4 + i * 8 + 4);
    const fmt = cmap.readUInt16BE(subOff);

    if (fmt === 4) {
      const segCount = cmap.readUInt16BE(subOff + 6) / 2;
      const endCodes = subOff + 14;
      const startCodes = endCodes + segCount * 2 + 2;
      const idDeltas = startCodes + segCount * 2;
      const idRangeOffsets = idDeltas + segCount * 2;

      for (let s = 0; s < segCount; s += 1) {
        const end = cmap.readUInt16BE(endCodes + s * 2);
        const start = cmap.readUInt16BE(startCodes + s * 2);
        const delta = cmap.readInt16BE(idDeltas + s * 2);
        const rangeOff = cmap.readUInt16BE(idRangeOffsets + s * 2);

        for (let cp = Math.max(start, 32); cp <= Math.min(end, 126); cp += 1) {
          let gid =
            rangeOff === 0
              ? (cp + delta) & 0xffff
              : cmap.readUInt16BE(idRangeOffsets + s * 2 + rangeOff + (cp - start) * 2);
          if (rangeOff !== 0 && gid !== 0) gid = (gid + delta) & 0xffff;
          if (gid !== 0) gidToChar.set(gid, String.fromCharCode(cp));
        }
      }
    } else if (fmt === 12) {
      const nGroups = cmap.readUInt32BE(subOff + 12);
      for (let g = 0; g < nGroups; g += 1) {
        const base = subOff + 16 + g * 12;
        const start = cmap.readUInt32BE(base);
        const end = cmap.readUInt32BE(base + 4);
        const startGid = cmap.readUInt32BE(base + 8);
        for (let cp = Math.max(start, 32); cp <= Math.min(end, 126); cp += 1) {
          gidToChar.set(startGid + (cp - start), String.fromCharCode(cp));
        }
      }
    }
  }
  return gidToChar;
}

function readGsubCoverage(gsub: Buffer, covOff: number): number[] {
  const fmt = gsub.readUInt16BE(covOff);
  const glyphs: number[] = [];
  if (fmt === 1) {
    const count = gsub.readUInt16BE(covOff + 2);
    for (let i = 0; i < count; i += 1) glyphs.push(gsub.readUInt16BE(covOff + 4 + i * 2));
  } else if (fmt === 2) {
    const count = gsub.readUInt16BE(covOff + 2);
    for (let r = 0; r < count; r += 1) {
      const start = gsub.readUInt16BE(covOff + 4 + r * 6);
      const end = gsub.readUInt16BE(covOff + 4 + r * 6 + 2);
      for (let g = start; g <= end; g += 1) glyphs.push(g);
    }
  }
  return glyphs;
}

/** Extracts all ASCII GSUB ligature strings from a WOFF2 font file using built-in zlib Brotli. */
function extractWoff2Ligatures(woff2Path: string): Set<string> {
  const buf = fs.readFileSync(woff2Path);
  expect(buf.subarray(0, 4).toString('ascii')).toBe('wOF2');

  const numTables = buf.readUInt16BE(12);
  const totalCompressedSize = buf.readUInt32BE(20);
  const pos = { o: 48 };
  const tables: Array<{ tag: string; streamLen: number }> = [];

  for (let i = 0; i < numTables; i += 1) {
    const flags = buf[pos.o++]!;
    const knownIdx = flags & 0x3f;
    const tag =
      knownIdx === 0x3f
        ? buf.subarray(pos.o, (pos.o += 4)).toString('ascii')
        : WOFF2_KNOWN_TAGS[knownIdx]!;
    const transformVer = (flags >> 6) & 0x03;
    const origLength = readUIntBase128(buf, pos);
    const hasTransformLen = tag === 'glyf' || tag === 'loca' ? transformVer !== 3 : transformVer !== 0;
    const streamLen = hasTransformLen ? readUIntBase128(buf, pos) : origLength;
    tables.push({ tag, streamLen });
  }

  const sfnt = zlib.brotliDecompressSync(buf.subarray(pos.o, pos.o + totalCompressedSize));
  let offset = 0;
  const tableMap = new Map<string, Buffer>();
  for (const t of tables) {
    tableMap.set(t.tag, sfnt.subarray(offset, offset + t.streamLen));
    offset += t.streamLen;
  }

  const cmap = tableMap.get('cmap');
  const gsub = tableMap.get('GSUB');
  if (!cmap || !gsub) throw new Error('WOFF2 font missing cmap or GSUB table');

  const gidToChar = parseAsciiCmap(cmap);
  const lookupListOff = gsub.readUInt16BE(8);
  const lookupCount = gsub.readUInt16BE(lookupListOff);
  const ligatures = new Set<string>();

  for (let l = 0; l < lookupCount; l += 1) {
    const lOff = lookupListOff + gsub.readUInt16BE(lookupListOff + 2 + l * 2);
    const lType = gsub.readUInt16BE(lOff);
    const subCount = gsub.readUInt16BE(lOff + 4);

    for (let s = 0; s < subCount; s += 1) {
      let sOff = lOff + gsub.readUInt16BE(lOff + 6 + s * 2);
      let effType = lType;
      if (lType === 7) {
        effType = gsub.readUInt16BE(sOff + 2);
        sOff += gsub.readUInt32BE(sOff + 4);
      }
      if (effType !== 4) continue;

      const firstGlyphs = readGsubCoverage(gsub, sOff + gsub.readUInt16BE(sOff + 2));
      const setCount = gsub.readUInt16BE(sOff + 4);
      for (let i = 0; i < setCount; i += 1) {
        const firstChar = gidToChar.get(firstGlyphs[i]!);
        if (!firstChar) continue;
        const lsOff = sOff + gsub.readUInt16BE(sOff + 6 + i * 2);
        const ligCount = gsub.readUInt16BE(lsOff);
        for (let j = 0; j < ligCount; j += 1) {
          const ligOff = lsOff + gsub.readUInt16BE(lsOff + 2 + j * 2);
          const compCount = gsub.readUInt16BE(ligOff + 2);
          let name = firstChar;
          let valid = true;
          for (let c = 0; c < compCount - 1; c += 1) {
            const ch = gidToChar.get(gsub.readUInt16BE(ligOff + 4 + c * 2));
            if (!ch) {
              valid = false;
              break;
            }
            name += ch;
          }
          if (valid) ligatures.add(name);
        }
      }
    }
  }
  return ligatures;
}

function collectSourceFiles(repoRoot: string): string[] {
  const files = ['index.html', 'app.html', 'guitar/index.html', 'bass/index.html'].map((rel) =>
    path.join(repoRoot, rel),
  );
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(path.join(repoRoot, 'src'));
  return files;
}

function extractResultLiterals(expr: string): string[] {
  // Remove comparison operands (`=== 'foo'`, `!== 'bar'`) before reading branch literals.
  const withoutComparisons = expr.replace(/[!=]==?\s*['"][^'"]+['"]/g, '');
  const qIdx = withoutComparisons.indexOf('?');
  const source = qIdx >= 0 ? withoutComparisons.slice(qIdx + 1) : withoutComparisons;
  return Array.from(source.matchAll(/['"]([a-z0-9_]+)['"]/g), (m) => m[1]!);
}

/** Collects every static Material Symbols icon ligature referenced across HTML entrypoints and `src/`. */
function collectStaticIconNames(repoRoot: string): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  const add = (name: string, relFile: string) => {
    if (!/^(?:[a-z][a-z0-9_]*|360)$/.test(name)) return;
    if (!used.has(name)) used.set(name, new Set());
    used.get(name)!.add(relFile);
  };

  for (const file of collectSourceFiles(repoRoot)) {
    const rel = path.relative(repoRoot, file);
    const txt = fs.readFileSync(file, 'utf8');

    for (const m of txt.matchAll(/<span\b[^>]*material-symbols-outlined[^>]*>([\s\S]*?)<\/span>/g)) {
      const body = m[1]!.trim();
      if (/^[a-z0-9_]+$/.test(body)) add(body, rel);
      else for (const lit of extractResultLiterals(body)) add(lit, rel);
    }

    for (const m of txt.matchAll(/<Icon\b[^>]*\bname\s*=\s*(?:\{([^}]+)\}|['"]([a-z0-9_]+)['"])/g)) {
      if (m[2]) add(m[2], rel);
      else if (m[1]) for (const lit of extractResultLiterals(m[1])) add(lit, rel);
    }

    if (!rel.endsWith('.html')) {
      for (const m of txt.matchAll(/(?<!-)\bicon\s*[:=]\s*(?:\{([^}]+)\}|['"]([a-z0-9_]+)['"])/g)) {
        if (m[2]) add(m[2], rel);
        else if (m[1] && !/^[a-zA-Z0-9_.?]+$/.test(m[1].trim())) {
          for (const lit of extractResultLiterals(m[1])) add(lit, rel);
        }
      }
      for (const m of txt.matchAll(/const\s+TONE_ICONS\b[\s\S]*?\};/g)) {
        for (const sm of m[0].matchAll(/:\s*['"]([a-z0-9_]+)['"]/g)) add(sm[1]!, rel);
      }
      for (const m of txt.matchAll(/\boption\s*\([^,]+,\s*([^,]+),/g)) {
        for (const lit of extractResultLiterals(m[1]!)) add(lit, rel);
      }
    }

    if (rel.includes('studyIcons')) {
      for (const sm of txt.matchAll(/['"]([a-z0-9_]+)['"]/g)) add(sm[1]!, rel);
    }
  }

  return used;
}

describe('Offline Material Symbols Outlined WOFF2 ligature coverage', () => {
  it('contains GSUB ligatures for every static Material Symbols icon in src/ and HTML entrypoints', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const woff2Path = path.join(repoRoot, 'public/fonts/material-symbols-outlined.woff2');
    const ligatures = extractWoff2Ligatures(woff2Path);
    const usedIcons = collectStaticIconNames(repoRoot);

    expect(ligatures.has('bookmarks')).toBe(true);
    expect(ligatures.has('info')).toBe(true);
    expect(usedIcons.size).toBeGreaterThan(150);

    const missing = [...usedIcons.entries()]
      .filter(([icon]) => !ligatures.has(icon))
      .map(([icon, files]) => `${icon} (${[...files].join(', ')})`);

    expect(missing).toEqual([]);
  });
});

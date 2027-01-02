import { CHORD_QUALITIES, getChordQuality, type ChordLayer, type ChordQualityId, type ChordSpec } from './chordCatalog';

const NOTE_LETTER_TO_PC: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function normalizeQualityToken(raw: string): string {
  return raw
    .trim()
    .replaceAll('♯', '#')
    .replaceAll('♭', 'b')
    .replaceAll('−', '-')
    .replaceAll('–', '-')
    .replaceAll('△', 'Δ')
    .replace(/[()]/g, '')
    .replace(/\s+/g, '');
}

const QUALITY_ENTRIES: readonly { readonly token: string; readonly id: ChordQualityId }[] = (() => {
  const map = new Map<string, ChordQualityId>();
  const register = (alias: string, id: ChordQualityId) => {
    const key = normalizeQualityToken(alias);
    if (!map.has(key)) map.set(key, id);
  };
  for (const q of CHORD_QUALITIES) {
    register(q.symbol, q.id);
    register(q.id, q.id);
  }
  // Common real-book and chord-sheet aliases.
  register('', 'major');
  register('maj', 'major');
  register('M', 'major');
  register('min', 'minor');
  register('-', 'minor');
  register('M7', 'maj7');
  register('Δ', 'maj7');
  register('Δ7', 'maj7');
  register('Maj7', 'maj7');
  register('M9', 'maj9');
  register('Δ9', 'maj9');
  register('M13', 'maj13');
  register('Δ13', 'maj13');
  register('min7', 'm7');
  register('-7', 'm7');
  register('min9', 'm9');
  register('-9', 'm9');
  register('min11', 'm11');
  register('-11', 'm11');
  register('min13', 'm13');
  register('-13', 'm13');
  register('min6', 'm6');
  register('-6', 'm6');
  register('min6/9', 'm69');
  register('m6/9', 'm69');
  register('6/9', '69');
  register('ø', 'm7b5');
  register('ø7', 'm7b5');
  register('min7b5', 'm7b5');
  register('-7b5', 'm7b5');
  register('°', 'dim');
  register('°7', 'dim7');
  register('o', 'dim');
  register('o7', 'dim7');
  register('aug', 'aug');
  register('+', 'aug');
  register('sus', 'sus4');
  register('mΔ7', 'mMaj7');
  register('mM7', 'mMaj7');
  register('minMaj7', 'mMaj7');
  register('-maj7', 'mMaj7');
  register('mmaj7', 'mMaj7');
  register('mΔ9', 'mMaj9');
  register('mM9', 'mMaj9');
  register('mmaj9', 'mMaj9');
  register('maj7+5', 'maj7#5');
  register('7+5', '7#5');
  register('7-5', '7b5');
  register('7-9', '7b9');
  register('7+9', '7#9');
  register('7alt', '7alt');
  register('alt', '7alt');
  register('7sus', '7sus4');
  register('4ths', 'quartal');

  return [...map.entries()]
    .map(([token, id]) => ({ token, id }))
    .sort((a, b) => b.token.length - a.token.length);
})();

function parsePitchClassPrefix(text: string) {
  const trimmed = text.trim();
  const match = /^([A-Ga-g])([#♯b♭]?)(.*)$/.exec(trimmed);
  if (!match) return null;
  const letter = match[1]!.toUpperCase();
  const basePc = NOTE_LETTER_TO_PC[letter];
  if (basePc === undefined) return null;
  const acc = match[2];
  const delta = acc === '#' || acc === '♯' ? 1 : acc === 'b' || acc === '♭' ? -1 : 0;
  const name = letter + (delta > 0 ? '♯' : delta < 0 ? '♭' : '');
  return { pc: (basePc + delta + 12) % 12, name, rest: match[3] ?? '' };
}

/** Keep a symbol's spelling only if it agrees with the stored root. */
export function writtenChordRoot(symbol: string, rootPc: number): string | undefined {
  const parsed = parsePitchClassPrefix(symbol);
  return parsed?.pc === rootPc ? parsed.name : undefined;
}

/** Extract written root, lower polychord root, and slash-bass spellings verified against `spec`. */
export function writtenChordSpellings(
  symbol: string,
  spec: Pick<ChordSpec, 'rootPc' | 'lower' | 'bassPc'>,
): { root?: string; lowerRoot?: string; bass?: string } {
  const trimmed = symbol.trim();
  if (!trimmed || /^(n\.?c\.?|—|-)$/i.test(trimmed)) return {};

  const parseVerifiedBass = (part: string): { body: string; bass?: string } => {
    const slashIdx = part.lastIndexOf('/');
    if (slashIdx <= 0) return { body: part };
    const parsedBass = parsePitchClassPrefix(part.slice(slashIdx + 1));
    if (!parsedBass || parsedBass.rest.trim() !== '') return { body: part };
    return {
      body: part.slice(0, slashIdx),
      bass: spec.bassPc === parsedBass.pc ? parsedBass.name : undefined,
    };
  };

  const overMatch = /^(.+?)\s+over\s+(.+)$/i.exec(trimmed);
  if (overMatch) {
    const upperText = overMatch[1]!;
    const { body: lowerText, bass } = parseVerifiedBass(overMatch[2]!.trim());
    const root = writtenChordRoot(upperText, spec.rootPc);
    const lowerRoot = spec.lower ? writtenChordRoot(lowerText, spec.lower.rootPc) : undefined;
    return { root, lowerRoot, bass };
  }

  const { body, bass } = parseVerifiedBass(trimmed);
  const root = writtenChordRoot(body, spec.rootPc);
  return { root, bass };
}

function parseExactPitchClass(text: string): number | null {
  const parsed = parsePitchClassPrefix(text);
  if (!parsed || parsed.rest.trim() !== '') return null;
  return parsed.pc;
}

function parseChordLayer(text: string): ChordLayer | null {
  const parsed = parsePitchClassPrefix(text);
  if (!parsed) return null;
  const rawQuality = parsed.rest.trim();
  if (rawQuality === '') return { rootPc: parsed.pc, quality: 'major' };
  const normalized = normalizeQualityToken(rawQuality);
  // Exact match (case-sensitive first to keep M7 != m7, then case-insensitive fallback).
  const exact = QUALITY_ENTRIES.find((entry) => entry.token === normalized);
  if (exact) return { rootPc: parsed.pc, quality: exact.id };
  const lower = normalized.toLowerCase();
  // Avoid accidentally treating lowercase 'm' as major; only lowercase non-ambiguous tokens.
  const ci = QUALITY_ENTRIES.find((entry) => {
    const entryLower = entry.token.toLowerCase();
    return entryLower === lower && !(entry.token === 'M' && normalized === 'm');
  });
  return ci ? { rootPc: parsed.pc, quality: ci.id } : null;
}

function applySlashBass(spec: ChordSpec, bassPc: number): ChordSpec {
  const bassLayer = spec.lower ?? spec;
  const intervals = getChordQuality(bassLayer.quality).intervals;
  const degree = (bassPc - bassLayer.rootPc + 12) % 12;
  const inversion = intervals.findIndex((iv) => iv % 12 === degree);
  if (inversion >= 0) {
    return { ...spec, inversion, bassPc: undefined };
  }
  return { ...spec, inversion: 0, bassPc };
}

/**
 * Parses a chord symbol (root + quality + optional `/bass` or `X over Y` polychord)
 * against `CHORD_QUALITIES`. Returns `null` when the text is not a recognized chord.
 */
export function parseChordNameToSpec(name: string): ChordSpec | null {
  const trimmed = name.trim();
  if (!trimmed || /^(n\.?c\.?|—|-)$/i.test(trimmed)) return null;

  // Polychord syntax: "Upper over Lower" (optional "/bass" on lower layer).
  const overMatch = /^(.+?)\s+over\s+(.+)$/i.exec(trimmed);
  if (overMatch) {
    const upper = parseChordLayer(overMatch[1]!);
    if (!upper) return null;
    const lowerPart = overMatch[2]!.trim();
    const slashIdx = lowerPart.lastIndexOf('/');
    let lowerText = lowerPart;
    let bassPc: number | null = null;
    if (slashIdx > 0) {
      const candidateBass = parseExactPitchClass(lowerPart.slice(slashIdx + 1));
      if (candidateBass !== null) {
        lowerText = lowerPart.slice(0, slashIdx);
        bassPc = candidateBass;
      }
    }
    const lower = parseChordLayer(lowerText);
    if (!lower) return null;
    const baseSpec: ChordSpec = {
      rootPc: upper.rootPc,
      quality: upper.quality,
      lower,
      inversion: 0,
      spacing: 'any',
    };
    return bassPc !== null ? applySlashBass(baseSpec, bassPc) : baseSpec;
  }

  // Standard chord with optional "/bass" (careful not to split "6/9" qualities).
  let body = trimmed;
  let bassPc: number | null = null;
  const slashIdx = trimmed.lastIndexOf('/');
  if (slashIdx > 0) {
    const candidateBass = parseExactPitchClass(trimmed.slice(slashIdx + 1));
    if (candidateBass !== null) {
      body = trimmed.slice(0, slashIdx);
      bassPc = candidateBass;
    }
  }
  const layer = parseChordLayer(body);
  if (!layer) return null;
  const baseSpec: ChordSpec = {
    rootPc: layer.rootPc,
    quality: layer.quality,
    inversion: 0,
    spacing: 'any',
  };
  return bassPc !== null ? applySlashBass(baseSpec, bassPc) : baseSpec;
}

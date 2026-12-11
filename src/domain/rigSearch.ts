import { getRigVoicing, type SavedRigPreset } from './pedalboard';

export type RigPresetCategory = 'clean' | 'crunch' | 'high-gain' | 'bass';

const HIGH_GAIN_RIG_RE = /\b(metal|hi[- ]?gain|high[- ]?gain|5150|5153|rectifier|thrash|djent|shred|lead|heavy)\b/i;
const CLEAN_RIG_RE = /\b(clean|jazz|ambient|twang|fender|deluxe|twin|jc-?120|chime|acoustic|sparkl)\b/i;

/** Classifies a saved rig preset into a browsable tone category for the Rig Preset Catalog. */
export function classifyRigPresetCategory(rig: SavedRigPreset): RigPresetCategory {
  if (getRigVoicing(rig) === 'bass') return 'bass';
  const haystack = `${rig.name} ${rig.tagline} ${rig.board.nam.activeProfileName ?? ''}`;
  if (HIGH_GAIN_RIG_RE.test(haystack)) return 'high-gain';
  if (CLEAN_RIG_RE.test(haystack)) return 'clean';
  return 'crunch';
}

/** Picks the most representative audition sample (`chord`, `riff`, or `bass`) to preview a rig preset. */
export function pickRigPreviewSample(rig: SavedRigPreset): 'chord' | 'riff' | 'bass' {
  const cat = classifyRigPresetCategory(rig);
  if (cat === 'bass') return 'bass';
  if (cat === 'clean') return 'chord';
  return 'riff';
}

const BYPASS_KEYWORDS = ['bypass', 'direct', 'modeler', 'amp modeler', 'interface', 'off', 'none'];

/**
 * Scores how well `query` matches `target` using prefix, word-boundary, substring,
 * and fuzzy subsequence matching. Returns `0` when `target` does not match.
 */
export function fuzzyScoreText(target: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const text = target.toLowerCase();
  if (!text) return 0;

  if (text === q) return 1000;
  if (text.startsWith(q)) return 850 - Math.min(text.length - q.length, 100);

  const subIdx = text.indexOf(q);
  if (subIdx >= 0) {
    const atWordBoundary = subIdx === 0 || /[\s\-_/()]/.test(text[subIdx - 1] ?? '');
    return (atWordBoundary ? 700 : 520) - subIdx;
  }

  // Fuzzy character-by-character subsequence match (e.g. "msh" -> "Marshall")
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let firstMatch = -1;
  let lastMatch = -1;

  for (let ti = 0; ti < text.length && qi < q.length; ti += 1) {
    if (text[ti] === q[qi]) {
      if (firstMatch < 0) firstMatch = ti;
      lastMatch = ti;
      consecutive += 1;
      const isBoundary = ti === 0 || /[\s\-_/()]/.test(text[ti - 1] ?? '');
      score += 18 + consecutive * 10 + (isBoundary ? 24 : 0);
      qi += 1;
    } else {
      consecutive = 0;
    }
  }

  if (qi < q.length) return 0;
  const spanPenalty = lastMatch - firstMatch - q.length;
  return Math.max(1, 220 + score - spanPenalty * 2 - firstMatch);
}

/** Scores a `SavedRigPreset` against a search query across its name, tagline, amp capture, and cab IR. */
export function fuzzyScoreRig(rig: SavedRigPreset, query: string): number {
  const q = query.trim();
  if (!q) return 1;

  const nameScore = fuzzyScoreText(rig.name, q);
  const ampScore = rig.board.nam.activeProfileName
    ? Math.round(fuzzyScoreText(rig.board.nam.activeProfileName, q) * 0.72)
    : 0;
  const taglineScore = rig.tagline ? Math.round(fuzzyScoreText(rig.tagline, q) * 0.62) : 0;
  const cabScore = rig.board.nam.activeIrName
    ? Math.round(fuzzyScoreText(rig.board.nam.activeIrName, q) * 0.55)
    : 0;

  return Math.max(nameScore, ampScore, taglineScore, cabScore);
}

/**
 * Returns rigs sorted alphabetically by name when `query` is empty, or ranked by
 * descending fuzzy match score (with alphabetical tie-breaking) when searching.
 */
export function filterAndSortRigs(rigs: readonly SavedRigPreset[], query: string): SavedRigPreset[] {
  const q = query.trim();
  const byName = (a: SavedRigPreset, b: SavedRigPreset) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

  if (!q) {
    return [...rigs].sort(byName);
  }

  return rigs
    .map((rig) => ({ rig, score: fuzzyScoreRig(rig, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || byName(a.rig, b.rig))
    .map((entry) => entry.rig);
}

/** Returns `true` if the Bypass row should remain visible for the current search query. */
export function matchesBypassQuery(query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  return BYPASS_KEYWORDS.some((kw) => fuzzyScoreText(kw, q) > 0);
}

/** Formats a compact button label for the active play-through rig so long names never break headers. */
export function formatRigButtonLabel(rigName: string | null | undefined, maxChars = 22): string {
  const trimmed = rigName?.trim();
  if (!trimmed) return 'Rig: Bypass';
  const short = trimmed.length > maxChars ? `${trimmed.slice(0, maxChars - 1).trimEnd()}…` : trimmed;
  return `Rig: ${short}`;
}

/** Builds a concise, human-readable one-line summary of a rig's NAM amp, cabinet, and active pedals. */
export function summarizeRigTone(rig: SavedRigPreset): string {
  const parts: string[] = [];
  const { nam, pedals } = rig.board;

  if (nam.enabled && nam.activeProfileName) {
    parts.push(nam.activeProfileName);
  } else if (!nam.enabled) {
    parts.push('Pedals only');
  }

  if (nam.cabEnabled && nam.activeIrName) {
    parts.push(nam.activeIrName);
  }

  const activePedalCount = pedals.filter((p) => p.enabled).length;
  if (activePedalCount > 0) {
    parts.push(`${activePedalCount} ${activePedalCount === 1 ? 'pedal' : 'pedals'}`);
  }

  return parts.length > 0 ? parts.join(' · ') : 'Direct NAM chain';
}

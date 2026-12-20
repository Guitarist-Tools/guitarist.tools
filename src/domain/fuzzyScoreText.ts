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

import type { SongWidgetConfig } from '../domain/routineWidgets';
import { getTrackDisplayMetadata } from './trackMetadata';
import type { TrackJobRecord } from './types';

function normalizeTitle(val: string): string {
  return val
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*remaster[^)]*\)/gi, ' ')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const TITLE_STOP_WORDS = new Set(['the', 'and', 'of', 'a', 'an', 'in', 'to', 'on', 'for', 'by']);
const SECTION_SUFFIX_RE =
  /\b(intro|outro|solo|chorus|verse|bridge|riff|breakdown|interlude|part\s*\d*)\b/g;

export function scoreJobTitleMatch(
  targetNorm: string,
  jobTitle: string,
  jobArtist?: string,
): number {
  const titleNorm = normalizeTitle(jobTitle);
  if (!titleNorm || !targetNorm) return 0;
  if (titleNorm === targetNorm) return 100;
  if (titleNorm.includes(targetNorm) || targetNorm.includes(titleNorm)) return 75;
  const strippedTarget = targetNorm.replace(SECTION_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
  if (
    strippedTarget.length >= 3 &&
    (titleNorm === strippedTarget ||
      titleNorm.includes(strippedTarget) ||
      strippedTarget.includes(titleNorm))
  ) {
    return 72;
  }
  const effectiveTarget = strippedTarget.length >= 3 ? strippedTarget : targetNorm;
  const targetTokens = effectiveTarget
    .split(' ')
    .filter((w) => w.length >= 2 && !TITLE_STOP_WORDS.has(w));
  if (targetTokens.length === 0) return 0;
  const hayTokens = new Set(
    `${titleNorm} ${normalizeTitle(jobArtist ?? '')}`
      .split(' ')
      .filter((w) => w.length >= 2 && !TITLE_STOP_WORDS.has(w)),
  );
  let hits = 0;
  for (const tok of targetTokens) {
    if (hayTokens.has(tok)) hits += 1;
  }
  return hits > 0 ? Math.round((hits / targetTokens.length) * 65) : 0;
}

export function matchSongWidgetJob(
  extractedJobs: readonly TrackJobRecord[],
  widget: Pick<SongWidgetConfig, 'trackJobId' | 'strictTrackJobId' | 'songTitle'>,
  overrideJobId = '',
): TrackJobRecord | null {
  if (overrideJobId) {
    return extractedJobs.find((j) => j.id === overrideJobId) ?? null;
  }
  if (widget.trackJobId) {
    const byId = extractedJobs.find((j) => j.id === widget.trackJobId);
    if (byId) return byId;
    if (widget.strictTrackJobId) return null;
  }
  if (widget.songTitle) {
    const target = normalizeTitle(widget.songTitle);
    let bestJob: TrackJobRecord | null = null;
    let bestScore = 0;
    for (const j of extractedJobs) {
      const meta = getTrackDisplayMetadata(j);
      const score = scoreJobTitleMatch(target, meta.title, meta.artist ?? undefined);
      if (score > bestScore) {
        bestScore = score;
        bestJob = j;
      }
    }
    if (bestJob && bestScore >= 40) return bestJob;
  }
  return extractedJobs[0] ?? null;
}

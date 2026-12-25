import { SONG_MAP } from '../data/songs';
import type { PracticeActivityEntry } from './practiceActivity';
import { getRoutinePlayStats, getWorkoutExactDurationMin } from './routineStats';
import type { SessionRecord, Workout, WorkoutBlock } from './types';

export type RoutineSort = 'recent' | 'name' | 'short' | 'long';

export interface RoutineEntry {
  readonly workout: Workout;
  readonly displayName: string;
  readonly durationMin: number;
  readonly playCount: number;
  readonly pinned: boolean;
  readonly lastPlayedIso: string | null;
  readonly nameKey: string;
  readonly contents: readonly { label: string; key: string }[];
}

export interface RoutineSearchResult {
  readonly entry: RoutineEntry;
  readonly match: string | null;
}

export function routineSearchKey(text: string): string {
  // Fold Latin accents while preserving vowel marks and voiced consonants in other scripts.
  return text.normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase()
    .replaceAll('♯', '#').replaceAll('♭', 'b')
    .replace(/[^\p{L}\p{M}\p{N}#♮]+/gu, ' ').trim();
}

const nameCollators = new Map<string, Intl.Collator>();

function getNameCollator(locale: string): Intl.Collator {
  let collator = nameCollators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    nameCollators.set(locale, collator);
  }
  return collator;
}

function blockLabel({ title, widget, songId }: WorkoutBlock): string {
  const song = songId ? SONG_MAP.get(songId) : undefined;
  const trimmedTitle = title.trim();
  const lowerTitle = trimmedTitle.toLowerCase();
  const rawDetails = widget?.type === 'song' ? [widget.songTitle, widget.artist, widget.sectionQuery]
    : widget?.type === 'tab' ? [widget.tabTitle, widget.artist, widget.trackName]
    : widget?.type === 'exercise' ? [widget.definition.title]
    : [song?.title, song?.artist];
  const seen = new Set<string>();
  const dedupedDetails: string[] = [];
  for (const item of rawDetails) {
    const trimmed = item?.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if ((lowerTitle && lowerTitle.includes(lower)) || seen.has(lower)) continue;
    seen.add(lower);
    dedupedDetails.push(trimmed);
  }
  return [trimmedTitle, ...dedupedDetails].filter(Boolean).join(' · ');
}

/** Index only the caller's visible routines. Group history once, outside the search loop. */
export function indexRoutines(
  workouts: readonly Workout[],
  sessions: readonly SessionRecord[],
  pinnedIds: readonly string[] = [],
  untitled = '',
  activities: readonly PracticeActivityEntry[] = [],
): RoutineEntry[] {
  const pinned = new Set(pinnedIds);
  const history = new Map<string, SessionRecord[]>();
  for (const session of sessions) {
    const group = history.get(session.workoutId);
    if (group) group.push(session);
    else history.set(session.workoutId, [session]);
  }
  const activityHistory = new Map<string, PracticeActivityEntry[]>();
  for (const act of activities) {
    if (!act.workoutId) continue;
    const group = activityHistory.get(act.workoutId);
    if (group) group.push(act);
    else activityHistory.set(act.workoutId, [act]);
  }

  return workouts.map((workout) => {
    const { playCount, lastPlayedIso } = getRoutinePlayStats(
      workout.id,
      history.get(workout.id) ?? [],
      activityHistory.get(workout.id) ?? [],
    );
    const validLastPlayedIso =
      lastPlayedIso && Number.isFinite(Date.parse(lastPlayedIso)) ? lastPlayedIso : null;
    const displayName = workout.name.trim() || untitled;
    return {
      workout,
      displayName,
      pinned: pinned.has(workout.id),
      durationMin: getWorkoutExactDurationMin(workout),
      playCount,
      lastPlayedIso: validLastPlayedIso,
      nameKey: routineSearchKey(displayName),
      contents: workout.blocks.map((block) => {
        const label = blockLabel(block);
        return { label, key: routineSearchKey(label) };
      }),
    };
  });
}

export function searchRoutines(
  entries: readonly RoutineEntry[],
  query: string,
  sort: RoutineSort,
  locale: string,
): RoutineSearchResult[] {
  const key = routineSearchKey(query);
  const words = key ? key.split(' ') : [];
  const results: RoutineSearchResult[] = [];
  for (const entry of entries) {
    const remaining = words.filter((word) => !entry.nameKey.includes(word));
    if (!remaining.length) {
      results.push({ entry, match: null });
      continue;
    }

    // Prefer a single matching exercise, even if a word also appears in earlier blocks.
    const single = entry.contents.find((block) => remaining.every((word) => block.key.includes(word)));
    if (single) {
      results.push({ entry, match: single.label });
      continue;
    }
    if (remaining.length === 1) continue;
    const labels = remaining.map((word) => entry.contents.find((block) => block.key.includes(word))?.label);
    if (labels.every(Boolean)) results.push({ entry, match: [...new Set(labels)].join(' · ') });
  }

  const names = getNameCollator(locale);
  const literal = query.trim();
  const rank = ({ entry, match }: RoutineSearchResult) => {
    if (match) return 3;
    if (literal && entry.displayName === literal) return 0;
    return key && key === entry.nameKey ? 1 : 2;
  };
  return results.sort((left, right) => {
    const priority = rank(left) - rank(right);
    if (priority) return priority;
    const a = left.entry;
    const b = right.entry;
    const pinned = Number(b.pinned) - Number(a.pinned);
    if (pinned) return pinned;
    if (sort === 'recent') {
      const recent = (b.lastPlayedIso ?? '').localeCompare(a.lastPlayedIso ?? '')
        || (b.workout.updatedAt ?? '').localeCompare(a.workout.updatedAt ?? '');
      if (recent) return recent;
    }
    if ((sort === 'short' || sort === 'long') && a.durationMin !== b.durationMin) {
      return sort === 'short' ? a.durationMin - b.durationMin : b.durationMin - a.durationMin;
    }
    return names.compare(a.displayName, b.displayName);
  });
}

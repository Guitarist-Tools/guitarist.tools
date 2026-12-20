import { fuzzyScoreText } from '../domain/fuzzyScoreText';
import { getFolderBreadcrumbs, SONGS_FOLDER_ID, type TabLibraryState } from '../domain/tabBuilder';
import { findSongsFolder } from '../domain/tabLibraryMigration';
import type { SyncedTabCandidate } from './tabSyncMath';

export interface TabPickerItem {
  readonly candidate: SyncedTabCandidate;
  readonly path: string;
}

interface TabPickerGroup {
  readonly id: string | null;
  readonly path: string;
  readonly items: TabPickerItem[];
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare;

function byTrack({ candidate: a }: TabPickerItem, { candidate: b }: TabPickerItem): number {
  return byName(a.title, b.title) || byName(a.artist, b.artist) ||
    byName(a.trackName, b.trackName) || byName(a.key, b.key);
}

/** Resolve each folder once, keeping the original track keys for synchronization. */
export function groupTabCandidates(
  candidates: readonly SyncedTabCandidate[],
  library: TabLibraryState,
  rootLabel: string,
  songsLabel: string,
  autoMatchedKey: string | null = null,
): TabPickerGroup[] {
  const folderByDoc = new Map(library.tabs.map(doc => [doc.id, doc.folderId]));
  const songsId = findSongsFolder(library.folders)?.id ?? SONGS_FOLDER_ID;
  const known = new Set(library.folders.map(folder => folder.id));
  const groups = new Map<string | null, TabPickerGroup>();
  let suggested: TabPickerGroup | undefined;

  for (const candidate of candidates) {
    const folderId = folderByDoc.get(candidate.songId);
    const id = candidate.source === 'tabs' ? songsId : folderId && known.has(folderId) ? folderId : null;
    let group = groups.get(id);
    if (!group) {
      const path = getFolderBreadcrumbs(library.folders, id).map(folder => folder.name).join(' / ')
        || (id === songsId ? songsLabel : rootLabel);
      group = { id, path, items: [] };
      groups.set(id, group);
    }
    group.items.push({ candidate, path: group.path });
    if (candidate.key === autoMatchedKey) suggested = group;
  }

  // Keep the automatic match in its folder and promote both, without duplicating it.
  for (const group of groups.values()) {
    group.items.sort((a, b) => Number(b.candidate.key === autoMatchedKey)
      - Number(a.candidate.key === autoMatchedKey) || byTrack(a, b));
  }
  return [...groups.values()].sort((a, b) =>
    Number(b === suggested) - Number(a === suggested) || byName(a.path, b.path));
}

function foldAccents(text: string): string {
  return text.normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1');
}

/** Every word must match, but each can match a different field in any order. */
function scoreItem({ candidate, path }: TabPickerItem, words: string[]): number {
  const title = foldAccents(candidate.title);
  const artist = foldAccents(candidate.artist);
  const track = foldAccents(candidate.trackName);
  const folder = foldAccents(path);
  let total = 0;
  for (const word of words) {
    const best = Math.max(
      fuzzyScoreText(title, word),
      fuzzyScoreText(artist, word) * 0.95,
      fuzzyScoreText(track, word) * 0.9,
      fuzzyScoreText(folder, word) * 0.8,
    );
    if (!best) return 0;
    total += best;
  }
  return total;
}

export function searchTabCandidates(items: readonly TabPickerItem[], query: string): TabPickerItem[] {
  const trimmed = foldAccents(query).trim();
  if (!trimmed) return [...items];
  const words = trimmed.split(/\s+/);
  return items
    .map(item => ({ item, score: scoreItem(item, words) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || byTrack(a.item, b.item))
    .map(entry => entry.item);
}

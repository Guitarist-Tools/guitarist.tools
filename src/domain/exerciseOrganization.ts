import { isExerciseDefinitionId, mergeRevisions } from './exerciseLibrary';
import { applyExerciseNote } from './exerciseNotes';
import type { PracticeData } from './types';

// A folder or tag name, one location per exercise, and one independently
// clocked edge per (exercise, tag). null is a durable deletion or removal.
interface RecordVersion {
  readonly id: string;
  readonly updatedAtIso: string;
  readonly value: string | null;
}
export type ExerciseOrganization = readonly RecordVersion[];
export interface NamedItem { id: string; name: string }
export const MAX_ORGANIZATION_NAME_LENGTH = 64;
export const MAX_ORGANIZATION_ID_LENGTH = 512;
const MAX_RAW_ORGANIZATION_NAME_LENGTH = 256;
const MAX_LEGACY_HEX_BYTES = 250;

export type OrganizationChange =
  | { action: 'name'; id: string; name: string }
  | { action: 'delete'; id: string; mergeInto?: string }
  | { action: 'assign'; id: string; folderId?: string | null; add?: string[]; remove?: string[] }
  | { action: 'purge'; id: string };

export function cleanName(name: string) {
  return name.trim().replace(/\s+/gu, ' ');
}
export function isValidOrganizationName(name: string) {
  if (name.length > MAX_RAW_ORGANIZATION_NAME_LENGTH) return false;
  const cleaned = cleanName(name);
  return cleaned.length > 0 && cleaned.length <= MAX_ORGANIZATION_NAME_LENGTH;
}
export function nameKey(name: string) {
  return cleanName(name.normalize('NFKC')).toLowerCase();
}
const folderIdPattern = /^folder-[a-z0-9-]+$/;
const tagIdPattern = /^tag-[a-z0-9-]+$/;
const isFolderId = (id: string) => id.length <= MAX_ORGANIZATION_ID_LENGTH && folderIdPattern.test(id);
const isTagId = (id: string) => id.length <= MAX_ORGANIZATION_ID_LENGTH && tagIdPattern.test(id);
const location = (id: string) => 'location:' + id;
const membership = (id: string, tag: string) => 'member:' + id + ':' + tag;

export function mergeOrganization(local: ExerciseOrganization, incoming: ExerciseOrganization) {
  return mergeRevisions(local, incoming, (a, b) =>
    b.value !== null && (a.value === null || a.value > b.value));
}

export function normalizeOrganization(raw: unknown): ExerciseOrganization {
  if (!Array.isArray(raw)) return [];
  const valid: RecordVersion[] = [];
  for (const row of raw) {
    if (!row || typeof row.id !== 'string' || typeof row.updatedAtIso !== 'string') continue;
    const { id, value } = row;
    const time = Date.parse(row.updatedAtIso);
    if (!Number.isFinite(time) || (value !== null && typeof value !== 'string')) continue;
    if (isFolderId(id) || isTagId(id)) {
      if (value !== null && !isValidOrganizationName(value)) continue;
    } else {
      const parts = id.split(':');
      if (!isExerciseDefinitionId(parts[1])) continue;
      if (parts[0] === 'location' && parts.length === 2) {
        if (value !== null && !isFolderId(value)) continue;
      } else if (parts[0] === 'member' && parts.length === 3 && isTagId(parts[2]!)) {
        if (value !== null && value !== '1') continue;
      } else continue;
    }
    valid.push({ id, value, updatedAtIso: new Date(time).toISOString() });
  }
  return mergeOrganization([], valid);
}

/** Collapse simultaneous same-name creations without losing either device's assignments. */
export function indexOrganization(records: ExerciseOrganization) {
  const canonical = new Map<string, NamedItem>();
  const names = new Map<string, NamedItem>();
  const folders: NamedItem[] = [], tags: NamedItem[] = [];
  for (const { id, value } of [...records].sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (!value || id.includes(':')) continue;
    const folder = isFolderId(id);
    const key = (folder ? 'folder:' : 'tag:') + nameKey(value);
    const item = names.get(key) ?? { id, name: cleanName(value) };
    if (!names.has(key)) (folder ? folders : tags).push(item);
    names.set(key, item);
    canonical.set(id, item);
  }
  const byName = (a: NamedItem, b: NamedItem) => a.name.localeCompare(b.name);
  folders.sort(byName);
  tags.sort(byName);
  const locations = new Map<string, NamedItem>();
  const members = new Map<string, Set<NamedItem>>();
  for (const { id, value } of records) {
    if (!value) continue;
    const [kind, exercise, tag] = id.split(':');
    if (!exercise) continue;
    const item = canonical.get(tag ?? value);
    if (!item) continue; // A deleted folder leaves its exercises unfiled.
    if (kind === 'location') locations.set(exercise, item);
    else {
      const set = members.get(exercise) ?? new Set<NamedItem>();
      set.add(item);
      members.set(exercise, set);
    }
  }
  const tagsOf = (id: string) => [...(members.get(id) ?? [])].sort(byName);
  const keywords = (id: string) => [locations.get(id)?.name, ...tagsOf(id).map(tag => tag.name)].filter(Boolean).join(' ');
  // A sync can change which ID represents a name while a picker is open.
  const canonicalTags = (ids: readonly string[]) => {
    const selected = new Set<string>();
    for (const id of ids) {
      const item = canonical.get(id);
      if (item && isTagId(item.id)) selected.add(item.id);
    }
    return [...selected];
  };
  return { folders, tags, canonical, locations, members, tagsOf, keywords, canonicalTags };
}
export type OrganizationIndex = ReturnType<typeof indexOrganization>;

export function tagChanges(id: string, previous: string[], next: string[]): OrganizationChange {
  return { action: 'assign', id, add: next.filter(tag => !previous.includes(tag)),
    remove: previous.filter(tag => !next.includes(tag)) };
}

export function organizeExercises(data: PracticeData, change: OrganizationChange, now: number): PracticeData {
  const records = data.exerciseOrganization;
  const { folders, tags, canonical } = indexOrganization(records);
  const current = new Map(records.map(row => [row.id, row]));
  const edits: RecordVersion[] = [];
  const write = (id: string, value: string | null) => {
    const prior = current.get(id);
    if ((prior?.value ?? null) === value) return;
    const time = prior ? Math.max(now, Date.parse(prior.updatedAtIso) + 1) : now;
    edits.push({ id, value, updatedAtIso: new Date(time).toISOString() });
  };
  const { id } = change;
  const aliases = (key: string) => [...canonical].filter(([, item]) =>
    item === canonical.get(key)).map(([alias]) => alias);
  if (change.action === 'assign') {
    if (!isExerciseDefinitionId(id)) return data;
    if (change.folderId === null || (change.folderId && canonical.has(change.folderId) && isFolderId(change.folderId))) {
      write(location(id), change.folderId);
    }
    for (const tag of change.remove ?? []) {
      for (const alias of aliases(tag)) write(membership(id, alias), null);
    }
    for (const tag of change.add ?? []) {
      if (canonical.has(tag) && isTagId(tag)) write(membership(id, tag), '1');
    }
  } else if (change.action === 'purge') {
    if (!isExerciseDefinitionId(id)) return data;
    const locKey = location(id);
    if (current.get(locKey)?.value) write(locKey, null);
    const memberPrefix = `member:${id}:`;
    for (const { id: key, value } of records) {
      if (value !== null && key.startsWith(memberPrefix)) write(key, null);
    }
  } else if (change.action === 'name') {
    if (!isValidOrganizationName(change.name)) return data;
    const name = cleanName(change.name);
    if ((!isFolderId(id) && !isTagId(id)) || current.get(id)?.value === null) return data;
    const choices = isFolderId(id) ? folders : tags;
    if (choices.some(item => item !== canonical.get(id) && nameKey(item.name) === nameKey(name))) return data;
    for (const key of canonical.has(id) ? aliases(id) : [id]) write(key, name);
  } else {
    const target = change.mergeInto;
    if (target !== undefined && (!isTagId(id) || !isTagId(target) || !canonical.has(target)
      || canonical.get(id) === canonical.get(target))) return data;
    const removed = new Set(aliases(id));
    for (const key of removed) write(key, null);
    if (target) {
      // Include hidden exercises and all instruments, even on an inactive profile.
      for (const { id: key, value } of records) {
        const [, exercise, tag] = key.split(':');
        if (value && exercise && tag && removed.has(tag)) write(membership(exercise, target), '1');
      }
    }
  }
  const next = edits.length ? { ...data, exerciseOrganization: mergeOrganization(records, edits) } : data;
  return change.action === 'purge' && id.startsWith('custom-') ? applyExerciseNote(next, id, null, now) : next;
}

function truncateUtf16Safe(text: string, maxLen: number) {
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen);
  const last = sliced.charCodeAt(sliced.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? sliced.slice(0, -1) : sliced;
}

// Only the current revision contributes a legacy category. Stable IDs let
// independent imports converge. Never re-add a removed membership or a deleted tag.
export function migrateExerciseCategories(data: PracticeData): PracticeData {
  const seen = new Set<string>();
  const existing = new Set(data.exerciseOrganization.map(row => row.id));
  const additions: RecordVersion[] = [];
  for (const { id, value, updatedAtIso } of data.studies ?? []) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (value?.kind !== 'study' || !value.category.trim()) continue;
    const name = truncateUtf16Safe(cleanName(value.category), MAX_ORGANIZATION_NAME_LENGTH).trim();
    if (!name) continue;
    const bytes = new TextEncoder().encode(nameKey(name)).subarray(0, MAX_LEGACY_HEX_BYTES);
    const tag = 'tag-legacy-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    if (!existing.has(tag)) {
      additions.push({ id: tag, value: name, updatedAtIso });
      existing.add(tag);
    }
    const edge = membership(id, tag);
    if (!existing.has(edge)) additions.push({ id: edge, value: '1', updatedAtIso });
  }
  return additions.length ? { ...data, exerciseOrganization: mergeOrganization(data.exerciseOrganization, additions) } : data;
}

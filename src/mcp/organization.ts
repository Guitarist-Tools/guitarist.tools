import {
  applyExerciseNote,
  MAX_EXERCISE_NOTE_LENGTH,
} from '../domain/exerciseNotes';
import {
  cleanName,
  indexOrganization,
  isValidOrganizationName,
  MAX_ORGANIZATION_NAME_LENGTH,
  nameKey,
  organizeExercises,
  type NamedItem,
  type OrganizationIndex,
} from '../domain/exerciseOrganization';
import { getStudies, newId, type Study } from '../domain/studies';
import type { PracticeData } from '../domain/types';
import { en } from '../i18n/locales/en';
import type { TranslateFn } from '../i18n/useI18n';
import { applyExerciseVisibility } from '../state/storage';
import { assertArgumentKeys, McpToolError, optionalString } from './arguments';
import { visibleStudies } from './compositions';
import type { ToolContext } from './tools';

type Args = Record<string, unknown>;
type OrgKind = 'folder' | 'tag';
const fallbackT: TranslateFn = (key) => en[key];

const MAX_EXERCISE_IDS = 100;
const MAX_TAG_CHANGES = 50;
const folderIdPattern = /^folder-[a-z0-9-]+$/;
const tagIdPattern = /^tag-[a-z0-9-]+$/;

function isKindId(kind: OrgKind, value: string): boolean {
  return (kind === 'folder' ? folderIdPattern : tagIdPattern).test(value);
}

function stringList(value: unknown, field: string, maxItems: number, required = false): string[] {
  if (value === undefined) {
    if (required) throw new McpToolError(`${field} is required.`);
    return [];
  }
  if (!Array.isArray(value) || value.length > maxItems || (required && value.length === 0)) {
    throw new McpToolError(`${field} must be an array of ${required ? '1' : '0'}–${maxItems} strings.`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new McpToolError(`${field} entries must be non-empty strings.`);
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function assertValidName(raw: string, kind: OrgKind): string {
  if (/\p{Surrogate}/u.test(raw) || !isValidOrganizationName(raw)) {
    throw new McpToolError(
      `Invalid ${kind} name. Use 1–${MAX_ORGANIZATION_NAME_LENGTH} characters with no unpaired surrogates.`,
    );
  }
  return cleanName(raw);
}

export function findOrgItem(index: OrganizationIndex, kind: OrgKind, raw: string): NamedItem | undefined {
  if (isKindId(kind, raw)) {
    const item = index.canonical.get(raw);
    if (!item || !isKindId(kind, item.id)) {
      throw new McpToolError(`Choose an existing ${kind} ID from list_exercise_organization or pass a ${kind} name.`);
    }
    return item;
  }
  const key = nameKey(assertValidName(raw, kind));
  return index[kind === 'folder' ? 'folders' : 'tags'].find((item) => nameKey(item.name) === key);
}

async function deterministicOrgId(kind: OrgKind, name: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind}:${nameKey(name)}`));
  const hex = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('').slice(0, 16);
  return `${kind}-mcp-${hex}`;
}

function resolveExerciseIds(context: ToolContext, rawIds: unknown, required: boolean): Study[] {
  const visible = visibleStudies(context);
  if (rawIds === undefined && !required) return visible;
  const ids = stringList(rawIds, 'exerciseIds', MAX_EXERCISE_IDS, required);
  const byId = new Map(visible.map((study) => [study.id, study]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new McpToolError('Choose visible exercise IDs in the active instrument from list_exercises.', {
      missingExerciseIds: missing,
    });
  }
  return ids.map((id) => byId.get(id)!);
}

function formatExercises(studies: Study[], index: OrganizationIndex) {
  return studies.map(({ id, title }) => ({
    id,
    title,
    folder: index.locations.get(id) ?? null,
    tags: index.tagsOf(id),
  }));
}

function listOrganization(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['exerciseIds', 'folder', 'tag', 'query']);
  const index = indexOrganization(context.data.exerciseOrganization);
  const query = optionalString(args.query, 'query')?.trim().toLowerCase() ?? '';
  let folderFilter: NamedItem | null | undefined;
  let missingFilter = false;
  if (args.folder === null) {
    folderFilter = null;
  } else if (args.folder !== undefined) {
    const raw = optionalString(args.folder, 'folder');
    if (!raw?.trim()) throw new McpToolError('folder must be a non-empty string or null.');
    folderFilter = findOrgItem(index, 'folder', raw);
    if (!folderFilter) missingFilter = true;
  }
  let tagFilter: NamedItem | undefined;
  if (args.tag !== undefined) {
    const raw = optionalString(args.tag, 'tag');
    if (!raw?.trim()) throw new McpToolError('tag must be a non-empty string.');
    tagFilter = findOrgItem(index, 'tag', raw);
    if (!tagFilter) missingFilter = true;
  }
  const candidates = resolveExerciseIds(context, args.exerciseIds, false);
  const exercises = missingFilter
    ? []
    : candidates.filter((study) => {
        if (query && !study.title.toLowerCase().includes(query)) return false;
        if (folderFilter !== undefined) {
          const current = index.locations.get(study.id) ?? null;
          if (folderFilter === null ? current !== null : current?.id !== folderFilter.id) return false;
        }
        if (tagFilter && !index.tagsOf(study.id).some((item) => item.id === tagFilter.id)) return false;
        return true;
      });
  return {
    instrument: context.mode.instrument.id,
    folders: index.folders,
    tags: index.tags,
    exercises: formatExercises(exercises, index),
  };
}

function ensureNamedItem(
  state: PracticeData,
  kind: OrgKind,
  raw: string,
  preferredId: string,
  now: number,
): { data: PracticeData; item: NamedItem } {
  const index = indexOrganization(state.exerciseOrganization);
  const existing = findOrgItem(index, kind, raw);
  if (existing) return { data: state, item: existing };
  const name = assertValidName(raw, kind);
  const tombstoned = state.exerciseOrganization.some((row) => row.id === preferredId && row.value === null);
  const id = tombstoned ? newId(kind) : preferredId;
  const data = organizeExercises(state, { action: 'name', id, name }, now);
  const created = indexOrganization(data.exerciseOrganization).canonical.get(id);
  if (!created) throw new McpToolError(`Could not create ${kind} "${name}".`);
  return { data, item: created };
}

function validateFolderInput(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  const raw = optionalString(value, 'folder');
  if (!raw?.trim()) throw new McpToolError('folder must be a non-empty string or null.');
  return raw;
}

async function applyOrganization(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['exerciseIds', 'folder', 'addTags', 'removeTags']);
  const targets = resolveExerciseIds(context, args.exerciseIds, true);
  const folder = validateFolderInput(args.folder);
  const addTags = stringList(args.addTags, 'addTags', MAX_TAG_CHANGES);
  const removeTags = stringList(args.removeTags, 'removeTags', MAX_TAG_CHANGES);
  if (folder === undefined && addTags.length === 0 && removeTags.length === 0) {
    throw new McpToolError('Supply at least one of folder, addTags or removeTags.');
  }

  // Validate syntax and detect conflicts before mutating anything.
  const initialIndex = indexOrganization(context.data.exerciseOrganization);
  if (typeof folder === 'string') findOrgItem(initialIndex, 'folder', folder);
  const resolvedAddKeys = new Set<string>();
  const addSpecs = await Promise.all(addTags.map(async (raw) => {
    const existing = findOrgItem(initialIndex, 'tag', raw);
    const key = existing ? nameKey(existing.name) : nameKey(assertValidName(raw, 'tag'));
    resolvedAddKeys.add(key);
    return { raw, preferredId: existing?.id ?? await deterministicOrgId('tag', raw) };
  }));
  for (const raw of removeTags) {
    const existing = findOrgItem(initialIndex, 'tag', raw);
    const key = existing ? nameKey(existing.name) : nameKey(assertValidName(raw, 'tag'));
    if (resolvedAddKeys.has(key)) {
      throw new McpToolError('Cannot add and remove the same tag in one call.', { tag: raw });
    }
  }
  const preferredFolderId = typeof folder === 'string'
    ? (findOrgItem(initialIndex, 'folder', folder)?.id ?? await deterministicOrgId('folder', folder))
    : undefined;

  const targetIds = targets.map((study) => study.id);
  const committed = await context.persistPracticeChange((latest) => {
    // Re-validate visibility and IDs against the latest committed snapshot.
    resolveExerciseIds({ ...context, data: latest }, targetIds, true);
    const now = Date.now();
    let next = latest;
    let folderId: string | null | undefined = folder === null ? null : undefined;
    if (typeof folder === 'string' && preferredFolderId) {
      const ensured = ensureNamedItem(next, 'folder', folder, preferredFolderId, now);
      next = ensured.data;
      folderId = ensured.item.id;
    }
    const addIds: string[] = [];
    for (const spec of addSpecs) {
      const ensured = ensureNamedItem(next, 'tag', spec.raw, spec.preferredId, now);
      next = ensured.data;
      addIds.push(ensured.item.id);
    }
    const currentIndex = indexOrganization(next.exerciseOrganization);
    const removeIds = removeTags
      .map((raw) => findOrgItem(currentIndex, 'tag', raw)?.id)
      .filter((id): id is string => id !== undefined);
    for (const id of targetIds) {
      next = organizeExercises(
        next,
        { action: 'assign', id, ...(folderId !== undefined ? { folderId } : {}), add: addIds, remove: removeIds },
        now,
      );
    }
    return next;
  });

  const finalIndex = indexOrganization(committed.exerciseOrganization);
  const finalStudies = resolveExerciseIds({ ...context, data: committed }, targetIds, true);
  return {
    instrument: context.mode.instrument.id,
    updatedCount: finalStudies.length,
    folders: finalIndex.folders,
    tags: finalIndex.tags,
    exercises: formatExercises(finalStudies, finalIndex),
  };
}

async function editOrganization(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['kind', 'action', 'id', 'name', 'mergeInto']);
  const kind = args.kind;
  const action = args.action;
  if (kind !== 'folder' && kind !== 'tag') throw new McpToolError('kind must be "folder" or "tag".');
  if (action !== 'rename' && action !== 'delete' && action !== 'merge') {
    throw new McpToolError('action must be "rename", "delete" or "merge".');
  }
  const rawId = optionalString(args.id, 'id')?.trim();
  if (!rawId) throw new McpToolError('id is required.');
  if (action === 'merge' && kind !== 'tag') throw new McpToolError('Only tags can be merged.');
  if (action === 'rename' && args.mergeInto !== undefined) throw new McpToolError('mergeInto is only valid for merge.');
  if (action !== 'rename' && args.name !== undefined) throw new McpToolError('name is only valid for rename.');
  if (action === 'delete' && args.mergeInto !== undefined) throw new McpToolError('Use action "merge" to merge tags.');

  const initialIndex = indexOrganization(context.data.exerciseOrganization);
  const initialTarget = findOrgItem(initialIndex, kind, rawId);
  if (!initialTarget) throw new McpToolError(`No ${kind} matched "${rawId}".`);

  let nextName: string | undefined;
  if (action === 'rename') {
    const rawName = optionalString(args.name, 'name');
    if (!rawName?.trim()) throw new McpToolError('name is required for rename.');
    nextName = assertValidName(rawName, kind);
    const conflict = initialIndex[kind === 'folder' ? 'folders' : 'tags'].find(
      (item) => item.id !== initialTarget.id && nameKey(item.name) === nameKey(nextName!),
    );
    if (conflict) throw new McpToolError(`A ${kind} named "${conflict.name}" already exists.`);
  }
  let initialMergeTarget: NamedItem | undefined;
  if (action === 'merge') {
    const rawDest = optionalString(args.mergeInto, 'mergeInto')?.trim();
    if (!rawDest) throw new McpToolError('mergeInto is required for merge.');
    initialMergeTarget = findOrgItem(initialIndex, 'tag', rawDest);
    if (!initialMergeTarget) throw new McpToolError(`No tag matched "${rawDest}".`);
    if (initialMergeTarget.id === initialTarget.id) {
      throw new McpToolError('Cannot merge a tag into itself.');
    }
  }

  const committed = await context.persistPracticeChange((latest) => {
    const idx = indexOrganization(latest.exerciseOrganization);
    const target = idx.canonical.get(initialTarget.id);
    if (!target) throw new McpToolError(`The ${kind} no longer exists.`);
    const now = Date.now();
    if (action === 'rename') {
      const conflict = idx[kind === 'folder' ? 'folders' : 'tags'].find(
        (item) => item.id !== target.id && nameKey(item.name) === nameKey(nextName!),
      );
      if (conflict) throw new McpToolError(`A ${kind} named "${conflict.name}" already exists.`);
      return organizeExercises(latest, { action: 'name', id: target.id, name: nextName! }, now);
    }
    if (action === 'merge') {
      const dest = idx.canonical.get(initialMergeTarget!.id);
      if (!dest || dest.id === target.id) throw new McpToolError('The merge target tag is no longer valid.');
      return organizeExercises(latest, { action: 'delete', id: target.id, mergeInto: dest.id }, now);
    }
    return organizeExercises(latest, { action: 'delete', id: target.id }, now);
  });

  const finalIndex = indexOrganization(committed.exerciseOrganization);
  return {
    instrument: context.mode.instrument.id,
    kind,
    action,
    id: initialTarget.id,
    ...(action === 'rename' ? { name: nextName } : {}),
    ...(initialMergeTarget ? { mergedInto: initialMergeTarget.id } : {}),
    folders: finalIndex.folders,
    tags: finalIndex.tags,
  };
}

function resolveAllInstrumentExercises(context: ToolContext, data: PracticeData, rawIds: unknown): Study[] {
  const all = getStudies(data.studies ?? [], context.mode, context.t ?? fallbackT);
  const ids = stringList(rawIds, 'exerciseIds', MAX_EXERCISE_IDS, true);
  const byId = new Map(all.map((study) => [study.id, study]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new McpToolError('Choose exercise IDs compatible with the active instrument.', {
      missingExerciseIds: missing,
    });
  }
  return ids.map((id) => byId.get(id)!);
}

async function setVisibility(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['exerciseIds', 'hidden']);
  if (typeof args.hidden !== 'boolean') throw new McpToolError('hidden must be a boolean.');
  const hidden = args.hidden;
  const targets = resolveAllInstrumentExercises(context, context.data, args.exerciseIds);
  const targetIds = targets.map((study) => study.id);
  const committed = await context.persistPracticeChange((latest) => {
    resolveAllInstrumentExercises(context, latest, targetIds);
    const now = Date.now();
    let next = latest;
    for (const id of targetIds) next = applyExerciseVisibility(next, id, hidden, now);
    return next;
  });
  const finalStudies = resolveAllInstrumentExercises(context, committed, targetIds);
  return {
    instrument: context.mode.instrument.id,
    hidden,
    updatedCount: finalStudies.length,
    exercises: finalStudies.map(({ id, title }) => ({ id, title, hidden })),
  };
}

function readNote(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['id']);
  const id = optionalString(args.id, 'id')?.trim();
  if (!id) throw new McpToolError('id is required.');
  const [study] = resolveExerciseIds(context, [id], true);
  const entry = (context.data.exerciseNotes ?? []).find((note) => note.id === study!.id);
  return {
    id: study!.id,
    title: study!.title,
    note: entry?.value ?? null,
    updatedAt: entry?.value !== null ? (entry?.updatedAtIso ?? null) : null,
  };
}

async function writeNote(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['id', 'note']);
  const id = optionalString(args.id, 'id')?.trim();
  if (!id) throw new McpToolError('id is required.');
  const [study] = resolveExerciseIds(context, [id], true);
  if (args.note !== null && typeof args.note !== 'string') {
    throw new McpToolError('note must be a string or null.');
  }
  if (typeof args.note === 'string') {
    if (/\p{Surrogate}/u.test(args.note)) {
      throw new McpToolError('note must not contain unpaired UTF-16 surrogates.');
    }
    if (args.note.length > MAX_EXERCISE_NOTE_LENGTH) {
      throw new McpToolError(`note exceeds maximum length of ${MAX_EXERCISE_NOTE_LENGTH} characters.`);
    }
  }
  const value = args.note === '' ? null : args.note;
  const committed = await context.persistPracticeChange((latest) => {
    resolveExerciseIds({ ...context, data: latest }, [study!.id], true);
    return applyExerciseNote(latest, study!.id, value, Date.now());
  });
  const entry = (committed.exerciseNotes ?? []).find((note) => note.id === study!.id);
  return {
    id: study!.id,
    title: study!.title,
    note: entry?.value ?? null,
    updatedAt: entry?.value !== null ? (entry?.updatedAtIso ?? null) : null,
  };
}

export async function organizationTool(tool: string, args: Args, context: ToolContext) {
  switch (tool) {
    case 'list_exercise_organization': return listOrganization(context, args);
    case 'organize_exercises': return applyOrganization(context, args);
    case 'edit_exercise_organization': return editOrganization(context, args);
    case 'set_exercise_visibility': return setVisibility(context, args);
    case 'get_exercise_note': return readNote(context, args);
    case 'set_exercise_note': return writeNote(context, args);
    default: throw new McpToolError('Unknown organization tool.');
  }
}

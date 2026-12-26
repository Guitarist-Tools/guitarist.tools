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
import { newId, type Study } from '../domain/studies';
import type { PracticeData } from '../domain/types';
import { assertArgumentKeys, McpToolError, optionalString } from './arguments';
import { visibleStudies } from './compositions';
import type { ToolContext } from './tools';

type Args = Record<string, unknown>;
type OrgKind = 'folder' | 'tag';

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

function findByKind(index: OrganizationIndex, kind: OrgKind, raw: string): NamedItem | undefined {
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
    folderFilter = findByKind(index, 'folder', raw);
    if (!folderFilter) missingFilter = true;
  }
  let tagFilter: NamedItem | undefined;
  if (args.tag !== undefined) {
    const raw = optionalString(args.tag, 'tag');
    if (!raw?.trim()) throw new McpToolError('tag must be a non-empty string.');
    tagFilter = findByKind(index, 'tag', raw);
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
  const existing = findByKind(index, kind, raw);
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
  if (typeof folder === 'string') findByKind(initialIndex, 'folder', folder);
  const resolvedAddKeys = new Set<string>();
  const addSpecs = await Promise.all(addTags.map(async (raw) => {
    const existing = findByKind(initialIndex, 'tag', raw);
    const key = existing ? nameKey(existing.name) : nameKey(assertValidName(raw, 'tag'));
    resolvedAddKeys.add(key);
    return { raw, preferredId: existing?.id ?? await deterministicOrgId('tag', raw) };
  }));
  for (const raw of removeTags) {
    const existing = findByKind(initialIndex, 'tag', raw);
    const key = existing ? nameKey(existing.name) : nameKey(assertValidName(raw, 'tag'));
    if (resolvedAddKeys.has(key)) {
      throw new McpToolError('Cannot add and remove the same tag in one call.', { tag: raw });
    }
  }
  const preferredFolderId = typeof folder === 'string'
    ? (findByKind(initialIndex, 'folder', folder)?.id ?? await deterministicOrgId('folder', folder))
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
      .map((raw) => findByKind(currentIndex, 'tag', raw)?.id)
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

export async function organizationTool(tool: string, args: Args, context: ToolContext) {
  return tool === 'list_exercise_organization'
    ? listOrganization(context, args)
    : applyOrganization(context, args);
}

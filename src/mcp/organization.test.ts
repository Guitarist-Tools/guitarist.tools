import { describe, expect, it, vi } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import type { Study } from '../domain/studies';
import { DEFAULT_GUITAR_TUNING_CONFIG as tuning } from '../domain/tuning';
import type { PracticeData } from '../domain/types';
import { en } from '../i18n/locales/en';
import { createInitialPracticeData } from '../state/storage';
import { handleTool, type ToolContext } from './tools';

vi.mock('../state/tabLibraryDb', () => ({
  loadTabLibrary: async () => ({ version: 1, tabs: [], folders: [] }),
}));

const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' }, tuning);
const t: NonNullable<ToolContext['t']> = (key) => en[key];

function harness(initial: Partial<PracticeData> = {}) {
  let data: PracticeData = { ...createInitialPracticeData(), workspaceMode: mode.state, guitarTuning: tuning, ...initial };
  const run = async <T = Record<string, unknown>>(tool: string, args: Record<string, unknown> = {}) => {
    const response = await handleTool({ tool, id: 'call', arguments: args }, {
      data, mode, t, editingBlock: () => undefined, openRoutine: async () => false,
      persistPracticeChange: async (apply) => data = apply(data),
    });
    if ('error' in response) throw new Error(response.error);
    return response.data as T;
  };
  return { run, read: () => data };
}

interface OrgSnapshot {
  instrument: string;
  updatedCount?: number;
  folders: { id: string; name: string }[];
  tags: { id: string; name: string }[];
  exercises: { id: string; title: string; folder: { id: string; name: string } | null; tags: { id: string; name: string }[] }[];
}

describe('MCP exercise organization', () => {
  it('creates folders and tags by name, assigns across multiple exercises, deduplicates case-insensitively and survives backup', async () => {
    const { run, read } = harness();
    const a = await run<Study>('create_exercise', { requestId: 'a', definition: { title: 'Spread triads 1' } });
    const b = await run<Study>('create_exercise', { requestId: 'b', definition: { title: 'Spread triads 2' } });

    const initial = await run<OrgSnapshot>('list_exercise_organization', { exerciseIds: [a.id, b.id] });
    expect(initial.folders).toEqual([]);
    expect(initial.tags).toEqual([]);
    expect(initial.exercises.every((item) => item.folder === null && item.tags.length === 0)).toBe(true);

    const assigned = await run<OrgSnapshot>('organize_exercises', {
      exerciseIds: [a.id, b.id],
      folder: 'Harmony',
      addTags: ['triads', 'Voice Leading'],
    });
    expect(assigned.updatedCount).toBe(2);
    expect(assigned.folders).toHaveLength(1);
    expect(assigned.tags.map((tag) => tag.name)).toEqual(['triads', 'Voice Leading']);
    expect(assigned.exercises[0]?.folder?.name).toBe('Harmony');
    expect(assigned.exercises[1]?.tags.map((tag) => tag.name)).toEqual(['triads', 'Voice Leading']);

    // Case-insensitive retry converges on existing folder & tag IDs without creating duplicates.
    const repeat = await run<OrgSnapshot>('organize_exercises', {
      exerciseIds: [a.id],
      folder: 'harmony',
      addTags: ['TRIADS'],
    });
    expect(repeat.folders).toEqual(assigned.folders);
    expect(repeat.tags).toEqual(assigned.tags);

    const byTag = await run<OrgSnapshot>('list_exercise_organization', { tag: 'triads' });
    expect(byTag.exercises.map((item) => item.id).sort()).toEqual([a.id, b.id].sort());
    const byFolder = await run<OrgSnapshot>('list_exercise_organization', { folder: assigned.folders[0]!.id });
    expect(byFolder.exercises.map((item) => item.id).sort()).toEqual([a.id, b.id].sort());

    const restored = parseBackup(serializeBackup(read()), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.exerciseOrganization).toEqual(read().exerciseOrganization);
  });

  it('unfiles exercises, removes tags idempotently and filters unfiled entries', async () => {
    const { run } = harness();
    const a = await run<Study>('create_exercise', { requestId: 'a', definition: { title: 'Drill A' } });
    const b = await run<Study>('create_exercise', { requestId: 'b', definition: { title: 'Drill B' } });

    await run('organize_exercises', { exerciseIds: [a.id, b.id], folder: 'Daily', addTags: ['triads', 'warm-up'] });
    const updated = await run<OrgSnapshot>('organize_exercises', {
      exerciseIds: [a.id],
      folder: null,
      removeTags: ['triads', 'nonexistent-tag'],
    });
    expect(updated.exercises[0]).toMatchObject({ id: a.id, folder: null, tags: [{ name: 'warm-up' }] });

    const unfiled = await run<OrgSnapshot>('list_exercise_organization', { folder: null, exerciseIds: [a.id, b.id] });
    expect(unfiled.exercises.map((item) => item.id)).toEqual([a.id]);
    const missing = await run<OrgSnapshot>('list_exercise_organization', { tag: 'does-not-exist' });
    expect(missing.exercises).toEqual([]);
  });

  it('can re-create a tag name after its deterministic ID was deleted', async () => {
    const { run, read } = harness();
    const a = await run<Study>('create_exercise', { requestId: 'a', definition: { title: 'Drill' } });
    const first = await run<OrgSnapshot>('organize_exercises', { exerciseIds: [a.id], addTags: ['triads'] });
    const tagId = first.tags[0]!.id;
    const tombstoned = read().exerciseOrganization.map((row) =>
      row.id === tagId ? { ...row, value: null, updatedAtIso: new Date(Date.now() + 10_000).toISOString() } : row,
    );
    const second = harness({ studies: read().studies, exerciseOrganization: tombstoned });
    const recreated = await second.run<OrgSnapshot>('organize_exercises', { exerciseIds: [a.id], addTags: ['triads'] });
    expect(recreated.tags).toHaveLength(1);
    expect(recreated.tags[0]!.id).not.toBe(tagId);
    expect(recreated.exercises[0]?.tags[0]?.name).toBe('triads');
  });

  it('rejects hidden IDs, unknown tag/folder IDs, conflicting edits and empty operations', async () => {
    const hidden = 'study-guitar-comping';
    const { run } = harness({ exerciseVisibility: [{ id: hidden, updatedAtIso: new Date().toISOString(), hidden: true }] });
    const a = await run<Study>('create_exercise', { requestId: 'a', definition: { title: 'Visible' } });

    await expect(run('organize_exercises', { exerciseIds: [a.id] })).rejects.toThrow(/at least one/);
    await expect(run('organize_exercises', { exerciseIds: [], addTags: ['triads'] })).rejects.toThrow(/1–100/);
    await expect(run('organize_exercises', { exerciseIds: [hidden], addTags: ['triads'] })).rejects.toThrow(/visible/);
    await expect(run('organize_exercises', { exerciseIds: [a.id], folder: 'folder-missing' })).rejects.toThrow(/existing folder/);
    await expect(run('organize_exercises', { exerciseIds: [a.id], addTags: ['tag-missing'] })).rejects.toThrow(/existing tag/);
    await expect(run('organize_exercises', { exerciseIds: [a.id], removeTags: ['tag-missing'] })).rejects.toThrow(/existing tag/);
    await expect(run('organize_exercises', {
      exerciseIds: [a.id], addTags: ['Triads'], removeTags: ['triads'],
    })).rejects.toThrow(/same tag/);
    await expect(run('list_exercise_organization', { tag: 'tag-missing' })).rejects.toThrow(/existing tag/);
  });
});

import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, mergePracticeExercises, mergePracticeStudies, normalizePracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { createStudyBlock } from './linkedWorkouts';
import {
  indexOrganization, mergeOrganization, migrateExerciseCategories, normalizeOrganization, organizeExercises, tagChanges,
  type OrganizationChange,
} from './exerciseOrganization';
import { deleteStudy, newStudy, reviseStudy } from './studies';
import type { PracticeData } from './types';

const initial = createInitialPracticeData();
const now = Date.parse('2026-02-01T00:00:00Z');
const apply = (base: PracticeData, ...changes: OrganizationChange[]) =>
  changes.reduce((data, change) => organizeExercises(data, change, now), base);
const names = apply(initial,
  { action: 'name', id: 'folder-a', name: 'Technique' },
  { action: 'name', id: 'tag-a', name: 'Full Neck' },
  { action: 'name', id: 'tag-b', name: 'Seven' });
const index = (data: PracticeData) => indexOrganization(data.exerciseOrganization);

describe('exercise folders and tags', () => {
  it('uses only the current category per exercise and never rewrites old studies, revisions or workout links', () => {
    const study = { ...newStudy('guitar'), title: 'Picking', category: 'Old' };
    const old = reviseStudy(study);
    const active = reviseStudy({ ...study, category: '  Full  Neck  ' }, [old]);
    const second = reviseStudy({ ...newStudy('bass'), title: 'Position', category: 'full neck' });
    const removed = reviseStudy({ ...newStudy('bass'), title: 'Scale', category: 'Deleted' });
    const history = [active, old, second, removed, deleteStudy(removed.id, [removed])];
    const legacy = { ...initial, exerciseOrganization: undefined, studies: history,
      customWorkouts: [{ ...initial.customWorkouts[0]!, blocks: [createStudyBlock(study)] }] };
    const imported = normalizePracticeData(legacy);
    expect(index(imported).tags).toHaveLength(1);
    expect(index(imported).tagsOf(old.id)).toEqual(index(imported).tagsOf(second.id));
    expect(index(imported).tagsOf(removed.id)).toEqual([]);
    expect(imported.studies).toHaveLength(history.length);
    for (const row of history) expect(imported.studies).toContainEqual(row);
    const tag = index(imported).tags[0]!.id;
    const changed = apply(imported,
      { action: 'name', id: tag, name: 'Fretboard' },
      { action: 'assign', id: old.id, remove: [tag] });
    expect(migrateExerciseCategories(changed)).toBe(changed);
    expect(changed.studies).toBe(imported.studies);
    expect(changed.customWorkouts).toBe(imported.customWorkouts);
    expect(changed.practiceActivities).toBe(imported.practiceActivities);
    const restored = parseBackup(serializeBackup(changed), names);
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.version).toBe(2);
    expect(index(restored.data).tagsOf(old.id)).toEqual([]);
    expect(index(restored.data).tagsOf(second.id)).toEqual([{ id: tag, name: 'Fretboard' }]);
    expect(index(restored.data).folders).toEqual([]);
    expect(restored.data.studies).toEqual(imported.studies);
    expect(restored.data.customWorkouts).toEqual(changed.customWorkouts);
    const deleted = apply(changed, { action: 'delete', id: tag });
    expect(index(normalizePracticeData(deleted)).tags).toEqual([]);
  });

  it('normalizes names, rejects duplicates and combines memberships across hidden and inactive instruments', () => {
    expect(apply(names, { action: 'name', id: 'tag-c', name: ' FULL   neck ' })).toBe(names);
    expect(apply(names, { action: 'name', id: 'tag-b', name: 'full neck' })).toBe(names);
    const data = apply(names,
      { action: 'assign', id: 'classic-heatmap', folderId: 'folder-a', add: ['tag-a', 'tag-b'] },
      { action: 'assign', id: 'heatmap-bass', add: ['tag-a'] },
      { action: 'name', id: 'folder-a', name: '  Warm   ups ' });
    expect(index(data).locations.get('classic-heatmap')?.name).toBe('Warm ups');
    expect(index(data).locations.has('heatmap-bass')).toBe(false);
    const merged = apply(data, { action: 'delete', id: 'tag-a', mergeInto: 'tag-b' },
      { action: 'delete', id: 'folder-a' });
    const stale = mergePracticeExercises(merged, [], [], data.exerciseOrganization);
    expect(stale).toBe(merged);
    expect(index(merged).locations.size).toBe(0);
    for (const id of ['classic-heatmap', 'heatmap-bass']) {
      expect(index(merged).tagsOf(id)).toEqual([{ id: 'tag-b', name: 'Seven' }]);
    }
  });

  it('converges when peers move, tag, and rename the same exercise concurrently', () => {
    const id = 'study-guitar-comping';
    const local = apply(names, { action: 'assign', id, add: ['tag-a'], folderId: 'folder-a' });
    const remote = apply(names, { action: 'assign', id, add: ['tag-b'] },
      { action: 'name', id: 'tag-a', name: 'Renamed' });
    const forward = mergeOrganization(local.exerciseOrganization, remote.exerciseOrganization);
    expect(forward).toEqual(mergeOrganization(remote.exerciseOrganization, local.exerciseOrganization));
    expect(indexOrganization(forward).keywords(id)).toBe('Technique Renamed Seven');
    const removed = apply(local, { action: 'assign', id, remove: ['tag-a'], folderId: null });
    const tied = local.exerciseOrganization.map(row => ({ ...row, updatedAtIso: new Date(now + 1).toISOString() }));
    expect(indexOrganization(mergeOrganization(tied, removed.exerciseOrganization)).keywords(id)).toBe('');
    expect(indexOrganization(mergeOrganization(removed.exerciseOrganization, tied)).keywords(id)).toBe('');
  });

  it('coalesces case variants from offline peers and honors deletion after renaming either copy', () => {
    const peer = apply(initial, { action: 'name', id: 'tag-c', name: ' FULL Neck ' },
      { action: 'assign', id: 'custom-solo', add: ['tag-c'] });
    const merged = mergePracticeExercises(names, [], [], peer.exerciseOrganization);
    expect(index(merged).tags).toHaveLength(2);
    expect(index(merged).tagsOf('custom-solo')).toEqual([{ id: 'tag-a', name: 'Full Neck' }]);
    const updated = apply(merged, { action: 'name', id: 'tag-c', name: 'Scales' });
    expect(index(updated).keywords('custom-solo')).toBe('Scales');
    const deleted = apply(updated, { action: 'delete', id: 'tag-a' });
    expect(index(deleted).tagsOf('custom-solo')).toEqual([]);
  });

  it('keeps a live tag selection editable when sync replaces the displayed ID', () => {
    const id = 'custom-solo';
    const device = apply(initial, { action: 'name', id: 'tag-c', name: 'full neck' },
      { action: 'assign', id, add: ['tag-c'] });
    const opened = index(device).tagsOf(id).map(tag => tag.id);
    const peer = apply(names, { action: 'assign', id, add: ['tag-a'] });
    const merged = mergePracticeExercises(device, [], [], peer.exerciseOrganization);
    const { canonicalTags } = index(merged);
    expect(canonicalTags(opened)).toEqual(['tag-a']);
    expect(canonicalTags([...opened, 'tag-a', 'tag-missing'])).toEqual(['tag-a']);
    const unchanged = tagChanges(id, canonicalTags(opened), ['tag-a']);
    expect(apply(merged, unchanged)).toBe(merged);
    const removed = apply(merged, tagChanges(id, canonicalTags(opened), []));
    expect(index(removed).tagsOf(id)).toEqual([]);
    expect(mergePracticeExercises(removed, [], [], peer.exerciseOrganization)).toBe(removed);
  });

  it('accepts legacy MCP categories on new revisions without leaking malformed records', () => {
    const value = { ...newStudy('guitar'), title: 'MCP', category: 'Syncopation' };
    const saved = mergePracticeStudies(initial, [reviseStudy(value)]);
    expect(index(saved).keywords(value.id)).toBe('Syncopation');
    const updatedAtIso = new Date(now).toISOString();
    expect(normalizeOrganization([
      null, {}, { id: 'tag-a', value: ' ', updatedAtIso },
      { id: 'location:custom-a', value: 'tag-a', updatedAtIso },
      { id: 'member:gallop-sync:tag-a', value: true, updatedAtIso },
      { id: 'folder-a', value: 'X', updatedAtIso: 'bad' },
    ])).toEqual([]);
  });
});

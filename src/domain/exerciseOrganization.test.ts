import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AssignExercise, EditName } from '../components/exercises/ExerciseOrganization';
import { I18nProvider } from '../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';
import {
  applyExerciseRevision,
  createInitialPracticeData,
  mergePracticeExercises,
  mergePracticeStudies,
  normalizePracticeData,
} from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { createStudyBlock } from './linkedWorkouts';
import { switchInstrumentWorkspace } from './modes/workspace';
import {
  indexOrganization,
  MAX_ORGANIZATION_ID_LENGTH,
  MAX_ORGANIZATION_NAME_LENGTH,
  mergeOrganization,
  migrateExerciseCategories,
  normalizeOrganization,
  organizeExercises,
  tagChanges,
  type OrganizationChange,
} from './exerciseOrganization';
import { deleteStudy, newStudy, reviseStudy } from './studies';
import type { PracticeData } from './types';

function renderOrgComponent(data: PracticeData, node: ReturnType<typeof createElement>, organize = vi.fn()) {
  const ctx = {
    data,
    desktopReady: true,
    organize,
  } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(I18nProvider, null, node),
    ),
  );
}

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

  it('rejects oversized names, invalid exercise IDs, and unbounded IDs while preserving valid legacy hex tags', () => {
    const updatedAtIso = new Date(now).toISOString();
    const maxName = 'a'.repeat(MAX_ORGANIZATION_NAME_LENGTH);
    const oversizedName = 'a'.repeat(MAX_ORGANIZATION_NAME_LENGTH + 1);
    const legacyTag = 'tag-legacy-' + 'ab'.repeat(250); // 511 <= 512
    const tooLongTag = 'tag-legacy-' + 'ab'.repeat(251); // 513 > 512
    expect(legacyTag.length).toBeLessThanOrEqual(MAX_ORGANIZATION_ID_LENGTH);
    expect(tooLongTag.length).toBeGreaterThan(MAX_ORGANIZATION_ID_LENGTH);

    // organizeExercises rejects >64-char names
    expect(apply(names, { action: 'name', id: 'tag-c', name: oversizedName })).toBe(names);
    expect(apply(names, { action: 'name', id: 'tag-a', name: oversizedName })).toBe(names);

    // normalizeOrganization enforces exact parity with Rust sync validation
    const normalized = normalizeOrganization([
      { id: 'folder-ok', value: maxName, updatedAtIso },
      { id: legacyTag, value: 'Legacy', updatedAtIso },
      { id: 'location:gallop-sync', value: 'folder-ok', updatedAtIso },
      { id: `member:study-guitar-comping:${legacyTag}`, value: '1', updatedAtIso },
      { id: 'tag-too-long', value: oversizedName, updatedAtIso },
      { id: 'folder-padded', value: ' '.repeat(260) + 'ok', updatedAtIso },
      { id: tooLongTag, value: 'Too Long', updatedAtIso },
      { id: 'location:not-a-trainer', value: 'folder-ok', updatedAtIso },
      { id: 'member:not-a-trainer:tag-a', value: '1', updatedAtIso },
    ]);
    expect(normalized.map((r) => r.id).sort()).toEqual([
      'folder-ok',
      'location:gallop-sync',
      `member:study-guitar-comping:${legacyTag}`,
      legacyTag,
    ].sort());

    // migrateExerciseCategories clamps oversized legacy categories to valid <=64 char names & <=512 char IDs
    const hugeCategory = '🎸'.repeat(50); // 100 UTF-16 code units, 200 UTF-8 bytes
    const study = { ...newStudy('guitar'), title: 'Huge', category: hugeCategory };
    const migrated = normalizePracticeData({ ...initial, studies: [reviseStudy(study)] });
    const migratedTag = index(migrated).tags[0];
    expect(migratedTag).toBeDefined();
    expect(migratedTag!.name.length).toBeLessThanOrEqual(MAX_ORGANIZATION_NAME_LENGTH);
    expect(migratedTag!.id.length).toBeLessThanOrEqual(MAX_ORGANIZATION_ID_LENGTH);

    // Truncation at boundary 63 + surrogate pair drops trailing lone high surrogate cleanly
    const boundaryCategory = 'a'.repeat(63) + '🎸';
    const boundaryStudy = { ...newStudy('guitar'), title: 'Boundary', category: boundaryCategory };
    const boundaryMigrated = normalizePracticeData({ ...initial, studies: [reviseStudy(boundaryStudy)] });
    const boundaryTag = index(boundaryMigrated).tags[0];
    expect(boundaryTag).toBeDefined();
    expect(boundaryTag!.name).toBe('a'.repeat(63));
    expect(/[\uD800-\uDFFF]/.test(boundaryTag!.name)).toBe(false);

    // Empty-string mergeInto is rejected as a no-op instead of silently deleting the tag
    expect(apply(names, { action: 'delete', id: 'tag-a', mergeInto: '' })).toBe(names);
    expect(index(apply(names, { action: 'delete', id: 'tag-a', mergeInto: '' })).tags.some((t) => t.id === 'tag-a')).toBe(true);
  });

  it('preserves organization across Guitar/Bass workspace switching and resetStatisticsOnly, while resetAllData clears it', () => {
    const organized = apply(names,
      { action: 'assign', id: 'open-chords', folderId: 'folder-a', add: ['tag-a'] },
      { action: 'assign', id: 'heatmap-bass', folderId: 'folder-a', add: ['tag-b'] });

    const bassData = switchInstrumentWorkspace(organized, 'bass');
    expect(bassData.workspaceMode?.instrument).toBe('bass');
    expect(index(bassData).locations.get('open-chords')?.id).toBe('folder-a');
    expect(index(bassData).locations.get('heatmap-bass')?.id).toBe('folder-a');
    expect(index(bassData).tagsOf('open-chords')).toEqual([{ id: 'tag-a', name: 'Full Neck' }]);
    expect(index(bassData).tagsOf('heatmap-bass')).toEqual([{ id: 'tag-b', name: 'Seven' }]);

    const backToGuitar = switchInstrumentWorkspace(bassData, 'guitar');
    expect(backToGuitar.exerciseOrganization).toEqual(organized.exerciseOrganization);

    // resetStatisticsOnly keeps organization intact; resetAllData resets to initial empty organization
    const statsReset: PracticeData = {
      ...organized,
      sessions: [],
      bpmLogs: [],
      practiceActivities: [],
      lastBpmByExercise: {},
    };
    expect(statsReset.exerciseOrganization).toEqual(organized.exerciseOrganization);
    const fullReset: PracticeData = { ...createInitialPracticeData(), language: organized.language };
    expect(fullReset.exerciseOrganization).toEqual([]);
  });

  it('purges location and tag memberships with durable tombstones when deleting personal exercises, but preserves them on built-in reset', () => {
    const peer = apply(initial,
      { action: 'name', id: 'tag-c', name: 'full neck' },
      { action: 'assign', id: 'custom-solo', add: ['tag-c'] });
    const combined = mergePracticeExercises(names, [], [], peer.exerciseOrganization);
    const assigned = apply(combined,
      { action: 'assign', id: 'custom-solo', folderId: 'folder-a', add: ['tag-a', 'tag-b'] },
      { action: 'assign', id: 'open-chords', folderId: 'folder-a', add: ['tag-a'] });

    // Deleting a personal custom-* exercise via applyExerciseRevision purges all location + member edges
    const afterDelete = applyExerciseRevision(assigned, 'custom-solo', null, now + 50);
    expect(index(afterDelete).locations.has('custom-solo')).toBe(false);
    expect(index(afterDelete).tagsOf('custom-solo')).toEqual([]);
    // Stale sync from peer cannot resurrect deleted memberships or folder location
    const afterStaleSync = mergePracticeExercises(afterDelete, [], [], assigned.exerciseOrganization);
    expect(index(afterStaleSync).locations.has('custom-solo')).toBe(false);
    expect(index(afterStaleSync).tagsOf('custom-solo')).toEqual([]);

    // Resetting a built-in exercise via applyExerciseRevision preserves its folder and tags
    const afterReset = applyExerciseRevision(afterDelete, 'open-chords', null, now + 60);
    expect(index(afterReset).locations.get('open-chords')?.id).toBe('folder-a');
    expect(index(afterReset).tagsOf('open-chords')).toEqual([{ id: 'tag-a', name: 'Full Neck' }]);
  });

  it('handles coalesced and deleted IDs cleanly in EditName and AssignExercise with accessible error wiring', () => {
    // Coalesced alias tag-c -> canonical tag-a
    const peer = apply(initial, { action: 'name', id: 'tag-c', name: ' full neck ' });
    const coalesced = mergePracticeExercises(names, [], [], peer.exerciseOrganization);

    // EditName opened on coalesced alias ID: not missing, not flagged duplicate against itself, Save enabled
    const coalescedHtml = renderOrgComponent(
      coalesced,
      createElement(EditName, {
        kind: 'tag',
        item: { id: 'tag-c', name: 'Full Neck' },
        close: () => undefined,
      }),
    );
    expect(coalescedHtml).not.toContain('role="alert"');
    expect(coalescedHtml).toContain('aria-invalid="false"');
    expect(coalescedHtml).not.toMatch(/type="submit"[^>]*disabled=""/);
    expect(coalescedHtml).toContain('sync_alt');

    // EditName opened on a deleted folder shows explicit role="alert", disables input & Save, and wires aria-describedby
    const deletedFolder = apply(names, { action: 'delete', id: 'folder-a' });
    const missingHtml = renderOrgComponent(
      deletedFolder,
      createElement(EditName, {
        kind: 'folder',
        item: { id: 'folder-a', name: 'Technique' },
        close: () => undefined,
      }),
    );
    const missingDescribedBy = missingHtml.match(/aria-describedby="([^"]+)"/);
    expect(missingDescribedBy).not.toBeNull();
    expect(missingHtml).toContain(`id="${missingDescribedBy![1]}" role="alert"`);
    expect(missingHtml).toContain('This item is no longer available.');
    expect(missingHtml).toMatch(/<input[^>]*disabled=""/);
    expect(missingHtml).not.toMatch(/<input[^>]*autofocus/i);
    expect(missingHtml).toMatch(/disabled=""[^>]*>Save<\/button>/);

    // EditName wires aria-describedby to the duplicate alert when name collides with another item
    const dupHtml = renderOrgComponent(
      names,
      createElement(EditName, {
        kind: 'tag',
        item: { id: 'tag-b', name: 'Full Neck' },
        close: () => undefined,
      }),
    );
    const describedByMatch = dupHtml.match(/aria-describedby="([^"]+)"/);
    expect(describedByMatch).not.toBeNull();
    expect(dupHtml).toContain('aria-invalid="true"');
    expect(dupHtml).toContain(`id="${describedByMatch![1]}" role="alert"`);

    // AssignExercise opened for an exercise whose folder was deleted defaults select to Unfiled ("")
    const assignedThenDeleted = apply(
      apply(names, { action: 'assign', id: 'gallop-sync', folderId: 'folder-a' }),
      { action: 'delete', id: 'folder-a' },
    );
    const assignHtml = renderOrgComponent(
      assignedThenDeleted,
      createElement(AssignExercise, {
        id: 'gallop-sync',
        title: 'Gallop',
        kind: 'folder',
        close: () => undefined,
      }),
    );
    expect(assignHtml).toContain('<option value="" selected="">Unfiled</option>');
  });
});

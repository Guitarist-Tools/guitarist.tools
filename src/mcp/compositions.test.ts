import { describe, expect, it, vi } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import { getStudies, type Material, type Study } from '../domain/studies';
import { resolveStudy } from '../domain/studyTimeline';
import { resolveWorkoutStudy } from '../domain/studyWorkouts';
import { createEmptyBar } from '../domain/tabBuilder';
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
  const run = async <T = Study>(tool: string, args: Record<string, unknown> = {}) => {
    const response = await handleTool({ tool, id: 'call', arguments: args }, {
      data, mode, t, editingBlock: () => undefined, openRoutine: async () => false,
      persistPracticeChange: async (apply) => data = apply(data),
    });
    if ('error' in response) throw new Error(response.error);
    return response.data as T;
  };
  return { run, read: () => data };
}

describe('MCP study composition', () => {
  it('saves the start tempo, validates the ramp and can remove it without losing the tone', async () => {
    const { run } = harness();
    const ramp = { startBpm: 60, targetBpm: 300, stepBpm: 50, every: 1, unit: 'bars' };
    const definition = { title: 'Accelerate', metronome: { sound: 'clave-low', accentSound: 'clave-african', ramp } };
    const saved = await run('create_exercise', { requestId: 'increasing', definition });
    expect(saved).toMatchObject({ ...definition, bpm: 60 });
    await expect(run('validate_exercise', { definition: { ...definition, bpm: 85 } })).rejects.toThrow(/startBpm/);
    await expect(run('validate_exercise', {
      definition: { ...definition, metronome: { ramp: { ...ramp, accuracy: 90 } } },
    })).rejects.toThrow(/Unsupported arguments/);
    for (const invalid of [{ startBpm: 19 }, { targetBpm: 60 }, { targetBpm: 401 }, { every: 0 },
      { every: 33 }, { stepBpm: 0 }, { stepBpm: 1.5 }, { unit: 'seconds' }]) {
      await expect(run('validate_exercise', {
        definition: { ...definition, metronome: { ramp: { ...ramp, ...invalid } } },
      })).rejects.toThrow(/Invalid metronome/);
    }
    const cleared = await run('edit_exercise', {
      id: saved.id, expectedRevision: saved.revision, definition: { metronome: { ramp: null } },
    });
    expect(cleared.metronome?.sound).toBe('clave-low');
    expect(cleared.metronome?.accentSound).toBe('clave-african');
    expect(cleared.metronome?.ramp).toBeUndefined();
    const linked = await run('edit_exercise', {
      id: saved.id, expectedRevision: cleared.revision, definition: { metronome: { accentSound: null } },
    });
    expect(linked.metronome?.sound).toBe('clave-low');
    expect(linked.metronome?.accentSound).toBeUndefined();
  });

  it('excludes Classic presets and hidden studies from Advanced discovery and creation', async () => {
    const hidden = 'study-guitar-comping';
    const { run } = harness({ exerciseVisibility: [{ id: hidden, updatedAtIso: new Date().toISOString(), hidden: true }] });
    for (const tool of ['get_builder_catalog', 'get_routines', 'list_exercises']) {
      const result = JSON.stringify(await run(tool));
      expect(result).not.toMatch(/CAGED|Galloping|Legato Practice|Classic Daily|study-guitar-comping/);
    }
    for (const link of [{ exerciseId: 'galloping' }, { libraryExerciseId: hidden }]) {
      await expect(run('create_routine', {
        requestId: 'missing', name: 'Missing', blocks: [{ type: 'exercise', ...link, durationMin: 2 }],
      })).rejects.toThrow(/Block 1/);
    }
  });

  it('starts with a title alone, validates an inline rhythm and copies an independent material', async () => {
    const { run, read } = harness();
    const blank = await run<{ definition: Study }>('validate_exercise', { definition: { title: 'Blank' } });
    expect(blank.definition).toMatchObject({ title: 'Blank', click: false, countIn: 0, views: [], meters: [{ beats: 4, unit: 4 }], beat: [1, 4] });
    expect(read().studies ?? []).toHaveLength(0);
    const definition = {
      title: 'Seven', meters: [{ beats: 7, unit: 8, groups: [3,2,2] }],
      rhythm: { steps: [{ action: 'play', duration: [1,8] }] },
    };
    expect(await run('create_exercise', { requestId: 'seven', definition })).toMatchObject(definition);
    const rhythm = await run<Material>('create_material', {
      requestId: 'source', definition: { kind: 'rhythm', title: 'Pulse', ...definition.rhythm },
    });
    const copy = await run<Material>('duplicate_material', {
      id: rhythm.id, expectedRevision: rhythm.revision, requestId: 'other',
      definition: { title: 'Alternate', steps: [{ action: 'rest', duration: [1,4] }] },
    });
    expect(copy.id).not.toBe(rhythm.id);
    expect(await run('read_material', { id: rhythm.id })).toEqual(rhythm);
    expect(await run('read_material', { id: copy.id })).toMatchObject({ title: 'Alternate' });
  });

  it('pins a metronome alone, restores it from backup and detaches without leaving a click', async () => {
    const { run, read } = harness();
    const pulse = await run<Material>('create_material', {
      requestId: 'pattern', definition: { kind: 'metronome', title: 'Triplets', note: 'eighth-triplet', sound: 'synth' },
    });
    const saved = await run('create_exercise', {
      requestId: 'with-click', definition: { title: 'Time' }, materials: [{ id: pulse.id, revision: pulse.revision }],
    });
    expect(saved).toMatchObject({ metronome: pulse, click: true, views: [] });
    const restored = parseBackup(serializeBackup(read()), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    expect(JSON.stringify(restored.data.studies)).toContain('eighth-triplet');
    const empty = await run('edit_exercise', {
      id: saved.id, expectedRevision: saved.revision, definition: { metronome: null },
    });
    expect(empty.click).toBe(false);
    expect(empty.metronome).toBeUndefined();
  });

  it('updates automatic displays on attach and detach without restoring deliberately hidden views', async () => {
    const { run } = harness();
    const rhythm = { steps: [{ action: 'play', duration: [1, 4] }] };
    let current = await run('create_exercise', { requestId: 'modules', definition: { title: 'Modules', rhythm } });
    async function edit(definition: Record<string, unknown>) {
      current = await run('edit_exercise', { id: current.id, expectedRevision: current.revision, definition });
      return current.views;
    }
    expect(current.views).toEqual(['grid']);
    expect(await edit({ rhythm: null })).toEqual([]);
    expect(await edit({ scale: { settings: {} } })).toEqual(['fretboard']);
    expect(await edit({ rhythm, melody: { mode: 'degrees', values: [1] } })).toEqual(['fretboard', 'grid']);
    expect(await edit({ scale: null })).toEqual(['fretboard', 'grid']);
    expect(await edit({ melody: null })).toEqual(['grid']);
    expect(await edit({ views: [] })).toEqual([]);
    expect(await edit({ title: 'Renamed' })).toEqual([]);
    expect(await edit({ metronome: {} })).toEqual([]);
    expect(await edit({ rhythm: { steps: [{ action: 'rest', duration: [1, 8] }] } })).toEqual([]);
  });

  it('accepts a catalog icon, clears it on request and rejects arbitrary text', async () => {
    const { run, read } = harness();
    const definition = { title: 'Pulse', icon: 'earthquake' };
    const saved = await run('create_exercise', { requestId: 'pulse', definition });
    expect(saved.icon).toBe('earthquake');
    const restored = parseBackup(serializeBackup(read()), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.studies?.[0]?.value).toMatchObject({ id: saved.id, icon: 'earthquake' });
    const cleared = await run('edit_exercise', {
      id: saved.id, expectedRevision: saved.revision, definition: { icon: null },
    });
    expect(cleared.icon).toBeUndefined();
    await expect(run('validate_exercise', { definition: { ...definition, icon: 'unsupported' } })).rejects.toThrow();
  });

  it('uses the active tuning and accepts partial scale settings for a new exercise', async () => {
    const guitarTuning = { ...tuning, presetId: '6-drop-d', midiNotes: [64, 59, 55, 50, 45, 38] };
    const { run } = harness({ guitarTuning });
    const definition = { title: 'Two strings', scale: { settings: { positionMask: 'horizontal', positionIndex: 2 } } };
    expect(await run('create_exercise', { requestId: 'pair', definition })).toMatchObject({
      ...definition, tuning: guitarTuning, strings: [1, 2, 3, 4, 5, 6],
    });
  });

  it('creates the reference exercise, pins source material and rejects stale edits', async () => {
    const guide = getStudies([], mode, t).find((study) => study.id === 'study-guitar-guide')!;
    const { run, read } = harness({ chordSequences: [guide.harmony!.sequence] });
    const harmony = await run<Material>('create_material', {
      requestId: 'changes', definition: { kind: 'harmony', sequenceId: guide.harmony!.sequence.id, durations: [[7,8],[3,8],[4,8]] },
    });
    const rhythm = await run<Material>('create_material', {
      requestId: 'pulse', definition: { title: 'Pulse', kind: 'rhythm', steps: guide.rhythm!.steps },
    });
    const args = {
      definition: {
        title: 'Guide-tone displacement', bpm: 80, meters: guide.meters, rotation: 5, tones: [3, 7],
        strings: [2, 3, 4], frets: [5, 12], views: ['chart', 'grid', 'fretboard'],
      },
      materials: [rhythm, harmony].map(({ id, revision }) => ({ id, revision })),
    };
    const preview = await run<{ definition: Study }>('validate_exercise', args);
    expect(preview).toMatchObject({ valid: true });
    expect(read().studies).toHaveLength(2);
    const create = { ...args, requestId: 'exercise.1' };
    const study = await run('create_exercise', create);
    expect(await run('create_exercise', create)).toEqual(study);
    expect(study).toMatchObject({ ...args.definition, harmony, rhythm });
    const fromPreview = await run('create_exercise', { requestId: 'preview', definition: preview.definition });
    expect(fromPreview).toMatchObject({ harmony, rhythm });
    const update = { id: rhythm.id, expectedRevision: rhythm.revision, definition: { title: 'New pulse' } };
    expect(await run('edit_material', update)).toMatchObject({ title: 'New pulse' });
    await expect(run('edit_material', update)).rejects.toThrow(/changed/);
    expect(await run('read_exercise', { id: study.id })).toEqual(study);
    const linked = await run<{ routineId: string }>('create_routine', {
      requestId: 'session', name: 'Set', blocks: [{ type: 'exercise', libraryExerciseId: study.id, bpm: 72, durationMin: 3 }],
    });
    const edit = { id: study.id, expectedRevision: study.revision, definition: { title: 'Revised', bpm: 120 } };
    const revision = await run('edit_exercise', edit);
    await expect(run('edit_exercise', edit)).rejects.toThrow(/changed/);
    expect(await run('get_routines', { routineId: linked.routineId })).toMatchObject({
      blocks: [{ title: 'Revised', libraryExerciseId: study.id, bpm: 72, durationMin: 3, widget: { revision: revision.revision } }],
    });
    await expect(run('validate_material', {
      definition: { kind: 'rhythm', title: 'Invalid', steps: [{ action: 'play', duration: [1, 0] }] },
    })).rejects.toThrow(/Invalid rhythm/);
  });

  it('copies the complete 17-bar range, edits an independent variation and restores the linked score', async () => {
    const bars = Array.from({ length: 19 }, (_, i) => {
      const bar = createEmptyBar(i, 4, 16);
      bar.columns[0]!.notes.push({ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 2, finger: '1' });
      return { ...bar, ...(i === 0 ? { bpm: 120 } : i === 9 ? { bpm: 135 } : {}) };
    });
    const original = structuredClone(bars);
    const { run, read } = harness({ tabSongs: [{
      id: 'piece', title: 'Piece', artist: '', bpm: 100, updatedAt: '2026-12-10T12:00:00.000Z',
      tracks: [{ id: 'lead', name: 'Lead', role: 'lead', rawAscii: '', bpm: 100, tuning, bars }],
    }] });
    const tabSource = { tabId: 'tabs:piece:lead', startBar: 2, endBar: 18 };
    const withClick = await run<{ definition: Study }>('validate_exercise', { tabSource, definition: { metronome: {} } });
    expect(withClick.definition).toMatchObject({ title: 'Piece', views: ['tab'], metronome: { note: 'beat' }, click: true });
    const pinned = await run<Material>('create_material', { requestId: 'tab-module', tabSource });
    const fromPin = await run('create_exercise', {
      requestId: 'from-pin', materials: [{ id: pinned.id, revision: pinned.revision }],
      definition: { metronome: {}, rhythm: { steps: [{ action: 'play', duration: [1, 4] }] } },
    });
    expect(fromPin).toMatchObject({ title: 'Piece', views: ['grid', 'tab'], tab: pinned, click: true });
    const removed = await run('edit_exercise', {
      id: fromPin.id, expectedRevision: fromPin.revision, definition: { tab: null },
    });
    expect(removed.views).toEqual(['grid']);
    const reattached = await run('edit_exercise', { id: removed.id, expectedRevision: removed.revision, tabSource });
    expect(reattached).toMatchObject({ title: 'Piece', views: ['grid', 'tab'], click: true });
    const excerpt = await run<{ nextOffset: number }>('read_tab_excerpt', { ...tabSource, limit: 16 });
    expect(excerpt.nextOffset).toBe(16);
    expect(await run('read_tab_excerpt', { ...tabSource, offset: 16 })).toMatchObject({ nextOffset: null, bars: [{ position: 18 }] });
    const saved = await run('create_exercise', { requestId: 'excerpt', definition: { title: 'Excerpt' }, tabSource });
    expect(saved.tab?.bars).toHaveLength(17);
    expect(saved.tab?.bpm).toBe(120);
    expect(saved.tab?.bars[8]?.bpm).toBe(135);
    const changed = structuredClone(saved.tab!.bars);
    Object.assign(changed[16]!.columns[0]!.notes[0]!, { accent: true, finger: '3', durationSteps: 4 });
    const clone = {
      requestId: 'variation', id: saved.id, expectedRevision: saved.revision,
      definition: { title: 'Variation', transpose: 2, tab: { bars: changed } },
    };
    const variation = await run('duplicate_exercise', clone);
    expect(await run('duplicate_exercise', clone)).toEqual(variation);
    expect(variation.id).not.toBe(saved.id);
    expect(variation.tab?.bars).toEqual(changed);
    expect(variation.tab?.revision).not.toBe(saved.tab?.revision);
    expect(await run('read_exercise', { id: saved.id })).toEqual(saved);
    expect(bars).toEqual(original);
    await run('create_routine', {
      requestId: 'rehearse', name: 'Rehearse', blocks: [{ type: 'exercise', libraryExerciseId: variation.id, durationMin: 4 }],
    });
    const restored = parseBackup(serializeBackup(read()), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    const widget = restored.data.customWorkouts[0]?.blocks[0]?.widget;
    if (widget?.type !== 'study') throw new Error('Missing study');
    const study = resolveWorkoutStudy(widget, restored.data.studies!, t)!;
    expect(study).toEqual(variation);
    expect(resolveStudy(study).bars).toHaveLength(17);
  });

  it('accepts optional symmetricRootPc in scale.settings and preserves pinned revisions regardless of key order', async () => {
    const { run } = harness();
    const preview = await run<{ valid: boolean; definition: Material }>('validate_material', {
      definition: {
        kind: 'scale',
        title: 'Half-Whole Diminished',
        settings: {
          category: 'symmetric',
          symmetricVariant: 'diminished-hw',
          symmetricCollection: 0,
          symmetricRootPc: 3,
        },
      },
    });
    expect(preview.valid).toBe(true);
    expect(preview.definition.kind).toBe('scale');
    if (preview.definition.kind === 'scale') {
      expect(preview.definition.settings.symmetricRootPc).toBe(3);
    }

    const savedScale = await run<Material>('create_material', {
      requestId: 'sym-scale',
      definition: {
        kind: 'scale',
        title: 'Half-Whole Diminished',
        settings: {
          category: 'symmetric',
          symmetricVariant: 'diminished-hw',
          symmetricCollection: 0,
          symmetricRootPc: 3,
        },
      },
    });
    // Pass the same scale material inline with reversed object key order
    const reversedScale = Object.fromEntries(Object.entries(savedScale).reverse());
    const study = await run('create_exercise', {
      requestId: 'sym-study',
      definition: { title: 'Symmetric study', scale: reversedScale },
    });
    expect(study.scale?.id).toBe(savedScale.id);
    expect(study.scale?.revision).toBe(savedScale.revision);
  });

  it('validates, creates, and edits song materials and song-linked exercises', async () => {
    const { run } = harness();
    const songMat = await run<Material>('create_material', {
      requestId: 'song-mat-1',
      definition: {
        kind: 'song',
        title: 'Hangar 18 Solo',
        trackJobId: 'job-1',
        songTitle: 'Hangar 18',
        artist: 'Megadeth',
        sourceBpm: 132,
        playbackRate: 0.75,
        sectionQuery: 'Solo',
        sectionRange: { startTime: 30, endTime: 75 },
        autoLoop: true,
        autoCountIn: true,
      },
    });
    expect(songMat.kind).toBe('song');
    const created = await run<Study>('create_exercise', {
      requestId: 'song-study-1',
      definition: { title: 'Hangar 18 Drill', song: songMat },
    });
    expect(created.song?.trackJobId).toBe('job-1');
    const edited = await run<Study>('edit_exercise', {
      id: created.id,
      expectedRevision: created.revision,
      definition: { song: { ...songMat, playbackRate: 0.9 } },
    });
    expect(edited.song?.playbackRate).toBe(0.9);
  });
});

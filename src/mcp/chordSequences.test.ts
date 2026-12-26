import { describe, expect, it, vi } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import type { ChordSequence } from '../domain/chordSequence';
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

describe('MCP chord sequences', () => {
  const sampleChords = [
    { spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'spread' }, frets: null },
    { spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'spread' }, frets: null },
    { spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'spread' }, frets: null },
  ];

  it('creates idempotently, lists, reads, edits, deletes and survives backup', async () => {
    const { run, read } = harness();
    const createArgs = {
      requestId: 'seq-1',
      name: 'ii–V–I in C',
      key: { rootPc: 0, mode: 'major' },
      chords: sampleChords,
    };
    const created = await run<ChordSequence>('create_chord_sequence', createArgs);
    expect(created.id).toMatch(/^seq-/);
    expect(created.chords).toHaveLength(3);
    expect(created.tuning).toEqual(tuning);

    // Retry returns identical saved entry.
    expect(await run<ChordSequence>('create_chord_sequence', createArgs)).toEqual(created);

    const listed = await run<{ total: number; sequences: { sequenceId: string; chordCount: number }[] }>(
      'list_chord_sequences',
      { query: 'ii–v' },
    );
    expect(listed.total).toBe(1);
    expect(listed.sequences[0]).toMatchObject({ sequenceId: created.id, chordCount: 3 });

    expect(await run<ChordSequence>('read_chord_sequence', { sequenceId: created.id })).toEqual(created);

    const edited = await run<ChordSequence>('edit_chord_sequence', {
      sequenceId: created.id,
      expectedUpdatedAt: created.updatedAt,
      name: 'ii–V–I in C (revised)',
    });
    expect(edited.name).toBe('ii–V–I in C (revised)');
    expect(edited.updatedAt).not.toBe(created.updatedAt);
    await expect(run('edit_chord_sequence', {
      sequenceId: created.id,
      expectedUpdatedAt: created.updatedAt,
      name: 'Stale',
    })).rejects.toThrow(/changed/);

    const restored = parseBackup(serializeBackup(read()), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.chordSequences).toEqual(read().chordSequences);

    await expect(run('delete_chord_sequence', {
      sequenceId: created.id,
      expectedUpdatedAt: created.updatedAt,
    })).rejects.toThrow(/changed/);
    expect(await run('delete_chord_sequence', {
      sequenceId: created.id,
      expectedUpdatedAt: edited.updatedAt,
    })).toEqual({ deleted: true, sequenceId: created.id, name: 'ii–V–I in C (revised)' });
    expect(read().chordSequences).toHaveLength(0);
  });

  it('rejects wrong-instrument tunings and invalid chord payloads', async () => {
    const { run } = harness();
    await expect(run('create_chord_sequence', {
      requestId: 'bad-tuning',
      name: 'Bass only',
      tuning: { stringCount: 4, midiNotes: [43, 38, 33, 28] },
      chords: sampleChords,
    })).rejects.toThrow(/active instrument/);
    await expect(run('create_chord_sequence', {
      requestId: 'bad-chords',
      name: 'Invalid',
      chords: [{ spec: { rootPc: 99, quality: 'major', inversion: 0, spacing: 'any' }, frets: null }],
    })).rejects.toThrow(/Invalid chord sequence/);
  });
});

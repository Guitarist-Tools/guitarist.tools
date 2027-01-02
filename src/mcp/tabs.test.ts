import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import { createDefaultTabLibrary, createEmptyBar, type TabLibraryState } from '../domain/tabBuilder';
import type { TabBar } from '../domain/tabModel';
import { DEFAULT_GUITAR_TUNING_CONFIG, DEFAULT_BASS_TUNING_CONFIG } from '../domain/tuning';
import { createInitialPracticeData } from '../state/storage';
import { loadTabLibrary, persistTabLibraryChange } from '../state/tabLibraryDb';
import { MAX_TAB_BARS, MAX_TAB_STEPS_PER_BAR } from './tabBars';
import { handleTool, type ToolContext } from './tools';

vi.mock('../state/tabLibraryDb', () => ({ loadTabLibrary: vi.fn(), persistTabLibraryChange: vi.fn() }));

let state: TabLibraryState;
const tuning = DEFAULT_GUITAR_TUNING_CONFIG;
const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' }, tuning);
const context: ToolContext = {
  data: { ...createInitialPracticeData(), guitarTuning: tuning, workspaceMode: mode.state }, mode,
  editingBlock: () => undefined, openRoutine: async () => false, persistPracticeChange: vi.fn(),
};
const stamp = '2026-01-01T00:00:00.000Z';
const bar = { beats: 7, beatType: 8, columns: [
  { notes: [{ stringIndex: 6, fret: 5, durationSteps: 2, finger: '1' }], annotation: 'Start' }, {},
  { notes: [{ stringIndex: 1, fret: 7 }, { stringIndex: 0, fret: 8, accent: true }] },
  { restDurationSteps: 4 }, {}, {}, {},
] };
const create = { title: 'Seven', requestId: 'seven', midiNotes: [63, 58, 54, 49, 44, 39, 34], bars: [bar] };
function call(tool: string, args: Record<string, unknown>, extra: Partial<ToolContext> = {}) {
  return handleTool({ id: 'test', tool, arguments: args }, { ...context, ...extra });
}
async function run(tool: string, args: Record<string, unknown>) {
  const response = await call(tool, args);
  if ('error' in response) throw new Error(response.error);
  return response.data as { tabId: string; updatedAt: string; bars: TabBar[] };
}

beforeEach(() => {
  state = createDefaultTabLibrary();
  vi.mocked(loadTabLibrary).mockImplementation(async () => state);
  vi.mocked(persistTabLibraryChange).mockImplementation(async (apply, beforeCommit) => {
    const next = apply(state);
    if (next !== state) beforeCommit?.(state);
    state = next;
    return state;
  });
});

describe('MCP My Tabs', () => {
  it('lists visible nested folders, rejects hidden destinations and places new tabs exactly once', async () => {
    const folder = { name: 'Drills', id: 'drills', parentId: null, createdAt: stamp, updatedAt: stamp };
    state.folders.push(folder, { ...folder, name: 'Seven', id: 'seven', parentId: 'drills' });
    expect(await run('list_tab_folders', { offset: 1, limit: 1 })).toMatchObject({
      total: 3, nextOffset: 2, folders: [{ id: 'drills', path: ['Drills'] }],
    });
    expect(await run('list_tab_folders', { offset: 2 })).toMatchObject({
      nextOffset: null, folders: [{ id: 'seven', parentId: 'drills', path: ['Drills', 'Seven'] }],
    });
    await expect(run('create_tab', { ...create, folderId: 'folder-riffs' })).rejects.toThrow(/folderId/);
    const args = { ...create, folderId: 'seven' };
    const doc = await run('create_tab', args);
    expect(doc).toMatchObject({ folderId: 'seven', tuning: { presetId: '7-bb-standard' } });
    const saved = state;
    expect(await run('create_tab', args)).toEqual(doc);
    expect(state).toBe(saved);
    await expect(run('read_tab', { tabId: 'builder:starter-tab-gallop' })).rejects.toThrow(/Tabs/);
    await expect(run('read_tab', { tabId: 'tabs:legacy:track' })).rejects.toThrow(/Tabs/);
  });

  it('creates root and nested folders idempotently and rejects hidden parent IDs', async () => {
    const args = { requestId: 'tab-folder-root', name: 'Studies' };
    const root = (await run('create_tab_folder', args)) as unknown as {
      id: string; name: string; parentId: string | null; path: string[];
    };
    expect(root).toMatchObject({ name: 'Studies', parentId: null, path: ['Studies'] });
    expect(await run('create_tab_folder', args)).toEqual(root);

    const nested = await run('create_tab_folder', {
      requestId: 'tab-folder-nested',
      name: 'Triads',
      parentId: root.id,
    });
    expect(nested).toMatchObject({ name: 'Triads', parentId: root.id, path: ['Studies', 'Triads'] });
    await expect(run('create_tab_folder', {
      requestId: 'tab-folder-hidden',
      name: 'Bad',
      parentId: 'folder-riffs',
    })).rejects.toThrow(/parentId/);
  });

  it('preserves a folder hidden by Advanced unless explicitly moved', async () => {
    const { tabId, updatedAt } = await run('create_tab', create);
    state.tabs[0]!.folderId = 'folder-riffs';
    expect(await run('read_tab', { tabId })).toMatchObject({ folderId: null });
    await run('edit_tab', { tabId, expectedUpdatedAt: updatedAt, title: 'Renamed' });
    expect(state.tabs[0]!.folderId).toBe('folder-riffs');
  });

  it('retries after the active tuning and number of tracks change', async () => {
    const args = { requestId: 'retry', title: 'Seven', bars: [bar] };
    const guitarTuning = { stringCount: 7 as const, midiNotes: create.midiNotes, presetId: '7-bb-standard' };
    expect(await call('create_tab', args, { data: { ...context.data, guitarTuning } })).toMatchObject({ ok: true });
    const doc = state.tabs[0]!;
    doc.activeTrackId = 'second';
    doc.tracks = ['first', 'second'].map(id => ({ id, name: id, role: 'lead', bars: doc.bars }));
    const prior = state;
    expect(await run('create_tab', args)).toMatchObject({ tabId: 'builder:' + doc.id + ':second' });
    expect(state).toBe(prior);
  });

  it('round-trips a page, recalculates pitch from the fingering and leaves surrounding bars alone', async () => {
    const { tabId, updatedAt } = await run('create_tab', { ...create, bars: Array(20).fill(bar), capo: 2, bpm: 60 });
    expect(await run('read_tab', { tabId })).toMatchObject({ nextOffset: 16, barCount: 20, startBar: 1 });
    const page = await run('read_tab', { tabId, offset: 16, limit: 1 });
    expect(page).toMatchObject({ startBar: 17, nextOffset: 17, bars: [{ ...bar, stepsPerBar: 7, index: 16 }] });
    const bars = structuredClone(page.bars);
    const first = bars[0]!.columns[0]!.notes[0]!;
    expect(first.midiNote).toBe(39);
    first.fret = 8;
    const before = state.tabs[0]!;
    const args = { tabId, expectedUpdatedAt: updatedAt, bars };
    await expect(run('edit_tab', args)).rejects.toThrow(/allowResize/);
    await expect(run('edit_tab', { ...args, startBar: 21 })).rejects.toThrow(/startBar/);
    const edit = await run('edit_tab', { ...args, startBar: 17 });
    expect(edit.updatedAt).not.toBe(updatedAt);
    expect(state.tabs[0]!.bars[16]!.columns[0]).toMatchObject({
      id: 'b16-s0', annotation: 'Start', notes: [{ midiNote: 42, finger: '1', fret: 8, stringIndex: 6 }],
    });
    expect(state.tabs[0]!.bars[15]).toBe(before.bars[15]);
    expect(state.tabs[0]!.bars[17]).toBe(before.bars[17]);
    await expect(run('edit_tab', { ...args, startBar: 17 })).rejects.toThrow(/changed/);
    expect(await run('edit_tab', { tabId, expectedUpdatedAt: edit.updatedAt, allowResize: true, bars: [bar] }))
      .toMatchObject({ barCount: 1, bpm: 60, capo: 2 });
  });

  it('preserves chord symbols, triplets and techniques when correcting a fret', async () => {
    const chordSpec = { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' };
    const note = { stringIndex: 1, fret: 1, tuplet: 3, technique: 'pm' };
    const columns = [{ chordName: 'C', chordSpec, notes: [note] }, { notes: [note] }, { notes: [note] }];
    const { tabId, updatedAt } = await run('create_tab', {
      requestId: 'chord', title: 'Triplets', bars: [{ beats: 1, beatType: 4, columns }],
    });
    const { bars } = await run('read_tab', { tabId });
    const change = structuredClone(bars);
    change[0]!.columns[0]!.notes[0]!.fret = 3;
    await run('edit_tab', { tabId, expectedUpdatedAt: updatedAt, bars: change });
    const result = await run('read_tab', { tabId });
    expect(result.bars[0]!.columns[0]).toMatchObject({
      chordName: 'C', chordSpec, isPalmMuted: true, notes: [{ ...note, fret: 3, midiNote: 62 }],
    });
  });

  it('targets a single part without switching tracks or overwriting a draft', async () => {
    const { tabId, updatedAt } = await run('create_tab', create);
    const doc = state.tabs[0]!;
    doc.activeTrackId = 'lead';
    const lead = { id: 'lead', name: 'Lead', role: 'lead' as const, tuning: doc.tuning, bars: doc.bars };
    const backing = { id: 'bass', name: 'Bass', role: 'bass' as const, tuning: DEFAULT_BASS_TUNING_CONFIG, bars: [createEmptyBar(0, 7, 7, { beatType: 8 })] };
    doc.tracks = [lead, backing];
    const args = { tabId: tabId + ':bass', expectedUpdatedAt: updatedAt, trackName: 'Backing', capo: 1,
      bars: [{ beats: 7, beatType: 8, columns: [{ notes: [{ stringIndex: 3, fret: 3 }] }] }] };
    expect(await call('edit_tab', args, { hasUnsavedTab: id => id === doc.id })).toMatchObject({ ok: false, error: /unsaved/ });
    await expect(run('edit_tab', { ...args, bars: [...args.bars, ...args.bars], allowResize: true })).rejects.toThrow(/multi-track/);
    await expect(run('edit_tab', { ...args, bars: [{ columns: [{}] }] })).rejects.toThrow(/meter/);
    expect(state.tabs[0]).toBe(doc);
    const edit = await run('edit_tab', args);
    expect(state.tabs[0]!.tracks![1]).toMatchObject({ name: 'Backing', capo: 1,
      bars: [{ columns: [{ notes: [{ midiNote: 31 }] }] }] });
    expect(state.tabs[0]!.tracks![0]).toBe(lead);
    expect(state.tabs[0]!.bars).toBe(lead.bars);
    await run('edit_tab', { tabId: tabId + ':lead', expectedUpdatedAt: edit.updatedAt, bars: [bar], trackName: 'Top' });
    expect(state.tabs[0]!.bars).toBe(state.tabs[0]!.tracks![0]!.bars);
    expect(state.tabs[0]!.trackName).toBe('Top');
  });

  it.each([
    { requestId: '' }, { title: ' ' }, { midiNotes: [64, 59] }, { bpm: 0 }, { capo: 13 }, { bars: [] },
    { bars: [{ beatType: 3, columns: [{}] }] }, { bars: [{ columns: [{ restDurationSteps: 2 }] }] },
    { bars: [{ columns: [{ notes: [{ fret: 3, stringIndex: 7 }] }] }] },
    { bars: [{ columns: [{ notes: [{ fret: 25, stringIndex: 0 }] }] }] },
    { bars: [{ columns: [{ notes: [{ fret: 4, stringIndex: 0, durationSteps: 2 }] }, { restDurationSteps: 1 }] }] },
    { bars: [{ columns: [{ notes: [{ fret: 4, stringIndex: 0 }, { fret: 2, stringIndex: 0 }] }] }] },
    { bars: [{ columns: [{ notes: [{ fret: 5, stringIndex: 0, finger: '6' }] }] }] },
    { bars: [{ columns: [{ notes: [], chordName: {} }] }] }, { arbitrary: true },
  ])('rejects bad input before changing the library (%#)', async patch => {
    const prior = state;
    expect(await call('create_tab', { ...create, ...patch })).toMatchObject({ ok: false });
    expect(state).toBe(prior);
  });

  it('rejects unknown fields on chordSpec and chordSpec.lower and sanitizes valid specs', async () => {
    const validSpec = { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' };
    const prior = state;
    expect(await call('create_tab', {
      ...create,
      requestId: 'bad-spec-key',
      bars: [{ columns: [{ chordSpec: { ...validSpec, extra: 'injected' } }] }],
    })).toMatchObject({ ok: false });
    expect(await call('create_tab', {
      ...create,
      requestId: 'bad-lower-key',
      bars: [{ columns: [{ chordSpec: { ...validSpec, lower: { rootPc: 7, quality: 'major', extra: true } } }] }],
    })).toMatchObject({ ok: false });
    expect(state).toBe(prior);

    const { tabId } = await run('create_tab', {
      ...create,
      requestId: 'clean-spec',
      bars: [{
        columns: [{
          chordSpec: { ...validSpec, rootless: false, lower: { rootPc: 7, quality: 'major' } },
        }],
      }],
    });
    const savedSpec = state.tabs.find(t => `builder:${t.id}` === tabId)!.bars[0]!.columns[0]!.chordSpec;
    expect(savedSpec).toEqual({
      rootPc: 0, quality: 'major', inversion: 0, spacing: 'any',
      lower: { rootPc: 7, quality: 'major' },
    });
    expect('rootless' in (savedSpec as unknown as Record<string, unknown>)).toBe(false);
  });

  it('enforces max bar count and cumulative step budget across bars', async () => {
    const prior = state;
    const tooManyBars = Array.from({ length: MAX_TAB_BARS + 1 }, () => ({ columns: [{}] }));
    expect(await call('create_tab', {
      ...create,
      requestId: 'too-many-bars',
      bars: tooManyBars,
    })).toMatchObject({ ok: false, error: /1024/ });

    // 62 * 4096 = 253,952 > 250,000 cumulative columns while each bar is within per-bar limit
    const denseBar = { columns: Array.from({ length: MAX_TAB_STEPS_PER_BAR }, () => ({})) };
    const tooManySteps = Array.from({ length: 62 }, () => denseBar);
    expect(await call('create_tab', {
      ...create,
      requestId: 'too-many-steps',
      bars: tooManySteps,
    })).toMatchObject({ ok: false, error: /250000/ });
    expect(state).toBe(prior);
  });

  it('skips explicit undefined optional fields on bars, columns, and notes', async () => {
    const { tabId } = await run('create_tab', {
      ...create,
      requestId: 'explicit-undefined',
      bars: [{
        section: undefined,
        bpm: undefined,
        columns: [{
          annotation: undefined,
          chordSpec: undefined,
          notes: [{ stringIndex: 0, fret: 5, finger: undefined, technique: undefined }],
        }],
      }],
    });
    const savedBar = state.tabs.find(t => `builder:${t.id}` === tabId)!.bars[0]!;
    expect('section' in savedBar).toBe(false);
    expect('bpm' in savedBar).toBe(false);
    expect('annotation' in savedBar.columns[0]!).toBe(false);
    expect('chordSpec' in savedBar.columns[0]!).toBe(false);
    expect('finger' in savedBar.columns[0]!.notes[0]!).toBe(false);
    expect('technique' in savedBar.columns[0]!.notes[0]!).toBe(false);
  });

  it('preserves explicit staff voice (1 | 2) on notes and rejects invalid voice values', async () => {
    const { tabId } = await run('create_tab', {
      ...create,
      requestId: 'two-voice',
      bars: [{
        beats: 4,
        beatType: 4,
        columns: [{
          notes: [
            { stringIndex: 0, fret: 3, durationSteps: 1, voice: 1 },
            { stringIndex: 4, fret: 3, durationSteps: 2, voice: 2 },
          ],
        }, {}],
      }],
    });
    const saved = await run('read_tab', { tabId });
    expect(saved.bars[0]!.columns[0]!.notes).toMatchObject([
      { stringIndex: 0, fret: 3, voice: 1 },
      { stringIndex: 4, fret: 3, voice: 2 },
    ]);
    expect(await call('create_tab', {
      ...create,
      requestId: 'bad-voice',
      bars: [{ columns: [{ notes: [{ stringIndex: 0, fret: 3, voice: 3 }] }] }],
    })).toMatchObject({ ok: false });
  });
});

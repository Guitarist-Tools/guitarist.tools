import { afterEach, describe, expect, it, vi } from 'vitest';
import { structuredBarsToTabBars } from '../../domain/tabModel';
import { DEFAULT_GUITAR_TUNING_CONFIG as tuning } from '../../domain/tuning';
import {
  clearAllStripCheckpoints, clearStripCheckpoint, isStripCheckpointPersistent, loadStripCheckpoint,
  MAX_INLINE_PDF_BYTES, saveStripCheckpoint,
  stripCheckpointKey, type StripCheckpoint,
} from './stripCheckpoint';

function progress(): StripCheckpoint {
  const bars = structuredBarsToTabBars([{ steps: 8, notes: [{ s: 6, t: 0, f: 1, d: 1 }] }]);
  return {
    labels: ['p.1 sys 1–2', 'p.1 sys 3–4', 'p.2 sys 1–2'],
    completed: { 0: { title: 'Study', artist: 'Player', method: 'openai', tuning, bars, ascii: 'E|1' } },
    failures: { 1: 'Invalid note' },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('AI tab import checkpoints', () => {
  it('matches renamed PDFs but separates different contents, pitches and starting pages', async () => {
    const file = new File(['score'], 'original.pdf');
    const key = await stripCheckpointKey(file, tuning);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(await stripCheckpointKey(new File(['score'], 'copy.pdf'), tuning, 1)).toBe(key);
    expect(await stripCheckpointKey(new File(['other'], 'original.pdf'), tuning)).not.toBe(key);
    expect(await stripCheckpointKey(file, { ...tuning, midiNotes: [64, 59, 55, 50, 45, 38] })).not.toBe(key);
    expect(await stripCheckpointKey(file, tuning, 2)).not.toBe(key);
    await expect(stripCheckpointKey({ size: MAX_INLINE_PDF_BYTES + 1 } as File, tuning)).rejects.toThrow(RangeError);
  });

  it('keeps a separate copy in memory if persistence fails and supports discard', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const checkpoint = progress();
    expect(await saveStripCheckpoint('blocked', checkpoint)).toBe(false);
    expect(isStripCheckpointPersistent('blocked')).toBe(false);
    checkpoint.labels.pop();
    const restored = await loadStripCheckpoint('blocked');
    expect(restored).toEqual(progress());
    delete restored!.completed[0];
    expect(await loadStripCheckpoint('blocked')).toEqual(progress());
    await clearStripCheckpoint('blocked');
    expect(await loadStripCheckpoint('blocked')).toBeUndefined();
  });

  it('a pending save cannot restore old progress after resetting all data', async () => {
    vi.stubGlobal('indexedDB', { open() {
      const request = { onblocked: () => {} };
      queueMicrotask(() => request.onblocked());
      return request;
    } });
    const writing = saveStripCheckpoint('pending', progress());
    await clearAllStripCheckpoints();
    expect(await writing).toBe(false);
    expect(await loadStripCheckpoint('pending')).toBeUndefined();
  });

  it('bounds memory and expires unfinished imports after seven days', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.useFakeTimers();
    for (const id of ['a', 'b', 'c', 'd']) await saveStripCheckpoint(id, progress());
    expect(await loadStripCheckpoint('a')).toBeUndefined();
    expect(await loadStripCheckpoint('b')).toBeDefined();
    vi.setSystemTime(Date.now() + 7 * 24 * 60 * 60 * 1000);
    for (const id of ['b', 'c', 'd']) expect(await loadStripCheckpoint(id)).toBeUndefined();
  });

  it('drops corrupt results and contradictory strip states', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const bad = progress();
    bad.completed[0]!.bars[0]!.columns[0]!.notes[0]!.stringIndex = 9;
    for (const checkpoint of [bad, { ...progress(), failures: { 0: 'overlap' } }, { ...progress(), failures: { 3: 'missing' } }]) {
      await saveStripCheckpoint('invalid', checkpoint);
      expect(await loadStripCheckpoint('invalid')).toBeUndefined();
    }
  });

  it('persists only the transcription and reports success after commit', async () => {
    const rows = new Map<string, unknown>();
    const store = {
      put: (row: unknown, key: string) => { rows.set(key, row); return { result: key }; },
      get: (key: string) => ({ result: rows.get(key) }),
      delete: (key: string) => { rows.delete(key); return {}; },
      clear: () => { rows.clear(); return {}; },
      index: () => ({ openKeyCursor: () => ({}) }),
    };
    const db = {
      close: vi.fn(),
      transaction() {
        const tx = { objectStore: () => store, oncomplete: () => {} };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      },
    };
    vi.stubGlobal('indexedDB', { open() {
      const request = { result: db, onsuccess: () => {} };
      queueMicrotask(() => request.onsuccess());
      return request;
    } });
    const input = { ...progress(), fileName: 'private.pdf', base64Png: 'image' };
    Object.assign(input.completed[0]!, { prompt: 'prompt', apiKey: 'secret' });
    expect(await saveStripCheckpoint('saved', input)).toBe(true);
    expect(JSON.stringify(rows.get('saved'))).not.toMatch(/private|image|prompt|secret/);
    expect(await loadStripCheckpoint('saved')).toEqual(progress());
    expect(isStripCheckpointPersistent('saved')).toBe(true);
    await clearStripCheckpoint('saved');
    expect(rows.size).toBe(0);
    await saveStripCheckpoint('another', progress());
    await clearAllStripCheckpoints();
    expect(rows.size).toBe(0);
  });
});

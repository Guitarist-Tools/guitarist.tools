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

function installMockIndexedDb(rows: Map<string, { savedAt: unknown; data: unknown }>) {
  const store = {
    put: (row: { savedAt: unknown; data: unknown }, key: string) => { rows.set(key, row); return { result: key }; },
    get: (key: string) => ({ result: rows.get(key) }),
    delete: (key: string) => { rows.delete(key); return {}; },
    clear: () => { rows.clear(); return {}; },
    index: () => ({
      openKeyCursor: () => {
        const entries = [...rows.entries()].sort(([, a], [, b]) => {
          const av = typeof a.savedAt === 'number' && Number.isFinite(a.savedAt) ? a.savedAt : Number.MAX_SAFE_INTEGER;
          const bv = typeof b.savedAt === 'number' && Number.isFinite(b.savedAt) ? b.savedAt : Number.MAX_SAFE_INTEGER;
          return bv - av;
        });
        let idx = 0;
        const req: { result: { key: unknown; primaryKey: string; continue: () => void } | null; onsuccess?: () => void } = {
          result: null,
        };
        const step = () => {
          if (idx < entries.length) {
            const [primaryKey, row] = entries[idx++]!;
            req.result = { key: row.savedAt, primaryKey, continue: step };
          } else {
            req.result = null;
          }
          req.onsuccess?.();
        };
        queueMicrotask(step);
        return req;
      },
    }),
  };
  const db = {
    close: vi.fn(),
    transaction() {
      const tx = { objectStore: () => store, oncomplete: () => {} };
      queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', { open() {
    const request = { result: db, onsuccess: () => {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  } });
  return db;
}

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.stubGlobal('indexedDB', undefined);
  await clearAllStripCheckpoints();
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

  it('a pending save cannot restore old progress after resetting all data and propagates IDB errors', async () => {
    vi.stubGlobal('indexedDB', { open() {
      const request = { onblocked: () => {} };
      queueMicrotask(() => request.onblocked());
      return request;
    } });
    const writing = saveStripCheckpoint('pending', progress());
    await expect(clearAllStripCheckpoints()).rejects.toThrow('Tab import storage is blocked.');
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

  it('evicts expired fallback entries before evicting earlier valid entries', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.useFakeTimers();
    const day = 24 * 60 * 60 * 1000;
    vi.setSystemTime(2 * day);
    await saveStripCheckpoint('keep-1', progress());
    await saveStripCheckpoint('keep-2', progress());
    vi.setSystemTime(0);
    await saveStripCheckpoint('expired-tail', progress());
    vi.setSystemTime(7 * day + 1000);
    await saveStripCheckpoint('fresh', progress());

    expect(await loadStripCheckpoint('expired-tail')).toBeUndefined();
    expect(await loadStripCheckpoint('keep-1')).toBeDefined();
    expect(await loadStripCheckpoint('keep-2')).toBeDefined();
    expect(await loadStripCheckpoint('fresh')).toBeDefined();
  });

  it('drops corrupt results, out-of-range frets, empty checkpoints, and contradictory strip states', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const badString = progress();
    badString.completed[0]!.bars[0]!.columns[0]!.notes[0]!.stringIndex = 9;
    const negativeFret = progress();
    negativeFret.completed[0]!.bars[0]!.columns[0]!.notes[0]!.fret = -1;
    const highFret = progress();
    highFret.completed[0]!.bars[0]!.columns[0]!.notes[0]!.fret = 25;
    const empty: StripCheckpoint = { labels: ['p.1 sys 1–2', 'p.1 sys 3–4'], completed: {}, failures: {} };

    for (const checkpoint of [
      badString,
      negativeFret,
      highFret,
      empty,
      { ...progress(), failures: { 0: 'overlap' } },
      { ...progress(), failures: { 3: 'missing' } },
    ]) {
      await saveStripCheckpoint('invalid', checkpoint);
      expect(await loadStripCheckpoint('invalid')).toBeUndefined();
    }
  });

  it('protects newly saved checkpoints from same-ms and clock-skew self-eviction and prunes non-finite timestamps', async () => {
    vi.useFakeTimers();
    const rows = new Map<string, { savedAt: unknown; data: unknown }>();
    installMockIndexedDb(rows);

    vi.setSystemTime(10_000_000);
    rows.set('corrupt-ts', { savedAt: Number.NaN, data: JSON.stringify(progress()) });
    rows.set('non-string-data', { savedAt: 10_000_000, data: 42 });
    expect(await loadStripCheckpoint('non-string-data')).toBeUndefined();
    expect(rows.has('non-string-data')).toBe(false);
    expect(rows.has('corrupt-ts')).toBe(false);

    // Save 4 entries at the exact same millisecond: the newly saved 'd' must never self-evict.
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(await saveStripCheckpoint(id, progress())).toBe(true);
    }
    expect(rows.size).toBe(3);
    expect(await loadStripCheckpoint('d')).toEqual(progress());

    // Backward clock skew: 'skewed' has an older timestamp than existing entries yet must survive.
    vi.setSystemTime(9_000_000);
    expect(await saveStripCheckpoint('skewed', progress())).toBe(true);
    expect(rows.size).toBe(3);
    expect(await loadStripCheckpoint('skewed')).toEqual(progress());
  });

  it('propagates genuine IndexedDB clear failures while clearing fallback and keeping the queue usable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await saveStripCheckpoint('in-memory', progress());
    expect(await loadStripCheckpoint('in-memory')).toBeDefined();

    vi.stubGlobal('indexedDB', {
      open() {
        const request = { error: new Error('IDB quota failure'), onerror: () => {} };
        queueMicrotask(() => request.onerror());
        return request;
      },
    });
    await expect(clearAllStripCheckpoints()).rejects.toThrow('IDB quota failure');

    vi.stubGlobal('indexedDB', undefined);
    expect(await loadStripCheckpoint('in-memory')).toBeUndefined();
    expect(await saveStripCheckpoint('after-error', progress())).toBe(false);
    expect(await loadStripCheckpoint('after-error')).toEqual(progress());
  });

  it('persists only the transcription and reports success after commit', async () => {
    const rows = new Map<string, { savedAt: unknown; data: unknown }>();
    installMockIndexedDb(rows);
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

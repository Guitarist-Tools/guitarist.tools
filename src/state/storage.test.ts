import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInitialPracticeData,
  readPracticeSnapshot,
  savePracticeData,
  removeCustomWorkout,
} from './storage';

describe('readPracticeSnapshot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not mark storage unreadable when localStorage.getItem throws SecurityError', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new DOMException('Blocked by browser privacy settings', 'SecurityError');
        },
      },
    });

    const snapshot = readPracticeSnapshot();
    expect(snapshot.unreadable).toBe(false);
    expect(snapshot.data.version).toBe(2);
  });

  it('does not mark storage unreadable when accessing window.localStorage throws SecurityError', () => {
    const fakeWindow = {};
    Object.defineProperty(fakeWindow, 'localStorage', {
      get() {
        throw new DOMException('Storage access denied', 'SecurityError');
      },
    });
    vi.stubGlobal('window', fakeWindow);

    const snapshot = readPracticeSnapshot();
    expect(snapshot.unreadable).toBe(false);
    expect(snapshot.data.version).toBe(2);
  });

  it('removes legacy keys on first read without losing embedded studies or unknown fields', () => {
    const preserved = { version: 2, language: 'de', studies: [{ id: 'old-study' }], futurePreference: true };
    const credentials = { geminiApiKey: { value: 'legacy' }, openaiApiKey: 'secret', openAiApiKey: 12, openAIApiKey: null };
    let raw = JSON.stringify({ ...preserved, ...credentials });
    const setItem = vi.fn((_key: string, value: string) => { raw = value; });
    vi.stubGlobal('window', { localStorage: { getItem: () => raw, setItem } });
    const snapshot = readPracticeSnapshot();
    expect(snapshot.unreadable).toBe(false);
    expect(snapshot.data.language).toBe('de');
    expect(JSON.parse(raw)).toEqual(preserved);
    readPracticeSnapshot();
    expect(setItem).toHaveBeenCalledOnce();

    const saved = savePracticeData({ ...snapshot.data, ...credentials });
    expect(saved).toBe(raw);
    for (const key of Object.keys(credentials)) {
      expect(snapshot.data).not.toHaveProperty(key);
      expect(JSON.parse(saved)).not.toHaveProperty(key);
    }
  });

  it('keeps readable settings and discards credentials if migration cannot write storage', () => {
    vi.stubGlobal('window', { localStorage: {
      getItem: () => JSON.stringify({ version: 2, language: 'de', geminiApiKey: 'legacy' }),
      setItem: () => { throw new DOMException('Blocked', 'SecurityError'); },
    } });
    const snapshot = readPracticeSnapshot();
    expect(snapshot.unreadable).toBe(false);
    expect(snapshot.data.language).toBe('de');
    expect(snapshot.data).not.toHaveProperty('geminiApiKey');
  });

  it('marks corrupt JSON and unsupported versions as unreadable', () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: () => '{"version":2,' },
    });
    expect(readPracticeSnapshot().unreadable).toBe(true);

    vi.stubGlobal('window', {
      localStorage: { getItem: () => '{"version":99}' },
    });
    expect(readPracticeSnapshot().unreadable).toBe(true);
  });

  it('reads empty and valid v2 storage without pausing autosave', () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null },
    });
    expect(readPracticeSnapshot().unreadable).toBe(false);

    vi.stubGlobal('window', {
      localStorage: { getItem: () => JSON.stringify({ version: 2, language: 'de' }) },
    });
    const snapshot = readPracticeSnapshot();
    expect(snapshot.unreadable).toBe(false);
    expect(snapshot.data.language).toBe('de');
  });
});

describe('removeCustomWorkout', () => {
  it('prunes pinnedRoutineIds, clears activeTodayWorkoutId, and records a deletion tombstone', () => {
    const initial = createInitialPracticeData();
    const target = initial.customWorkouts[0]!;
    const kept = initial.customWorkouts[1] ?? { ...target, id: 'keep-me', name: 'Keep' };
    const state = {
      ...initial,
      customWorkouts: [target, kept],
      activeTodayWorkoutId: target.id,
      pinnedRoutineIds: [target.id, kept.id],
    };

    const deletedAtIso = '2026-12-14T00:00:00.000Z';
    const next = removeCustomWorkout(state, target.id, deletedAtIso);

    expect(next.customWorkouts.map((w) => w.id)).toEqual([kept.id]);
    expect(next.pinnedRoutineIds).toEqual([kept.id]);
    expect(next.activeTodayWorkoutId).toBeUndefined();
    expect(next.activeTodayWorkoutUpdatedAt).toBe(deletedAtIso);
    expect(next.deletedWorkoutIds?.[target.id]).toBe(deletedAtIso);
  });
});

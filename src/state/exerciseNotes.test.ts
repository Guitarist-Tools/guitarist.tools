import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import {
  applyExerciseNote,
  MAX_EXERCISE_NOTE_LENGTH,
  normalizeExerciseNotes,
  sanitizeExerciseNoteInput,
} from '../domain/exerciseNotes';
import { createStudyBlock } from '../domain/linkedWorkouts';
import { newStudy, reviseStudy } from '../domain/studies';
import {
  applyExerciseRevision, createInitialPracticeData, mergePracticeExercises, mergePracticeStudies,
  normalizePracticeData, serializePracticeMetadata,
} from './storage';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
  idCounter: 0,
  contextOverrides: new Map<unknown, () => unknown>(),
  onStateChange: null as (() => void) | null,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime() {
  for (const eff of hookRuntime.effects) {
    eff.cleanup?.();
  }
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
  hookRuntime.idCounter = 0;
  hookRuntime.contextOverrides.clear();
  hookRuntime.onStateChange = null;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
  for (const eff of hookRuntime.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  if (el.props?.children !== undefined) {
    return findElement(el.props.children as ReactNode, predicate);
  }
  return null;
}

function findAllElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  out: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAllElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props?.children !== undefined) {
    findAllElements(el.props.children as ReactNode, predicate, out);
  }
  return out;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const nextSlot = () => hookRuntime.index++;
  const runEffect = (fn: () => void | (() => void), deps?: readonly unknown[]) => {
    const idx = hookRuntime.effectIndex++;
    const existing = hookRuntime.effects[idx];
    if (!existing || depsChanged(existing.deps, deps)) {
      existing?.cleanup?.();
      hookRuntime.effects[idx] = { deps, fn, cleanup: undefined };
    }
  };
  const readContext = <T,>(ctx: React.Context<T>) => {
    const override = hookRuntime.contextOverrides.get(ctx);
    return override ? (override() as T) : actual.useContext(ctx);
  };
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      const idx = nextSlot();
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          hookRuntime.slots[idx] = resolved;
          hookRuntime.onStateChange?.();
        }
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
    useRef: <T,>(initial: T) => {
      const idx = nextSlot();
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = { current: initial };
      }
      return hookRuntime.slots[idx] as { current: T };
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = nextSlot();
      const entry = hookRuntime.slots[idx] as { deps?: readonly unknown[]; value: T } | undefined;
      if (!entry || depsChanged(entry.deps, deps)) {
        const value = factory();
        hookRuntime.slots[idx] = { deps, value };
        return value;
      }
      return entry.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = nextSlot();
      const entry = hookRuntime.slots[idx] as { deps?: readonly unknown[]; value: T } | undefined;
      if (!entry || depsChanged(entry.deps, deps)) {
        hookRuntime.slots[idx] = { deps, value: fn };
        return fn;
      }
      return entry.value;
    },
    useEffect: runEffect,
    useLayoutEffect: runEffect,
    useId: () => `:en-${hookRuntime.idCounter++}:`,
    useContext: readContext,
    use: (usable: unknown) => readContext(usable as React.Context<unknown>),
    useSyncExternalStore: <T,>(
      subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => {
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = {
          deps: [subscribe],
          fn: () => subscribe(() => {}),
        };
      }
      return getSnapshot();
    },
  };
});

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    flushSync: <R,>(fn: () => R): R => fn(),
  };
});

vi.mock('./studyLibraryDb', () => ({
  loadWebStudies: vi.fn().mockResolvedValue([]),
  saveWebStudies: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../audio/nativeRhythmBridge', () => ({
  isTauriRuntime: () => false,
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string) => key,
  }),
}));

import { ExerciseNotes } from '../components/exercises/ExerciseNotes';
import {
  createExerciseNotesStore,
  ExerciseNotesStoreContext,
  PracticeActionsContext,
  PracticeContext,
  useExerciseNote,
  useHasExerciseNote,
  type ExerciseNotesStore,
  type PracticeActionsValue,
  type PracticeContextValue,
} from './practiceContext';
import { PracticeProvider } from './store';

const initial = createInitialPracticeData();
const now = Date.parse('2026-12-14T00:00:00.000Z');
const id = 'custom-' + 'a'.repeat(64);
const withTrainer = applyExerciseRevision(initial, id, {
  id, title: 'Triplets', cues: '', trainer: 'gallop-sync', settings: { patternId: 'reverse-gallop' },
}, now);

afterEach(() => {
  resetHookRuntime();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('personal exercise notes', () => {
  it('keeps exact text across edits and backups without changing the score, coaching cues or workout', () => {
    const study = { ...newStudy('guitar', id), title: 'Permutations', cues: 'Alternate pick' };
    const first = reviseStudy(study);
    const workout = { ...initial.customWorkouts[0]!, blocks: [createStudyBlock(study)] };
    const data = mergePracticeStudies({ ...initial, customWorkouts: [workout] }, [first]);
    const text = ' 80 bpm\nTry 83 next time.\n';
    const edited = applyExerciseNote(data, id, text, now);
    expect(edited.studies).toBe(data.studies);
    expect(edited.customWorkouts).toBe(data.customWorkouts);
    expect(edited.customWorkouts[0]!.blocks[0]!.cues).toEqual([study.cues]);
    expect(edited.practiceActivities).toBe(data.practiceActivities);
    expect(applyExerciseNote(edited, id, text, now + 1)).toBe(edited);

    const renamed = mergePracticeStudies(edited, [reviseStudy({ ...study, title: 'Triplets' }, [first])]);
    expect(renamed.exerciseNotes).toEqual([{ id, value: text, updatedAtIso: new Date(now).toISOString() }]);
    expect(normalizePracticeData(JSON.parse(serializePracticeMetadata(renamed))).exerciseNotes).toEqual(edited.exerciseNotes);
    const backup = parseBackup(serializeBackup(renamed), initial);
    expect(backup.ok && backup.data.exerciseNotes).toEqual(edited.exerciseNotes);
    const legacy = parseBackup(JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data: {} }), edited);
    expect(legacy.ok && legacy.data.exerciseNotes).toEqual([]);
  });

  it('merges by ID and advances past a fast peer to keep an offline clear', () => {
    expect(applyExerciseNote(initial, id, '', now)).toBe(initial);
    const saved = applyExerciseNote(initial, id, 'Bar 3', now);
    const peer = applyExerciseNote(saved, 'legato', '   ', now);
    const cleared = applyExerciseNote(saved, id, '', now - 1000);
    const merged = mergePracticeExercises(peer, [], [], [], cleared.exerciseNotes);
    expect(merged.exerciseNotes).toEqual([
      { id, updatedAtIso: new Date(now + 1).toISOString(), value: null },
      { id: 'legato', updatedAtIso: new Date(now).toISOString(), value: '   ' },
    ]);
    expect(mergePracticeExercises(merged, [], [], [], peer.exerciseNotes)).toBe(merged);
    const backup = parseBackup(serializeBackup(merged), saved);
    expect(backup.ok && backup.data.exerciseNotes).toEqual(merged.exerciseNotes);
  });

  it('clears notes on custom trainer deletion and keeps them on built-in reset', () => {
    const notes = applyExerciseNote(applyExerciseNote(withTrainer, id, 'Bar 3', now), 'legato', 'Slow', now);
    expect(applyExerciseRevision(notes, id, null, NaN)).toBe(notes);
    const deleted = applyExerciseRevision(notes, id, null, now);
    expect(deleted.exerciseNotes).toEqual([
      { id, updatedAtIso: new Date(now + 1).toISOString(), value: null },
      { id: 'legato', updatedAtIso: new Date(now).toISOString(), value: 'Slow' },
    ]);
    expect(mergePracticeExercises(deleted, [], [], [], notes.exerciseNotes)).toBe(deleted);
    expect(applyExerciseNote(deleted, id, 'Stale workout', now + 100)).toBe(deleted);
    expect(applyExerciseRevision(deleted, 'legato', null, now).exerciseNotes).toBe(deleted.exerciseNotes);
  });

  it('supersedes an offline note when the deleting device has no text', () => {
    const cleared = applyExerciseNote(applyExerciseNote(withTrainer, id, 'Old', now), id, '', now + 1);
    expect(applyExerciseNote(cleared, id, '', now + 2)).toBe(cleared);
    const peer = applyExerciseNote(withTrainer, id, 'Offline edit', now + 2);
    for (const local of [withTrainer, cleared]) {
      const deleted = applyExerciseRevision(local, id, null, now + 3);
      expect(deleted.exerciseNotes).toEqual([{ id, value: null, updatedAtIso: new Date(now + 3).toISOString() }]);
      expect(mergePracticeExercises(deleted, [], [], [], peer.exerciseNotes)).toBe(deleted);
      const synced = mergePracticeExercises(peer, deleted.exerciseLibrary, [], [], deleted.exerciseNotes);
      expect(synced.exerciseNotes).toEqual(deleted.exerciseNotes);
      expect(serializeBackup(synced)).not.toContain('Offline edit');
    }
  });

  it('breaks ties by UTF-16 order with clears winning in both directions', () => {
    const row = { id, updatedAtIso: new Date(now).toISOString(), value: '🎸' };
    const other = { ...row, value: '\ue000' };
    const cleared = { ...row, value: null };
    for (const entries of [[row, other], [other, row]]) {
      expect(normalizeExerciseNotes(entries)).toEqual([other]);
      expect(normalizeExerciseNotes([cleared, ...entries])).toEqual([cleared]);
      expect(normalizeExerciseNotes([...entries, cleared])).toEqual([cleared]);
    }
  });

  it('validates exercise IDs and limits text to 4000 UTF-16 units', () => {
    const value = '🎸'.repeat(MAX_EXERCISE_NOTE_LENGTH / 2);
    const valid = { id: 'study-guitar-legato', updatedAtIso: new Date(now).toISOString(), value };
    expect(normalizeExerciseNotes([
      null, valid, { ...valid, id: 'unknown' }, { ...valid, id: id + 'b' },
      { ...valid, updatedAtIso: 'invalid' },
      ...[false, '', '\ud800', value + 'a'].map(text => ({ ...valid, id: 'legato', value: text })),
    ])).toEqual([valid]);
    expect(applyExerciseNote(initial, 'unknown', value, now)).toBe(initial);
    expect(applyExerciseNote(initial, id, value + 'a', now)).toBe(initial);
    expect(applyExerciseNote(initial, valid.id, value, now).exerciseNotes).toEqual([valid]);
  });

  it('sanitizes lone UTF-16 surrogates and surrogate-pair boundary pastes without discarding edits', () => {
    const boundaryPrefix = 'a'.repeat(MAX_EXERCISE_NOTE_LENGTH - 1);
    const overBoundary = sanitizeExerciseNoteInput(boundaryPrefix + '🎸');
    expect(overBoundary).toBe(boundaryPrefix);
    expect(applyExerciseNote(initial, 'legato', overBoundary, now).exerciseNotes).toEqual([
      { id: 'legato', value: boundaryPrefix, updatedAtIso: new Date(now).toISOString() },
    ]);

    // Native textarea maxLength slices at 4,000 code units, leaving a trailing high surrogate.
    const browserSliced = (boundaryPrefix + '🎸').slice(0, MAX_EXERCISE_NOTE_LENGTH);
    expect(browserSliced.length).toBe(MAX_EXERCISE_NOTE_LENGTH);
    const cleanedSlice = sanitizeExerciseNoteInput(browserSliced);
    expect(cleanedSlice).toBe(boundaryPrefix);
    expect(applyExerciseNote(initial, 'legato', cleanedSlice, now).exerciseNotes).toEqual([
      { id: 'legato', value: boundaryPrefix, updatedAtIso: new Date(now).toISOString() },
    ]);

    // Valid surrogate pairs stay intact while lone surrogates anywhere are stripped.
    expect(sanitizeExerciseNoteInput('Keep \ud800🎸\udc00 relaxed')).toBe('Keep 🎸 relaxed');
    const exactEmoji = '🎸'.repeat(MAX_EXERCISE_NOTE_LENGTH / 2);
    expect(sanitizeExerciseNoteInput(exactEmoji)).toBe(exactEmoji);
  });

  it('tolerates localStorage SecurityError/QuotaExceededError and cancels pending rAF on toggle or unmount', () => {
    const securityError = new DOMException('Access denied', 'SecurityError');
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    const getItem = vi.fn(() => { throw securityError; });
    const setItem = vi.fn(() => { throw quotaError; });
    const removeItem = vi.fn(() => { throw quotaError; });
    vi.stubGlobal('localStorage', { getItem, setItem, removeItem });

    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const requestAnimationFrameMock = vi.fn((cb: FrameRequestCallback) => {
      const rafId = nextRafId++;
      rafCallbacks.set(rafId, cb);
      return rafId;
    });
    const cancelAnimationFrameMock = vi.fn((rafId: number) => {
      rafCallbacks.delete(rafId);
    });
    vi.stubGlobal('requestAnimationFrame', requestAnimationFrameMock);
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock);

    const store = createExerciseNotesStore([]);
    const setExerciseNote = vi.fn();
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: initial,
      desktopReady: true,
    } as unknown as PracticeContextValue));
    hookRuntime.contextOverrides.set(PracticeActionsContext, () => ({
      setExerciseNote,
    } as unknown as PracticeActionsValue));
    hookRuntime.contextOverrides.set(ExerciseNotesStoreContext, () => store);

    const renderPanel = () => {
      const outer = ExerciseNotes({ exerciseId: 'legato', description: 'Keep wrist relaxed.' });
      const Panel = (outer as ReactElement<Record<string, unknown>>).type as (
        props: Record<string, unknown>,
      ) => ReactNode;
      return renderComponent(Panel, (outer as ReactElement<Record<string, unknown>>).props);
    };

    let tree = renderPanel();
    let buttons = findAllElements(tree, (el) => typeof el.props.onClick === 'function');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.props['aria-expanded']).toBe(true);
    expect(buttons[1]!.props['aria-expanded']).toBe(false);

    const scrollIntoView = vi.fn();
    const fakeHeader = {
      getBoundingClientRect: () => ({ top: -24 }),
      scrollIntoView,
    };
    const fakeEvent = {
      currentTarget: { closest: () => fakeHeader },
    } as unknown as React.MouseEvent<HTMLButtonElement>;

    // Opening Notes survives QuotaExceededError and schedules a header scroll rAF.
    (buttons[1]!.props.onClick as (ev: React.MouseEvent<HTMLButtonElement>) => void)(fakeEvent);
    expect(setItem).toHaveBeenCalled();
    expect(requestAnimationFrameMock).toHaveBeenCalledTimes(1);
    const firstRafId = requestAnimationFrameMock.mock.results[0]!.value as number;

    tree = renderPanel();
    buttons = findAllElements(tree, (el) => typeof el.props.onClick === 'function');
    expect(buttons[1]!.props['aria-expanded']).toBe(true);

    // Closing Notes before the frame runs cancels the pending rAF and survives removeItem error.
    (buttons[1]!.props.onClick as (ev: React.MouseEvent<HTMLButtonElement>) => void)(fakeEvent);
    expect(removeItem).toHaveBeenCalled();
    expect(cancelAnimationFrameMock).toHaveBeenCalledWith(firstRafId);
    expect(scrollIntoView).not.toHaveBeenCalled();

    // Opening again and unmounting cancels the second pending rAF cleanly.
    tree = renderPanel();
    buttons = findAllElements(tree, (el) => typeof el.props.onClick === 'function');
    (buttons[1]!.props.onClick as (ev: React.MouseEvent<HTMLButtonElement>) => void)(fakeEvent);
    const secondRafId = requestAnimationFrameMock.mock.results[1]!.value as number;
    resetHookRuntime();
    expect(cancelAnimationFrameMock).toHaveBeenCalledWith(secondRafId);
  });

  it('isolates setExerciseNote updates from PracticeContext so typing does not re-render unrelated consumers', async () => {
    vi.useFakeTimers();
    const storage = new Map<string, string>();
    const setItemSpy = vi.fn((k: string, v: string) => {
      storage.set(k, v);
    });
    const fakeWindow = Object.assign(new EventTarget(), {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: setItemSpy,
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('localStorage', fakeWindow.localStorage);
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));

    renderComponent(PracticeProvider, { children: null });
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    const readProviders = () => {
      const tree = renderComponent(PracticeProvider, { children: null });
      const practiceEl = findElement(tree, (el) => el.type === PracticeContext.Provider)!;
      const storeEl = findElement(tree, (el) => el.type === ExerciseNotesStoreContext.Provider)!;
      return {
        practice: practiceEl.props.value as PracticeContextValue,
        notesStore: storeEl.props.value as ExerciseNotesStore,
      };
    };

    const { practice: beforePractice, notesStore } = readProviders();
    const stateCommits = vi.fn();
    hookRuntime.onStateChange = stateCommits;
    const noteListener = vi.fn();
    const unsubscribe = notesStore.subscribe(noteListener);

    beforePractice.setExerciseNote('legato', '80');
    beforePractice.setExerciseNote('legato', '80 bpm');

    // Typing must NOT trigger any PracticeProvider state update or recreate PracticeContext value.
    expect(stateCommits).not.toHaveBeenCalled();
    expect(noteListener).toHaveBeenCalledTimes(2);
    expect(readProviders().practice).toBe(beforePractice);

    // Scoped hooks read the isolated store without subscribing to PracticeContext.
    const savedSlots = hookRuntime.slots;
    const savedEffects = hookRuntime.effects;
    hookRuntime.slots = [];
    hookRuntime.effects = [];
    hookRuntime.contextOverrides.set(ExerciseNotesStoreContext, () => notesStore);
    hookRuntime.contextOverrides.set(PracticeContext, () => {
      throw new Error('Isolated note hooks must not subscribe to PracticeContext');
    });
    let legatoNote = '';
    let bendingNote = '';
    let legatoHasNote = false;
    renderComponent(() => {
      legatoNote = useExerciseNote('legato');
      bendingNote = useExerciseNote('bending');
      legatoHasNote = useHasExerciseNote('legato');
      return null;
    }, {});
    expect(legatoNote).toBe('80 bpm');
    expect(bendingNote).toBe('');
    expect(legatoHasNote).toBe(true);
    hookRuntime.slots = savedSlots;
    hookRuntime.effects = savedEffects;
    hookRuntime.contextOverrides.clear();

    // Unrelated PracticeProvider updates and exit flushes preserve the latest typed notes.
    beforePractice.setActiveStage('stage-2');
    readProviders();
    setItemSpy.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(setItemSpy).toHaveBeenCalledWith(
      'guitarist_tools_v2_data',
      expect.stringContaining('"value":"80 bpm"'),
    );
    expect(setItemSpy).toHaveBeenCalledWith(
      'guitarist_tools_v2_data',
      expect.stringContaining('"activeStageId":"stage-2"'),
    );

    // resetAllData clears the isolated notes store and notifies subscribers.
    noteListener.mockClear();
    beforePractice.resetAllData();
    readProviders();
    expect(notesStore.getSnapshot()).toEqual([]);
    expect(noteListener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

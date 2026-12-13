import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newTranscription, type Transcription } from '../../domain/transcription';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../../domain/tuning';

interface EffectEntry {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
}

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime(): void {
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
  for (const eff of hookRuntime.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const maybeCleanup = eff.fn();
      eff.cleanup = typeof maybeCleanup === 'function' ? maybeCleanup : () => undefined;
    }
  }
  return tree;
}

function unmountComponent(): void {
  for (const eff of hookRuntime.effects) {
    eff.cleanup?.();
  }
  resetHookRuntime();
}

function findElements(node: ReactNode, predicate: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  const results: ReactElement<Record<string, unknown>>[] = [];
  const visit = (current: ReactNode) => {
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    if (!isValidElement<Record<string, unknown>>(current)) return;
    if (predicate(current)) results.push(current);
    if (current.props.children !== undefined) visit(current.props.children as ReactNode);
    if (current.props.footer !== undefined) visit(current.props.footer as ReactNode);
  };
  visit(node);
  return results;
}

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement<Record<string, unknown>>(node)) {
    return collectText(node.props.children as ReactNode);
  }
  return '';
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useId: () => 'test-form-id',
    useRef: <T,>(init: T) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = { current: init };
      }
      return hookRuntime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookRuntime.slots[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookRuntime.slots[idx] as T) : next;
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

const mockSaveStudies = vi.fn();
const mockUpsertTab = vi.fn();
vi.mock('../../state/store', () => ({
  usePractice: () => ({
    data: { studies: [] },
    saveStudies: mockSaveStudies,
  }),
}));
vi.mock('../../state/tabLibraryDb', () => ({
  useTabLibrary: () => ({
    upsertTab: mockUpsertTab,
  }),
}));

const mockRecordingBytes = vi.fn();
const mockStoreClip = vi.fn();
const mockDeleteTranscriptionAudio = vi.fn();
vi.mock('../../tracks/transcriptionAudio', async () => {
  const actual = await vi.importActual<typeof import('../../tracks/transcriptionAudio')>('../../tracks/transcriptionAudio');
  return {
    ...actual,
    recordingBytes: (...args: unknown[]) => mockRecordingBytes(...args),
    storeClip: (...args: unknown[]) => mockStoreClip(...args),
    deleteTranscriptionAudio: (...args: unknown[]) => mockDeleteTranscriptionAudio(...args),
  };
});

const mockStart = vi.fn();
const mockDisconnect = vi.fn();
const mockConnect = vi.fn();
vi.mock('../../audio/audioContext', () => ({
  getSharedAudioContext: () => ({
    destination: {},
    createBufferSource: () => ({
      buffer: null,
      onended: null,
      connect: mockConnect,
      start: mockStart,
      stop: vi.fn(),
      disconnect: mockDisconnect,
    }),
  }),
  unlockAudioContextSynchronously: vi.fn(),
}));

import { Button, ModalDialog } from '../ui/Primitives';
import { SavePassage } from './SavePassage';
import { TrimAudio } from './TrimAudio';

function buildProject(): Transcription {
  const base = newTranscription({ kind: 'wav', id: 'wav-1', name: 'Take.wav' }, 10, 'guitar', DEFAULT_GUITAR_TUNING_CONFIG);
  return {
    ...base,
    passages: [{ ...base.passages[0]!, start: 2, end: 5 }],
  };
}

const dummyBuffer = { duration: 10, sampleRate: 44100, numberOfChannels: 1, length: 441000 } as AudioBuffer;

beforeEach(() => {
  resetHookRuntime();
});

afterEach(() => {
  unmountComponent();
  vi.resetAllMocks();
});

describe('TrimAudio modal guards and margin handling', () => {
  it('avoids NaN timestamps and premature copy-mode flip on empty or invalid margin inputs', () => {
    const project = buildProject();
    const props = {
      project,
      buffer: dummyBuffer,
      save: vi.fn(() => true),
      close: vi.fn(),
    };

    let tree = renderComponent(TrimAudio, props);
    const getModal = (node: ReactNode) => findElements(node, (el) => el.type === ModalDialog)[0]!;
    const getOutput = (node: ReactNode) => collectText(findElements(node, (el) => el.type === 'output')[0]);
    const getSelect = (node: ReactNode) => findElements(node, (el) => el.type === 'select')[0]!;
    const getInputs = (node: ReactNode) => findElements(node, (el) => el.type === 'input');

    expect(getModal(tree).props.dismissible).toBe(true);
    expect(getSelect(tree).props.value).toBe('replace');
    expect(getOutput(tree)).not.toContain('NaN');

    for (const invalidValue of ['', 'abc', '-1']) {
      const beforeInput = getInputs(tree)[0]!;
      (beforeInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: invalidValue } });
      tree = renderComponent(TrimAudio, props);

      expect(getOutput(tree)).toBe('0:02.000 – 0:07.000 · 0:05.000');
      expect(getOutput(tree)).not.toContain('NaN');
      expect(getSelect(tree).props.value).toBe('replace');

      const clipSpans = findElements(tree, (el) => el.type === 'span' && typeof el.props.style === 'object');
      for (const span of clipSpans) {
        const style = span.props.style as Record<string, string>;
        expect(style.left).not.toContain('NaN');
        expect(style.width).not.toContain('NaN');
      }

      const replaceBtn = findElements(
        tree,
        (el) => el.type === Button && collectText(el.props.children as ReactNode) === 'transcription.replace',
      )[0]!;
      expect(replaceBtn.props.disabled).toBe(true);
    }
  });

  it('sets dismissible={false} and blocks close while a trim save is in flight', async () => {
    let resolveBytes!: (buf: ArrayBuffer) => void;
    mockRecordingBytes.mockReturnValue(new Promise<ArrayBuffer>((resolve) => {
      resolveBytes = resolve;
    }));
    const project = buildProject();
    const close = vi.fn();
    const props = {
      project,
      buffer: dummyBuffer,
      save: vi.fn(() => true),
      close,
    };

    let tree = renderComponent(TrimAudio, props);
    const beforeInput = findElements(tree, (el) => el.type === 'input')[0]!;
    (beforeInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '0.5' } });
    tree = renderComponent(TrimAudio, props);

    const replaceBtn = findElements(
      tree,
      (el) => el.type === Button && collectText(el.props.children as ReactNode) === 'transcription.replace',
    )[0]!;
    expect(replaceBtn.props.disabled).toBe(false);

    (replaceBtn.props.onClick as () => void)();
    tree = renderComponent(TrimAudio, props);

    const modal = findElements(tree, (el) => el.type === ModalDialog)[0]!;
    expect(modal.props.dismissible).toBe(false);
    (modal.props.onClose as () => void)();
    expect(close).not.toHaveBeenCalled();

    resolveBytes(new ArrayBuffer(0));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  it('clamps preview duration to buffer.duration and surfaces playError if source.start throws', () => {
    const project = buildProject();
    const shortBuffer = { duration: 6.5, sampleRate: 44100, numberOfChannels: 1, length: 6.5 * 44100 } as AudioBuffer;
    const props = {
      project,
      buffer: shortBuffer,
      save: vi.fn(() => true),
      close: vi.fn(),
    };

    let tree = renderComponent(TrimAudio, props);
    const previewBtn = () => findElements(
      tree,
      (el) => el.type === Button && collectText(el.props.children as ReactNode) === 'transcription.preview',
    )[0]!;

    (previewBtn().props.onClick as () => void)();
    expect(mockStart).toHaveBeenCalledExactlyOnceWith(0, 0, 6.5);

    mockStart.mockReset();
    mockStart.mockImplementation(() => {
      throw new RangeError('offset out of range');
    });
    resetHookRuntime();
    tree = renderComponent(TrimAudio, props);
    (previewBtn().props.onClick as () => void)();
    tree = renderComponent(TrimAudio, props);

    expect(mockDisconnect).toHaveBeenCalledTimes(1);
    const alert = findElements(tree, (el) => el.type === 'p' && el.props.role === 'alert')[0];
    expect(collectText(alert)).toBe('transcription.audioError');
  });
});

describe('SavePassage modal busy guard and form behavior', () => {
  it('blocks dismissal while saveStudies is pending, supports form submit, and clears failed on edit/retry', async () => {
    let resolveSave!: (ok: boolean) => void;
    mockSaveStudies.mockReturnValue(new Promise<boolean>((resolve) => {
      resolveSave = resolve;
    }));
    const project = buildProject();
    const close = vi.fn();
    const props = {
      tab: project.passages[0]!.tab,
      title: 'Opening Riff',
      close,
    };

    let tree = renderComponent(SavePassage, props);
    const getModal = (node: ReactNode) => findElements(node, (el) => el.type === ModalDialog)[0]!;
    const getForm = (node: ReactNode) => findElements(node, (el) => el.type === 'form')[0]!;
    expect(getModal(tree).props.dismissible).toBe(true);

    const saveBtn = findElements(
      tree,
      (el) => el.type === Button && collectText(el.props.children as ReactNode) === 'common.save',
    )[0]!;
    expect(saveBtn.props.type).toBe('submit');
    expect(saveBtn.props.form).toBe(getForm(tree).props.id);

    const titleInput = findElements(tree, (el) => el.type === 'input')[0]!;
    expect(titleInput.props.autoFocus).toBe(true);

    const preventDefault = vi.fn();
    (getForm(tree).props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    tree = renderComponent(SavePassage, props);

    expect(getModal(tree).props.dismissible).toBe(false);
    (getModal(tree).props.onClose as () => void)();
    expect(close).not.toHaveBeenCalled();

    const input = findElements(tree, (el) => el.type === 'input')[0]!;
    const select = findElements(tree, (el) => el.type === 'select')[0]!;
    expect(input.props.disabled).toBe(true);
    expect(select.props.disabled).toBe(true);

    // Duplicate submit while pending is ignored
    (getForm(tree).props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault });
    expect(mockSaveStudies).toHaveBeenCalledTimes(1);

    resolveSave(false);
    await Promise.resolve();
    await Promise.resolve();
    tree = renderComponent(SavePassage, props);

    expect(close).not.toHaveBeenCalled();
    expect(getModal(tree).props.dismissible).toBe(true);
    expect(findElements(tree, (el) => el.type === 'p' && el.props.role === 'alert')).toHaveLength(1);

    // Editing title clears the prior error alert immediately
    (findElements(tree, (el) => el.type === 'input')[0]!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Opening Riff v2' },
    });
    tree = renderComponent(SavePassage, props);
    expect(findElements(tree, (el) => el.type === 'p' && el.props.role === 'alert')).toHaveLength(0);

    // Retrying after another failure clears failed at the start of save() and succeeds cleanly
    mockSaveStudies.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    (getForm(tree).props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault });
    await Promise.resolve();
    await Promise.resolve();
    tree = renderComponent(SavePassage, props);
    expect(findElements(tree, (el) => el.type === 'p' && el.props.role === 'alert')).toHaveLength(1);

    (getForm(tree).props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault });
    tree = renderComponent(SavePassage, props);
    expect(findElements(tree, (el) => el.type === 'p' && el.props.role === 'alert')).toHaveLength(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

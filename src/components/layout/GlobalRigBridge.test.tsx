import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPedalboard, createDefaultSavedRigs } from '../../domain/pedalboard';
import { SYNC_RIG_ASSETS_UPDATED_EVENT } from '../../sync/rigAssetSync';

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
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const queueEffect = (fn: () => void | (() => void), deps?: readonly unknown[]) => {
    const idx = hookRuntime.effectIndex++;
    const prev = hookRuntime.effects[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      prev?.cleanup?.();
      hookRuntime.effects[idx] = { deps, fn };
    }
  };
  return {
    ...actual,
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookRuntime.slots[idx] =
          typeof next === 'function'
            ? (next as (prev: T) => T)(hookRuntime.slots[idx] as T)
            : next;
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
    useRef: <T,>(init: T) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) hookRuntime.slots[idx] = { current: init };
      return hookRuntime.slots[idx] as { current: T };
    },
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const prev = hookRuntime.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        const cleanup = fn();
        hookRuntime.effects[idx] = {
          deps,
          fn,
          cleanup: typeof cleanup === 'function' ? cleanup : () => undefined,
        };
      }
    },
    useEffect: queueEffect,
  };
});

const activateGlobalLiveRigMock = vi.fn();
const bypassGlobalLiveRigMock = vi.fn();
const subscribeExternalGlobalRigStopMock = vi.fn((_listener: () => void) => () => {});
let mockLiveRigState = {
  selectedRigId: 'british-ac10' as string | null,
  activeRig: createDefaultSavedRigs().find((r) => r.id === 'british-ac10') ?? null,
  isBypass: false,
  isLive: true,
  isConnecting: false,
  awaitingHeadphones: false,
  latencyMs: 4.2 as number | null,
  outputVolumePct: 100,
  error: null as string | null,
  loadError: null as string | null,
  isNativeAvailable: true,
  selectBypass: vi.fn(),
  selectRig: vi.fn(),
  confirmHeadphones: vi.fn(),
  setOutputVolumePct: vi.fn(),
};

vi.mock('../../audio/liveSongRigController', () => ({
  activateGlobalLiveRig: (...args: unknown[]) => activateGlobalLiveRigMock(...args),
  bypassGlobalLiveRig: (...args: unknown[]) => bypassGlobalLiveRigMock(...args),
  subscribeExternalGlobalRigStop: (listener: () => void) =>
    subscribeExternalGlobalRigStopMock(listener),
  useLiveSongRig: () => mockLiveRigState,
}));

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    isLoadingLocale: false,
    setLocale: () => {},
    t: (key: string) => key,
  }),
}));

const { default: GlobalRigBridge } = await import('./GlobalRigBridge');

function renderBridge(props: Parameters<typeof GlobalRigBridge>[0]): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = GlobalRigBridge(props);
  for (const eff of hookRuntime.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function collectElements(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (isValidElement(node)) {
    out.push(node);
    const children = (node.props as { children?: ReactNode }).children;
    if (children !== undefined) collectElements(children, out);
  }
  return out;
}

describe('GlobalRigBridge', () => {
  const savedRigs = createDefaultSavedRigs();
  const british = savedRigs.find((r) => r.id === 'british-ac10')!;
  const clean = savedRigs.find((r) => r.id === 'clean-deluxe')!;
  const listeners = new Map<string, Set<EventListener>>();

  beforeEach(() => {
    resetHookRuntime();
    listeners.clear();
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      },
      dispatchEvent: (event: Event) => {
        listeners.get(event.type)?.forEach((fn) => fn(event));
        return true;
      },
    });
    activateGlobalLiveRigMock.mockReset();
    bypassGlobalLiveRigMock.mockReset();
    subscribeExternalGlobalRigStopMock.mockClear();
    mockLiveRigState = {
      selectedRigId: british.id,
      activeRig: british,
      isBypass: false,
      isLive: true,
      isConnecting: false,
      awaitingHeadphones: false,
      latencyMs: 4.2,
      outputVolumePct: 100,
      error: null,
      loadError: null,
      isNativeAvailable: true,
      selectBypass: vi.fn(),
      selectRig: vi.fn(),
      confirmHeadphones: vi.fn(),
      setOutputVolumePct: vi.fn(),
    };
  });

  afterEach(() => {
    resetHookRuntime();
    vi.unstubAllGlobals();
  });

  it('activates the persisted global rig on mount and rig switches even on Rig Builder (skipBoardSync=true)', () => {
    const baseProps = {
      activeRigId: british.id,
      pedalboard: british.board,
      savedRigs,
      showStatusBar: false,
      skipBoardSync: true,
      onToggleBypass: vi.fn(),
      onRemove: vi.fn(),
      onExternalStop: vi.fn(),
      onOpenRigBuilder: vi.fn(),
    };

    renderBridge(baseProps);
    expect(activateGlobalLiveRigMock).toHaveBeenCalledTimes(1);
    expect(activateGlobalLiveRigMock).toHaveBeenCalledWith(british.id, british.board, {
      retryIfError: true,
    });

    // Knob edit on Rig Builder (same activeRigId, new pedalboard object) does not re-trigger bridge
    const tweakedBoard = { ...british.board, nam: { ...british.board.nam, inputDb: 3 } };
    renderBridge({ ...baseProps, pedalboard: tweakedBoard });
    expect(activateGlobalLiveRigMock).toHaveBeenCalledTimes(1);

    // Switching presets on Rig Builder immediately activates the newly selected rig
    renderBridge({ ...baseProps, activeRigId: clean.id, pedalboard: clean.board });
    expect(activateGlobalLiveRigMock).toHaveBeenCalledTimes(2);
    expect(activateGlobalLiveRigMock).toHaveBeenLastCalledWith(clean.id, clean.board, {
      retryIfError: true,
    });
  });

  it('keeps the global rig bar with a Retry action when startup hits an audio error', () => {
    const onToggleBypass = vi.fn();
    const onRemove = vi.fn();
    mockLiveRigState = {
      ...mockLiveRigState,
      isLive: false,
      latencyMs: null,
      error: 'Audio interface disconnected',
    };

    const tree = renderBridge({
      activeRigId: british.id,
      pedalboard: british.board,
      savedRigs,
      showStatusBar: true,
      skipBoardSync: false,
      onToggleBypass,
      onRemove,
      onExternalStop: vi.fn(),
      onOpenRigBuilder: vi.fn(),
    });

    const elements = collectElements(tree);
    const alertEl = elements.find((el) => (el.props as { role?: string }).role === 'alert');
    expect((alertEl?.props as { children?: ReactNode } | undefined)?.children).toBe(
      'Audio interface disconnected',
    );
    expect(onToggleBypass).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();

    const retryBtn = elements.find(
      (el) => el.type === 'button' && (el.props as { children?: ReactNode }).children === 'common.retry',
    );
    expect(retryBtn).toBeDefined();
    activateGlobalLiveRigMock.mockClear();
    (retryBtn!.props as { onClick: () => void }).onClick();
    expect(activateGlobalLiveRigMock).toHaveBeenCalledWith(british.id, british.board, {
      retryIfError: true,
    });
  });

  it('re-syncs the board when disk-mirrored rig assets finish hydrating', () => {
    const board = createDefaultPedalboard();
    renderBridge({
      activeRigId: british.id,
      pedalboard: board,
      savedRigs,
      showStatusBar: false,
      skipBoardSync: true,
      onToggleBypass: vi.fn(),
      onRemove: vi.fn(),
      onExternalStop: vi.fn(),
      onOpenRigBuilder: vi.fn(),
    });

    activateGlobalLiveRigMock.mockClear();
    window.dispatchEvent(new Event(SYNC_RIG_ASSETS_UPDATED_EVENT));
    expect(activateGlobalLiveRigMock).toHaveBeenCalledWith(british.id, board, {
      retryIfError: false,
    });
  });

  it('renders the 0-100% live output volume slider in the global rig bar and forwards updates', () => {
    const setOutputVolumePct = vi.fn();
    mockLiveRigState = {
      ...mockLiveRigState,
      isLive: true,
      outputVolumePct: 60,
      setOutputVolumePct,
    };

    const tree = renderBridge({
      activeRigId: british.id,
      pedalboard: british.board,
      savedRigs,
      showStatusBar: true,
      skipBoardSync: false,
      onToggleBypass: vi.fn(),
      onRemove: vi.fn(),
      onExternalStop: vi.fn(),
      onOpenRigBuilder: vi.fn(),
    });

    const elements = collectElements(tree);
    const slider = elements.find(
      (el) =>
        el.type === 'input' &&
        (el.props as { type?: string; 'aria-label'?: string }).type === 'range' &&
        (el.props as { 'aria-label'?: string })['aria-label'] === 'rig.live.volumeAria',
    );
    expect(slider).toBeDefined();
    expect((slider!.props as { min?: number; max?: number; value?: number })).toMatchObject({
      min: 0,
      max: 100,
      value: 60,
    });
    (slider!.props as { onChange: (e: { target: { value: string } }) => void }).onChange({
      target: { value: '35' },
    });
    expect(setOutputVolumePct).toHaveBeenCalledWith(35);

    const toggle = elements.find(
      (el) =>
        el.type === 'button' &&
        (el.props as { 'aria-label'?: string })['aria-label'] === 'rig.live.volumeAria: 60%',
    );
    expect(toggle).toBeDefined();
    expect((toggle!.props as { 'aria-expanded'?: boolean })['aria-expanded']).toBe(false);
  });

  it('keeps the banner visible in Bypassed state with separate toggle-bypass and remove actions', () => {
    const onToggleBypass = vi.fn();
    const onRemove = vi.fn();

    const tree = renderBridge({
      activeRigId: british.id,
      pedalboard: british.board,
      savedRigs,
      bypassed: true,
      showStatusBar: true,
      skipBoardSync: false,
      onToggleBypass,
      onRemove,
      onExternalStop: vi.fn(),
      onOpenRigBuilder: vi.fn(),
    });

    expect(bypassGlobalLiveRigMock).toHaveBeenCalledTimes(1);
    expect(activateGlobalLiveRigMock).not.toHaveBeenCalled();

    const elements = collectElements(tree);
    const bypassBtn = elements.find(
      (el) =>
        el.type === 'button' &&
        (el.props as { 'aria-pressed'?: boolean; children?: ReactNode })['aria-pressed'] === true &&
        (el.props as { children?: ReactNode }).children === 'ui.bypassed',
    );
    expect(bypassBtn).toBeDefined();
    (bypassBtn!.props as { onClick: () => void }).onClick();
    expect(onToggleBypass).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();

    const removeBtn = elements.find(
      (el) =>
        el.type === 'button' &&
        (el.props as { 'aria-label'?: string })['aria-label'] === 'rig.globalOff',
    );
    expect(removeBtn).toBeDefined();
    (removeBtn!.props as { onClick: () => void }).onClick();
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});

import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPedalboard } from '../../domain/pedalboard';
import { en } from '../../i18n/locales/en';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
  idCounter: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime() {
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
  hookRuntime.idCounter = 0;
}

function flushEffects() {
  for (const eff of hookRuntime.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
}

function unmountAllEffects() {
  for (const eff of hookRuntime.effects) {
    eff.cleanup?.();
  }
  resetHookRuntime();
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useId: () => `t3k-id-${++hookRuntime.idCounter}`,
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
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookRuntime.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const prev = hookRuntime.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        hookRuntime.effects[idx] = { deps, fn };
      }
    },
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    t: (key: keyof typeof en, params?: Record<string, string | number>) => {
      let text: string = en[key] ?? key;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replace(`{${k}}`, String(v));
        }
      }
      return text;
    },
  }),
}));

vi.mock('../../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({
    isDesktopApp: true,
    isMobileNativeApp: false,
    isTone3000Available: true,
    isTrackExtractionAvailable: true,
    inputShortLabel: 'Interface',
  }),
}));

vi.mock('../../audio/namLibraryDb', () => ({
  clearAuditionCaches: vi.fn(),
  listCabinetIrs: vi.fn(async () => []),
  listNamProfiles: vi.fn(async () => []),
  registerAuditionCabinetIr: vi.fn(),
  registerAuditionNamJson: vi.fn((id: string, _json: string, name: string) => ({ id, name })),
  saveCabinetIrBytes: vi.fn(),
  saveNamJson: vi.fn(),
}));

const MOCK_TONE = {
  id: 501,
  title: '5150 III Blue',
  description: 'Crunch capture',
  gear: 'amp',
  format: 'nam',
  license: 'MIT',
  user: { username: 'studio', display_name: 'Studio' },
  makes: ['EVH'],
  tags: ['crunch'],
  a2_models_count: 1,
  downloads_count: 100,
  favorites_count: 10,
  is_favorite: false,
};

const MOCK_MODEL = {
  id: 9001,
  name: 'Blue Ch Standard',
  size: 'standard',
  model_url: 'https://www.tone3000.com/dl/9001.nam',
  architecture_version: '2',
};

vi.mock('../../audio/tone3000Client', async () => {
  const actual = await vi.importActual<typeof import('../../audio/tone3000Client')>('../../audio/tone3000Client');
  return {
    ...actual,
    cancelT3kSignIn: vi.fn(async () => {}),
    downloadT3kModelBytes: vi.fn(async () => new TextEncoder().encode('{"weights":[]}')),
    fetchT3kFeed: vi.fn(async () => ({ data: [MOCK_TONE], page: 1, total_pages: 1, total: 1 })),
    fetchT3kModels: vi.fn(async () => [MOCK_MODEL]),
    getT3kStatus: vi.fn(async () => ({
      config: { publishableKey: 't3k_pub_test', redirectUri: 'auto' },
      signedIn: true,
      user: { username: 'tone_player', display_name: 'Tone Player' },
    })),
  };
});

vi.mock('../ui/Primitives', () => ({
  Badge: ({ children }: { children?: ReactNode }) => ({ type: 'span', props: { children } }),
  Button: ({ children, ...rest }: Record<string, unknown>) => ({
    type: 'button',
    props: { ...rest, children },
  }),
  ModalDialog: ({ children, ...rest }: Record<string, unknown>) => ({
    type: 'dialog',
    props: { ...rest, children },
  }),
  SegmentedControl: () => ({ type: 'div', props: {} }),
}));

import { Tone3000Modal } from './Tone3000Modal';
import { Tone3000CompactAccountMenu } from './Tone3000Subviews';

type TreeElement = ReactElement<Record<string, unknown>>;

function findElements(
  node: ReactNode,
  predicate: (el: TreeElement) => boolean,
  out: TreeElement[] = [],
): TreeElement[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  const el = node as TreeElement;
  if (el.props) {
    if (predicate(el)) out.push(el);
    findElements(el.props.children as ReactNode, predicate, out);
  }
  return out;
}

function attachMenuDomRefs(tree: ReactNode, activeState: { current: unknown }) {
  const triggerEl = findElements(
    tree,
    (el) => el.type === 'button' && el.props['aria-haspopup'] === 'menu',
  )[0]!;
  const menuEl = findElements(tree, (el) => el.type === 'div' && el.props.role === 'menu')[0];
  const itemEls = menuEl
    ? findElements(menuEl, (el) => el.type === 'button' && el.props.role === 'menuitem')
    : [];

  const makeDomNode = (el: TreeElement | undefined, label: string) => {
    const node = {
      label,
      disabled: Boolean(el?.props.disabled),
      getAttribute: (attr: string) => (el?.props[attr] as string | undefined) ?? null,
      focus: vi.fn(() => {
        activeState.current = node;
      }),
      contains: (target: unknown) => target === node,
      querySelectorAll: () => [] as unknown[],
    };
    return node;
  };

  const domTrigger = makeDomNode(triggerEl, 'trigger');
  const domItems = itemEls.map((el, idx) => makeDomNode(el, `item-${idx}`));
  const domMenu = menuEl
    ? {
        label: 'menu',
        contains: (target: unknown) => target === domMenu || domItems.includes(target as typeof domItems[number]),
        querySelectorAll: () => domItems,
      }
    : null;
  const domWrap = {
    contains: (target: unknown) => target === domTrigger || Boolean(domMenu?.contains(target)),
  };

  // Populate React refs created inside Tone3000CompactAccountMenu
  const refSlots = hookRuntime.slots.filter(
    (s): s is { current: unknown } => Boolean(s && typeof s === 'object' && 'current' in s),
  );
  if (refSlots[0]) refSlots[0].current = domWrap;
  if (refSlots[1]) refSlots[1].current = domTrigger;
  if (refSlots[2]) refSlots[2].current = domMenu;

  return { triggerEl, menuEl, domTrigger, domItems, domMenu };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe('AUD-019: Tone3000CompactAccountMenu keyboard navigation & Tone3000Modal status scoping', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  let windowListeners: Map<string, Set<(ev: unknown) => void>>;
  let activeState: { current: unknown };

  beforeEach(() => {
    resetHookRuntime();
    windowListeners = new Map();
    activeState = { current: null };

    Object.defineProperty(globalThis, 'window', {
      value: {
        matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
          if (!windowListeners.has(type)) windowListeners.set(type, new Set());
          windowListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: (ev: unknown) => void) => {
          windowListeners.get(type)?.delete(fn);
        },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: {
        get activeElement() {
          return activeState.current;
        },
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    unmountAllEffects();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
  });

  it('supports ArrowDown/ArrowUp/Home/End/Tab inside Tone3000CompactAccountMenu and restores trigger focus on Escape', () => {
    const props = {
      username: 'tone_player',
      authBusy: false,
      busyModelId: null as number | null,
      showSettings: false,
      onPickInBrowser: vi.fn(),
      onToggleSettings: vi.fn(),
      onSignOut: vi.fn(),
    };

    const renderMenu = (override?: Partial<typeof props>) => {
      hookRuntime.index = 0;
      hookRuntime.effectIndex = 0;
      const tree = Tone3000CompactAccountMenu({ ...props, ...override });
      const dom = attachMenuDomRefs(tree, activeState);
      flushEffects();
      return { tree, ...dom };
    };

    // Open via trigger click -> focuses first enabled menuitem
    let state = renderMenu();
    expect(state.menuEl).toBeUndefined();
    (state.triggerEl.props.onClick as () => void)();
    state = renderMenu();
    expect(state.menuEl).toBeDefined();
    expect(state.domItems).toHaveLength(3);
    expect(state.domItems[0]!.focus).toHaveBeenCalledTimes(1);
    expect(activeState.current).toBe(state.domItems[0]);

    // ArrowDown -> moves to item 1; End -> item 2; ArrowDown wraps to item 0; ArrowUp wraps to item 2; Home -> item 0
    const sendMenuKey = (key: string) => {
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      (state.menuEl!.props.onKeyDown as (ev: Record<string, unknown>) => void)({
        key,
        target: activeState.current,
        preventDefault,
        stopPropagation,
      });
      return { preventDefault, stopPropagation };
    };

    sendMenuKey('ArrowDown');
    expect(activeState.current).toBe(state.domItems[1]);
    sendMenuKey('End');
    expect(activeState.current).toBe(state.domItems[2]);
    sendMenuKey('ArrowDown');
    expect(activeState.current).toBe(state.domItems[0]);
    sendMenuKey('ArrowUp');
    expect(activeState.current).toBe(state.domItems[2]);
    sendMenuKey('Home');
    expect(activeState.current).toBe(state.domItems[0]);

    // Escape closes menu, calls preventDefault+stopPropagation, and restores focus to trigger
    const escEv = {
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    for (const fn of Array.from(windowListeners.get('keydown') ?? [])) {
      fn(escEv);
    }
    expect(escEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(escEv.stopPropagation).toHaveBeenCalledTimes(1);
    expect(state.domTrigger.focus).toHaveBeenCalledTimes(1);
    state = renderMenu();
    expect(state.menuEl).toBeUndefined();

    // Opening with ArrowUp on trigger when Sign Out is disabled skips disabled item and focuses last enabled (item 1)
    (state.triggerEl.props.onKeyDown as (ev: Record<string, unknown>) => void)({
      key: 'ArrowUp',
      preventDefault: vi.fn(),
    });
    state = renderMenu({ busyModelId: 9001 });
    expect(state.domItems[2]!.disabled).toBe(true);
    expect(activeState.current).toBe(state.domItems[1]);

    // Tab closes menu cleanly and returns focus to trigger
    const triggerBeforeTab = state.domTrigger;
    sendMenuKey('Tab');
    expect(triggerBeforeTab.focus).toHaveBeenCalledTimes(1);
    state = renderMenu({ busyModelId: 9001 });
    expect(state.menuEl).toBeUndefined();
  });

  it('scopes role="status" strictly to .auditionCopy text and keeps audition action buttons outside live regions', async () => {
    const board = createDefaultPedalboard();
    const renderModal = () => {
      hookRuntime.index = 0;
      hookRuntime.effectIndex = 0;
      const outer = Tone3000Modal({
        open: true,
        board,
        auditionControls: { prepare: vi.fn(), play: vi.fn(), stop: vi.fn() },
        onChangeBoard: vi.fn(),
        onClose: vi.fn(),
      }) as TreeElement;
      const NativeModal = outer.type as (p: Record<string, unknown>) => ReactNode;
      const inner = NativeModal(outer.props);
      flushEffects();
      return inner;
    };

    renderModal();
    await flushMicrotasks();
    renderModal();
    await flushMicrotasks();
    const initialTree = renderModal();

    const detailEl = findElements(
      initialTree,
      (el) => typeof el.type === 'function' && typeof el.props.onAuditionModel === 'function',
    )[0];
    expect(detailEl).toBeDefined();
    (detailEl!.props.onAuditionModel as (tone: typeof MOCK_TONE, model: typeof MOCK_MODEL) => void)(
      MOCK_TONE,
      MOCK_MODEL,
    );
    await flushMicrotasks();
    const tree = renderModal();

    const auditionBanner = findElements(
      tree,
      (el) =>
        el.type === 'div' &&
        typeof el.props.className === 'string' &&
        el.props.className.includes('auditionBanner'),
    )[0];
    expect(auditionBanner).toBeDefined();
    expect(auditionBanner!.props.role).toBeUndefined();
    expect(auditionBanner!.props['aria-live']).toBeUndefined();

    const auditionCopy = findElements(
      auditionBanner!,
      (el) =>
        el.type === 'div' &&
        typeof el.props.className === 'string' &&
        el.props.className.includes('auditionCopy'),
    )[0];
    expect(auditionCopy).toBeDefined();
    expect(auditionCopy!.props.role).toBe('status');
    expect(auditionCopy!.props['aria-live']).toBe('polite');
    const isButtonNode = (el: TreeElement) =>
      el.type === 'button' || (typeof el.type === 'function' && el.type.name === 'Button');
    expect(findElements(auditionCopy!, isButtonNode)).toHaveLength(0);

    const bannerButtons = findElements(auditionBanner!, isButtonNode);
    expect(bannerButtons).toHaveLength(4);
  });

  it('auditions and reverts a TONE3000 pedal capture on the pre-amp rail without replacing the amp slot', async () => {
    let latestBoard = createDefaultPedalboard();
    const origAmpId = latestBoard.nam.activeProfileId;
    const pedalTone = { ...MOCK_TONE, id: 88, title: 'Nobels ODR-1', gear: 'pedal', format: 'nam' };
    const onChangeBoard = vi.fn((next: typeof latestBoard) => {
      latestBoard = next;
    });

    const renderModal = () => {
      hookRuntime.index = 0;
      hookRuntime.effectIndex = 0;
      const outer = Tone3000Modal({
        open: true,
        board: latestBoard,
        auditionControls: { prepare: vi.fn(), play: vi.fn(), stop: vi.fn() },
        onChangeBoard,
        onClose: vi.fn(),
      }) as TreeElement;
      const NativeModal = outer.type as (p: Record<string, unknown>) => ReactNode;
      const inner = NativeModal(outer.props);
      flushEffects();
      return inner;
    };

    renderModal();
    await flushMicrotasks();
    const initialTree = renderModal();
    const detailEl = findElements(
      initialTree,
      (el) => typeof el.type === 'function' && typeof el.props.onAuditionModel === 'function',
    )[0];
    expect(detailEl).toBeDefined();

    // Switch placement to pre-pedal and audition
    (detailEl!.props.onChangePlacementTarget as (t: 'amp' | 'pre-pedal' | 'post-pedal') => void)('pre-pedal');
    const afterTargetTree = renderModal();
    const detailAfter = findElements(
      afterTargetTree,
      (el) => typeof el.type === 'function' && typeof el.props.onAuditionModel === 'function',
    )[0];
    (detailAfter!.props.onAuditionModel as (tone: typeof MOCK_TONE, model: typeof MOCK_MODEL) => void)(
      pedalTone,
      MOCK_MODEL,
    );
    await flushMicrotasks();

    // Amp slot untouched, pre-amp NAM pedal temporarily added
    expect(latestBoard.nam.activeProfileId).toBe(origAmpId);
    expect(latestBoard.pedals.some((p) => p.id === 't3k-audition-pedal' && p.position === 'pre')).toBe(true);

    // Reverting removes the temporary audition pedal and leaves amp slot intact
    const origSetTimeout = globalThis.window?.setTimeout;
    if (globalThis.window && typeof globalThis.window.setTimeout !== 'function') {
      (globalThis.window as unknown as { setTimeout: typeof setTimeout }).setTimeout =
        globalThis.setTimeout.bind(globalThis);
    }
    const auditionTree = renderModal();
    const detailAud = findElements(
      auditionTree,
      (el) => typeof el.type === 'function' && typeof el.props.onRevertAudition === 'function',
    )[0];
    (detailAud!.props.onRevertAudition as () => void)();
    if (globalThis.window && origSetTimeout === undefined) {
      delete (globalThis.window as unknown as { setTimeout?: typeof setTimeout }).setTimeout;
    }
    expect(latestBoard.nam.activeProfileId).toBe(origAmpId);
    expect(latestBoard.pedals.some((p) => p.id === 't3k-audition-pedal')).toBe(false);
  });
});

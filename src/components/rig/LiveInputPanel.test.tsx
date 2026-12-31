import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPedalboard } from '../../domain/pedalboard';
import {
  AUDIO_DEVICES_CHANGED_EVENT,
  AUDIO_ROUTE_CHANGED_EVENT,
  type NativeAudioRouteChangeEvent,
} from '../../audio/audioRouteSync';
import type { NativeAudioDeviceList } from '../../audio/nativeRhythmBridge';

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
      const maybeCleanup = eff.fn();
      eff.cleanup = typeof maybeCleanup === 'function' ? maybeCleanup : () => undefined;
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
    useId: () => `id-${++hookRuntime.idCounter}`,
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
    useSyncExternalStore: <T,>(_sub: (l: () => void) => () => void, getSnap: () => T) => getSnap(),
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const prev = hookRuntime.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        hookRuntime.effects[idx] = { deps, fn };
      }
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

const listNativeAudioDevicesMock = vi.fn<() => Promise<NativeAudioDeviceList>>();
const listLiveRigDriversMock = vi.fn();
const listenMock = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

vi.mock('../../audio/nativeRhythmBridge', async () => {
  const actual = await vi.importActual<typeof import('../../audio/nativeRhythmBridge')>(
    '../../audio/nativeRhythmBridge',
  );
  return {
    ...actual,
    isTauriRuntime: () => true,
    listNativeAudioDevices: () => listNativeAudioDevicesMock(),
  };
});

let practiceStateMock = {
  globalRigEnabled: false,
  globalRigBypassed: false,
  activeRigId: null as string | null,
  savedRigs: [] as readonly { id: string; name: string; board: ReturnType<typeof createDefaultPedalboard> }[],
  workspaceMode: undefined,
};
const setGlobalRigEnabledMock = vi.fn();
const setGlobalRigBypassedMock = vi.fn();

vi.mock('../../state/store', () => ({
  usePractice: () => ({
    data: practiceStateMock,
    setGlobalRigEnabled: setGlobalRigEnabledMock,
    setGlobalRigBypassed: setGlobalRigBypassedMock,
  }),
}));

vi.mock('../../hooks/useIsPhone', () => ({
  useIsPhone: () => true,
}));

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

function makeEventTarget() {
  const map = new Map<string, Set<EventListener>>();
  return {
    addEventListener: vi.fn((type: string, fn: EventListener) => {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: EventListener) => {
      map.get(type)?.delete(fn);
    }),
    dispatchEvent: vi.fn((ev: { type: string; detail?: unknown }) => {
      for (const fn of Array.from(map.get(ev.type) ?? [])) {
        fn(ev as unknown as Event);
      }
      return true;
    }),
    listenerCount: (type: string) => map.get(type)?.size ?? 0,
  };
}

function makeStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

function iosCatalog(activeOutput: 'iRig USB' | 'iPhone Speakers'): NativeAudioDeviceList {
  return {
    driverBackend: 'CoreAudio (iOS)',
    inputs: [
      {
        name: 'iRig USB',
        displayName: 'iRig USB',
        backend: 'CoreAudio (iOS)',
        direction: 'duplex',
        channels: 1,
        isDefault: true,
        isAudioInterface: true,
        isFractal: false,
      },
    ],
    outputs:
      activeOutput === 'iRig USB'
        ? [
            {
              name: 'iRig USB',
              displayName: 'iRig USB',
              backend: 'CoreAudio (iOS)',
              direction: 'duplex',
              channels: 2,
              isDefault: true,
              isAudioInterface: true,
              isFractal: false,
            },
          ]
        : [
            {
              name: 'iPhone Speakers',
              displayName: 'iPhone Speakers',
              backend: 'CoreAudio (iOS)',
              direction: 'output',
              channels: 2,
              isDefault: true,
              isAudioInterface: false,
              isFractal: false,
            },
            {
              name: 'iRig USB',
              displayName: 'iRig USB',
              backend: 'CoreAudio (iOS)',
              direction: 'duplex',
              channels: 2,
              isDefault: false,
              isAudioInterface: true,
              isFractal: false,
            },
          ],
    recommendedInput: 'iRig USB',
    recommendedOutput: activeOutput,
  };
}

type TreeElement = ReactElement<Record<string, unknown>>;

function findElements(node: ReactNode, predicate: (el: TreeElement) => boolean, out: TreeElement[] = []): TreeElement[] {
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

function findOutDeviceSelect(tree: ReactNode): TreeElement | undefined {
  const labels = findElements(tree, (el) => el.type === 'label');
  for (const label of labels) {
    const spans = findElements(label.props.children as ReactNode, (el) => el.type === 'span');
    if (spans.some((s) => s.props.children === 'rig.live.outDevice')) {
      return findElements(label.props.children as ReactNode, (el) => el.type === 'select')[0];
    }
  }
  return undefined;
}

function findAudioToggleButton(tree: ReactNode): TreeElement | undefined {
  return findElements(tree, (el) => el.props.children === 'rig.live.audio')[0];
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe('LiveInputPanel iOS audio output route synchronization', () => {
  let fakeWindow: ReturnType<typeof makeEventTarget> & {
    localStorage: ReturnType<typeof makeStorage>;
    __TAURI_INTERNALS__: Record<string, unknown>;
  };
  let fakeDocument: ReturnType<typeof makeEventTarget> & { visibilityState: DocumentVisibilityState };
  let fakeMediaDevices: ReturnType<typeof makeEventTarget>;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origNavigator = globalThis.navigator;
  const origCustomEvent = globalThis.CustomEvent;

  beforeEach(() => {
    resetHookRuntime();
    practiceStateMock = {
      globalRigEnabled: false,
      globalRigBypassed: false,
      activeRigId: null,
      savedRigs: [],
      workspaceMode: undefined,
    };
    setGlobalRigEnabledMock.mockReset();
    setGlobalRigBypassedMock.mockReset();
    listNativeAudioDevicesMock.mockReset();
    listLiveRigDriversMock.mockReset();
    listenMock.mockReset();

    fakeWindow = Object.assign(makeEventTarget(), {
      localStorage: makeStorage(),
      __TAURI_INTERNALS__: {},
    });
    fakeDocument = Object.assign(makeEventTarget(), {
      visibilityState: 'visible' as DocumentVisibilityState,
    });
    fakeMediaDevices = makeEventTarget();

    Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: fakeDocument, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: { platform: 'iPhone', userAgent: 'iPhone OS 18_2', mediaDevices: fakeMediaDevices },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'CustomEvent', {
      value: class FakeCustomEvent<T> {
        public readonly type: string;
        public readonly detail: T | undefined;
        constructor(type: string, init?: { detail?: T }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    unmountAllEffects();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'CustomEvent', { value: origCustomEvent, configurable: true, writable: true });
  });

  it('updates Out Device from iRig USB to iPhone Speakers on native route-change and foreground resume, and cleans up on unmount', async () => {
    const unlistenSpy = vi.fn();
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    listenMock.mockImplementation(
      async (eventName: string, cb: (ev: { payload: unknown }) => void) => {
        listeners.set(eventName, cb);
        return unlistenSpy;
      },
    );

    const nativeLiveRigMod = await import('../../audio/nativeLiveRig');
    vi.spyOn(nativeLiveRigMod, 'listLiveRigDrivers').mockResolvedValue([
      { id: 'native', label: 'CoreAudio (iOS)' },
    ]);
    const rig = nativeLiveRigMod.getSharedNativeLiveRig();
    await rig.setOutputDevice('iRig USB');

    listNativeAudioDevicesMock.mockResolvedValue(iosCatalog('iRig USB'));

    const { LiveInputPanel } = await import('./LiveInputPanel');
    const board = createDefaultPedalboard();

    const renderPanel = () => {
      hookRuntime.index = 0;
      hookRuntime.effectIndex = 0;
      const outer = LiveInputPanel({ board }) as TreeElement;
      const NativeComp = outer.type as (props: { board: typeof board }) => ReactNode;
      const inner = NativeComp(outer.props as { board: typeof board });
      flushEffects();
      return inner;
    };

    // Mount & open Audio Settings drawer
    renderPanel();
    await vi.waitFor(() => {
      expect(listeners.has(AUDIO_ROUTE_CHANGED_EVENT)).toBe(true);
      expect(listeners.has(AUDIO_DEVICES_CHANGED_EVENT)).toBe(true);
    });
    await flushMicrotasks();
    let tree = renderPanel();
    const callsBeforeOpen = listNativeAudioDevicesMock.mock.calls.length;
    const audioBtn = findAudioToggleButton(tree);
    expect(audioBtn).toBeDefined();
    (audioBtn!.props.onClick as () => void)();
    renderPanel();
    await flushMicrotasks();
    // Re-render multiple times after `setOsDevices` receives fresh object identities: must NOT
    // re-trigger `listNativeAudioDevices` in a loop.
    renderPanel();
    await flushMicrotasks();
    tree = renderPanel();
    expect(listNativeAudioDevicesMock.mock.calls.length).toBe(callsBeforeOpen + 1);

    // Initially showing iRig USB as the selected output
    const initialSelect = findOutDeviceSelect(tree);
    expect(initialSelect?.props.value).toBe('iRig USB');

    // Verify 0-100% output volume slider updates live rig output volume
    const volumeSlider = findElements(
      tree,
      (el) =>
        el.type === 'input' &&
        el.props.type === 'range' &&
        el.props['aria-label'] === 'rig.live.volumeAria',
    )[0];
    expect(volumeSlider).toBeDefined();
    expect(volumeSlider?.props.min).toBe(0);
    expect(volumeSlider?.props.max).toBe(100);
    expect(volumeSlider?.props.value).toBe(100);
    (volumeSlider!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '40' },
    });
    expect(rig.getSnapshot().outputVolumePct).toBe(40);
    tree = renderPanel();
    const updatedVolumeSlider = findElements(
      tree,
      (el) =>
        el.type === 'input' &&
        el.props.type === 'range' &&
        el.props['aria-label'] === 'rig.live.volumeAria',
    )[0];
    expect(updatedVolumeSlider?.props.value).toBe(40);

    // 1. Native AVAudioSessionRouteChangeNotification switches route to iPhone Speakers
    const speakerCatalog = iosCatalog('iPhone Speakers');
    listeners.get(AUDIO_ROUTE_CHANGED_EVENT)?.({
      payload: {
        reason: 'override',
        activeInput: 'iRig USB',
        activeOutput: 'iPhone Speakers',
        outputIsHeadphones: false,
        catalog: speakerCatalog,
      } satisfies NativeAudioRouteChangeEvent,
    });
    tree = renderPanel();
    expect(findOutDeviceSelect(tree)?.props.value).toBe('iPhone Speakers');
    expect(rig.getSnapshot().outputDevice).toBe('iPhone Speakers');

    // 1b. Desktop hot-plug event updates device catalog live without leaving Rig Builder
    const hotplugCatalog: NativeAudioDeviceList = {
      driverBackend: 'CoreAudio',
      inputs: [
        {
          name: 'USB Audio',
          displayName: 'USB Audio',
          backend: 'CoreAudio',
          direction: 'input',
          channels: 1,
          isDefault: false,
          isAudioInterface: false,
          isFractal: false,
        },
        {
          name: 'iRig USB',
          displayName: 'iRig USB',
          backend: 'CoreAudio',
          direction: 'duplex',
          channels: 1,
          isDefault: true,
          isAudioInterface: true,
          isFractal: false,
        },
      ],
      outputs: [
        {
          name: 'MacBook Pro Speakers',
          displayName: 'MacBook Pro Speakers',
          backend: 'CoreAudio',
          direction: 'output',
          channels: 2,
          isDefault: true,
          isAudioInterface: false,
          isFractal: false,
        },
      ],
      recommendedInput: 'iRig USB',
      recommendedOutput: 'MacBook Pro Speakers',
    };
    listeners.get(AUDIO_DEVICES_CHANGED_EVENT)?.({ payload: hotplugCatalog });
    tree = renderPanel();
    const liveStatusSlot = findElements(
      tree,
      (el) => el.type === 'div' && el.props['aria-live'] === 'polite',
    )[0];
    expect(liveStatusSlot).toBeDefined();

    // 2. Simulate user switching back to iRig, then leaving app and changing to iPhone Speakers in iPhone Settings
    await rig.setOutputDevice('iRig USB');
    listNativeAudioDevicesMock.mockResolvedValueOnce(iosCatalog('iRig USB'));
    fakeWindow.dispatchEvent({ type: 'focus' });
    await flushMicrotasks();
    tree = renderPanel();
    expect(findOutDeviceSelect(tree)?.props.value).toBe('iRig USB');

    listNativeAudioDevicesMock.mockResolvedValue(iosCatalog('iPhone Speakers'));
    fakeDocument.visibilityState = 'visible';
    fakeDocument.dispatchEvent({ type: 'visibilitychange' });
    await flushMicrotasks();
    tree = renderPanel();
    expect(findOutDeviceSelect(tree)?.props.value).toBe('iPhone Speakers');

    // 3. Unmount cleans up all listeners with zero leaks
    const scansBeforeUnmount = listNativeAudioDevicesMock.mock.calls.length;
    unmountAllEffects();
    expect(unlistenSpy).toHaveBeenCalledTimes(2);
    expect(fakeDocument.listenerCount('visibilitychange')).toBe(0);
    expect(fakeWindow.listenerCount('focus')).toBe(0);
    expect(fakeMediaDevices.listenerCount('devicechange')).toBe(0);

    fakeDocument.dispatchEvent({ type: 'visibilitychange' });
    fakeWindow.dispatchEvent({ type: 'focus' });
    fakeMediaDevices.dispatchEvent({ type: 'devicechange' });
    await flushMicrotasks();
    expect(listNativeAudioDevicesMock.mock.calls.length).toBe(scansBeforeUnmount);
  });

  it('AUD-020: renders static slider <label htmlFor> without dynamic readouts, adds aria-valuetext, and drives meter ref imperatively via subscribeMeter', async () => {
    listenMock.mockResolvedValue(vi.fn());
    listNativeAudioDevicesMock.mockResolvedValue(iosCatalog('iRig USB'));

    const nativeLiveRigMod = await import('../../audio/nativeLiveRig');
    vi.spyOn(nativeLiveRigMod, 'listLiveRigDrivers').mockResolvedValue([
      { id: 'native', label: 'CoreAudio (iOS)' },
    ]);
    const rig = nativeLiveRigMod.getSharedNativeLiveRig();

    const { LiveInputPanel } = await import('./LiveInputPanel');
    const board = createDefaultPedalboard();
    let renderCount = 0;

    const renderPanel = () => {
      renderCount += 1;
      hookRuntime.index = 0;
      hookRuntime.effectIndex = 0;
      const outer = LiveInputPanel({ board }) as TreeElement;
      const NativeComp = outer.type as (props: { board: typeof board }) => ReactNode;
      const inner = NativeComp(outer.props as { board: typeof board });
      flushEffects();
      return inner;
    };

    const tree = renderPanel();
    await flushMicrotasks();

    // Verify all 3 sliders (trim, gate, volume) have static <label htmlFor> and aria-valuetext
    const labels = findElements(tree, (el) => el.type === 'label');
    const rangeInputs = findElements(tree, (el) => el.type === 'input' && el.props.type === 'range');
    expect(rangeInputs).toHaveLength(3);

    for (const input of rangeInputs) {
      const id = input.props.id as string;
      expect(typeof id).toBe('string');
      expect(input.props['aria-valuetext']).toBeTruthy();

      const matchingLabel = labels.find((l) => l.props.htmlFor === id);
      expect(matchingLabel).toBeDefined();
      // Label must NEVER contain dynamic readout spans (trimValue/gateValue/volumeValue)
      const nestedSpans = findElements(matchingLabel!, (el) => el.type === 'span');
      for (const s of nestedSpans) {
        const cls = String(s.props.className ?? '');
        expect(cls).not.toMatch(/trimValue|gateValue|volumeValue/);
      }
      // Range input must NOT be wrapped inside <label>
      expect(findElements(matchingLabel!, (el) => el.type === 'input')).toHaveLength(0);
    }

    // Readout spans sit beside sliders with aria-hidden="true"
    const readoutSpans = findElements(
      tree,
      (el) =>
        el.type === 'span' &&
        typeof el.props.className === 'string' &&
        /trimValue|gateValue|volumeValue/.test(el.props.className),
    );
    expect(readoutSpans).toHaveLength(3);
    for (const span of readoutSpans) {
      expect(span.props['aria-hidden']).toBe('true');
    }

    // Imperative meter DOM ref updates via subscribeMeter without re-rendering LiveInputPanel
    const meterFillEl = findElements(
      tree,
      (el) =>
        el.type === 'div' &&
        typeof el.props.className === 'string' &&
        el.props.className.includes('meterFill'),
    )[0];
    expect(meterFillEl).toBeDefined();

    const fakeMeterDom = {
      style: { transform: '' },
      classList: { toggle: vi.fn() },
    };
    const meterRef = hookRuntime.slots.find(
      (s): s is { current: unknown } => Boolean(s && typeof s === 'object' && 'current' in s && s.current === null),
    );
    // Assign fake DOM node to meterFillRef and re-run subscribe effect cleanly
    if (meterRef) meterRef.current = fakeMeterDom;
    // Locate meterFillRef via props.ref on React 19 element
    const elementRef = meterFillEl!.props.ref as { current: unknown } | undefined;
    if (elementRef) elementRef.current = fakeMeterDom;

    const rendersBeforeMeter = renderCount;
    const internalRig = rig as unknown as { emitMeter: (peak: number) => void };
    internalRig.emitMeter(0.99);

    expect(fakeMeterDom.style.transform).toMatch(/^scaleX\(/);
    expect(fakeMeterDom.classList.toggle).toHaveBeenCalledWith(expect.any(String), true);
    expect(renderCount).toBe(rendersBeforeMeter);
  });

  it('renders Enabled/Disabled switch labels, preserves globalRigEnabled via setGlobalRigBypassed when turned off, and forwards dontShowAgain from feedback modal', async () => {
    listenMock.mockResolvedValue(vi.fn());
    listNativeAudioDevicesMock.mockResolvedValue(iosCatalog('iRig USB'));

    const nativeLiveRigMod = await import('../../audio/nativeLiveRig');
    vi.spyOn(nativeLiveRigMod, 'listLiveRigDrivers').mockResolvedValue([
      { id: 'native', label: 'CoreAudio (iOS)' },
    ]);
    const rig = nativeLiveRigMod.getSharedNativeLiveRig();
    const confirmSpy = vi.spyOn(rig, 'confirmHeadphones').mockImplementation(() => {});
    const stopSpy = vi.spyOn(rig, 'stop').mockResolvedValue();
    const syncSpy = vi.spyOn(rig, 'syncBoard').mockResolvedValue();

    const board = createDefaultPedalboard();
    practiceStateMock = {
      globalRigEnabled: true,
      globalRigBypassed: false,
      activeRigId: 'british-ac10',
      savedRigs: [{ id: 'british-ac10', name: 'British Crunch', board }],
      workspaceMode: undefined,
    };

    const { LiveInputPanel } = await import('./LiveInputPanel');
    const renderPanel = () => {
      hookRuntime.index = 0;
      hookRuntime.effectIndex = 0;
      const outer = LiveInputPanel({ board }) as TreeElement;
      const NativeComp = outer.type as (props: { board: typeof board }) => ReactNode;
      const inner = NativeComp(outer.props as { board: typeof board });
      flushEffects();
      return inner;
    };

    // Idle state shows Disabled
    let tree = renderPanel();
    const offSwitch = findElements(
      tree,
      (el) => el.props.role === 'switch' && el.props.children === 'rig.live.disabled',
    )[0];
    expect(offSwitch).toBeDefined();
    expect(offSwitch!.props['aria-checked']).toBe(false);

    // Simulate live + awaiting feedback confirmation
    const internalRig = rig as unknown as {
      update: (patch: Record<string, unknown>) => void;
    };
    internalRig.update({ status: 'live', awaitingHeadphones: true });
    tree = renderPanel();

    const onSwitch = findElements(
      tree,
      (el) => el.props.role === 'switch' && el.props.children === 'rig.live.enabled',
    )[0];
    expect(onSwitch).toBeDefined();
    expect(onSwitch!.props['aria-checked']).toBe(true);

    // Check "Understood, do not show again" and confirm output
    const checkbox = findElements(
      tree,
      (el) => el.type === 'input' && el.props.type === 'checkbox',
    )[0];
    expect(checkbox).toBeDefined();
    (checkbox!.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    tree = renderPanel();

    const modal = findElements(tree, (el) => Boolean(el.props.footer))[0];
    expect(modal).toBeDefined();
    const footerBtns = findElements(
      modal!.props.footer as ReactNode,
      (el) => el.props.children === 'rig.live.headphonesConfirm',
    );
    expect(footerBtns).toHaveLength(1);
    (footerBtns[0]!.props.onClick as () => void)();
    expect(confirmSpy).toHaveBeenCalledWith({ dontShowAgain: true });

    // Turning off the rig while Use globally is ON sets globalRigBypassed(true) without clearing globalRigEnabled
    (onSwitch!.props.onClick as () => void)();
    await vi.dynamicImportSettled();
    await flushMicrotasks();
    expect(setGlobalRigBypassedMock).toHaveBeenCalledWith(true);
    expect(setGlobalRigEnabledMock).not.toHaveBeenCalledWith(false);

    internalRig.update({ status: 'idle', awaitingHeadphones: false });
    confirmSpy.mockRestore();
    stopSpy.mockRestore();
    syncSpy.mockRestore();
  });
});

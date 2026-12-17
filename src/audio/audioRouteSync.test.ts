import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_DEVICES_CHANGED_EVENT,
  AUDIO_ROUTE_CHANGED_EVENT,
  reconcileInputDeviceSelection,
  reconcileOutputDeviceSelection,
  subscribeAudioRouteChanges,
  type NativeAudioRouteChangeEvent,
} from './audioRouteSync';
import { NativeLiveRig } from './nativeLiveRig';
import { loadNativeAudioPrefs, saveNativeAudioPrefs, type NativeAudioDeviceList } from './nativeRhythmBridge';

const listenMock = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listenMock(...args),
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
      const listeners = map.get(ev.type);
      if (!listeners) return true;
      for (const fn of Array.from(listeners)) {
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
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
}

function makeIosCatalog(
  activeOutput: 'iRig USB' | 'iPhone Speakers',
  includeInactiveIrig = false,
): NativeAudioDeviceList {
  const outputs =
    activeOutput === 'iRig USB'
      ? [
          {
            name: 'iRig USB',
            displayName: 'iRig USB',
            backend: 'CoreAudio (iOS)',
            direction: 'duplex' as const,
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
            direction: 'output' as const,
            channels: 2,
            isDefault: true,
            isAudioInterface: false,
            isFractal: false,
          },
          ...(includeInactiveIrig
            ? [
                {
                  name: 'iRig USB',
                  displayName: 'iRig USB',
                  backend: 'CoreAudio (iOS)',
                  direction: 'duplex' as const,
                  channels: 2,
                  isDefault: false,
                  isAudioInterface: true,
                  isFractal: false,
                },
              ]
            : []),
        ];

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
      {
        name: 'iPhone Microphone',
        displayName: 'iPhone Microphone',
        backend: 'CoreAudio (iOS)',
        direction: 'input',
        channels: 1,
        isDefault: false,
        isAudioInterface: false,
        isFractal: false,
      },
    ],
    outputs,
    recommendedInput: 'iRig USB',
    recommendedOutput: activeOutput,
  };
}

const desktopCatalog: NativeAudioDeviceList = {
  driverBackend: 'CoreAudio',
  inputs: [
    { name: 'Fractal Audio AM4', channels: 4, isDefault: false, isAudioInterface: true, isFractal: true },
    { name: 'MacBook Pro Microphone', channels: 1, isDefault: true, isAudioInterface: false, isFractal: false },
  ],
  outputs: [
    { name: 'Fractal Audio AM4', channels: 4, isDefault: false, isAudioInterface: true, isFractal: true },
    { name: 'MacBook Pro Speakers', channels: 2, isDefault: true, isAudioInterface: false, isFractal: false },
  ],
  recommendedInput: 'Fractal Audio AM4',
  recommendedOutput: 'Fractal Audio AM4',
};

describe('audioRouteSync reconciliation', () => {
  it('reconciles stale iRig output to active iPhone Speakers on iOS catalogs even if iRig remains listed', () => {
    const speakerOnly = makeIosCatalog('iPhone Speakers', false);
    const speakerWithInactiveIrig = makeIosCatalog('iPhone Speakers', true);

    expect(reconcileOutputDeviceSelection('iRig USB', speakerOnly)).toBe('iPhone Speakers');
    expect(reconcileOutputDeviceSelection('iRig USB', speakerWithInactiveIrig)).toBe('iPhone Speakers');
  });

  it('reconciles explicit native audio:route-changed events over stale persisted output', () => {
    const event: NativeAudioRouteChangeEvent = {
      reason: 'override',
      activeInput: 'iRig USB',
      activeOutput: 'iPhone Speakers',
      outputIsHeadphones: false,
      catalog: makeIosCatalog('iPhone Speakers', true),
    };

    expect(reconcileOutputDeviceSelection('iRig USB', event.catalog, event)).toBe('iPhone Speakers');
    expect(reconcileInputDeviceSelection('iRig USB', event.catalog, event)).toBe('iRig USB');
  });

  it('preserves connected desktop interface picks and clears unplugged desktop devices', () => {
    expect(reconcileOutputDeviceSelection('Fractal Audio AM4', desktopCatalog)).toBe('Fractal Audio AM4');
    expect(reconcileOutputDeviceSelection('Focusrite Scarlett 2i2', desktopCatalog)).toBeNull();
    expect(reconcileInputDeviceSelection('Unplugged Interface', desktopCatalog)).toBeNull();
  });
});

describe('NativeLiveRig.reconcileAudioCatalog & subscribeAudioRouteChanges', () => {
  let fakeWindow: ReturnType<typeof makeEventTarget> & {
    localStorage: ReturnType<typeof makeStorage>;
    __TAURI_INTERNALS__?: Record<string, unknown>;
  };
  let fakeDocument: ReturnType<typeof makeEventTarget> & { visibilityState: DocumentVisibilityState };
  let fakeMediaDevices: ReturnType<typeof makeEventTarget>;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origNavigator = globalThis.navigator;
  const origCustomEvent = globalThis.CustomEvent;

  beforeEach(() => {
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
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'CustomEvent', { value: origCustomEvent, configurable: true, writable: true });
  });

  it('updates NativeLiveRig snapshot, localStorage, and shared audio prefs from iRig to iPhone Speakers', async () => {
    const rig = new NativeLiveRig();
    await rig.setOutputDevice('iRig USB');
    saveNativeAudioPrefs({ outputDevice: 'iRig USB' });

    expect(rig.getSnapshot().outputDevice).toBe('iRig USB');
    expect(fakeWindow.localStorage.getItem('gt_live_rig_output_device')).toBe('iRig USB');

    const speakerCatalog = makeIosCatalog('iPhone Speakers', true);
    rig.reconcileAudioCatalog(speakerCatalog, {
      reason: 'override',
      activeInput: 'iRig USB',
      activeOutput: 'iPhone Speakers',
      outputIsHeadphones: false,
      catalog: speakerCatalog,
    });

    expect(rig.getSnapshot().outputDevice).toBe('iPhone Speakers');
    expect(fakeWindow.localStorage.getItem('gt_live_rig_output_device')).toBe('iPhone Speakers');
    expect(loadNativeAudioPrefs().outputDevice).toBe('iPhone Speakers');
  });

  it('subscribes to native route and device hot-plug events, visibilitychange, focus, and devicechange, and cleans up on unsubscribe', async () => {
    const unlistenSpy = vi.fn();
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    listenMock.mockImplementation(
      async (eventName: string, cb: (ev: { payload: unknown }) => void) => {
        listeners.set(eventName, cb);
        return unlistenSpy;
      },
    );

    const onRouteEvent = vi.fn();
    const onDevicesChanged = vi.fn();
    const onDevicesMayHaveChanged = vi.fn();
    const unsubscribe = subscribeAudioRouteChanges({
      onRouteEvent,
      onDevicesChanged,
      onDevicesMayHaveChanged,
    });

    await vi.waitFor(() => {
      expect(listeners.has(AUDIO_ROUTE_CHANGED_EVENT)).toBe(true);
      expect(listeners.has(AUDIO_DEVICES_CHANGED_EVENT)).toBe(true);
    });

    // Hidden visibilitychange must NOT trigger refresh; visible MUST trigger refresh.
    fakeDocument.visibilityState = 'hidden';
    fakeDocument.dispatchEvent({ type: 'visibilitychange' });
    expect(onDevicesMayHaveChanged).toHaveBeenCalledTimes(0);

    fakeDocument.visibilityState = 'visible';
    fakeDocument.dispatchEvent({ type: 'visibilitychange' });
    fakeWindow.dispatchEvent({ type: 'focus' });
    fakeMediaDevices.dispatchEvent({ type: 'devicechange' });
    expect(onDevicesMayHaveChanged).toHaveBeenCalledTimes(3);

    const routePayload: NativeAudioRouteChangeEvent = {
      reason: 'override',
      activeInput: 'iRig USB',
      activeOutput: 'iPhone Speakers',
      outputIsHeadphones: false,
      catalog: makeIosCatalog('iPhone Speakers', false),
    };
    listeners.get(AUDIO_ROUTE_CHANGED_EVENT)?.({ payload: routePayload });
    expect(onRouteEvent).toHaveBeenCalledWith(routePayload);

    const hotplugCatalog = makeIosCatalog('iRig USB', true);
    listeners.get(AUDIO_DEVICES_CHANGED_EVENT)?.({ payload: hotplugCatalog });
    expect(onDevicesChanged).toHaveBeenCalledWith(hotplugCatalog);

    // Unsubscribe cleans up all DOM, mediaDevices, and both Tauri listeners.
    unsubscribe();
    expect(fakeDocument.listenerCount('visibilitychange')).toBe(0);
    expect(fakeWindow.listenerCount('focus')).toBe(0);
    expect(fakeMediaDevices.listenerCount('devicechange')).toBe(0);
    expect(unlistenSpy).toHaveBeenCalledTimes(2);

    // Late/post-unmount callbacks are ignored.
    listeners.get(AUDIO_ROUTE_CHANGED_EVENT)?.({ payload: routePayload });
    listeners.get(AUDIO_DEVICES_CHANGED_EVENT)?.({ payload: hotplugCatalog });
    expect(onRouteEvent).toHaveBeenCalledTimes(1);
    expect(onDevicesChanged).toHaveBeenCalledTimes(1);
  });

  it('immediately unregisters late-resolving Tauri listeners when unmounted before listen resolves', async () => {
    const unlistenSpy = vi.fn();
    const resolvers: Array<(fn: () => void) => void> = [];
    listenMock.mockImplementation(
      () =>
        new Promise<() => void>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const unsubscribe = subscribeAudioRouteChanges({ onDevicesMayHaveChanged: vi.fn() });
    await vi.waitFor(() => {
      expect(listenMock).toHaveBeenCalledTimes(2);
    });
    unsubscribe();

    for (const resolve of resolvers) resolve(unlistenSpy);
    await vi.waitFor(() => {
      expect(unlistenSpy).toHaveBeenCalledTimes(2);
    });
  });
});

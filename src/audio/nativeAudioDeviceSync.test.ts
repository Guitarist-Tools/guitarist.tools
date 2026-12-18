import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  LIVE_RIG_INPUT_DEVICE_KEY,
  LIVE_RIG_OUTPUT_DEVICE_KEY,
  readStoredLiveRigDevices,
  resolveExerciseAudioDevices,
} from './nativeAudioDeviceSync';
import { NativeLiveRig } from './nativeLiveRig';
import {
  hydrateNativeAudioPrefsFromDesktop,
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  type NativeAudioDeviceList,
} from './nativeRhythmBridge';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

function createFakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function createFakeWindow() {
  const listeners = new Map<string, Set<(ev: Event) => void>>();
  const localStorage = createFakeStorage();
  return {
    localStorage,
    __TAURI_INTERNALS__: {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: (type: string, cb: (ev: Event) => void) => {
      const set = listeners.get(type) ?? new Set();
      set.add(cb);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, cb: (ev: Event) => void) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (ev: Event) => {
      listeners.get(ev.type)?.forEach((cb) => cb(ev));
      return true;
    },
  };
}

const MAC_CATALOG: NativeAudioDeviceList = {
  driverBackend: 'CoreAudio',
  inputs: [
    { name: 'iRig USB', channels: 1, isDefault: true, isAudioInterface: true, isFractal: false },
    { name: 'MacBook Pro Microphone', channels: 1, isDefault: false, isAudioInterface: false, isFractal: false },
  ],
  outputs: [
    { name: 'iRig USB', channels: 2, isDefault: true, isAudioInterface: true, isFractal: false },
    { name: 'MacBook Pro Speakers', channels: 2, isDefault: false, isAudioInterface: false, isFractal: false },
  ],
  recommendedInput: 'iRig USB',
  recommendedOutput: 'iRig USB',
};

describe('nativeAudioDeviceSync & bidirectional Rig Builder / Exercises routing', () => {
  const origWindow = globalThis.window;
  const origCustomEvent = globalThis.CustomEvent;

  beforeEach(() => {
    vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'window', {
      value: createFakeWindow(),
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

  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 0));
    Object.defineProperty(globalThis, 'window', {
      value: origWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'CustomEvent', {
      value: origCustomEvent,
      configurable: true,
      writable: true,
    });
  });

  it('prefers Rig Builder iRig USB headphone output over stale MacBook Pro Speakers in audio-prefs and returns a heal patch', () => {
    const resolved = resolveExerciseAudioDevices(
      { inputDevice: null, outputDevice: 'MacBook Pro Speakers' },
      MAC_CATALOG,
      { inputDevice: 'iRig USB', outputDevice: 'iRig USB' },
    );

    expect(resolved.inputDevice).toBe('iRig USB');
    expect(resolved.outputDevice).toBe('iRig USB');
    expect(resolved.healPatch).toEqual({
      inputDevice: 'iRig USB',
      outputDevice: 'iRig USB',
    });
  });

  it('falls back to saved audio prefs when stored Rig Builder device is unplugged', () => {
    const resolved = resolveExerciseAudioDevices(
      { inputDevice: 'MacBook Pro Microphone', outputDevice: 'MacBook Pro Speakers' },
      MAC_CATALOG,
      { inputDevice: 'Disconnected Interface', outputDevice: 'Disconnected Interface' },
    );

    expect(resolved.inputDevice).toBe('MacBook Pro Microphone');
    expect(resolved.outputDevice).toBe('MacBook Pro Speakers');
    expect(resolved.healPatch).toBeNull();
  });

  it('syncs NativeLiveRig.setOutputDevice and setInputDevice into shared audio-prefs immediately', async () => {
    saveNativeAudioPrefs({ outputDevice: 'MacBook Pro Speakers' });
    const rig = new NativeLiveRig();

    await rig.setInputDevice('iRig USB');
    await rig.setOutputDevice('iRig USB');

    expect(loadNativeAudioPrefs()).toMatchObject({
      inputDevice: 'iRig USB',
      outputDevice: 'iRig USB',
    });
    expect(readStoredLiveRigDevices()).toEqual({
      inputDevice: 'iRig USB',
      outputDevice: 'iRig USB',
    });
    await vi.waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenCalledWith(
        'write_desktop_document',
        expect.objectContaining({
          docKey: 'audio-prefs',
          jsonContent: expect.stringContaining('"outputDevice":"iRig USB"'),
        }),
      );
    });
  });

  it('keeps NativeLiveRig updated when Settings changes outputDevice while ignoring monitor-only pref changes', () => {
    window.localStorage.setItem(LIVE_RIG_INPUT_DEVICE_KEY, 'iRig USB');
    window.localStorage.setItem(LIVE_RIG_OUTPUT_DEVICE_KEY, 'iRig USB');
    const rig = new NativeLiveRig();
    expect(rig.getSnapshot().outputDevice).toBe('iRig USB');

    // Toggling headphone monitor must not overwrite Rig Builder device keys with stale prefs.
    saveNativeAudioPrefs({ monitorEnabled: true });
    expect(rig.getSnapshot().outputDevice).toBe('iRig USB');

    // Explicit output change in Settings/Rhythm updates both shared prefs and Rig Builder snapshot.
    saveNativeAudioPrefs({ outputDevice: 'MacBook Pro Speakers' });
    expect(rig.getSnapshot().outputDevice).toBe('MacBook Pro Speakers');
    expect(readStoredLiveRigDevices().outputDevice).toBe('MacBook Pro Speakers');
  });

  it('prevents an in-flight hydrateNativeAudioPrefsFromDesktop from clobbering a newer in-session save', async () => {
    let resolveDiskRead: ((value: string) => void) | null = null;
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === 'read_desktop_document') {
        return new Promise<string>((resolve) => {
          resolveDiskRead = resolve;
        });
      }
      return Promise.resolve(undefined);
    });

    const hydratePromise = hydrateNativeAudioPrefsFromDesktop();
    await vi.waitFor(() => {
      expect(resolveDiskRead).not.toBeNull();
    });
    saveNativeAudioPrefs({ outputDevice: 'iRig USB' });
    resolveDiskRead!(JSON.stringify({ outputDevice: 'MacBook Pro Speakers' }));

    const result = await hydratePromise;
    expect(result.outputDevice).toBe('iRig USB');
    expect(loadNativeAudioPrefs().outputDevice).toBe('iRig USB');
  });
});

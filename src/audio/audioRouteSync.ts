import { resolveMatchingDeviceValue } from './audioDeviceFormatting';
import { isIosPlatform } from './nativeBufferDefaults';
import { isTauriRuntime, type NativeAudioDeviceList } from './nativeRhythmBridge';

/** Canonical Tauri event emitted by the native layer when the OS audio route changes (iOS). */
export const AUDIO_ROUTE_CHANGED_EVENT = 'audio:route-changed';

/** Canonical Tauri event emitted on desktop whenever OS audio hardware is plugged or unplugged. */
export const AUDIO_DEVICES_CHANGED_EVENT = 'audio:devices-changed';

/** Mirrors `AudioRouteChangeEvent` in `crates/rig-core/src/mobile_audio_route.rs`. */
export interface NativeAudioRouteChangeEvent {
  readonly reason: string;
  readonly activeInput: string | null;
  readonly activeOutput: string | null;
  readonly isUsbAudio?: boolean;
  readonly outputIsHeadphones: boolean;
  readonly catalog: NativeAudioDeviceList;
}

export interface AudioRouteChangeCallbacks {
  readonly onRouteEvent?: (event: NativeAudioRouteChangeEvent) => void;
  readonly onDevicesChanged?: (catalog: NativeAudioDeviceList) => void;
  readonly onDevicesMayHaveChanged: () => void;
}

/** Returns true when the catalog or runtime represents iOS `AVAudioSession` routing. */
export function isIosAudioCatalog(catalog: NativeAudioDeviceList | null | undefined): boolean {
  const backend = catalog?.driverBackend?.toLowerCase() ?? '';
  return backend.includes('ios') || isIosPlatform();
}

/** Returns the active OS output device name from a catalog (preferring `isDefault`). */
export function getActiveOutputFromCatalog(
  catalog: NativeAudioDeviceList | null | undefined,
): string | null {
  if (!catalog || catalog.outputs.length === 0) return null;
  return (
    catalog.outputs.find((d) => d.isDefault)?.name ??
    catalog.recommendedOutput ??
    catalog.outputs[0]?.name ??
    null
  );
}

/** Returns the active OS input device name from a catalog (preferring `isDefault`). */
export function getActiveInputFromCatalog(
  catalog: NativeAudioDeviceList | null | undefined,
): string | null {
  if (!catalog || catalog.inputs.length === 0) return null;
  return (
    catalog.inputs.find((d) => d.isDefault)?.name ??
    catalog.recommendedInput ??
    catalog.inputs[0]?.name ??
    null
  );
}

/**
 * Reconciles a persisted/selected output device against a fresh OS catalog and optional
 * native route-change event.
 *
 * - On an explicit OS route-change event, the active OS route always wins over stale picks.
 * - On iOS (`CoreAudio (iOS)`), `AVAudioSession.currentRoute.outputs` is authoritative, so
 *   switching to iPhone Speakers in iOS Settings/Control Center always supersedes stale `"iRig"`.
 * - On Desktop (macOS/Windows/Linux), explicit user choices stay selected while still connected
 *   and clear cleanly to `null` if the previously selected device was unplugged.
 */
export function reconcileOutputDeviceSelection(
  currentOutput: string | null,
  catalog: NativeAudioDeviceList | null | undefined,
  routeEvent?: NativeAudioRouteChangeEvent | null,
): string | null {
  if (routeEvent) {
    const eventCatalog = routeEvent.catalog ?? catalog;
    const rawActive =
      routeEvent.activeOutput?.trim() || getActiveOutputFromCatalog(eventCatalog) || null;
    if (!rawActive) return currentOutput;
    return resolveMatchingDeviceValue(eventCatalog?.outputs, rawActive) ?? rawActive;
  }

  if (!catalog || catalog.outputs.length === 0) return currentOutput;

  if (isIosAudioCatalog(catalog)) {
    return getActiveOutputFromCatalog(catalog);
  }

  if (!currentOutput) return null;
  return resolveMatchingDeviceValue(catalog.outputs, currentOutput);
}

/**
 * Reconciles a persisted/selected input device against a fresh OS catalog and optional
 * native route-change event, preserving connected selections and clearing unplugged devices.
 */
export function reconcileInputDeviceSelection(
  currentInput: string | null,
  catalog: NativeAudioDeviceList | null | undefined,
  routeEvent?: NativeAudioRouteChangeEvent | null,
): string | null {
  const effectiveCatalog = routeEvent?.catalog ?? catalog;
  if (!effectiveCatalog || effectiveCatalog.inputs.length === 0) return currentInput;

  if (currentInput) {
    const matched = resolveMatchingDeviceValue(effectiveCatalog.inputs, currentInput);
    if (matched) return matched;
  }

  if (routeEvent?.activeInput?.trim()) {
    return (
      resolveMatchingDeviceValue(effectiveCatalog.inputs, routeEvent.activeInput) ??
      routeEvent.activeInput.trim()
    );
  }

  return isIosAudioCatalog(effectiveCatalog) ? getActiveInputFromCatalog(effectiveCatalog) : null;
}

/**
 * Subscribes to all OS/browser signals that indicate audio routing or device inventory changed:
 * 1. Native Tauri `audio:route-changed` event (iOS `AVAudioSessionRouteChangeNotification`).
 * 2. App foreground resume (`document` `visibilitychange` -> `visible` and `window` `focus`).
 * 3. Web `navigator.mediaDevices` `devicechange` event.
 *
 * Returns a synchronous cleanup function that guarantees zero listener leaks on unmount.
 */
export function subscribeAudioRouteChanges(callbacks: AudioRouteChangeCallbacks): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let disposed = false;
  const unlistenNativeFns: Array<() => void> = [];

  const registerNativeUnlisten = (unlisten: (() => void) | null | undefined) => {
    if (!unlisten) return;
    if (disposed) {
      void Promise.resolve(unlisten()).catch(() => {});
    } else {
      unlistenNativeFns.push(unlisten);
    }
  };

  const handleVisibilityChange = () => {
    if (!disposed && document.visibilityState === 'visible') {
      callbacks.onDevicesMayHaveChanged();
    }
  };
  const handleFocus = () => {
    if (!disposed) {
      callbacks.onDevicesMayHaveChanged();
    }
  };
  const handleDeviceChange = () => {
    if (!disposed) {
      callbacks.onDevicesMayHaveChanged();
    }
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleFocus);

  const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (mediaDevices && typeof mediaDevices.addEventListener === 'function') {
    mediaDevices.addEventListener('devicechange', handleDeviceChange);
  }

  if (isTauriRuntime()) {
    void import('@tauri-apps/api/event')
      .then(({ listen }) => {
        if (disposed) return;
        void listen<NativeAudioRouteChangeEvent>(AUDIO_ROUTE_CHANGED_EVENT, (ev) => {
          if (disposed) return;
          if (callbacks.onRouteEvent && ev.payload) {
            callbacks.onRouteEvent(ev.payload);
          } else {
            callbacks.onDevicesMayHaveChanged();
          }
        })
          .then(registerNativeUnlisten)
          .catch(() => {});

        void listen<NativeAudioDeviceList>(AUDIO_DEVICES_CHANGED_EVENT, (ev) => {
          if (disposed) return;
          if (callbacks.onDevicesChanged && ev.payload) {
            callbacks.onDevicesChanged(ev.payload);
          } else {
            callbacks.onDevicesMayHaveChanged();
          }
        })
          .then(registerNativeUnlisten)
          .catch(() => {});
      })
      .catch(() => {
        // Non-critical if event plugin is unavailable in a stripped harness.
      });
  }

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('focus', handleFocus);
    if (mediaDevices && typeof mediaDevices.removeEventListener === 'function') {
      mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    }
    while (unlistenNativeFns.length > 0) {
      const fn = unlistenNativeFns.pop()!;
      void Promise.resolve(fn()).catch(() => {});
    }
  };
}

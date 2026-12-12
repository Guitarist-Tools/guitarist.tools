import { useSyncExternalStore } from 'react';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';

/** Minimum allowed native desktop UI zoom factor (75%). */
export const MIN_UI_SCALE = 0.75;
/** Maximum allowed native desktop UI zoom factor (150%). */
export const MAX_UI_SCALE = 1.5;
/** Default unscaled desktop UI zoom factor (100%). */
export const DEFAULT_UI_SCALE = 1.0;
/** Discrete zoom step increment (5%). */
export const UI_SCALE_STEP = 0.05;
/** Quick scale presets shown in Settings -> Appearance. */
export const UI_SCALE_PRESETS = [0.8, 0.9, 1.0, 1.15, 1.25, 1.5] as const;

const UI_SCALE_STORAGE_KEY = 'gt:ui-scale';
const WHEEL_ZOOM_STORAGE_KEY = 'gt:ui-wheel-zoom';
const HUD_DISMISS_MS = 1800;

export interface PersistedUiScalePrefs {
  readonly uiScale: number;
  readonly wheelZoomEnabled: boolean;
}

export interface UiScaleSnapshot {
  readonly scale: number;
  readonly wheelZoomEnabled: boolean;
  readonly isSupported: boolean;
  readonly hudVisible: boolean;
  readonly hudRevision: number;
}

export type UiZoomShortcutAction = 'in' | 'out' | 'reset';

/** Snaps a raw scale value to the nearest 5% increment and clamps it to `[0.75, 1.50]`. */
export function clampUiScale(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_UI_SCALE;
  const stepped = Math.round(raw / UI_SCALE_STEP) * UI_SCALE_STEP;
  const clamped = Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, stepped));
  return Math.round(clamped * 100) / 100;
}

/** Advances a scale value by `deltaSteps` increments of 5% within `[0.75, 1.50]`. */
export function stepUiScale(current: number, deltaSteps: number): number {
  return clampUiScale(current + deltaSteps * UI_SCALE_STEP);
}

/** Formats a scale factor (e.g. `1.15`) as an integer percentage label (`115%`). */
export function formatUiScalePercent(scale: number): string {
  return `${Math.round(clampUiScale(scale) * 100)}%`;
}

/** Returns true when running inside the native Desktop Tauri app (not Web or Mobile). */
export function isUiScaleSupported(): boolean {
  const caps = getRuntimeCapabilities();
  return caps.isDesktopApp && !caps.isMobileNativeApp;
}

/** Maps a global Cmd/Ctrl zoom keydown event to a zoom action, or null if unrelated. */
export function resolveUiZoomShortcut(event: KeyboardEvent): UiZoomShortcutAction | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null;
  if (!event.metaKey && !event.ctrlKey) return null;

  if (
    event.key === '+' ||
    event.key === '=' ||
    event.code === 'Equal' ||
    event.code === 'NumpadAdd'
  ) {
    return 'in';
  }
  if (
    event.key === '-' ||
    event.key === '_' ||
    event.code === 'Minus' ||
    event.code === 'NumpadSubtract'
  ) {
    return 'out';
  }
  if (
    !event.shiftKey &&
    (event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0')
  ) {
    return 'reset';
  }
  return null;
}

function readStoredScale(): number {
  if (typeof window === 'undefined') return DEFAULT_UI_SCALE;
  try {
    const raw = window.localStorage.getItem(UI_SCALE_STORAGE_KEY);
    if (raw === null) return DEFAULT_UI_SCALE;
    return clampUiScale(Number(raw));
  } catch {
    return DEFAULT_UI_SCALE;
  }
}

function readStoredWheelZoom(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(WHEEL_ZOOM_STORAGE_KEY);
    return raw === null ? true : raw !== 'false';
  } catch {
    return true;
  }
}

function persistLocalPrefs(scale: number, wheelZoomEnabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_SCALE_STORAGE_KEY, String(scale));
    window.localStorage.setItem(WHEEL_ZOOM_STORAGE_KEY, String(wheelZoomEnabled));
  } catch {
    // Ignore restricted localStorage environments; desktop JSON storage remains authoritative.
  }
}

let snapshot: UiScaleSnapshot = {
  scale: readStoredScale(),
  wheelZoomEnabled: readStoredWheelZoom(),
  isSupported: isUiScaleSupported(),
  hudVisible: false,
  hudRevision: 0,
};

const listeners = new Set<() => void>();
let hudTimerId: number | null = null;
let hudTimerPaused = false;
let mutationEpoch = 0;
let hydrated = false;
let isSyncing = false;
let pendingSync: PersistedUiScalePrefs | null = null;
let cachedInvoke: (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null = null;

async function getDesktopInvoke() {
  if (cachedInvoke) return cachedInvoke;
  const { invoke } = await import('@tauri-apps/api/core');
  cachedInvoke = invoke;
  return invoke;
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function clearHudTimer(): void {
  if (hudTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(hudTimerId);
    hudTimerId = null;
  }
}

function scheduleHudHide(): void {
  clearHudTimer();
  if (hudTimerPaused || typeof window === 'undefined') return;
  hudTimerId = window.setTimeout(() => {
    hudTimerId = null;
    if (!snapshot.hudVisible) return;
    snapshot = { ...snapshot, hudVisible: false };
    notify();
  }, HUD_DISMISS_MS);
}

/** Pauses HUD auto-dismiss while the user hovers or focuses controls inside the HUD pill. */
export function pauseUiScaleHudTimer(): void {
  hudTimerPaused = true;
  clearHudTimer();
}

/** Resumes HUD auto-dismiss once pointer and keyboard focus leave the HUD pill. */
export function resumeUiScaleHudTimer(): void {
  hudTimerPaused = false;
  if (snapshot.hudVisible) {
    scheduleHudHide();
  }
}

async function flushDesktopSync(): Promise<void> {
  if (isSyncing) return;
  isSyncing = true;
  try {
    const invoke = await getDesktopInvoke();
    while (pendingSync !== null) {
      const next = pendingSync;
      pendingSync = null;
      try {
        await invoke<PersistedUiScalePrefs>('set_ui_scale_prefs', {
          uiScale: next.uiScale,
          wheelZoomEnabled: next.wheelZoomEnabled,
        });
      } catch (error) {
        console.warn('Failed to sync desktop UI scale preferences:', error);
      }
    }
  } finally {
    isSyncing = false;
  }
}

function queueDesktopSync(uiScale: number, wheelZoomEnabled: boolean): void {
  if (!isUiScaleSupported()) return;
  pendingSync = { uiScale, wheelZoomEnabled };
  void flushDesktopSync();
}

function applyUpdate(
  nextScale: number,
  nextWheelZoomEnabled: boolean,
  showHud: boolean,
): void {
  const clamped = clampUiScale(nextScale);
  const supported = isUiScaleSupported();
  mutationEpoch += 1;

  snapshot = {
    scale: clamped,
    wheelZoomEnabled: nextWheelZoomEnabled,
    isSupported: supported,
    hudVisible: showHud && supported ? true : snapshot.hudVisible,
    hudRevision: showHud && supported ? snapshot.hudRevision + 1 : snapshot.hudRevision,
  };

  persistLocalPrefs(clamped, nextWheelZoomEnabled);
  if (showHud && supported) {
    scheduleHudHide();
  }
  notify();
  queueDesktopSync(clamped, nextWheelZoomEnabled);
}

/** Returns the current UI scale store snapshot. */
export function getUiScaleSnapshot(): UiScaleSnapshot {
  const supported = isUiScaleSupported();
  if (snapshot.isSupported !== supported) {
    snapshot = { ...snapshot, isSupported: supported };
  }
  return snapshot;
}

/** Subscribes a listener to UI scale store changes. */
export function subscribeUiScale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hydrates desktop UI scale preferences from the Rust backend on startup. */
export async function hydrateUiScale(): Promise<void> {
  const supported = isUiScaleSupported();
  if (snapshot.isSupported !== supported) {
    snapshot = { ...snapshot, isSupported: supported };
    notify();
  }
  if (!supported || hydrated) return;
  hydrated = true;

  const startEpoch = mutationEpoch;
  try {
    const invoke = await getDesktopInvoke();
    const persisted = await invoke<PersistedUiScalePrefs | null>('get_ui_scale_prefs');
    if (!persisted || mutationEpoch !== startEpoch) return;

    const clamped = clampUiScale(persisted.uiScale);
    const wheelEnabled = persisted.wheelZoomEnabled !== false;
    snapshot = {
      ...snapshot,
      scale: clamped,
      wheelZoomEnabled: wheelEnabled,
      isSupported: true,
    };
    persistLocalPrefs(clamped, wheelEnabled);
    notify();
  } catch (error) {
    console.warn('Failed to hydrate desktop UI scale preferences:', error);
  }
}

/** Sets the desktop UI scale factor and optionally flashes the transient HUD pill. */
export function setUiScale(scale: number, options?: { showHud?: boolean }): void {
  applyUpdate(scale, snapshot.wheelZoomEnabled, options?.showHud ?? false);
}

/** Increases desktop UI scale by one 5% step and flashes the transient HUD pill. */
export function zoomInUiScale(options?: { showHud?: boolean }): void {
  applyUpdate(
    stepUiScale(snapshot.scale, 1),
    snapshot.wheelZoomEnabled,
    options?.showHud ?? true,
  );
}

/** Decreases desktop UI scale by one 5% step and flashes the transient HUD pill. */
export function zoomOutUiScale(options?: { showHud?: boolean }): void {
  applyUpdate(
    stepUiScale(snapshot.scale, -1),
    snapshot.wheelZoomEnabled,
    options?.showHud ?? true,
  );
}

/** Resets desktop UI scale to 100% and optionally flashes the transient HUD pill. */
export function resetUiScale(options?: { showHud?: boolean }): void {
  applyUpdate(
    DEFAULT_UI_SCALE,
    snapshot.wheelZoomEnabled,
    options?.showHud ?? true,
  );
}

/** Enables or disables Ctrl/Cmd + Scrollwheel zooming on desktop. */
export function setWheelZoomEnabled(enabled: boolean): void {
  applyUpdate(snapshot.scale, enabled, false);
}

/** Immediately dismisses the transient zoom HUD pill. */
export function dismissUiScaleHud(): void {
  clearHudTimer();
  if (!snapshot.hudVisible) return;
  snapshot = { ...snapshot, hudVisible: false };
  notify();
}

/** React hook exposing native desktop UI scale state and actions. */
export function useUiScale() {
  const current = useSyncExternalStore(
    subscribeUiScale,
    getUiScaleSnapshot,
    getUiScaleSnapshot,
  );
  return {
    ...current,
    setScale: setUiScale,
    zoomIn: zoomInUiScale,
    zoomOut: zoomOutUiScale,
    resetScale: resetUiScale,
    setWheelZoomEnabled,
    dismissHud: dismissUiScaleHud,
  };
}

/** Resets module-level store state for isolated unit tests. */
export function resetUiScaleStoreForTests(): void {
  clearHudTimer();
  hudTimerPaused = false;
  hydrated = false;
  mutationEpoch = 0;
  pendingSync = null;
  isSyncing = false;
  snapshot = {
    scale: readStoredScale(),
    wheelZoomEnabled: readStoredWheelZoom(),
    isSupported: isUiScaleSupported(),
    hudVisible: false,
    hudRevision: 0,
  };
  notify();
}

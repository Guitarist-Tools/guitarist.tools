import type { NativeAudioDeviceList, NativeAudioPreferences } from './nativeRhythmBridge';

export const LIVE_RIG_INPUT_DEVICE_KEY = 'gt_live_rig_input_device';
export const LIVE_RIG_OUTPUT_DEVICE_KEY = 'gt_live_rig_output_device';

export interface StoredLiveRigDevices {
  readonly inputDevice: string | null;
  readonly outputDevice: string | null;
}

export interface ResolvedExerciseAudioDevices {
  readonly inputDevice: string | null;
  readonly outputDevice: string | null;
  readonly healPatch: Partial<Pick<NativeAudioPreferences, 'inputDevice' | 'outputDevice'>> | null;
}

function normalizeDeviceName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed !== 'auto' ? trimmed : null;
}

/** Reads a persisted Rig Builder input/output device selection from `localStorage`. */
export function readStoredLiveRigDevice(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeDeviceName(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

/** Persists or clears a Rig Builder input/output device selection in `localStorage`. */
export function writeStoredLiveRigDevice(key: string, device: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeDeviceName(device);
    if (normalized) {
      window.localStorage.setItem(key, normalized);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Non-critical storage error.
  }
}

/** Reads both persisted Rig Builder input and output device selections. */
export function readStoredLiveRigDevices(): StoredLiveRigDevices {
  return {
    inputDevice: readStoredLiveRigDevice(LIVE_RIG_INPUT_DEVICE_KEY),
    outputDevice: readStoredLiveRigDevice(LIVE_RIG_OUTPUT_DEVICE_KEY),
  };
}

/** Mirrors shared `NativeAudioPreferences` input/output updates into Rig Builder storage keys. */
export function syncStoredLiveRigDevices(
  patch: Partial<Pick<NativeAudioPreferences, 'inputDevice' | 'outputDevice'>>,
): void {
  if ('inputDevice' in patch) {
    writeStoredLiveRigDevice(LIVE_RIG_INPUT_DEVICE_KEY, patch.inputDevice ?? null);
  }
  if ('outputDevice' in patch) {
    writeStoredLiveRigDevice(LIVE_RIG_OUTPUT_DEVICE_KEY, patch.outputDevice ?? null);
  }
}

function pickAvailableDevice(
  candidates: readonly { name: string }[],
  preferred: string | null,
): string | null {
  if (!preferred) return null;
  return candidates.some((d) => d.name === preferred) ? preferred : null;
}

/**
 * Resolves the native input/output devices for exercises (`useLivePitch`, `NativeCoreAudioSync`)
 * while preventing stale `audio-prefs.json` entries from hijacking an active Rig Builder device
 * selection (e.g. keeping `iRig USB` headphones instead of falling back to `MacBook Pro Speakers`).
 */
export function resolveExerciseAudioDevices(
  prefs: Pick<NativeAudioPreferences, 'inputDevice' | 'outputDevice'>,
  list: Pick<NativeAudioDeviceList, 'inputs' | 'outputs' | 'recommendedInput' | 'recommendedOutput'>,
  storedLiveRigDevices: StoredLiveRigDevices = readStoredLiveRigDevices(),
): ResolvedExerciseAudioDevices {
  const rigIn = pickAvailableDevice(list.inputs, storedLiveRigDevices.inputDevice);
  const rigOut = pickAvailableDevice(list.outputs, storedLiveRigDevices.outputDevice);
  const prefIn = pickAvailableDevice(list.inputs, prefs.inputDevice);
  const prefOut = pickAvailableDevice(list.outputs, prefs.outputDevice);

  const inputDevice = rigIn ?? prefIn ?? list.recommendedInput ?? list.inputs[0]?.name ?? null;
  const outputDevice = rigOut ?? prefOut ?? list.recommendedOutput ?? list.outputs[0]?.name ?? null;

  const heal: Partial<Pick<NativeAudioPreferences, 'inputDevice' | 'outputDevice'>> = {};
  if (rigIn && rigIn !== prefs.inputDevice) {
    heal.inputDevice = rigIn;
  }
  if (rigOut && rigOut !== prefs.outputDevice) {
    heal.outputDevice = rigOut;
  }

  return {
    inputDevice,
    outputDevice,
    healPatch: Object.keys(heal).length > 0 ? heal : null,
  };
}

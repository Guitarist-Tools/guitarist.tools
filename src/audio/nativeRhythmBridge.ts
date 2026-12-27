import type { MetronomeSound } from '../domain/types';
import { syncStoredLiveRigDevices } from './nativeAudioDeviceSync';
import type { PolyTunerEngineConfig, PolyTunerSnapshot } from './polyTunerTypes';

export type NativeAudioDeviceDirection = 'input' | 'output' | 'duplex';

export interface NativeAudioDeviceInfo {
  name: string;
  displayName?: string;
  backend?: string;
  direction?: NativeAudioDeviceDirection;
  isVirtual?: boolean;
  isAdvanced?: boolean;
  rawId?: string | null;
  channels: number;
  isDefault: boolean;
  isAudioInterface?: boolean;
  isFractal: boolean;
}

export interface NativeAudioDeviceList {
  driverBackend?: string;
  inputs: NativeAudioDeviceInfo[];
  outputs: NativeAudioDeviceInfo[];
  recommendedInput: string | null;
  recommendedOutput: string | null;
}

export interface NativeAudioPreferences {
  inputDevice: string | null;
  outputDevice: string | null;
  channelMode: string;
  /** Optional low-latency guitar headphone passthrough during exercises (defaults to false). */
  monitorEnabled: boolean;
  /** Linear gain for guitar headphone monitoring (0.0..2.0, defaults to 1.0). */
  monitorGain: number;
}

const AUDIO_PREFS_KEY = 'guitarist_tools_native_audio_prefs_v1';
const AUDIO_PREFS_EVENT = 'guitarist-tools:native-audio-prefs-changed';
let cachedAudioPrefsRaw: string | null | undefined = undefined;
let cachedAudioPrefs: NativeAudioPreferences | null = null;
let localAudioPrefsRevision = 0;
let pendingAudioPrefsWrite: Promise<void> = Promise.resolve();

export function clampMonitorGain(gain: number): number {
  if (!Number.isFinite(gain)) return 1;
  return Math.round(Math.min(2, Math.max(0, gain)) * 100) / 100;
}

function normalizeAudioPrefs(parsed: Partial<NativeAudioPreferences> | null | undefined): NativeAudioPreferences {
  return {
    inputDevice:
      typeof parsed?.inputDevice === 'string' && parsed.inputDevice ? parsed.inputDevice : null,
    outputDevice:
      typeof parsed?.outputDevice === 'string' && parsed.outputDevice ? parsed.outputDevice : null,
    channelMode:
      typeof parsed?.channelMode === 'string' && parsed.channelMode ? parsed.channelMode : 'auto',
    monitorEnabled: parsed?.monitorEnabled === true,
    monitorGain:
      typeof parsed?.monitorGain === 'number' ? clampMonitorGain(parsed.monitorGain) : 1,
  };
}

/** Loads saved user preference for native audio interface, channel routing, and headphone monitor. */
export function loadNativeAudioPrefs(): NativeAudioPreferences {
  if (typeof window === 'undefined') {
    return normalizeAudioPrefs(null);
  }
  try {
    const raw = window.localStorage.getItem(AUDIO_PREFS_KEY);
    if (cachedAudioPrefs !== null && raw === cachedAudioPrefsRaw) {
      return cachedAudioPrefs;
    }
    cachedAudioPrefsRaw = raw;
    cachedAudioPrefs = raw
      ? normalizeAudioPrefs(JSON.parse(raw) as Partial<NativeAudioPreferences>)
      : normalizeAudioPrefs(null);
    return cachedAudioPrefs;
  } catch {
    return normalizeAudioPrefs(null);
  }
}

/** Subscribes to in-app changes to `NativeAudioPreferences` (e.g. toggling Headphone Monitor). */
export function subscribeNativeAudioPrefs(
  listener: (prefs: NativeAudioPreferences) => void,
): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<NativeAudioPreferences>).detail;
    listener(detail ?? loadNativeAudioPrefs());
  };
  window.addEventListener(AUDIO_PREFS_EVENT, handler);
  return () => {
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener(AUDIO_PREFS_EVENT, handler);
    }
  };
}

/** Saves user-selected native audio interface, channel routing, and headphone monitor preferences. */
export function saveNativeAudioPrefs(prefs: Partial<NativeAudioPreferences>): void {
  if (typeof window === 'undefined') return;
  try {
    const merged = normalizeAudioPrefs({
      ...loadNativeAudioPrefs(),
      ...prefs,
    });
    const serialized = JSON.stringify(merged);
    localAudioPrefsRevision += 1;
    cachedAudioPrefsRaw = serialized;
    cachedAudioPrefs = merged;
    window.localStorage.setItem(AUDIO_PREFS_KEY, serialized);
    syncStoredLiveRigDevices(prefs);
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent<NativeAudioPreferences>(AUDIO_PREFS_EVENT, { detail: merged }));
    }
    if (isTauriRuntime()) {
      pendingAudioPrefsWrite = pendingAudioPrefsWrite
        .then(async () => {
          const invoke = await getInvoke();
          await invoke('write_desktop_document', { docKey: 'audio-prefs', jsonContent: serialized });
        })
        .catch(() => {});
    }
  } catch {
    // Ignore storage quota errors
  }
}

/** Hydrates saved audio preferences from the Desktop data folder (`audio-prefs.json`) if present. */
export async function hydrateNativeAudioPrefsFromDesktop(): Promise<NativeAudioPreferences> {
  const local = loadNativeAudioPrefs();
  if (!isTauriRuntime()) return local;
  const revisionBeforeRead = localAudioPrefsRevision;
  try {
    const invoke = await getInvoke();
    const raw = await invoke<string | null>('read_desktop_document', { docKey: 'audio-prefs' });
    if (localAudioPrefsRevision !== revisionBeforeRead) {
      return loadNativeAudioPrefs();
    }
    if (!raw) return local;
    const hydrated = normalizeAudioPrefs(JSON.parse(raw) as Partial<NativeAudioPreferences>);
    const serialized = JSON.stringify(hydrated);
    cachedAudioPrefsRaw = serialized;
    cachedAudioPrefs = hydrated;
    window.localStorage.setItem(AUDIO_PREFS_KEY, serialized);
    return hydrated;
  } catch {
    return local;
  }
}

export interface HalLatencyReport {
  driverBackend?: string;
  sampleRate: number;
  bufferFrames: number;
  bufferMs: number;
  inputDeviceName: string;
  outputDeviceName: string;
  inputChannels: number;
  outputChannels: number;
  inputDeviceLatencyFrames: number;
  inputStreamLatencyFrames: number;
  inputSafetyOffsetFrames: number;
  outputDeviceLatencyFrames: number;
  outputStreamLatencyFrames: number;
  outputSafetyOffsetFrames: number;
  inputTotalMs: number;
  outputTotalMs: number;
  roundTripHardwareMs: number;
}

export interface NativeEngineStatus {
  running: boolean;
  metronomePlaying: boolean;
  channelMode: string;
  fineTrimMs: number;
  monitorEnabled?: boolean;
  monitorGain?: number;
  hal: HalLatencyReport | null;
}

export interface LoopbackTestResult {
  success: boolean;
  message: string;
  pingsMs: number[];
  medianRttMs: number;
  jitterMs: number;
  halReportedRttMs: number;
  residualTrimMs: number;
}

export interface RhythmDiagnosticSummary {
  wavPath: string;
  jsonPath: string;
  durationSecs: number;
  sampleRate: number;
  stepCount: number;
  attackCount: number;
  tracePoints: number;
  maxChannelPeaks: [number, number, number, number];
  maxSelectedPeak: number;
  maxFastEnv: number;
  threshold: number;
  bpm: number;
  channelMode: string;
}

export interface NativeFrameEvent {
  rms: number;
  peak: number;
  channelPeaks?: [number, number, number, number];
  audioTime: number;
}

export interface NativeAttackEvent {
  audioTime: number;
  rawAudioTime: number;
  strength: number;
}

export interface NativePitchEvent {
  midiNote: number;
  frequency: number;
  cents: number;
  clarity: number;
}

export interface NativeStepEvent {
  slotInBar: number;
  barIndex: number;
  audioTime: number;
  barStartTime: number;
  barDurationSec: number;
}

export type ClickSubdivision = '1/2' | '1/4' | '1/8' | '1/16';

export interface EngineStartConfig {
  inputDevice: string | null;
  outputDevice: string | null;
  bufferFrames: number;
  channelMode: string;
  bpm: number;
  threshold: number;
  soundType: MetronomeSound;
  accentSound?: MetronomeSound;
  fineTrimMs: number;
  clickSubdivision?: ClickSubdivision;
  clickPulses?: number[];
  pitchWindowMs?: number;
  minPitchHz?: number;
  onsetProfile?: 'guitar' | 'bass';
  monitorEnabled?: boolean;
  monitorGain?: number;
}

export interface EngineParamPatch {
  bpm?: number;
  threshold?: number;
  channelMode?: string;
  soundType?: MetronomeSound;
  accentSound?: MetronomeSound;
  fineTrimMs?: number;
  clickSubdivision?: ClickSubdivision;
  clickPulses?: number[];
  pitchWindowMs?: number;
  minPitchHz?: number;
  onsetProfile?: 'guitar' | 'bass';
  monitorEnabled?: boolean;
  monitorGain?: number;
}

/** Returns true when running inside the native Tauri Rust CoreAudio desktop application. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let cachedInvokePromise: Promise<(typeof import('@tauri-apps/api/core'))['invoke']> | null = null;

function getInvoke() {
  if (!cachedInvokePromise) {
    cachedInvokePromise = import('@tauri-apps/api/core').then((m) => m.invoke);
  }
  return cachedInvokePromise;
}

export async function listNativeAudioDevices(): Promise<NativeAudioDeviceList> {
  const invoke = await getInvoke();
  return invoke<NativeAudioDeviceList>('list_audio_devices');
}

// Starts and stops target one native engine and execute on separate worker threads.
let pendingLifecycle: Promise<unknown> = Promise.resolve();

function enqueueAudioLifecycle<T>(operation: () => Promise<T>): Promise<T> {
  const request = pendingLifecycle.then(operation);
  pendingLifecycle = request.catch(() => undefined);
  return request;
}

export function startNativeAudioEngine(config: EngineStartConfig): Promise<NativeEngineStatus> {
  return enqueueAudioLifecycle(async () => {
    const invoke = await getInvoke();
    return invoke<NativeEngineStatus>('start_audio_engine', { config });
  });
}

export function stopNativeAudioEngine(): Promise<void> {
  return enqueueAudioLifecycle(async () => {
    const invoke = await getInvoke();
    await invoke('stop_audio_engine');
  });
}

export async function setNativeMetronomeRunning(playing: boolean): Promise<void> {
  const invoke = await getInvoke();
  await invoke('set_metronome_running', { playing });
}

export async function updateNativeAudioParams(patch: EngineParamPatch): Promise<void> {
  const invoke = await getInvoke();
  await invoke('update_audio_params', { patch });
}

export async function configureNativeAudioTuner(
  active: boolean,
  cfg: PolyTunerEngineConfig,
): Promise<void> {
  const invoke = await getInvoke();
  await invoke('configure_audio_tuner', {
    active,
    targets: cfg.targets,
    a4Hz: cfg.a4Hz,
    mode: cfg.mode,
  });
}

export async function setLiveRigTunerActive(active: boolean): Promise<void> {
  const invoke = await getInvoke();
  await invoke('live_rig_set_tuner_active', { active });
}

export async function configureLiveRigTuner(cfg: PolyTunerEngineConfig): Promise<void> {
  const invoke = await getInvoke();
  await invoke('live_rig_configure_tuner', {
    targets: cfg.targets,
    a4Hz: cfg.a4Hz,
    mode: cfg.mode,
  });
}

export async function setLiveRigTunerMute(muted: boolean): Promise<void> {
  const invoke = await getInvoke();
  await invoke('live_rig_set_tuner_mute', { muted });
}

export async function getLiveRigTunerSnapshot(): Promise<PolyTunerSnapshot | null> {
  const invoke = await getInvoke();
  return invoke<PolyTunerSnapshot | null>('live_rig_tuner_snapshot');
}

export async function runNativeLoopbackTest(): Promise<LoopbackTestResult> {
  const invoke = await getInvoke();
  return invoke<LoopbackTestResult>('run_loopback_test');
}

export async function startRhythmDiagnostics(
  patternId: string,
  durationSecs = 10,
): Promise<void> {
  const invoke = await getInvoke();
  await invoke('start_rhythm_diagnostics', { patternId, durationSecs });
}

export async function stopRhythmDiagnostics(): Promise<RhythmDiagnosticSummary> {
  const invoke = await getInvoke();
  return invoke<RhythmDiagnosticSummary>('stop_rhythm_diagnostics');
}

export async function subscribeNativeAudioEvents(handlers: {
  onFrame?: (e: NativeFrameEvent) => void;
  onAttack?: (e: NativeAttackEvent) => void;
  onStep?: (e: NativeStepEvent) => void;
  onPitch?: (e: NativePitchEvent | null) => void;
  onPolyTuner?: (e: PolyTunerSnapshot) => void;
  onRecovered?: (status: NativeEngineStatus) => void;
  onError?: (message: string) => void;
}): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  const promises: Promise<() => void>[] = [];
  if (handlers.onFrame) {
    promises.push(listen<NativeFrameEvent>('rhythm:frame', (ev) => handlers.onFrame?.(ev.payload)));
  }
  if (handlers.onAttack) {
    promises.push(listen<NativeAttackEvent>('rhythm:attack', (ev) => handlers.onAttack?.(ev.payload)));
  }
  if (handlers.onStep) {
    promises.push(listen<NativeStepEvent>('rhythm:step', (ev) => handlers.onStep?.(ev.payload)));
  }
  if (handlers.onPitch) {
    promises.push(listen<NativePitchEvent | null>('rhythm:pitch', (ev) => handlers.onPitch?.(ev.payload)));
  }
  if (handlers.onPolyTuner) {
    promises.push(
      listen<PolyTunerSnapshot>('rhythm:poly-tuner', (ev) => handlers.onPolyTuner?.(ev.payload)),
    );
  }
  if (handlers.onRecovered) {
    promises.push(
      listen<NativeEngineStatus>('rhythm:recovered', (ev) => handlers.onRecovered?.(ev.payload)),
    );
  }
  if (handlers.onError) {
    promises.push(listen<string>('rhythm:error', (ev) => handlers.onError?.(ev.payload)));
  }
  const settled = await Promise.allSettled(promises);
  const unsubs: Array<() => void> = [];
  let firstError: unknown = null;
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      unsubs.push(outcome.value);
    } else if (firstError === null) {
      firstError = outcome.reason;
    }
  }
  if (firstError !== null) {
    unsubs.forEach((fn) => {
      void Promise.resolve(fn()).catch(() => {});
    });
    throw firstError;
  }
  return () => {
    unsubs.forEach((fn) => {
      void Promise.resolve(fn()).catch(() => {});
    });
  };
}

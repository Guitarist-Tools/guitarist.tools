import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import {
  DEFAULT_JAM_SETTINGS,
  JAM_ROLE_OPTIONS,
  type JamEngineStatus,
  type JamMetricsEvent,
  type JamParamPatch,
  type JamRole,
  type JamSessionSettings,
  type JamStartConfig,
} from './types';

const JAM_SETTINGS_STORAGE_KEY = 'guitarist_tools_jam_settings_v1';
const VALID_ROLE_SET = new Set<string>(JAM_ROLE_OPTIONS.map((opt) => opt.id));

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/** Normalizes persisted Jam settings from localStorage with safe defaults and bounds. */
export function normalizeJamSettings(raw: unknown): JamSessionSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_JAM_SETTINGS;
  const obj = raw as Record<string, unknown>;
  const role: JamRole =
    typeof obj.role === 'string' && VALID_ROLE_SET.has(obj.role)
      ? (obj.role as JamRole)
      : DEFAULT_JAM_SETTINGS.role;
  const prompt =
    typeof obj.prompt === 'string' && obj.prompt.trim().length > 0
      ? obj.prompt.slice(0, 240)
      : DEFAULT_JAM_SETTINGS.prompt;

  return {
    prompt,
    role,
    inputGainDb: clamp(obj.inputGainDb, -12, 24, DEFAULT_JAM_SETTINGS.inputGainDb),
    dryMonitorLevel: clamp(obj.dryMonitorLevel, 0, 1.5, DEFAULT_JAM_SETTINGS.dryMonitorLevel),
    accompanimentLevel: clamp(obj.accompanimentLevel, 0, 1.5, DEFAULT_JAM_SETTINGS.accompanimentLevel),
    temperature: clamp(obj.temperature, 0.5, 1.5, DEFAULT_JAM_SETTINGS.temperature),
    topK: Math.round(clamp(obj.topK, 5, 100, DEFAULT_JAM_SETTINGS.topK)),
    cfgMusiccoca: clamp(obj.cfgMusiccoca, 0, 4, DEFAULT_JAM_SETTINGS.cfgMusiccoca),
    cfgAudio: clamp(obj.cfgAudio, 0, 2, DEFAULT_JAM_SETTINGS.cfgAudio),
    cfgRole: clamp(obj.cfgRole, 0, 4, DEFAULT_JAM_SETTINGS.cfgRole),
  };
}

export function loadJamSettings(): JamSessionSettings {
  try {
    const raw = window.localStorage.getItem(JAM_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_JAM_SETTINGS;
    return normalizeJamSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_JAM_SETTINGS;
  }
}

export function saveJamSettings(settings: JamSessionSettings): void {
  try {
    window.localStorage.setItem(JAM_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
}

export async function getJamEngineStatus(): Promise<JamEngineStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<JamEngineStatus>('get_jam_engine_status');
}

export async function setupJamEngine(): Promise<JamEngineStatus> {
  const invoke = await getInvoke();
  return invoke<JamEngineStatus>('setup_jam_engine');
}

export async function startJamSession(config: JamStartConfig): Promise<JamEngineStatus> {
  const invoke = await getInvoke();
  return invoke<JamEngineStatus>('start_jam_session', { config });
}

export async function updateJamParams(patch: JamParamPatch): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke<void>('update_jam_params', { patch });
}

export async function resetJamContext(): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke<void>('reset_jam_context');
}

export async function stopJamSession(unloadModel = false): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke<void>('stop_jam_session', { unloadModel });
}

export async function subscribeJamMetrics(
  onMetrics: (event: JamMetricsEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<JamMetricsEvent>('jam:metrics', (ev) => onMetrics(ev.payload));
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

export async function subscribeJamSetupLogs(
  onLog: (line: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<string>('jam:setup-log', (ev) => onLog(ev.payload));
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

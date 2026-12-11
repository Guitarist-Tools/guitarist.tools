import { isTauriRuntime } from './nativeRhythmBridge';

export type LocalModelCategory = 'core-separation' | 'ultra-separation' | 'ai-jam';

export const MAGENTA_MRT3_MODEL_ID = 'magenta_mrt3_base';
export const MAGENTA_MRT3_Q8_CB8_MODEL_ID = 'magenta_mrt3_q8_cb8';
export const MAGENTA_MRT3_Q6_MODEL_ID = 'magenta_mrt3_q6';
export const MAGENTA_MRT3_MIXED_MODEL_ID = 'magenta_mrt3_mixed';
export const MAGENTA_MRT3_Q4_MODEL_ID = 'magenta_mrt3_q4';

export type JamModelId =
  | typeof MAGENTA_MRT3_Q8_CB8_MODEL_ID
  | typeof MAGENTA_MRT3_Q6_MODEL_ID
  | typeof MAGENTA_MRT3_MIXED_MODEL_ID
  | typeof MAGENTA_MRT3_Q4_MODEL_ID
  | typeof MAGENTA_MRT3_MODEL_ID;

export function isJamModelId(value: unknown): value is JamModelId {
  return (
    value === MAGENTA_MRT3_Q8_CB8_MODEL_ID ||
    value === MAGENTA_MRT3_Q6_MODEL_ID ||
    value === MAGENTA_MRT3_MIXED_MODEL_ID ||
    value === MAGENTA_MRT3_Q4_MODEL_ID ||
    value === MAGENTA_MRT3_MODEL_ID
  );
}

export interface LocalModelStatus {
  readonly id: string;
  readonly name: string;
  readonly category: LocalModelCategory;
  readonly description: string;
  readonly approxSizeMb: number;
  readonly recommended: boolean;
  readonly supported: boolean;
  readonly platformNote: string | null;
  readonly installed: boolean;
  readonly installedBytes: number;
}

export interface StandaloneEnvironmentSummary {
  readonly ffmpegBundled: boolean;
  readonly modelsCacheDir: string;
  readonly totalInstalledBytes: number;
  readonly models: readonly LocalModelStatus[];
}

export interface ModelDownloadProgress {
  readonly id: string;
  readonly status: string;
  readonly completed: number;
  readonly total: number;
  readonly percent: number | null;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Lists all curated local AI models and bundled sidecar availability on Desktop. */
export async function listLocalModels(): Promise<StandaloneEnvironmentSummary | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<StandaloneEnvironmentSummary>('list_local_models');
}

/** Downloads a curated model directly into `<app_data_dir>/models_cache/` with live progress events. */
export async function downloadLocalModel(modelId: string): Promise<LocalModelStatus> {
  const invoke = await getInvoke();
  return invoke<LocalModelStatus>('download_local_model', { modelId });
}

/** Removes a downloaded local model's weight files from disk to reclaim space. */
export async function deleteLocalModel(modelId: string): Promise<LocalModelStatus> {
  const invoke = await getInvoke();
  return invoke<LocalModelStatus>('delete_local_model', { modelId });
}

/** Subscribes to live `models:download-progress` Tauri events for model and runtime pack downloads. */
export async function subscribeModelDownloadProgress(
  onProgress: (event: ModelDownloadProgress) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<ModelDownloadProgress>('models:download-progress', (ev) =>
    onProgress(ev.payload),
  );
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

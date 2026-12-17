import { useSyncExternalStore } from 'react';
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

// Native downloads continue when Settings or AI Jam unmounts. Rejoin an
// existing operation on return, then read the inventory again on completion.
type ModelOperation = { readonly kind: 'download' | 'remove'; readonly result: Promise<LocalModelStatus> };
let operations = new Map<string, ModelOperation>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useModelOperations(): ReadonlyMap<string, ModelOperation> {
  return useSyncExternalStore(subscribe, () => operations);
}

function updateOperation(modelId: string, operation?: ModelOperation) {
  operations = new Map(operations);
  if (operation) operations.set(modelId, operation);
  else operations.delete(modelId);
  listeners.forEach(listener => listener());
}

function changeModel(modelId: string, kind: ModelOperation['kind']): Promise<LocalModelStatus> {
  const active = operations.get(modelId);
  if (active?.kind === kind) return active.result;
  if (active) return Promise.reject(new Error('Another operation is in progress for this model.'));
  const command = kind === 'download' ? 'download_local_model' : 'delete_local_model';
  const result = getInvoke()
    .then(invoke => invoke<LocalModelStatus>(command, { modelId }))
    .finally(() => updateOperation(modelId));
  updateOperation(modelId, { kind, result });
  return result;
}

/** Downloads a curated model directly into `<app_data_dir>/models_cache/` with live progress events. */
export async function downloadLocalModel(modelId: string): Promise<LocalModelStatus> {
  return changeModel(modelId, 'download');
}

/** Removes a downloaded local model's weight files from disk to reclaim space. */
export async function deleteLocalModel(modelId: string): Promise<LocalModelStatus> {
  return changeModel(modelId, 'remove');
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

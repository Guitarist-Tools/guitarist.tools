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

export type ModelOperationKind = 'download' | 'remove';

export interface ModelOperation {
  readonly kind: ModelOperationKind;
  readonly result: Promise<LocalModelStatus>;
}

export interface ModelOperationFailure {
  readonly modelId: string;
  readonly kind: ModelOperationKind;
  readonly error: unknown;
  readonly promise: Promise<LocalModelStatus>;
}

/** Typed conflict error thrown when a different operation is already running for a model. */
export class ModelOperationInProgressError extends Error {
  readonly code = 'model_operation_in_progress' as const;
  readonly modelId: string;
  readonly activeKind: ModelOperationKind;

  constructor(modelId: string, activeKind: ModelOperationKind) {
    super(`Operation "${activeKind}" is already in progress for model "${modelId}".`);
    this.name = 'ModelOperationInProgressError';
    this.modelId = modelId;
    this.activeKind = activeKind;
  }
}

/** Type guard for {@link ModelOperationInProgressError}. */
export function isModelOperationInProgressError(
  error: unknown,
): error is ModelOperationInProgressError {
  return error instanceof ModelOperationInProgressError;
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

// Native model operations continue across route unmounts. Keep operation state,
// latest download progress, and a settlement revision at module scope so views
// rejoin seamlessly without triggering extra disk scans on operation start.
let operations: ReadonlyMap<string, ModelOperation> = new Map();
let progressById: ReadonlyMap<string, ModelDownloadProgress> = new Map();
let completedRevision = 0;

const operationListeners = new Set<() => void>();
const progressListeners = new Set<() => void>();
const completedListeners = new Set<() => void>();
const failureListeners = new Set<(failure: ModelOperationFailure) => void>();

let progressUnlisten: (() => void) | null = null;
let progressSubscriptionActive = false;
let progressSubscriptionToken = 0;

function notifySet(set: ReadonlySet<() => void>): void {
  set.forEach((listener) => listener());
}

function subscribeOperations(listener: () => void): () => void {
  operationListeners.add(listener);
  return () => {
    operationListeners.delete(listener);
  };
}

function subscribeProgress(listener: () => void): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

function subscribeCompletedRevision(listener: () => void): () => void {
  completedListeners.add(listener);
  return () => {
    completedListeners.delete(listener);
  };
}

/** Subscribes to active in-flight model downloads and removals. */
export function useModelOperations(): ReadonlyMap<string, ModelOperation> {
  return useSyncExternalStore(subscribeOperations, () => operations);
}

/** Subscribes to the latest download progress event per active downloading model ID. */
export function useModelDownloadProgress(): ReadonlyMap<string, ModelDownloadProgress> {
  return useSyncExternalStore(subscribeProgress, () => progressById);
}

/** Subscribes to a monotonic counter that increments only when a model operation settles. */
export function useModelCompletedRevision(): number {
  return useSyncExternalStore(subscribeCompletedRevision, () => completedRevision);
}

/** Subscribes to failed model operations (including ones initiated from another mounted view). */
export function subscribeModelOperationFailure(
  listener: (failure: ModelOperationFailure) => void,
): () => void {
  failureListeners.add(listener);
  return () => {
    failureListeners.delete(listener);
  };
}

function handleDownloadProgress(event: ModelDownloadProgress): void {
  if (operations.get(event.id)?.kind !== 'download') return;
  const next = new Map(progressById);
  next.set(event.id, event);
  progressById = next;
  notifySet(progressListeners);
}

function ensureProgressListener(): void {
  if (progressSubscriptionActive || operations.size === 0) return;
  progressSubscriptionActive = true;
  const token = ++progressSubscriptionToken;
  void subscribeModelDownloadProgress(handleDownloadProgress)
    .then((unlisten) => {
      if (token !== progressSubscriptionToken || operations.size === 0) {
        unlisten();
        return;
      }
      progressUnlisten = unlisten;
    })
    .catch(() => {
      if (token === progressSubscriptionToken) {
        progressSubscriptionActive = false;
      }
    });
}

function stopProgressListener(): void {
  progressSubscriptionToken += 1;
  progressSubscriptionActive = false;
  if (progressUnlisten) {
    const unlisten = progressUnlisten;
    progressUnlisten = null;
    unlisten();
  }
}

function startOperation(modelId: string, operation: ModelOperation): void {
  const nextOps = new Map(operations);
  nextOps.set(modelId, operation);
  operations = nextOps;
  ensureProgressListener();
  notifySet(operationListeners);
}

function finishOperation(modelId: string): void {
  const nextOps = new Map(operations);
  nextOps.delete(modelId);
  operations = nextOps;

  if (progressById.has(modelId)) {
    const nextProgress = new Map(progressById);
    nextProgress.delete(modelId);
    progressById = nextProgress;
    notifySet(progressListeners);
  }

  if (operations.size === 0) {
    stopProgressListener();
  }

  completedRevision += 1;
  notifySet(operationListeners);
  notifySet(completedListeners);
}

function changeModel(modelId: string, kind: ModelOperationKind): Promise<LocalModelStatus> {
  const active = operations.get(modelId);
  if (active?.kind === kind) return active.result;
  if (active) {
    return Promise.reject(new ModelOperationInProgressError(modelId, active.kind));
  }

  const command = kind === 'download' ? 'download_local_model' : 'delete_local_model';
  const rawResult = getInvoke().then((invoke) => invoke<LocalModelStatus>(command, { modelId }));
  const result = rawResult.then(
    (status) => {
      finishOperation(modelId);
      return status;
    },
    (error: unknown) => {
      finishOperation(modelId);
      const failure: ModelOperationFailure = { modelId, kind, error, promise: result };
      failureListeners.forEach((listener) => listener(failure));
      throw error;
    },
  );
  startOperation(modelId, { kind, result });
  return result;
}

/** Downloads a curated model directly into `<app_data_dir>/models_cache/` with live progress events. */
export function downloadLocalModel(modelId: string): Promise<LocalModelStatus> {
  return changeModel(modelId, 'download');
}

/** Removes a downloaded local model's weight files from disk to reclaim space. */
export function deleteLocalModel(modelId: string): Promise<LocalModelStatus> {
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

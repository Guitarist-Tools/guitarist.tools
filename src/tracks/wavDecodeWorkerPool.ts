import {
  DEFAULT_WAV_PEAK_BARS,
  type DecodedWavChannels,
} from './wavFastDecode';

interface WorkerDecodeResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly sampleRate?: number;
  readonly channels?: readonly Float32Array<ArrayBuffer>[];
  readonly peaks?: Float32Array<ArrayBuffer>;
  readonly error?: string;
}

export interface MinimalDecodeWorker {
  onmessage: ((event: MessageEvent<WorkerDecodeResponse>) => void) | null;
  onerror: ((event: Event) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

interface PendingTask {
  readonly id: number;
  readonly buffer: ArrayBuffer;
  readonly peakBars: number;
  readonly signal?: AbortSignal;
  readonly resolve: (value: DecodedWavChannels | null) => void;
  readonly reject: (reason: unknown) => void;
  readonly onAbort?: () => void;
}

interface WorkerSlot {
  readonly worker: MinimalDecodeWorker;
  busy: boolean;
  activeTask: PendingTask | null;
}

const DEFAULT_MAX_WORKERS = 4;
const DEFAULT_IDLE_TERMINATE_MS = 15_000;

function createAbortError(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('Aborted', 'AbortError');
  }
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function defaultWorkerFactory(): MinimalDecodeWorker {
  return new Worker(new URL('./wavDecode.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as MinimalDecodeWorker;
}

/**
 * Bounded pool of ES-module Web Workers for off-main-thread PCM WAV decoding.
 * Workers spawn lazily up to `maxWorkers` and auto-terminate after idle periods.
 */
export class WavDecodeWorkerPool {
  private readonly maxWorkers: number;
  private readonly idleTerminateMs: number;
  private readonly createWorker: () => MinimalDecodeWorker;
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PendingTask[] = [];
  private nextTaskId = 1;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disabled = false;

  constructor(options?: {
    readonly maxWorkers?: number;
    readonly idleTerminateMs?: number;
    readonly workerFactory?: () => MinimalDecodeWorker;
  }) {
    this.maxWorkers = Math.max(1, options?.maxWorkers ?? DEFAULT_MAX_WORKERS);
    this.idleTerminateMs = Math.max(0, options?.idleTerminateMs ?? DEFAULT_IDLE_TERMINATE_MS);
    this.createWorker = options?.workerFactory ?? defaultWorkerFactory;
  }

  /** Transfers a validated PCM WAV `ArrayBuffer` to a worker for single-pass decode + peak scan. */
  decode(
    buffer: ArrayBuffer,
    peakBars = DEFAULT_WAV_PEAK_BARS,
    signal?: AbortSignal,
  ): Promise<DecodedWavChannels | null> {
    if (signal?.aborted) return Promise.reject(createAbortError());
    if (this.disabled) return Promise.resolve(null);

    return new Promise<DecodedWavChannels | null>((resolve, reject) => {
      const task: PendingTask = {
        id: this.nextTaskId++,
        buffer,
        peakBars,
        signal,
        resolve,
        reject,
        onAbort: signal
          ? () => {
              this.cancelQueuedTask(task);
            }
          : undefined,
      };
      if (signal && task.onAbort) {
        signal.addEventListener('abort', task.onAbort, { once: true });
      }
      this.queue.push(task);
      this.drainQueue();
    });
  }

  /** Terminates all pooled workers immediately and cancels pending tasks. */
  dispose(): void {
    this.clearIdleTimer();
    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.cleanupTaskListener(task);
      task.resolve(null);
    }
    for (const slot of this.slots) {
      if (slot.activeTask) {
        this.cleanupTaskListener(slot.activeTask);
        slot.activeTask.resolve(null);
        slot.activeTask = null;
      }
      this.terminateWorkerSafely(slot.worker);
    }
    this.slots.length = 0;
  }

  get activeWorkerCount(): number {
    return this.slots.length;
  }

  private cancelQueuedTask(task: PendingTask): void {
    const idx = this.queue.indexOf(task);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
      this.cleanupTaskListener(task);
      task.reject(createAbortError());
      this.scheduleIdleCleanupIfQuiet();
    }
  }

  private cleanupTaskListener(task: PendingTask): void {
    if (task.signal && task.onAbort) {
      task.signal.removeEventListener('abort', task.onAbort);
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleCleanupIfQuiet(): void {
    if (this.queue.length > 0 || this.slots.some((s) => s.busy) || this.slots.length === 0) {
      return;
    }
    if (this.idleTerminateMs === 0) return;
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.queue.length === 0 && this.slots.every((s) => !s.busy)) {
        this.dispose();
      }
    }, this.idleTerminateMs);
  }

  private acquireSlot(): WorkerSlot | null {
    const idle = this.slots.find((slot) => !slot.busy);
    if (idle) return idle;
    if (this.slots.length >= this.maxWorkers) return null;

    let worker: MinimalDecodeWorker;
    try {
      worker = this.createWorker();
    } catch {
      this.disabled = true;
      return null;
    }

    const slot: WorkerSlot = { worker, busy: false, activeTask: null };
    worker.onmessage = (event) => this.handleWorkerMessage(slot, event.data);
    worker.onerror = () => this.handleWorkerError(slot);
    this.slots.push(slot);
    return slot;
  }

  private drainQueue(): void {
    this.clearIdleTimer();
    while (this.queue.length > 0) {
      const slot = this.acquireSlot();
      if (!slot) {
        if (this.disabled) {
          while (this.queue.length > 0) {
            const task = this.queue.shift()!;
            this.cleanupTaskListener(task);
            task.resolve(null);
          }
        }
        return;
      }
      const task = this.queue.shift()!;
      if (task.signal?.aborted) {
        this.cleanupTaskListener(task);
        task.reject(createAbortError());
        continue;
      }
      slot.busy = true;
      slot.activeTask = task;
      try {
        slot.worker.postMessage(
          { id: task.id, buffer: task.buffer, peakBars: task.peakBars },
          [task.buffer],
        );
      } catch {
        slot.busy = false;
        slot.activeTask = null;
        this.cleanupTaskListener(task);
        task.resolve(null);
      }
    }
    this.scheduleIdleCleanupIfQuiet();
  }

  private handleWorkerMessage(slot: WorkerSlot, data: WorkerDecodeResponse): void {
    const task = slot.activeTask;
    slot.activeTask = null;
    slot.busy = false;
    if (task) {
      this.cleanupTaskListener(task);
      if (task.signal?.aborted) {
        task.reject(createAbortError());
      } else if (data.ok && data.channels && data.peaks && typeof data.sampleRate === 'number') {
        task.resolve({
          channels: data.channels,
          peaks: data.peaks,
          sampleRate: data.sampleRate,
        });
      } else {
        task.resolve(null);
      }
    }
    this.drainQueue();
  }

  private handleWorkerError(slot: WorkerSlot): void {
    const task = slot.activeTask;
    slot.activeTask = null;
    slot.busy = false;
    const idx = this.slots.indexOf(slot);
    if (idx >= 0) this.slots.splice(idx, 1);
    this.terminateWorkerSafely(slot.worker);
    if (task) {
      this.cleanupTaskListener(task);
      task.resolve(null);
    }
    this.drainQueue();
  }

  private terminateWorkerSafely(worker: MinimalDecodeWorker): void {
    try {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    } catch {
      // Worker already terminated.
    }
  }
}

let sharedPool: WavDecodeWorkerPool | null = null;

/** Returns whether off-main-thread Web Worker WAV decoding is available in this runtime. */
export function isWavDecodeWorkerSupported(): boolean {
  return typeof Worker === 'function';
}

/** Returns the shared lazily initialized desktop WAV decode worker pool. */
export function getSharedWavDecodePool(): WavDecodeWorkerPool {
  if (!sharedPool) {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    sharedPool = new WavDecodeWorkerPool({
      maxWorkers: Math.max(2, Math.min(4, hw)),
    });
  }
  return sharedPool;
}

/** Disposes the shared worker pool (used on teardown and in unit tests). */
export function disposeSharedWavDecodePool(): void {
  sharedPool?.dispose();
  sharedPool = null;
}

import { useEffect } from 'react';
import { getTrackJob, subscribeToTrackJob } from '../../tracks/tracksApi';
import type { TrackJobRecord } from '../../tracks/types';

const SSE_RECONNECT_BASE_DELAY_MS = 2_000;
const SSE_RECONNECT_MAX_DELAY_MS = 10_000;
const SSE_MAX_RECONNECT_ATTEMPTS = 5;
const SSE_POLL_FALLBACK_DELAY_MS = 2_000;
const SSE_HEARTBEAT_RECONCILE_THRESHOLD = 2;
const SSE_STALL_RECONCILE_MS = 15_000;

export function isTerminalTrackJobStatus(status: TrackJobRecord['status']): boolean {
  return status === 'completed' || status === 'failed';
}

export function upsertTrackJob(
  jobs: readonly TrackJobRecord[],
  updated: TrackJobRecord,
): TrackJobRecord[] {
  const exists = jobs.some((job) => job.id === updated.id);
  if (!exists) return [updated, ...jobs];
  return jobs.map((job) => (job.id === updated.id ? updated : job));
}

interface UseTrackJobStreamOptions {
  readonly apiBaseUrl: string | null;
  readonly selectedJobId: string | null;
  readonly isSelectedJobActive: boolean;
  readonly onUpdateJobs: (
    updater: TrackJobRecord[] | ((prev: TrackJobRecord[]) => TrackJobRecord[]),
  ) => void;
  readonly onHeartbeat: (isoTimestamp: string) => void;
}

interface ActiveStreamOptions {
  readonly apiBaseUrl: string;
  readonly selectedJobId: string;
  readonly onUpdateJobs: UseTrackJobStreamOptions['onUpdateJobs'];
  readonly onHeartbeat: UseTrackJobStreamOptions['onHeartbeat'];
}

class TrackJobStreamSession {
  private disposed = false;
  private reconnectAttempt = 0;
  private heartbeatsSinceProgress = 0;
  private recoveryTimer: number | null = null;
  private stallTimer: number | null = null;
  private unsubscribeStream: (() => void) | null = null;
  private streamEpoch = 0;
  private lastAppliedUpdatedAtMs: number | null = null;
  private inFlightReconcile: Promise<TrackJobRecord | null> | null = null;

  constructor(private readonly options: ActiveStreamOptions) {}

  public start(): () => void {
    this.connectStream();
    return () => this.dispose();
  }

  private dispose(): void {
    this.disposed = true;
    this.clearRecoveryTimer();
    this.clearStallTimer();
    this.closeCurrentStream();
  }

  private clearRecoveryTimer(): void {
    if (this.recoveryTimer !== null) {
      window.clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== null) {
      window.clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private closeCurrentStream(): void {
    this.streamEpoch += 1;
    const unsub = this.unsubscribeStream;
    this.unsubscribeStream = null;
    unsub?.();
  }

  private applyUpdate(record: TrackJobRecord): void {
    if (this.disposed) return;
    const updatedMs = Date.parse(record.updated_at);
    if (Number.isFinite(updatedMs)) {
      this.lastAppliedUpdatedAtMs =
        this.lastAppliedUpdatedAtMs === null
          ? updatedMs
          : Math.max(this.lastAppliedUpdatedAtMs, updatedMs);
    }
    this.options.onHeartbeat(record.updated_at);
    this.options.onUpdateJobs((prev) => upsertTrackJob(prev, record));
  }

  private isStaleNonTerminalSnapshot(record: TrackJobRecord): boolean {
    if (isTerminalTrackJobStatus(record.status) || this.lastAppliedUpdatedAtMs === null) {
      return false;
    }
    const updatedMs = Date.parse(record.updated_at);
    return Number.isFinite(updatedMs) && updatedMs < this.lastAppliedUpdatedAtMs;
  }

  private reconcileLatestJob(): Promise<TrackJobRecord | null> {
    if (this.disposed) return Promise.resolve(null);
    if (!this.inFlightReconcile) {
      this.inFlightReconcile = getTrackJob(this.options.apiBaseUrl, this.options.selectedJobId)
        .then((latest) => {
          if (this.disposed) return null;
          this.heartbeatsSinceProgress = 0;
          if (this.isStaleNonTerminalSnapshot(latest)) return null;
          this.applyUpdate(latest);
          if (isTerminalTrackJobStatus(latest.status)) {
            this.dispose();
          }
          return latest;
        })
        .catch(() => null)
        .finally(() => {
          this.inFlightReconcile = null;
        });
    }
    return this.inFlightReconcile;
  }

  private resetStallTimer(): void {
    if (this.disposed) return;
    this.clearStallTimer();
    this.stallTimer = window.setTimeout(() => {
      this.stallTimer = null;
      if (this.disposed) return;
      void this.reconcileLatestJob().then((latest) => {
        if (this.disposed || this.unsubscribeStream === null) return;
        if (!latest || !isTerminalTrackJobStatus(latest.status)) {
          this.resetStallTimer();
        }
      });
    }, SSE_STALL_RECONCILE_MS);
  }

  private schedulePollFallback(): void {
    if (this.disposed) return;
    this.clearRecoveryTimer();
    this.recoveryTimer = window.setTimeout(() => {
      this.recoveryTimer = null;
      if (this.disposed) return;
      void this.reconcileLatestJob().then((latest) => {
        if (!this.disposed && (!latest || !isTerminalTrackJobStatus(latest.status))) {
          this.schedulePollFallback();
        }
      });
    }, SSE_POLL_FALLBACK_DELAY_MS);
  }

  private scheduleRecovery(): void {
    if (this.disposed) return;
    if (this.reconnectAttempt >= SSE_MAX_RECONNECT_ATTEMPTS) {
      this.schedulePollFallback();
      return;
    }
    const delayMs = Math.min(
      SSE_RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempt,
      SSE_RECONNECT_MAX_DELAY_MS,
    );
    this.reconnectAttempt += 1;
    this.clearRecoveryTimer();
    this.recoveryTimer = window.setTimeout(() => {
      this.recoveryTimer = null;
      if (!this.disposed) this.connectStream();
    }, delayMs);
  }

  private handleProgressEvent(epoch: number, updated: TrackJobRecord): void {
    if (this.disposed || epoch !== this.streamEpoch) return;
    this.reconnectAttempt = 0;
    this.heartbeatsSinceProgress = 0;
    this.clearRecoveryTimer();
    this.applyUpdate(updated);
    if (isTerminalTrackJobStatus(updated.status)) {
      this.dispose();
    } else {
      this.resetStallTimer();
    }
  }

  private handleStreamError(epoch: number): void {
    if (this.disposed || epoch !== this.streamEpoch) return;
    this.closeCurrentStream();
    this.clearStallTimer();
    void this.reconcileLatestJob().then((latest) => {
      if (!this.disposed && (!latest || !isTerminalTrackJobStatus(latest.status))) {
        this.scheduleRecovery();
      }
    });
  }

  private handleHeartbeatEvent(epoch: number, heartbeatIso: string): void {
    if (this.disposed || epoch !== this.streamEpoch) return;
    this.reconnectAttempt = 0;
    this.options.onHeartbeat(heartbeatIso);
    this.resetStallTimer();
    this.heartbeatsSinceProgress += 1;
    if (this.heartbeatsSinceProgress >= SSE_HEARTBEAT_RECONCILE_THRESHOLD) {
      this.heartbeatsSinceProgress = 0;
      void this.reconcileLatestJob();
    }
  }

  private connectStream(): void {
    if (this.disposed) return;
    this.closeCurrentStream();
    const epoch = this.streamEpoch;
    this.resetStallTimer();
    this.unsubscribeStream = subscribeToTrackJob(
      this.options.apiBaseUrl,
      this.options.selectedJobId,
      (updated) => this.handleProgressEvent(epoch, updated),
      () => this.handleStreamError(epoch),
      (heartbeatIso) => this.handleHeartbeatEvent(epoch, heartbeatIso),
    );
  }
}

/**
 * Subscribes to SSE progress updates for an active extraction job with
 * heartbeat/stall reconciliation, exponential backoff reconnection, and polling fallback.
 */
export function useTrackJobStream({
  apiBaseUrl,
  selectedJobId,
  isSelectedJobActive,
  onUpdateJobs,
  onHeartbeat,
}: UseTrackJobStreamOptions): void {
  useEffect(() => {
    if (!apiBaseUrl || !selectedJobId || !isSelectedJobActive) return;
    return new TrackJobStreamSession({
      apiBaseUrl,
      selectedJobId,
      onUpdateJobs,
      onHeartbeat,
    }).start();
  }, [apiBaseUrl, isSelectedJobActive, onHeartbeat, onUpdateJobs, selectedJobId]);
}

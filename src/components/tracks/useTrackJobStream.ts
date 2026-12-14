import { useEffect } from 'react';
import { getTrackJob, subscribeToTrackJob } from '../../tracks/tracksApi';
import type { TrackJobRecord } from '../../tracks/types';

const SSE_RECONNECT_BASE_DELAY_MS = 2_000;
const SSE_RECONNECT_MAX_DELAY_MS = 10_000;
const SSE_MAX_RECONNECT_ATTEMPTS = 5;
const SSE_POLL_FALLBACK_DELAY_MS = 2_000;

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

/**
 * Subscribes to SSE progress updates for an active extraction job with
 * exponential backoff reconnection and a polling fallback after transient drops.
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

    let disposed = false;
    let reconnectAttempt = 0;
    let recoveryTimer: number | null = null;
    let unsubscribeStream: (() => void) | null = null;

    const clearRecoveryTimer = () => {
      if (recoveryTimer !== null) {
        window.clearTimeout(recoveryTimer);
        recoveryTimer = null;
      }
    };

    const applyUpdate = (record: TrackJobRecord) => {
      if (disposed) return;
      onHeartbeat(record.updated_at);
      onUpdateJobs((prev) => upsertTrackJob(prev, record));
    };

    const schedulePollFallback = () => {
      if (disposed) return;
      clearRecoveryTimer();
      recoveryTimer = window.setTimeout(() => {
        recoveryTimer = null;
        if (disposed) return;
        void getTrackJob(apiBaseUrl, selectedJobId)
          .then((latest) => {
            if (disposed) return;
            applyUpdate(latest);
            if (!isTerminalTrackJobStatus(latest.status)) {
              schedulePollFallback();
            }
          })
          .catch(() => {
            if (!disposed) {
              schedulePollFallback();
            }
          });
      }, SSE_POLL_FALLBACK_DELAY_MS);
    };

    const scheduleRecovery = () => {
      if (disposed) return;
      if (reconnectAttempt < SSE_MAX_RECONNECT_ATTEMPTS) {
        const delayMs = Math.min(
          SSE_RECONNECT_BASE_DELAY_MS * 2 ** reconnectAttempt,
          SSE_RECONNECT_MAX_DELAY_MS,
        );
        reconnectAttempt += 1;
        clearRecoveryTimer();
        recoveryTimer = window.setTimeout(() => {
          recoveryTimer = null;
          if (!disposed) connectStream();
        }, delayMs);
        return;
      }
      schedulePollFallback();
    };

    const connectStream = () => {
      if (disposed) return;
      unsubscribeStream?.();
      unsubscribeStream = null;
      let closed = false;
      const closeCurrentStream = () => {
        if (closed) return;
        closed = true;
        const unsub = unsubscribeStream;
        unsubscribeStream = null;
        unsub?.();
      };
      unsubscribeStream = subscribeToTrackJob(
        apiBaseUrl,
        selectedJobId,
        (updated) => {
          if (disposed || closed) return;
          reconnectAttempt = 0;
          clearRecoveryTimer();
          if (isTerminalTrackJobStatus(updated.status)) {
            closed = true;
            unsubscribeStream = null;
          }
          applyUpdate(updated);
        },
        () => {
          if (disposed || closed) return;
          closeCurrentStream();
          void getTrackJob(apiBaseUrl, selectedJobId)
            .then((latest) => {
              if (disposed) return;
              applyUpdate(latest);
              if (!isTerminalTrackJobStatus(latest.status)) {
                scheduleRecovery();
              }
            })
            .catch(() => {
              if (!disposed) {
                scheduleRecovery();
              }
            });
        },
        (heartbeatIso) => {
          if (disposed || closed) return;
          reconnectAttempt = 0;
          onHeartbeat(heartbeatIso);
        },
      );
    };

    connectStream();

    return () => {
      disposed = true;
      clearRecoveryTimer();
      unsubscribeStream?.();
      unsubscribeStream = null;
    };
  }, [apiBaseUrl, isSelectedJobActive, onHeartbeat, onUpdateJobs, selectedJobId]);
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackJobRecord } from '../../tracks/types';

const hookMocks = vi.hoisted(() => ({
  getTrackJob: vi.fn(),
  subscribeToTrackJob: vi.fn(),
  cleanups: [] as Array<() => void>,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useEffect: (fn: () => void | (() => void)) => {
      const cleanup = fn();
      if (typeof cleanup === 'function') {
        hookMocks.cleanups.push(cleanup);
      }
    },
  };
});

vi.mock('../../tracks/tracksApi', () => ({
  getTrackJob: (...args: unknown[]) => hookMocks.getTrackJob(...args),
  subscribeToTrackJob: (...args: unknown[]) => hookMocks.subscribeToTrackJob(...args),
}));

import { useTrackJobStream } from './useTrackJobStream';

interface StreamHarness {
  readonly emitProgress: (job: TrackJobRecord) => void;
  readonly emitHeartbeat: (iso: string) => void;
  readonly emitError: () => void;
  readonly unsubscribe: ReturnType<typeof vi.fn>;
}

function makeJob(
  status: TrackJobRecord['status'],
  progress = 50,
  id = 'job-1',
  updatedAt = '2026-01-01T00:01:00Z',
): TrackJobRecord {
  return {
    id,
    original_filename: 'song.wav',
    song_title: null,
    artist: null,
    album: null,
    mode: 'ensemble',
    output_format: 'wav',
    split_guitar: true,
    status,
    progress,
    stage_message: status,
    stage_progress: null,
    stage_detail: null,
    stage_started_at: null,
    stage_eta_seconds: null,
    stage_items_completed: null,
    stage_items_total: null,
    stage_unit: null,
    separation_started_at: null,
    duration_seconds: 120,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: updatedAt,
    error_message: null,
    stems: [],
    beat_map_status: 'none',
    median_bpm: null,
    dominant_beats_per_bar: null,
    is_variable_tempo: false,
    has_artwork: false,
    diagnostics: null,
  };
}

function installFakeStream(): StreamHarness {
  const unsubscribe = vi.fn();
  let onUpdate!: (job: TrackJobRecord) => void;
  let onError!: () => void;
  let onHeartbeat: ((iso: string) => void) | undefined;

  hookMocks.subscribeToTrackJob.mockImplementationOnce(
    (
      _apiBaseUrl: string,
      _jobId: string,
      updateCb: (job: TrackJobRecord) => void,
      errorCb: () => void,
      heartbeatCb?: (iso: string) => void,
    ) => {
      onUpdate = updateCb;
      onError = errorCb;
      onHeartbeat = heartbeatCb;
      return unsubscribe;
    },
  );

  return {
    emitProgress: (job) => onUpdate(job),
    emitHeartbeat: (iso) => onHeartbeat?.(iso),
    emitError: () => onError(),
    unsubscribe,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('useTrackJobStream heartbeat & stall reconciliation (AUD-006)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    hookMocks.cleanups.length = 0;
    hookMocks.getTrackJob.mockReset();
    hookMocks.subscribeToTrackJob.mockReset();
  });

  afterEach(() => {
    for (const cleanup of hookMocks.cleanups.splice(0)) {
      cleanup();
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reconciles via getTrackJob after consecutive heartbeats without progress and closes stream once terminal', async () => {
    // Arrange
    const stream = installFakeStream();
    const completed = makeJob('completed', 100);
    hookMocks.getTrackJob.mockResolvedValueOnce(completed);

    let jobs: TrackJobRecord[] = [makeJob('analyzing_beats', 94)];
    const onUpdateJobs = vi.fn((updater: TrackJobRecord[] | ((prev: TrackJobRecord[]) => TrackJobRecord[])) => {
      jobs = typeof updater === 'function' ? updater(jobs) : updater;
    });
    const onHeartbeat = vi.fn();

    useTrackJobStream({
      apiBaseUrl: 'http://127.0.0.1:9999/api',
      selectedJobId: 'job-1',
      isSelectedJobActive: true,
      onUpdateJobs,
      onHeartbeat,
    });

    // Act — 1st heartbeat notifies timestamp without polling; 2nd consecutive heartbeat reconciles
    stream.emitHeartbeat('2026-01-01T00:01:05Z');
    expect(hookMocks.getTrackJob).not.toHaveBeenCalled();

    stream.emitHeartbeat('2026-01-01T00:01:10Z');
    await flushMicrotasks();

    // Assert
    expect(hookMocks.getTrackJob).toHaveBeenCalledTimes(1);
    expect(hookMocks.getTrackJob).toHaveBeenCalledWith('http://127.0.0.1:9999/api', 'job-1');
    expect(jobs[0]?.status).toBe('completed');
    expect(stream.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('resets the silent-heartbeat counter whenever a progress event arrives', async () => {
    // Arrange
    const stream = installFakeStream();
    let jobs: TrackJobRecord[] = [makeJob('separating_instruments', 20)];
    useTrackJobStream({
      apiBaseUrl: 'http://127.0.0.1:9999/api',
      selectedJobId: 'job-1',
      isSelectedJobActive: true,
      onUpdateJobs: (updater) => {
        jobs = typeof updater === 'function' ? updater(jobs) : updater;
      },
      onHeartbeat: vi.fn(),
    });

    // Act
    stream.emitHeartbeat('2026-01-01T00:01:05Z');
    stream.emitProgress(makeJob('separating_instruments', 45));
    stream.emitHeartbeat('2026-01-01T00:01:10Z');
    await flushMicrotasks();

    // Assert
    expect(hookMocks.getTrackJob).not.toHaveBeenCalled();
    expect(jobs[0]?.progress).toBe(45);
  });

  it('reconciles via getTrackJob on stream stall and cleans up timers on unmount', async () => {
    // Arrange
    const stream = installFakeStream();
    const active = makeJob('separating_instruments', 60);
    const completed = makeJob('completed', 100);
    hookMocks.getTrackJob
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce(completed);

    let jobs: TrackJobRecord[] = [makeJob('separating_instruments', 40)];
    useTrackJobStream({
      apiBaseUrl: 'http://127.0.0.1:9999/api',
      selectedJobId: 'job-1',
      isSelectedJobActive: true,
      onUpdateJobs: (updater) => {
        jobs = typeof updater === 'function' ? updater(jobs) : updater;
      },
      onHeartbeat: vi.fn(),
    });

    // Act — 15s stall triggers first reconciliation, still active, then unmount cleans up
    await vi.advanceTimersByTimeAsync(15_000);
    expect(hookMocks.getTrackJob).toHaveBeenCalledTimes(1);
    expect(jobs[0]?.progress).toBe(60);

    const cleanup = hookMocks.cleanups.pop()!;
    cleanup();
    await vi.advanceTimersByTimeAsync(30_000);

    // Assert — no further polls or stream activity after unmount
    expect(stream.unsubscribe).toHaveBeenCalledTimes(1);
    expect(hookMocks.getTrackJob).toHaveBeenCalledTimes(1);
  });

  it('ignores a stale in-flight getTrackJob resolution after SSE delivers a terminal event', async () => {
    // Arrange
    const stream = installFakeStream();
    let resolveReconcile!: (job: TrackJobRecord) => void;
    hookMocks.getTrackJob.mockImplementationOnce(
      () =>
        new Promise<TrackJobRecord>((resolve) => {
          resolveReconcile = resolve;
        }),
    );

    let jobs: TrackJobRecord[] = [makeJob('analyzing_beats', 94, 'job-1', '2026-01-01T00:01:00Z')];
    useTrackJobStream({
      apiBaseUrl: 'http://127.0.0.1:9999/api',
      selectedJobId: 'job-1',
      isSelectedJobActive: true,
      onUpdateJobs: (updater) => {
        jobs = typeof updater === 'function' ? updater(jobs) : updater;
      },
      onHeartbeat: vi.fn(),
    });

    // Act — trigger reconciliation via 2 silent heartbeats, then SSE finishes first
    stream.emitHeartbeat('2026-01-01T00:01:05Z');
    stream.emitHeartbeat('2026-01-01T00:01:10Z');
    expect(hookMocks.getTrackJob).toHaveBeenCalledTimes(1);

    stream.emitProgress(makeJob('completed', 100, 'job-1', '2026-01-01T00:01:11Z'));
    expect(jobs[0]?.status).toBe('completed');
    expect(stream.unsubscribe).toHaveBeenCalledTimes(1);

    // Late in-flight active response settles before React unmount cleanup runs
    resolveReconcile(makeJob('analyzing_beats', 94, 'job-1', '2026-01-01T00:01:09Z'));
    await flushMicrotasks();

    // Assert — terminal status is preserved and not reverted
    expect(jobs[0]?.status).toBe('completed');
    expect(jobs[0]?.progress).toBe(100);
  });

  it('ignores a stale non-terminal getTrackJob snapshot older than the latest SSE progress', async () => {
    // Arrange
    const stream = installFakeStream();
    let resolveReconcile!: (job: TrackJobRecord) => void;
    hookMocks.getTrackJob.mockImplementationOnce(
      () =>
        new Promise<TrackJobRecord>((resolve) => {
          resolveReconcile = resolve;
        }),
    );

    let jobs: TrackJobRecord[] = [
      makeJob('separating_instruments', 40, 'job-1', '2026-01-01T00:01:00Z'),
    ];
    useTrackJobStream({
      apiBaseUrl: 'http://127.0.0.1:9999/api',
      selectedJobId: 'job-1',
      isSelectedJobActive: true,
      onUpdateJobs: (updater) => {
        jobs = typeof updater === 'function' ? updater(jobs) : updater;
      },
      onHeartbeat: vi.fn(),
    });

    // Act — start reconcile, receive newer SSE progress, then resolve older reconcile snapshot
    stream.emitHeartbeat('2026-01-01T00:01:05Z');
    stream.emitHeartbeat('2026-01-01T00:01:10Z');
    stream.emitProgress(makeJob('separating_instruments', 75, 'job-1', '2026-01-01T00:01:12Z'));
    resolveReconcile(makeJob('separating_instruments', 50, 'job-1', '2026-01-01T00:01:08Z'));
    await flushMicrotasks();

    // Assert — progress does not regress backwards
    expect(jobs[0]?.progress).toBe(75);
  });
});

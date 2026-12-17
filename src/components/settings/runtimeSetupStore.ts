import { useSyncExternalStore } from 'react';
import {
  subscribeModelDownloadProgress,
  type ModelDownloadProgress,
} from '../../audio/localModelsApi';
import { setupJamEngine, subscribeJamSetupLogs } from '../../jam/jamApi';
import type { JamEngineStatus } from '../../jam/types';
import { setupTracksEngine } from '../../tracks/tracksApi';
import type { TracksEngineStatus } from '../../tracks/types';

export const STUDIO_RUNTIME_PACK_ID = 'studio-runtime-pack';

export interface RuntimeSetupSnapshot {
  readonly tracksInstalling: boolean;
  readonly jamInstalling: boolean;
  readonly tracksProgress: ModelDownloadProgress | null;
  readonly jamLog: string | null;
  readonly tracksRevision: number;
  readonly jamRevision: number;
}

const INITIAL_SNAPSHOT: RuntimeSetupSnapshot = {
  tracksInstalling: false,
  jamInstalling: false,
  tracksProgress: null,
  jamLog: null,
  tracksRevision: 0,
  jamRevision: 0,
};

let snapshot: RuntimeSetupSnapshot = INITIAL_SNAPSHOT;
const listeners = new Set<() => void>();

let tracksPromise: Promise<TracksEngineStatus> | null = null;
let jamPromise: Promise<JamEngineStatus> | null = null;
let tracksUnlisten: (() => void) | null = null;
let jamUnlisten: (() => void) | null = null;
let tracksToken = 0;
let jamToken = 0;

function updateSnapshot(patch: Partial<RuntimeSetupSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function stopTracksListener(): void {
  tracksToken += 1;
  if (tracksUnlisten) {
    const fn = tracksUnlisten;
    tracksUnlisten = null;
    fn();
  }
}

function stopJamListener(): void {
  jamToken += 1;
  if (jamUnlisten) {
    const fn = jamUnlisten;
    jamUnlisten = null;
    fn();
  }
}

function startTracksProgressListener(): void {
  stopTracksListener();
  const token = ++tracksToken;
  void subscribeModelDownloadProgress((ev) => {
    if (token !== tracksToken || ev.id !== STUDIO_RUNTIME_PACK_ID) return;
    updateSnapshot({ tracksProgress: ev });
  })
    .then((unlisten) => {
      if (token !== tracksToken || !tracksPromise) {
        unlisten();
        return;
      }
      tracksUnlisten = unlisten;
    })
    .catch(() => {});
}

function startJamLogListener(): void {
  stopJamListener();
  const token = ++jamToken;
  void subscribeJamSetupLogs((line) => {
    if (token !== jamToken) return;
    updateSnapshot({ jamLog: line });
  })
    .then((unlisten) => {
      if (token !== jamToken || !jamPromise) {
        unlisten();
        return;
      }
      jamUnlisten = unlisten;
    })
    .catch(() => {});
}

/** Subscribes to module-scoped runtime setup state that persists across Settings remounts. */
export function useRuntimeSetupState(): RuntimeSetupSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** Starts or rejoins the stem separation Python runtime installation. */
export function startTracksRuntimeSetup(): Promise<TracksEngineStatus> {
  if (tracksPromise) return tracksPromise;
  updateSnapshot({ tracksInstalling: true, tracksProgress: null });
  const promise = setupTracksEngine().finally(() => {
    tracksPromise = null;
    stopTracksListener();
    updateSnapshot({
      tracksInstalling: false,
      tracksProgress: null,
      tracksRevision: snapshot.tracksRevision + 1,
    });
  });
  tracksPromise = promise;
  startTracksProgressListener();
  return promise;
}

/** Starts or rejoins the AI Jam runtime installation. */
export function startJamRuntimeSetup(initialLog: string): Promise<JamEngineStatus> {
  if (jamPromise) return jamPromise;
  updateSnapshot({ jamInstalling: true, jamLog: initialLog });
  const promise = setupJamEngine().finally(() => {
    jamPromise = null;
    stopJamListener();
    updateSnapshot({
      jamInstalling: false,
      jamLog: null,
      jamRevision: snapshot.jamRevision + 1,
    });
  });
  jamPromise = promise;
  startJamLogListener();
  return promise;
}

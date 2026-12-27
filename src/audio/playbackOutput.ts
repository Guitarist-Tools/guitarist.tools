import { createAudioContext } from './audioContext';
import {
  getActiveOutputFromCatalog,
  subscribeAudioRouteChanges,
} from './audioRouteSync';
import { isTauriRuntime, listNativeAudioDevices } from './nativeRhythmBridge';

// Keep a warm output for quick pauses and seeks, separate from live input and
// externally clocked instruments. Never close a tuner or monitor on recovery.
const IDLE_MS = 30_000;
let output: AudioContext | undefined;
let idleSince = 0;
let stale = false;
let knownActiveOutput: string | null | undefined;
const players = new Set<object>();
let unsubscribe: (() => void) | undefined;

function invalidate() {
  stale = true;
}

function discard() {
  players.clear();
  unsubscribe?.();
  unsubscribe = undefined;
  knownActiveOutput = undefined;
  if (output && output.state !== 'closed') void output.close().catch(() => {});
  output = undefined;
}

export function acquirePlaybackOutput(player: object): AudioContext {
  if (output && (output.state === 'closed' || (!players.size && (stale || Date.now() - idleSince >= IDLE_MS)))) {
    discard();
  }
  if (!output) {
    const created = createAudioContext();
    output = created;
    stale = false;
    knownActiveOutput = undefined;
    if (isTauriRuntime()) {
      void listNativeAudioDevices()
        .then((catalog) => {
          if (output === created && knownActiveOutput === undefined) {
            knownActiveOutput = getActiveOutputFromCatalog(catalog);
          }
        })
        .catch(() => {});
    }
    unsubscribe = subscribeAudioRouteChanges({
      onRouteEvent: (event) => {
        const nextOut = event.activeOutput?.trim() || getActiveOutputFromCatalog(event.catalog);
        knownActiveOutput = nextOut;
        discard();
      },
      onDevicesChanged: (catalog) => {
        const nextOut = getActiveOutputFromCatalog(catalog);
        const prevOut = knownActiveOutput;
        knownActiveOutput = nextOut;
        if (prevOut !== undefined && prevOut !== nextOut) {
          discard();
        } else {
          invalidate();
        }
      },
      onDevicesMayHaveChanged: invalidate,
    });
  }
  players.add(player);
  return output;
}

export function releasePlaybackOutput(player: object, stalled = false) {
  if (!players.delete(player)) return;
  // A stalled clock affects every player. Other leases will see a closed
  // context and rejoin the replacement without retiring it again.
  if (stalled) discard();
  else if (!players.size) idleSince = Date.now();
}

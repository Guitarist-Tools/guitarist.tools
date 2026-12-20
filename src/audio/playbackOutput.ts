import { createAudioContext } from './audioContext';
import { subscribeAudioRouteChanges } from './audioRouteSync';

// Keep a warm output for quick pauses and seeks, separate from live input and
// externally clocked instruments. Never close a tuner or monitor on recovery.
const IDLE_MS = 30_000;
let output: AudioContext | undefined;
let idleSince = 0;
let stale = false;
const players = new Set<object>();
let unsubscribe: (() => void) | undefined;

function invalidate() {
  stale = true;
}

function discard() {
  players.clear();
  unsubscribe?.();
  unsubscribe = undefined;
  if (output && output.state !== 'closed') void output.close().catch(() => {});
  output = undefined;
}

export function acquirePlaybackOutput(player: object): AudioContext {
  if (output && (output.state === 'closed' || (!players.size && (stale || Date.now() - idleSince >= IDLE_MS)))) {
    discard();
  }
  if (!output) {
    output = createAudioContext();
    stale = false;
    unsubscribe = subscribeAudioRouteChanges({ onDevicesMayHaveChanged: invalidate });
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

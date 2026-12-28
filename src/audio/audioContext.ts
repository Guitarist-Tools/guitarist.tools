import { getActiveOutputFromCatalog, subscribeAudioRouteChanges } from './audioRouteSync';
import { isTauriRuntime, listNativeAudioDevices } from './nativeRhythmBridge';
import { isAudioContextRetired, retireStalledAudioContext } from './playbackClock';
import { ensureWebAudioPlaybackSession } from './webAudioSession';

let sharedContext: AudioContext | null = null;
let sharedRouteUnsubscribe: (() => void) | null = null;
let knownSharedOutput: string | null | undefined;

function ensureSharedRouteObserver(created: AudioContext): void {
  if (sharedRouteUnsubscribe || !isTauriRuntime()) return;
  knownSharedOutput = undefined;
  void listNativeAudioDevices()
    .then((catalog) => {
      if (sharedContext === created && knownSharedOutput === undefined) {
        knownSharedOutput = getActiveOutputFromCatalog(catalog);
      }
    })
    .catch(() => {});

  sharedRouteUnsubscribe = subscribeAudioRouteChanges({
    onRouteEvent: (event) => {
      knownSharedOutput = event.activeOutput?.trim() || getActiveOutputFromCatalog(event.catalog);
      if (retireStalledAudioContext(sharedContext)) {
        sharedContext = null;
      }
    },
    onDevicesChanged: (catalog) => {
      const nextOut = getActiveOutputFromCatalog(catalog);
      const prevOut = knownSharedOutput;
      knownSharedOutput = nextOut;
      if (prevOut !== undefined && prevOut !== nextOut && retireStalledAudioContext(sharedContext)) {
        sharedContext = null;
      }
    },
    onDevicesMayHaveChanged: () => {},
  });
}

/** Returns the lazily created shared Web Audio context across metronome, chimes, and tuner. */
export function getSharedAudioContext(): AudioContext {
  if (!sharedContext || sharedContext.state === 'closed' || isAudioContextRetired(sharedContext)) {
    sharedContext = createAudioContext();
    ensureSharedRouteObserver(sharedContext);
  }
  return sharedContext;
}

export function createAudioContext(): AudioContext {
  ensureWebAudioPlaybackSession();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new AudioCtx({ latencyHint: 'interactive' });
}

/**
 * Returns true when a Web Audio `AudioContext` is paused or temporarily interrupted by
 * OS audio-session transitions (including WebKit's non-standard `'interrupted'` state
 * triggered when native RemoteIO / `getUserMedia` switches `AVAudioSession` on iOS/macOS).
 */
export function isAudioContextInterrupted(state: string): boolean {
  return state === 'suspended' || state === 'interrupted';
}

/**
 * Must be called synchronously inside a user tap/click handler on iOS WKWebView / Safari
 * so `AudioContext` transitions out of `'suspended'` or `'interrupted'` before async work runs.
 */
export function unlockAudioContextSynchronously(ctx: AudioContext): void {
  ensureWebAudioPlaybackSession();
  try {
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      // Triggering a 1-sample silent buffer synchronously inside the gesture unlocks WebKit audio
      // reliably even after an iOS AVAudioSession interruption.
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 48_000);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // Ignore in non-browser / mock audio environments.
  }
}

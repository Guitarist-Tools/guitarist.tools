/**
 * Coordinates the W3C / WebKit Audio Session API (`navigator.audioSession`) so Web Audio
 * (`AudioContext`) and HTML media playback bypass the iOS hardware Ring/Silent switch
 * while allowing Web `getUserMedia({ audio })` microphone capture without routing conflicts.
 *
 * Background:
 * - On iOS Safari and `WKWebView`, WebKit runs Web Audio in its GPU process with
 *   `navigator.audioSession.type = 'auto'`, which resolves to `'ambient'` and is muted
 *   whenever the physical Ring/Silent switch is ON.
 * - Setting `'playback'` configures WebKit for `AVAudioSessionCategoryPlayback` so Songs,
 *   Count-In, Metronome, and Exercises stay audible regardless of the silent switch. Setting
 *   `type` while no audio is actively playing does not claim OS audio focus or interrupt
 *   background apps.
 * - Because `'playback'` can disrupt Web `getUserMedia({ audio })`, active Web microphone
 *   callers acquire a reference-counted `'play-and-record'` lease before calling
 *   `getUserMedia({ audio })` and release it when capture stops or fails.
 */

export type WebAudioSessionType =
  | 'auto'
  | 'playback'
  | 'transient'
  | 'transient-solo'
  | 'ambient'
  | 'play-and-record';

interface NavigatorAudioSession {
  type: WebAudioSessionType;
  readonly state?: string;
}

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: NavigatorAudioSession;
}

const activeRecordLeases = new Set<symbol>();
let playbackRequested = false;
let fallbackTypeBeforeRecord: WebAudioSessionType | null = null;

function getNavigatorAudioSession(): NavigatorAudioSession | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as NavigatorWithAudioSession;
  const session = nav.audioSession;
  if (!session || typeof session !== 'object') return null;
  return session;
}

function syncWebAudioSession(): void {
  const session = getNavigatorAudioSession();
  if (!session) return;

  let desired: WebAudioSessionType | null = null;
  if (activeRecordLeases.size > 0) {
    desired = 'play-and-record';
  } else if (playbackRequested) {
    desired = 'playback';
  } else if (fallbackTypeBeforeRecord !== null) {
    desired = fallbackTypeBeforeRecord;
    fallbackTypeBeforeRecord = null;
  }

  if (!desired) return;
  try {
    if (session.type !== desired) {
      session.type = desired;
    }
  } catch {
    // Ignore unsupported or read-only audioSession implementations.
  }
}

/**
 * Ensures the WebKit Audio Session is configured for media playback (ignoring the iOS
 * hardware Ring/Silent switch) unless an active Web microphone capture lease currently
 * requires `'play-and-record'`. Safe to call eagerly at startup and synchronously inside
 * `AudioContext` creation/unlock gestures.
 */
export function ensureWebAudioPlaybackSession(): void {
  playbackRequested = true;
  fallbackTypeBeforeRecord = null;
  syncWebAudioSession();
}

/**
 * Acquires a reference-counted `'play-and-record'` audio session lease before invoking
 * Web `navigator.mediaDevices.getUserMedia({ audio })`. Returns an idempotent release
 * callback that restores `'playback'` (or the prior session type) once the last Web mic
 * capture lease is released.
 */
export function acquireWebAudioRecordSessionLease(): () => void {
  if (activeRecordLeases.size === 0 && !playbackRequested) {
    const session = getNavigatorAudioSession();
    if (session) {
      try {
        fallbackTypeBeforeRecord = session.type;
      } catch {
        fallbackTypeBeforeRecord = 'auto';
      }
    }
  }

  const token = Symbol('web-audio-record-lease');
  activeRecordLeases.add(token);
  syncWebAudioSession();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (activeRecordLeases.delete(token)) {
      syncWebAudioSession();
    }
  };
}

/** Resets module-level audio session tracking (unit tests only). */
export function resetWebAudioSessionStateForTests(): void {
  activeRecordLeases.clear();
  playbackRequested = false;
  fallbackTypeBeforeRecord = null;
}

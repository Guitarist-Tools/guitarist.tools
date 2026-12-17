import {
  findBetterGuitarInterfaceId,
  isValidWebChannelMode,
  resolvePreferredInputDeviceId,
  type WebInputChannelMode,
} from './channelSelection';

export interface AcquiredInputStream {
  readonly stream: MediaStream;
  readonly devices: MediaDeviceInfo[];
  readonly activeId: string;
  readonly trackLabel: string | null;
  readonly trackChannelCount: number | undefined;
}

/** Stops all tracks on a MediaStream if present. */
export function stopMediaStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Safely disconnects an AudioNode, ignoring already-disconnected errors. */
export function disconnectAudioNode(node: AudioNode | null | undefined): void {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // Ignore stale disconnect errors.
  }
}

/** Reads a string from localStorage, returning null on missing or failed storage reads. */
export function readStoredString(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Writes a string to localStorage, ignoring storage quota or availability errors. */
export function writeStoredString(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage failures fail gracefully.
  }
}

/** Removes a key from localStorage, ignoring storage availability errors. */
export function removeStoredKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage failures fail gracefully.
  }
}

/** Reads and clamps a persisted numeric preference, falling back on missing or non-finite values. */
export function readClampedStoredNumber(
  key: string,
  fallback: number,
  clamp: (value: number, fallbackValue: number) => number,
): number {
  const raw = readStoredString(key);
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return clamp(parsed, fallback);
}

/** Reads and validates a persisted web audio input channel mode. */
export function readStoredChannelMode(key: string): WebInputChannelMode {
  const raw = readStoredString(key);
  return isValidWebChannelMode(raw) ? raw : 'auto';
}

/** Maps browser `getUserMedia` errors into actionable user-facing messages. */
export function mapMediaInputError(err: unknown, notFoundMessage: string): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Audio input is not supported in this browser.';
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone permission was blocked. Allow microphone access in browser settings.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return notFoundMessage;
  }
  return 'Could not connect to the audio input.';
}

function openAudioInputStream(deviceId: string, idealChannelCount: number): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
      channelCount: { ideal: idealChannelCount },
      echoCancellation: false,
      autoGainControl: false,
      noiseSuppression: false,
    },
  });
}

async function maybeUpgradeGuitarStream(options: {
  requestedDeviceId: string;
  idealChannelCount: number;
  devices: MediaDeviceInfo[];
  currentStream: MediaStream;
  activeId: string;
  isStale: () => boolean;
}): Promise<{ stream: MediaStream; activeId: string } | null> {
  if (options.requestedDeviceId) {
    return { stream: options.currentStream, activeId: options.activeId };
  }
  const betterId = findBetterGuitarInterfaceId(options.devices, options.activeId);
  if (!betterId) {
    return { stream: options.currentStream, activeId: options.activeId };
  }
  stopMediaStream(options.currentStream);
  const upgradedStream = await openAudioInputStream(betterId, options.idealChannelCount);
  if (options.isStale()) {
    stopMediaStream(upgradedStream);
    return null;
  }
  const trackSettings = upgradedStream.getAudioTracks()[0]?.getSettings();
  return { stream: upgradedStream, activeId: trackSettings?.deviceId ?? betterId };
}

/**
 * Opens an audio input `MediaStream` with preferred guitar-interface upgrade and epoch cancellation,
 * cleaning up any acquired tracks immediately if superseded while awaiting browser APIs.
 */
export async function acquirePreferredAudioStream(options: {
  readonly requestedDeviceId: string;
  readonly idealChannelCount: number;
  readonly isStale: () => boolean;
}): Promise<AcquiredInputStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
  const targetDeviceId = await resolvePreferredInputDeviceId(options.requestedDeviceId);
  if (options.isStale()) return null;

  let activeStream: MediaStream | null = await openAudioInputStream(
    targetDeviceId,
    options.idealChannelCount,
  );
  if (options.isStale()) {
    stopMediaStream(activeStream);
    return null;
  }

  try {
    const allDevices = await navigator.mediaDevices.enumerateDevices();
    if (options.isStale()) {
      stopMediaStream(activeStream);
      return null;
    }
    const devices = allDevices.filter((d) => d.kind === 'audioinput');
    const initialSettings = activeStream.getAudioTracks()[0]?.getSettings();
    const resolved = await maybeUpgradeGuitarStream({
      requestedDeviceId: options.requestedDeviceId,
      idealChannelCount: options.idealChannelCount,
      devices,
      currentStream: activeStream,
      activeId: initialSettings?.deviceId ?? targetDeviceId,
      isStale: options.isStale,
    });
    if (!resolved) {
      activeStream = null;
      return null;
    }
    activeStream = resolved.stream;
    const track = activeStream.getAudioTracks()[0];
    const trackSettings = track?.getSettings();
    const matchedDev = devices.find((d) => d.deviceId === resolved.activeId);
    return {
      stream: activeStream,
      devices,
      activeId: resolved.activeId,
      trackLabel: matchedDev?.label || track?.label || null,
      trackChannelCount: trackSettings?.channelCount,
    };
  } catch (err) {
    stopMediaStream(activeStream);
    throw err;
  }
}

/**
 * Drives a `requestAnimationFrame` polling loop that automatically pauses while `document.hidden`
 * and cancels pending frames plus listeners when the returned cleanup function is called.
 */
export function startVisibilityAwareRafLoop(
  isActive: () => boolean,
  onFrame: () => void,
): () => void {
  let rafId: number | null = null;

  const scheduleTick = () => {
    if (rafId !== null || !isActive()) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    rafId = window.requestAnimationFrame(tick);
  };

  const tick = () => {
    rafId = null;
    if (!isActive()) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    onFrame();
    scheduleTick();
  };

  const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
  const onVisibilityChange = () => {
    if (document.hidden) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      scheduleTick();
    }
  };
  if (hasDoc) {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  scheduleTick();

  return () => {
    if (hasDoc) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}

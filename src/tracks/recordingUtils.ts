import type { TranslationKey } from '../i18n/locales/en';

export type RecordingChannelMode = 'ch1-2' | 'ch1-mono' | 'ch2-mono' | 'ch3-4';
export type RecordingMediaMode = 'video' | 'audio';

/** Virtual device ID tapping processed stereo output directly from Rust `LiveRigEngine`. */
export const LIVE_RIG_CAPTURE_DEVICE_ID = '__live_rig__';

export interface RecordingChannelOption {
  readonly value: RecordingChannelMode;
  readonly label: string;
  readonly labelKey: TranslationKey;
  readonly description: string;
}

export const RECORDING_CHANNEL_OPTIONS: readonly RecordingChannelOption[] = [
  {
    value: 'ch1-2',
    label: 'Ch 1–2 (Stereo / Amp Wet)',
    labelKey: 'recorder.chan.ch1-2',
    description: 'Stereo processed tone from your amp modeler or stereo interface (recommended for AM4)',
  },
  {
    value: 'ch1-mono',
    label: 'Ch 1 (Mono → Stereo)',
    labelKey: 'recorder.chan.ch1-mono',
    description: 'Single guitar or mic plugged into Input 1, centered in both ears',
  },
  {
    value: 'ch2-mono',
    label: 'Ch 2 (Mono → Stereo)',
    labelKey: 'recorder.chan.ch2-mono',
    description: 'Single guitar or mic plugged into Input 2, centered in both ears',
  },
  {
    value: 'ch3-4',
    label: 'Ch 3–4 (Dry DI / Aux)',
    labelKey: 'recorder.chan.ch3-4',
    description: 'Secondary stereo/DI pair on 4+ channel USB interfaces',
  },
];

export interface VideoMimeSelection {
  readonly mimeType: string;
  readonly extension: 'mp4' | 'webm';
}

const PREFERRED_VIDEO_MIMES: readonly VideoMimeSelection[] = [
  { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
  { mimeType: 'video/mp4;codecs=h264,aac', extension: 'mp4' },
  { mimeType: 'video/mp4', extension: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
  { mimeType: 'video/webm', extension: 'webm' },
];

const GUITAR_INTERFACE_KEYWORDS = [
  'am4',
  'fractal',
  'axe-fx',
  'axefx',
  'fm3',
  'fm9',
  'helix',
  'hx stomp',
  'quad cortex',
  'kemper',
  'tonex',
  'scarlett',
  'clarett',
  'vocaster',
  'saffire',
  'itrack',
  'focusrite',
  'apollo',
  'universal audio',
  'volt',
  'audient',
  'motu',
  'presonus',
  'steinberg',
  'rme',
  'ssl',
  'behringer',
  'irig',
  'katana',
  'boss',
  'line 6',
  'positive grid',
  'spark',
  'usb audio',
];

const DEPRIORITIZED_INPUT_KEYWORDS = [
  'built-in',
  'macbook',
  'internal',
  'iphone',
  'ipad',
  'continuity',
  'teams',
  'zoom',
  'blackhole',
  'virtual',
];

export function pickSupportedVideoMimeType(
  isTypeSupported?: (mime: string) => boolean,
): VideoMimeSelection {
  const checker =
    isTypeSupported ??
    (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : null);

  if (checker) {
    for (const candidate of PREFERRED_VIDEO_MIMES) {
      try {
        if (checker(candidate.mimeType)) return candidate;
      } catch {
        // Ignore browser-specific codec probe exceptions and try the next candidate.
      }
    }
  }
  return { mimeType: '', extension: 'mp4' };
}

function pad2(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0');
}

export function buildRecordingFilename(
  songTitle: string,
  extension: 'mp4' | 'webm' | 'wav',
  now: Date = new Date(),
): string {
  const cleanedTitle = songTitle
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\-\s]+|[.\-\s]+$/g, '')
    .slice(0, 72);

  const baseTitle = cleanedTitle || 'Guitar Play-Along';
  const datePart = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const timePart = `${pad2(now.getHours())}-${pad2(now.getMinutes())}-${pad2(now.getSeconds())}`;
  return `${baseTitle} - ${datePart} ${timePart}.${extension}`;
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export interface SimpleMediaDevice {
  readonly deviceId: string;
  readonly label: string;
}

export function isGuitarInterfaceLabel(label: string): boolean {
  const lower = label.toLowerCase();
  return GUITAR_INTERFACE_KEYWORDS.some((kw) => lower.includes(kw));
}

export function pickPreferredAudioInput(devices: readonly SimpleMediaDevice[]): string {
  if (devices.length === 0) return '';

  let bestDevice = devices[0]!;
  let bestScore = -Infinity;

  for (const device of devices) {
    const lower = device.label.toLowerCase();
    let score = 0;
    if (device.deviceId && device.deviceId !== 'default') score += 5;
    if (isGuitarInterfaceLabel(device.label)) score += 50;
    if (DEPRIORITIZED_INPUT_KEYWORDS.some((kw) => lower.includes(kw))) score -= 20;
    if (score > bestScore) {
      bestScore = score;
      bestDevice = device;
    }
  }
  return bestDevice.deviceId;
}

export function pickPreferredCamera(devices: readonly SimpleMediaDevice[]): string {
  if (devices.length === 0) return '';
  const nonVirtual = devices.find((d) => {
    const lower = d.label.toLowerCase();
    return !lower.includes('obs') && !lower.includes('virtual');
  });
  return (nonVirtual ?? devices[0]!).deviceId;
}

export function resolveChannelIndices(
  mode: RecordingChannelMode,
  availableChannels: number,
): readonly [number, number] {
  const maxIndex = Math.max(0, availableChannels - 1);
  const clamp = (index: number) => Math.min(index, maxIndex);

  switch (mode) {
    case 'ch1-mono':
      return [0, 0];
    case 'ch2-mono': {
      const ch = clamp(1);
      return [ch, ch];
    }
    case 'ch3-4':
      if (availableChannels >= 4) return [2, 3];
      if (availableChannels >= 3) return [2, 2];
      return [0, clamp(1)];
    case 'ch1-2':
    default:
      return [0, clamp(1)];
  }
}

/**
 * Returns true when a Web Audio `AudioContext` is paused or temporarily interrupted by
 * OS audio-session transitions (including WebKit's non-standard `'interrupted'` state
 * triggered when `getUserMedia` or `MediaRecorder` activates hardware capture on macOS).
 */
export function isAudioContextInterrupted(state: string): boolean {
  return state === 'suspended' || state === 'interrupted';
}

/**
 * Determines whether an already-opened MediaStream track satisfies the desired device ID,
 * falling back to device label comparison when WebKit omits or anonymizes `getSettings().deviceId`.
 */
export function doesOpenedTrackMatchTarget(options: {
  readonly hasStream: boolean;
  readonly openedId: string | null;
  readonly requestedId: string | null;
  readonly openedLabel: string;
  readonly targetId: string;
  readonly devices: readonly SimpleMediaDevice[];
}): boolean {
  if (!options.hasStream) return false;
  if (options.targetId === '') return true;
  if (options.openedId === options.targetId || options.requestedId === options.targetId) {
    return true;
  }
  const normalizedOpenedLabel = options.openedLabel.trim().toLowerCase();
  if (!normalizedOpenedLabel) return false;
  const targetDevice = options.devices.find((d) => d.deviceId === options.targetId);
  if (!targetDevice) return false;
  return targetDevice.label.trim().toLowerCase() === normalizedOpenedLabel;
}

const RECORDER_DEVICES_STORAGE_KEY = 'gt:video-recorder-devices:v1';

export interface SavedRecorderDevicePrefs {
  readonly cameraId: string;
  readonly cameraLabel: string;
  readonly audioId: string;
  readonly audioLabel: string;
  readonly recordingMode?: RecordingMediaMode;
}

const EMPTY_RECORDER_DEVICE_PREFS: SavedRecorderDevicePrefs = {
  cameraId: '',
  cameraLabel: '',
  audioId: '',
  audioLabel: '',
};

/** Loads last-used camera and audio interface preferences for single-pass stream acquisition. */
export function loadSavedRecorderDevicePrefs(): SavedRecorderDevicePrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return EMPTY_RECORDER_DEVICE_PREFS;
    }
    const raw = window.localStorage.getItem(RECORDER_DEVICES_STORAGE_KEY);
    if (!raw) return EMPTY_RECORDER_DEVICE_PREFS;
    const parsed = JSON.parse(raw) as Partial<SavedRecorderDevicePrefs>;
    return {
      cameraId: typeof parsed.cameraId === 'string' ? parsed.cameraId : '',
      cameraLabel: typeof parsed.cameraLabel === 'string' ? parsed.cameraLabel : '',
      audioId: typeof parsed.audioId === 'string' ? parsed.audioId : '',
      audioLabel: typeof parsed.audioLabel === 'string' ? parsed.audioLabel : '',
      recordingMode:
        parsed.recordingMode === 'audio' || parsed.recordingMode === 'video'
          ? parsed.recordingMode
          : undefined,
    };
  } catch {
    return EMPTY_RECORDER_DEVICE_PREFS;
  }
}

/** Persists the active camera or audio interface preference so future opens skip fallback probing. */
export function saveRecorderDevicePrefs(patch: Partial<SavedRecorderDevicePrefs>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const prev = loadSavedRecorderDevicePrefs();
    const next: SavedRecorderDevicePrefs = {
      cameraId: patch.cameraId ?? prev.cameraId,
      cameraLabel: patch.cameraLabel ?? prev.cameraLabel,
      audioId: patch.audioId ?? prev.audioId,
      audioLabel: patch.audioLabel ?? prev.audioLabel,
      recordingMode: patch.recordingMode ?? prev.recordingMode,
    };
    window.localStorage.setItem(RECORDER_DEVICES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

/** Finds a device matching a saved deviceId first, then falling back to a case-insensitive label match. */
export function findMatchingDeviceId(
  devices: readonly SimpleMediaDevice[],
  savedId: string,
  savedLabel: string,
): string {
  if (savedId && devices.some((d) => d.deviceId === savedId)) {
    return savedId;
  }
  const normalizedLabel = savedLabel.trim().toLowerCase();
  if (!normalizedLabel) return '';
  return devices.find((d) => d.label.trim().toLowerCase() === normalizedLabel)?.deviceId ?? '';
}

export interface PostOpenDeviceResolution {
  readonly selectedId: string;
  /** True when the already-opened stream should be kept without closing/reopening hardware. */
  readonly adoptOpenedStream: boolean;
}

/**
 * Reconciles the first-pass opened MediaStream track against newly enumerated device labels.
 * Prevents WKWebView double-open churn (opening default hardware, then closing and reopening it
 * 40ms later when enumerateDevices finally reveals real deviceIds) while still upgrading from
 * a built-in laptop mic to a dedicated guitar interface when one is discovered.
 */
export function resolvePostOpenDeviceSelection(options: {
  readonly kind: 'video' | 'audio';
  readonly devices: readonly SimpleMediaDevice[];
  readonly openedId: string | null;
  readonly openedLabel: string;
  readonly savedId: string;
  readonly savedLabel: string;
}): PostOpenDeviceResolution {
  const { kind, devices, openedId, openedLabel, savedId, savedLabel } = options;
  if (devices.length === 0) {
    return { selectedId: '', adoptOpenedStream: true };
  }

  const normalizedOpenedLabel = openedLabel.trim().toLowerCase();
  const matchedOpened =
    (openedId ? devices.find((d) => d.deviceId === openedId) : undefined) ??
    (normalizedOpenedLabel
      ? devices.find((d) => d.label.trim().toLowerCase() === normalizedOpenedLabel)
      : undefined);

  const savedMatchId = findMatchingDeviceId(devices, savedId, savedLabel);
  if (savedMatchId) {
    return {
      selectedId: savedMatchId,
      adoptOpenedStream: !openedId || matchedOpened?.deviceId === savedMatchId,
    };
  }

  if (kind === 'video') {
    const resolvedId = matchedOpened?.deviceId ?? pickPreferredCamera(devices);
    // Keep the already-streaming camera alive rather than tearing it down right after preview appears.
    return { selectedId: resolvedId, adoptOpenedStream: true };
  }

  const preferredGuitarId = pickPreferredAudioInput(devices);
  const preferredDevice = devices.find((d) => d.deviceId === preferredGuitarId);
  const openedIsGuitar =
    isGuitarInterfaceLabel(openedLabel) ||
    (matchedOpened ? isGuitarInterfaceLabel(matchedOpened.label) : false);
  const preferredIsGuitar = preferredDevice ? isGuitarInterfaceLabel(preferredDevice.label) : false;

  if (matchedOpened && (openedIsGuitar || !preferredIsGuitar)) {
    return { selectedId: matchedOpened.deviceId, adoptOpenedStream: true };
  }
  if (!matchedOpened && !preferredIsGuitar) {
    return { selectedId: preferredGuitarId, adoptOpenedStream: true };
  }
  if (matchedOpened && matchedOpened.deviceId === preferredGuitarId) {
    return { selectedId: preferredGuitarId, adoptOpenedStream: true };
  }
  return { selectedId: preferredGuitarId, adoptOpenedStream: false };
}

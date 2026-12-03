export type RecordingChannelMode = 'ch1-2' | 'ch1-mono' | 'ch2-mono' | 'ch3-4';

export interface RecordingChannelOption {
  readonly value: RecordingChannelMode;
  readonly label: string;
  readonly description: string;
}

export const RECORDING_CHANNEL_OPTIONS: readonly RecordingChannelOption[] = [
  {
    value: 'ch1-2',
    label: 'Ch 1–2 (Stereo / Amp Wet)',
    description: 'Stereo processed tone from your amp modeler or stereo interface (recommended for AM4)',
  },
  {
    value: 'ch1-mono',
    label: 'Ch 1 (Mono → Stereo)',
    description: 'Single guitar or mic plugged into Input 1, centered in both ears',
  },
  {
    value: 'ch2-mono',
    label: 'Ch 2 (Mono → Stereo)',
    description: 'Single guitar or mic plugged into Input 2, centered in both ears',
  },
  {
    value: 'ch3-4',
    label: 'Ch 3–4 (Dry DI / Aux)',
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
  extension: 'mp4' | 'webm',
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

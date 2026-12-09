import type {
  NativeAudioDeviceDirection,
  NativeAudioDeviceInfo,
  NativeAudioDeviceList,
} from './nativeRhythmBridge';

export interface AudioDeviceOptionGroup {
  readonly key: string;
  readonly label: string | null;
  readonly devices: readonly NativeAudioDeviceInfo[];
}

export interface FormatAudioDeviceLabelOptions {
  readonly showChannels?: boolean;
  readonly showDirection?: boolean;
  readonly showRawId?: boolean;
}

export function getAudioDeviceDisplayName(device: NativeAudioDeviceInfo): string {
  const display = device.displayName?.trim();
  return display && display.length > 0 ? display : device.name;
}

export function formatAudioDeviceDirection(
  direction?: NativeAudioDeviceDirection,
): string | null {
  if (direction === 'duplex') return 'In/Out';
  if (direction === 'input') return 'In';
  if (direction === 'output') return 'Out';
  return null;
}

export function formatAudioDeviceOptionLabel(
  device: NativeAudioDeviceInfo,
  options: FormatAudioDeviceLabelOptions = {},
): string {
  const { showChannels = true, showDirection = true, showRawId = false } = options;
  const displayName = getAudioDeviceDisplayName(device);
  const meta: string[] = [];

  if (showChannels && device.channels > 0) {
    meta.push(`${device.channels}ch`);
  }
  if (showDirection) {
    const dir = formatAudioDeviceDirection(device.direction);
    if (dir) meta.push(dir);
  }

  const metaSuffix = meta.length > 0 ? ` (${meta.join(' · ')})` : '';
  const star = device.isAudioInterface || device.isFractal ? ' ★' : '';
  const rawSuffix =
    showRawId && device.rawId && device.rawId !== displayName && !displayName.includes(device.rawId)
      ? ` — ${device.rawId}`
      : '';

  return `${displayName}${metaSuffix}${star}${rawSuffix}`;
}

export function hasAdvancedAudioDevices(list: NativeAudioDeviceList | null | undefined): boolean {
  if (!list) return false;
  return (
    list.inputs.some((d) => Boolean(d.isAdvanced)) ||
    list.outputs.some((d) => Boolean(d.isAdvanced))
  );
}

export function findRecommendedDeviceLabel(
  devices: readonly NativeAudioDeviceInfo[] | undefined,
  recommendedName: string | null | undefined,
): string | null {
  if (!recommendedName) return null;
  const match = devices?.find((d) => d.name === recommendedName);
  return match ? getAudioDeviceDisplayName(match) : recommendedName;
}

/**
 * Resolves a stored preference or active backend device name to an exact catalog `name`.
 * Preserves legacy Linux preferences stored as `desc.name()` when a matching primary device exists.
 */
export function resolveMatchingDeviceValue(
  devices: readonly NativeAudioDeviceInfo[] | undefined,
  savedValue: string | null | undefined,
): string | null {
  if (!savedValue || !devices || devices.length === 0) return null;
  const exact = devices.find((d) => d.name === savedValue);
  if (exact) return exact.name;
  const trimmed = savedValue.trim().toLowerCase();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/,\s*usb audio$/i, '').trim();
  const primaryMatch = devices.find((d) => {
    if (d.isAdvanced) return false;
    const display = getAudioDeviceDisplayName(d).toLowerCase();
    return display === trimmed || (stripped.length > 0 && display.startsWith(stripped));
  });
  return primaryMatch ? primaryMatch.name : null;
}

export function filterVisibleAudioDevices(
  devices: readonly NativeAudioDeviceInfo[],
  showAdvanced: boolean,
  selectedValue?: string | null,
): NativeAudioDeviceInfo[] {
  const seen = new Set<string>();
  const visible: NativeAudioDeviceInfo[] = [];
  for (const device of devices) {
    if (!device.name || seen.has(device.name)) continue;
    if (device.isAdvanced && !showAdvanced && device.name !== selectedValue) {
      continue;
    }
    seen.add(device.name);
    visible.push(device);
  }
  return visible;
}

function resolveGroupMeta(device: NativeAudioDeviceInfo): {
  key: string;
  label: string;
  order: number;
} {
  const backend = device.backend?.trim() || 'Audio';
  if (device.isAdvanced) {
    return {
      key: `advanced:${backend.toLowerCase()}`,
      label: `${backend} — Advanced Endpoints`,
      order: 90,
    };
  }
  if (device.isVirtual) {
    const order =
      backend === 'PipeWire'
        ? 10
        : backend === 'JACK'
          ? 20
          : backend === 'PulseAudio'
            ? 30
            : 40;
    return {
      key: `virtual:${backend.toLowerCase()}`,
      label: backend,
      order,
    };
  }
  return {
    key: `hardware:${backend.toLowerCase()}`,
    label: `${backend} — Hardware`,
    order: 50,
  };
}

/**
 * Organizes audio devices into clean `<optgroup>` buckets when multiple backends,
 * virtual audio servers, or advanced endpoints are present (e.g. Linux PipeWire/JACK/ALSA),
 * while keeping single-backend OS lists (macOS CoreAudio / Windows WASAPI) flat.
 */
export function groupAudioDevicesForSelect(
  devices: readonly NativeAudioDeviceInfo[],
  options: { showAdvanced: boolean; selectedValue?: string | null },
): AudioDeviceOptionGroup[] {
  const visible = filterVisibleAudioDevices(devices, options.showAdvanced, options.selectedValue);
  if (visible.length === 0) return [];

  const buckets = new Map<
    string,
    { key: string; label: string; order: number; devices: NativeAudioDeviceInfo[] }
  >();

  for (const device of visible) {
    const meta = resolveGroupMeta(device);
    const existing = buckets.get(meta.key);
    if (existing) {
      existing.devices.push(device);
    } else {
      buckets.set(meta.key, { ...meta, devices: [device] });
    }
  }

  const ordered = Array.from(buckets.values()).sort(
    (a, b) => a.order - b.order || a.label.localeCompare(b.label),
  );

  // Keep simple single-backend physical lists ungrouped (macOS CoreAudio / Windows WASAPI).
  if (ordered.length === 1 && !visible.some((d) => d.isVirtual || d.isAdvanced)) {
    return [{ key: ordered[0]!.key, label: null, devices: ordered[0]!.devices }];
  }

  return ordered.map(({ key, label, devices: groupDevices }) => ({
    key,
    label,
    devices: groupDevices,
  }));
}

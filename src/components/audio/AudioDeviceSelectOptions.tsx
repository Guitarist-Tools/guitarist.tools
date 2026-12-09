import {
  formatAudioDeviceOptionLabel,
  groupAudioDevicesForSelect,
} from '../../audio/audioDeviceFormatting';
import type { NativeAudioDeviceInfo } from '../../audio/nativeRhythmBridge';

interface AudioDeviceSelectOptionsProps {
  readonly devices: readonly NativeAudioDeviceInfo[];
  readonly selectedValue?: string | null;
  readonly showAdvanced: boolean;
  readonly showChannels?: boolean;
  readonly showDirection?: boolean;
}

/**
 * Renders deduplicated, backend-grouped `<option>` / `<optgroup>` entries for
 * native OS audio input/output selectors.
 */
export function AudioDeviceSelectOptions({
  devices,
  selectedValue,
  showAdvanced,
  showChannels = true,
  showDirection = true,
}: AudioDeviceSelectOptionsProps) {
  const groups = groupAudioDevicesForSelect(devices, { showAdvanced, selectedValue });

  return (
    <>
      {groups.map((group) => {
        const options = group.devices.map((d) => (
          <option key={d.name} value={d.name}>
            {formatAudioDeviceOptionLabel(d, {
              showChannels,
              showDirection,
              showRawId: showAdvanced && Boolean(d.isAdvanced),
            })}
          </option>
        ));
        return group.label ? (
          <optgroup key={group.key} label={group.label}>
            {options}
          </optgroup>
        ) : (
          options
        );
      })}
    </>
  );
}

import { describe, expect, it } from 'vitest';
import {
  findRecommendedDeviceLabel,
  formatAudioDeviceOptionLabel,
  groupAudioDevicesForSelect,
  hasAdvancedAudioDevices,
  resolveMatchingDeviceValue,
} from './audioDeviceFormatting';
import type { NativeAudioDeviceInfo } from './nativeRhythmBridge';

const LINUX_SAMPLE_OUTPUTS: NativeAudioDeviceInfo[] = [
  {
    name: 'pipewire',
    displayName: 'PipeWire (System Audio)',
    backend: 'PipeWire',
    direction: 'duplex',
    isVirtual: true,
    isAdvanced: false,
    rawId: 'pipewire',
    channels: 2,
    isDefault: true,
    isAudioInterface: false,
    isFractal: false,
  },
  {
    name: 'jack',
    displayName: 'JACK Audio Connection Kit',
    backend: 'JACK',
    direction: 'duplex',
    isVirtual: true,
    isAdvanced: false,
    rawId: 'jack',
    channels: 2,
    isDefault: false,
    isAudioInterface: false,
    isFractal: false,
  },
  {
    name: 'sysdefault:CARD=Device',
    displayName: 'USB Composite Device (Jieli Technology)',
    backend: 'ALSA',
    direction: 'duplex',
    isVirtual: false,
    isAdvanced: false,
    rawId: 'sysdefault:CARD=Device',
    channels: 2,
    isDefault: false,
    isAudioInterface: false,
    isFractal: false,
  },
  {
    name: 'hdmi:CARD=PCH,DEV=0',
    displayName: 'HDA Intel PCH — HDMI 0',
    backend: 'ALSA',
    direction: 'output',
    isVirtual: false,
    isAdvanced: false,
    rawId: 'hdmi:CARD=PCH,DEV=0',
    channels: 2,
    isDefault: false,
    isAudioInterface: false,
    isFractal: false,
  },
  {
    name: 'surround51:CARD=Device,DEV=0',
    displayName: 'USB Composite Device (Jieli Technology) [surround51]',
    backend: 'ALSA',
    direction: 'output',
    isVirtual: false,
    isAdvanced: true,
    rawId: 'surround51:CARD=Device,DEV=0',
    channels: 6,
    isDefault: false,
    isAudioInterface: false,
    isFractal: false,
  },
];

describe('audioDeviceFormatting', () => {
  it('hides advanced ALSA aliases by default and groups Linux devices by backend', () => {
    const groups = groupAudioDevicesForSelect(LINUX_SAMPLE_OUTPUTS, { showAdvanced: false });
    expect(groups.map((g) => g.label)).toEqual(['PipeWire', 'JACK', 'ALSA — Hardware']);
    const flatNames = groups.flatMap((g) => g.devices.map((d) => d.name));
    expect(flatNames).not.toContain('surround51:CARD=Device,DEV=0');
    expect(flatNames).toContain('sysdefault:CARD=Device');
    expect(flatNames).toContain('hdmi:CARD=PCH,DEV=0');
  });

  it('reveals advanced ALSA aliases in their own group when showAdvanced is enabled', () => {
    const groups = groupAudioDevicesForSelect(LINUX_SAMPLE_OUTPUTS, { showAdvanced: true });
    expect(groups.map((g) => g.label)).toEqual([
      'PipeWire',
      'JACK',
      'ALSA — Hardware',
      'ALSA — Advanced Endpoints',
    ]);
    expect(groups[3]?.devices[0]?.name).toBe('surround51:CARD=Device,DEV=0');
  });

  it('retains a currently selected advanced device even when showAdvanced is false', () => {
    const groups = groupAudioDevicesForSelect(LINUX_SAMPLE_OUTPUTS, {
      showAdvanced: false,
      selectedValue: 'surround51:CARD=Device,DEV=0',
    });
    const flatNames = groups.flatMap((g) => g.devices.map((d) => d.name));
    expect(flatNames).toContain('surround51:CARD=Device,DEV=0');
  });

  it('keeps single-backend physical lists flat on macOS/Windows', () => {
    const macInputs: NativeAudioDeviceInfo[] = [
      {
        name: 'Focusrite Scarlett 2i2 USB',
        displayName: 'Focusrite Scarlett 2i2 USB',
        backend: 'CoreAudio',
        direction: 'duplex',
        isVirtual: false,
        isAdvanced: false,
        channels: 2,
        isDefault: false,
        isAudioInterface: true,
        isFractal: false,
      },
      {
        name: 'MacBook Pro Microphone',
        displayName: 'MacBook Pro Microphone',
        backend: 'CoreAudio',
        direction: 'input',
        isVirtual: false,
        isAdvanced: false,
        channels: 1,
        isDefault: true,
        isAudioInterface: false,
        isFractal: false,
      },
    ];
    const groups = groupAudioDevicesForSelect(macInputs, { showAdvanced: false });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBeNull();
  });

  it('formats labels with direction capability, channels, interface star, and optional raw ID', () => {
    expect(formatAudioDeviceOptionLabel(LINUX_SAMPLE_OUTPUTS[2]!)).toBe(
      'USB Composite Device (Jieli Technology) (2ch · In/Out)',
    );
    expect(formatAudioDeviceOptionLabel(LINUX_SAMPLE_OUTPUTS[3]!)).toBe(
      'HDA Intel PCH — HDMI 0 (2ch · Out)',
    );
    expect(formatAudioDeviceOptionLabel(LINUX_SAMPLE_OUTPUTS[4]!, { showRawId: true })).toBe(
      'USB Composite Device (Jieli Technology) [surround51] (6ch · Out) — surround51:CARD=Device,DEV=0',
    );
  });

  it('detects advanced devices and resolves friendly recommended labels', () => {
    expect(
      hasAdvancedAudioDevices({
        driverBackend: 'PipeWire (ALSA)',
        inputs: [],
        outputs: LINUX_SAMPLE_OUTPUTS,
        recommendedInput: null,
        recommendedOutput: 'sysdefault:CARD=Device',
      }),
    ).toBe(true);
    expect(findRecommendedDeviceLabel(LINUX_SAMPLE_OUTPUTS, 'sysdefault:CARD=Device')).toBe(
      'USB Composite Device (Jieli Technology)',
    );
    expect(
      resolveMatchingDeviceValue(LINUX_SAMPLE_OUTPUTS, 'USB Composite Device, USB Audio'),
    ).toBe('sysdefault:CARD=Device');
    expect(resolveMatchingDeviceValue(LINUX_SAMPLE_OUTPUTS, 'Nonexistent Device')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildRecordingFilename,
  doesOpenedTrackMatchTarget,
  findMatchingDeviceId,
  formatRecordingDuration,
  isAudioContextInterrupted,
  pickPreferredAudioInput,
  pickPreferredCamera,
  pickSupportedVideoMimeType,
  resolveChannelIndices,
  resolvePostOpenDeviceSelection,
} from './recordingUtils';

describe('recordingUtils', () => {
  it('prefers native mp4 when supported and falls back cleanly to webm', () => {
    expect(pickSupportedVideoMimeType((mime) => mime === 'video/mp4')).toEqual({
      mimeType: 'video/mp4',
      extension: 'mp4',
    });

    expect(
      pickSupportedVideoMimeType((mime) => mime === 'video/webm;codecs=vp9,opus'),
    ).toEqual({
      mimeType: 'video/webm;codecs=vp9,opus',
      extension: 'webm',
    });

    expect(pickSupportedVideoMimeType(() => false)).toEqual({
      mimeType: '',
      extension: 'mp4',
    });
  });

  it('builds sanitized timestamped recording filenames', () => {
    const fixedDate = new Date(2026, 10, 30, 19, 5, 9);
    expect(buildRecordingFilename('Run / To : The * Hills?', 'mp4', fixedDate)).toBe(
      'Run - To - The - Hills - 2026-11-30 19-05-09.mp4',
    );
    expect(buildRecordingFilename('   ...   ', 'webm', fixedDate)).toBe(
      'Guitar Play-Along - 2026-11-30 19-05-09.webm',
    );
    expect(buildRecordingFilename('5150 Lead NAM', 'wav', fixedDate)).toBe(
      '5150 Lead NAM - 2026-11-30 19-05-09.wav',
    );
  });

  it('formats recording durations into MM:SS and H:MM:SS', () => {
    expect(formatRecordingDuration(0)).toBe('00:00');
    expect(formatRecordingDuration(65.8)).toBe('01:05');
    expect(formatRecordingDuration(3661)).toBe('1:01:01');
  });

  it('prefers guitar interfaces like AM4 and Focusrite Scarlett/Clarett over built-in laptop microphones', () => {
    const selected = pickPreferredAudioInput([
      { deviceId: 'default', label: 'Default - MacBook Pro Microphone (Built-in)' },
      { deviceId: 'mic-1', label: 'MacBook Pro Microphone (Built-in)' },
      { deviceId: 'am4-id', label: 'AM4 (4ch)' },
    ]);
    expect(selected).toBe('am4-id');

    const focusrite = pickPreferredAudioInput([
      { deviceId: 'mic-1', label: 'MacBook Pro Microphone (Built-in)' },
      { deviceId: 'scarlett-id', label: 'Scarlett Solo 4th Gen (1235:8218)' },
    ]);
    expect(focusrite).toBe('scarlett-id');

    const clarett = pickPreferredAudioInput([
      { deviceId: 'mic-1', label: 'Built-in Microphone' },
      { deviceId: 'clarett-id', label: 'Clarett+ 4Pre USB' },
    ]);
    expect(clarett).toBe('clarett-id');
  });

  it('skips virtual cameras when picking the default camera', () => {
    const selected = pickPreferredCamera([
      { deviceId: 'obs', label: 'OBS Virtual Camera' },
      { deviceId: 'facetime', label: 'FaceTime HD Camera' },
    ]);
    expect(selected).toBe('facetime');
  });

  it('maps multi-channel interface modes with graceful fallback for mono/stereo devices', () => {
    expect(resolveChannelIndices('ch1-2', 4)).toEqual([0, 1]);
    expect(resolveChannelIndices('ch1-mono', 4)).toEqual([0, 0]);
    expect(resolveChannelIndices('ch2-mono', 4)).toEqual([1, 1]);
    expect(resolveChannelIndices('ch3-4', 4)).toEqual([2, 3]);
    expect(resolveChannelIndices('ch3-4', 2)).toEqual([0, 1]);
    expect(resolveChannelIndices('ch1-2', 1)).toEqual([0, 0]);
  });

  it('detects both suspended and WebKit interrupted AudioContext states', () => {
    expect(isAudioContextInterrupted('suspended')).toBe(true);
    expect(isAudioContextInterrupted('interrupted')).toBe(true);
    expect(isAudioContextInterrupted('running')).toBe(false);
    expect(isAudioContextInterrupted('closed')).toBe(false);
  });

  it('matches already-open tracks by deviceId or WebKit fallback label to avoid hardware double-open', () => {
    const devices = [
      { deviceId: 'cam-1', label: 'UGREEN 15389' },
      { deviceId: 'cam-2', label: 'FaceTime HD Camera' },
    ];
    expect(
      doesOpenedTrackMatchTarget({
        hasStream: true,
        openedId: '__default__',
        requestedId: '__default__',
        openedLabel: 'UGREEN 15389',
        targetId: 'cam-1',
        devices,
      }),
    ).toBe(true);
    expect(
      doesOpenedTrackMatchTarget({
        hasStream: true,
        openedId: '__default__',
        requestedId: '__default__',
        openedLabel: 'UGREEN 15389',
        targetId: 'cam-2',
        devices,
      }),
    ).toBe(false);
  });

  it('adopts an already-open camera stream after permission reveals deviceIds without reopening hardware', () => {
    const cameras = [
      { deviceId: 'cam-facetime-hd', label: 'FaceTime HD Camera' },
      { deviceId: 'cam-usb', label: 'UGREEN 15389' },
    ];
    const resolved = resolvePostOpenDeviceSelection({
      kind: 'video',
      devices: cameras,
      openedId: '__default__',
      openedLabel: 'fake_device_0',
      savedId: '',
      savedLabel: '',
    });
    expect(resolved).toEqual({
      selectedId: 'cam-facetime-hd',
      adoptOpenedStream: true,
    });
  });

  it('keeps an already-open guitar interface or non-interface default without reopening, and upgrades only from built-in mic to guitar interface', () => {
    const devicesWithAm4 = [
      { deviceId: 'mic-1', label: 'MacBook Pro Microphone' },
      { deviceId: 'am4-1', label: 'AM4 (4ch)' },
    ];

    // Already opened AM4 -> adopt without reopening
    expect(
      resolvePostOpenDeviceSelection({
        kind: 'audio',
        devices: devicesWithAm4,
        openedId: '__default__',
        openedLabel: 'AM4 (4ch)',
        savedId: '',
        savedLabel: '',
      }),
    ).toEqual({ selectedId: 'am4-1', adoptOpenedStream: true });

    // Opened built-in mic while AM4 is connected -> upgrade to AM4
    expect(
      resolvePostOpenDeviceSelection({
        kind: 'audio',
        devices: devicesWithAm4,
        openedId: 'mic-1',
        openedLabel: 'MacBook Pro Microphone',
        savedId: '',
        savedLabel: '',
      }),
    ).toEqual({ selectedId: 'am4-1', adoptOpenedStream: false });

    // Only built-in mics exist -> adopt without reopening
    expect(
      resolvePostOpenDeviceSelection({
        kind: 'audio',
        devices: [{ deviceId: 'mic-1', label: 'MacBook Pro Microphone' }],
        openedId: '__default__',
        openedLabel: 'Fake Default Audio Input',
        savedId: '',
        savedLabel: '',
      }),
    ).toEqual({ selectedId: 'mic-1', adoptOpenedStream: true });

    expect(findMatchingDeviceId(devicesWithAm4, 'stale-id', 'AM4 (4ch)')).toBe('am4-1');
  });
});

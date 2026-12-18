import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NATIVE_BUFFER_FRAMES,
  getDefaultExerciseBufferFrames,
  getDefaultNativeBufferFrames,
  IOS_DEFAULT_NATIVE_BUFFER_FRAMES,
  isIosPlatform,
  isLinuxDesktopPlatform,
  isMacDesktopPlatform,
  LINUX_DEFAULT_NATIVE_BUFFER_FRAMES,
  MACOS_DEFAULT_NATIVE_BUFFER_FRAMES,
  MOBILE_DEFAULT_NATIVE_BUFFER_FRAMES,
} from './nativeBufferDefaults';

describe('nativeBufferDefaults', () => {
  it('detects Linux desktop platforms and excludes macOS, Windows, and Android', () => {
    expect(isLinuxDesktopPlatform('Linux x86_64', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64)')).toBe(true);
    expect(isLinuxDesktopPlatform('', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')).toBe(true);
    expect(isLinuxDesktopPlatform('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(false);
    expect(isLinuxDesktopPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
    expect(isLinuxDesktopPlatform('Linux armv8l', 'Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(false);
  });

  it('defaults to 32 frames on macOS/iOS, 64 on Android/Windows, and 256 on Linux desktop', () => {
    expect(isIosPlatform('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')).toBe(true);
    expect(isIosPlatform('Linux armv8l', 'Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(false);
    expect(isMacDesktopPlatform('MacIntel', 'Macintosh')).toBe(true);
    expect(isMacDesktopPlatform('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')).toBe(false);
    expect(getDefaultNativeBufferFrames('Linux x86_64', 'Ubuntu Linux')).toBe(
      LINUX_DEFAULT_NATIVE_BUFFER_FRAMES,
    );
    expect(getDefaultNativeBufferFrames('MacIntel', 'Macintosh')).toBe(
      MACOS_DEFAULT_NATIVE_BUFFER_FRAMES,
    );
    expect(getDefaultNativeBufferFrames('Win32', 'Windows NT 10.0')).toBe(DEFAULT_NATIVE_BUFFER_FRAMES);
    expect(getDefaultNativeBufferFrames('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')).toBe(
      IOS_DEFAULT_NATIVE_BUFFER_FRAMES,
    );
    expect(getDefaultNativeBufferFrames('Linux armv8l', 'Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(
      MOBILE_DEFAULT_NATIVE_BUFFER_FRAMES,
    );
  });

  it('keeps 64-frame exercise default on macOS dual-stream CoreAudioEngine while preserving iOS 32 and Linux 256', () => {
    expect(getDefaultExerciseBufferFrames('MacIntel', 'Macintosh')).toBe(
      DEFAULT_NATIVE_BUFFER_FRAMES,
    );
    expect(
      getDefaultExerciseBufferFrames('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'),
    ).toBe(IOS_DEFAULT_NATIVE_BUFFER_FRAMES);
    expect(getDefaultExerciseBufferFrames('Linux x86_64', 'Ubuntu Linux')).toBe(
      LINUX_DEFAULT_NATIVE_BUFFER_FRAMES,
    );
  });
});

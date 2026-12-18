/** Available native audio buffer sizes (frames) for the Live Rig engine. */
export const LIVE_BUFFER_OPTIONS = [8, 16, 32, 64, 128, 256, 512, 1024] as const;

/** Available native audio buffer sizes (frames) for the Rhythm Sync engine. */
export const RHYTHM_BUFFER_OPTIONS = [32, 64, 128, 256, 512, 1024] as const;

/** Safe default on Windows ASIO/WASAPI. */
export const DEFAULT_NATIVE_BUFFER_FRAMES = 64;

/** Ultra-low-latency default on macOS full-duplex CoreAudio HAL (~0.67 ms/side at 48 kHz, 0 ms FIFO). */
export const MACOS_DEFAULT_NATIVE_BUFFER_FRAMES = 32;

/** Safe default on Linux desktop (PipeWire/ALSA where 64–128 frames can trigger XRUN storms). */
export const LINUX_DEFAULT_NATIVE_BUFFER_FRAMES = 256;

/** Ultra-low-latency default on iOS full-duplex CoreAudio RemoteIO (~0.67 ms/side at 48 kHz; iOS rounds up if a route requires 64). */
export const IOS_DEFAULT_NATIVE_BUFFER_FRAMES = 32;

/** Low-latency default on Android AAudio (~1.33 ms at 48 kHz). */
export const MOBILE_DEFAULT_NATIVE_BUFFER_FRAMES = 64;

/** Returns true when running on a macOS desktop environment (excluding iOS/iPadOS). */
export function isMacDesktopPlatform(platform?: string, userAgent?: string): boolean {
  if (isIosPlatform(platform, userAgent)) return false;
  const plat = platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /mac/i.test(plat) || /macintosh|mac os x/i.test(ua);
}

/** Returns true when running on a Linux desktop environment (excluding Android). */
export function isLinuxDesktopPlatform(platform?: string, userAgent?: string): boolean {
  const plat = platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (/android/i.test(ua)) return false;
  return /linux/i.test(plat) || /linux/i.test(ua);
}

/** Returns true when running on iOS or iPadOS. */
export function isIosPlatform(platform?: string, userAgent?: string): boolean {
  const plat = platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (/iphone|ipad|ipod/i.test(ua) || /iphone|ipad|ipod/i.test(plat)) {
    return true;
  }
  // iPadOS 13+ reports desktop-class MacIntel UA with touch points > 1.
  if (
    platform === undefined &&
    userAgent === undefined &&
    typeof navigator !== 'undefined' &&
    /mac/i.test(plat) &&
    (navigator.maxTouchPoints ?? 0) > 1
  ) {
    return true;
  }
  return false;
}

/** Returns true when running on iOS, iPadOS, or Android mobile platforms. */
export function isMobilePlatform(platform?: string, userAgent?: string): boolean {
  if (isIosPlatform(platform, userAgent)) {
    return true;
  }
  const plat = platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /android/i.test(ua) || /android/i.test(plat);
}

/**
 * Returns the recommended initial native audio buffer size for the host OS.
 * Linux defaults to 256 frames, macOS & iOS default to 32 frames (~0.67 ms/side at 48 kHz on
 * full-duplex CoreAudio HAL / RemoteIO with 0 ms FIFO), and Windows & Android default to 64 frames.
 */
export function getDefaultNativeBufferFrames(platform?: string, userAgent?: string): number {
  if (isIosPlatform(platform, userAgent)) {
    return IOS_DEFAULT_NATIVE_BUFFER_FRAMES;
  }
  if (isMobilePlatform(platform, userAgent)) {
    return MOBILE_DEFAULT_NATIVE_BUFFER_FRAMES;
  }
  if (isMacDesktopPlatform(platform, userAgent)) {
    return MACOS_DEFAULT_NATIVE_BUFFER_FRAMES;
  }
  return isLinuxDesktopPlatform(platform, userAgent)
    ? LINUX_DEFAULT_NATIVE_BUFFER_FRAMES
    : DEFAULT_NATIVE_BUFFER_FRAMES;
}

/**
 * Returns the recommended buffer size for dual-stream exercise engines (`CoreAudioEngine` via
 * `cpal` AUHAL + `SampleRing` FIFO). Keeps 64 frames (~1.33 ms/side at 48 kHz) on macOS desktop
 * so hosting NAM + Cab IR + pedals across asynchronous input/output callbacks never starves at
 * 32 frames, while preserving 32 frames on iOS `AVAudioSession` and 256 frames on Linux.
 */
export function getDefaultExerciseBufferFrames(platform?: string, userAgent?: string): number {
  if (isMacDesktopPlatform(platform, userAgent)) {
    return DEFAULT_NATIVE_BUFFER_FRAMES;
  }
  return getDefaultNativeBufferFrames(platform, userAgent);
}

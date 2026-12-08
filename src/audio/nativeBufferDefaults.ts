/** Available native audio buffer sizes (frames) for the Live Rig engine. */
export const LIVE_BUFFER_OPTIONS = [8, 16, 32, 64, 128, 256, 512, 1024] as const;

/** Available native audio buffer sizes (frames) for the Rhythm Sync engine. */
export const RHYTHM_BUFFER_OPTIONS = [32, 64, 128, 256, 512, 1024] as const;

/** Safe default on macOS CoreAudio and Windows ASIO/WASAPI. */
export const DEFAULT_NATIVE_BUFFER_FRAMES = 64;

/** Safe default on Linux desktop (PipeWire/ALSA where 64–128 frames can trigger XRUN storms). */
export const LINUX_DEFAULT_NATIVE_BUFFER_FRAMES = 256;

/** Returns true when running on a Linux desktop environment (excluding Android). */
export function isLinuxDesktopPlatform(platform?: string, userAgent?: string): boolean {
  const plat = platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (/android/i.test(ua)) return false;
  return /linux/i.test(plat) || /linux/i.test(ua);
}

/**
 * Returns the recommended initial native audio buffer size for the host OS.
 * Linux defaults to 256 frames for PipeWire/ALSA stability; macOS/Windows default to 64 frames.
 */
export function getDefaultNativeBufferFrames(platform?: string, userAgent?: string): number {
  return isLinuxDesktopPlatform(platform, userAgent)
    ? LINUX_DEFAULT_NATIVE_BUFFER_FRAMES
    : DEFAULT_NATIVE_BUFFER_FRAMES;
}

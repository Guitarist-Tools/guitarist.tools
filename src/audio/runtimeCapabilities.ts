import { isTauriRuntime } from './nativeRhythmBridge';

export type AudioBackendKind = 'native' | 'web-audio';

export interface RuntimeCapabilities {
  /** True when running inside the Tauri native app (desktop or mobile) with the Rust audio backend. */
  readonly isDesktopApp: boolean;
  /** True when running inside the native Tauri iOS or Android app. */
  readonly isMobileNativeApp: boolean;
  /** Audio capture backend: cross-platform Rust native audio (CoreAudio/AAudio/WASAPI/ALSA), `getUserMedia` on web. */
  readonly audioBackend: AudioBackendKind;
  /** Zero-Python local tab upload (PDF, Guitar Pro .gp, MusicXML, ASCII) works on Desktop, Mobile, and Web. */
  readonly isTabUploadAvailable: boolean;
  /** Local AI stem separation & Python sidecar require the Desktop app (macOS/Windows/Linux). */
  readonly isTrackExtractionAvailable: boolean;
  /** TONE3000 OAuth & library browser is available in the native Desktop (macOS/Windows/Linux) and Mobile (iOS/Android) apps. */
  readonly isTone3000Available: boolean;
  /** Concise short label for audio connection buttons ("Interface" vs "Mic"). */
  readonly inputShortLabel: string;
}

/** Returns true when the current WebView user agent belongs to iOS, iPadOS, or Android. */
export function isMobileUserAgent(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (/iphone|ipad|ipod|android/i.test(ua)) return true;
  if (
    userAgent === undefined &&
    typeof navigator !== 'undefined' &&
    /macintosh/i.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves runtime capabilities for the active host environment (Desktop Tauri, Mobile Tauri, or Web browser).
 * Accepts optional overrides for deterministic unit testing.
 */
export function getRuntimeCapabilities(
  isNativeOverride?: boolean,
  isMobileOverride?: boolean,
): RuntimeCapabilities {
  const isNative = isNativeOverride ?? isTauriRuntime();
  const isMobile = isMobileOverride ?? isMobileUserAgent();
  const isMobileNativeApp = isNative && isMobile;
  return {
    isDesktopApp: isNative,
    isMobileNativeApp,
    audioBackend: isNative ? 'native' : 'web-audio',
    isTabUploadAvailable: true,
    isTrackExtractionAvailable: isNative && !isMobileNativeApp,
    isTone3000Available: isNative,
    inputShortLabel: isNative ? 'Interface' : 'Mic',
  };
}

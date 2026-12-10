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
  /** Concise short label for audio connection buttons ("Interface" vs "Mic"). */
  readonly inputShortLabel: string;
}

/** Returns true when the current WebView user agent belongs to iOS or Android. */
export function isMobileUserAgent(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /iphone|ipad|ipod|android/i.test(ua);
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
    inputShortLabel: isNative ? 'Interface' : 'Mic',
  };
}

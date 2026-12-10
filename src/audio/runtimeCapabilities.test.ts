import { describe, expect, it } from 'vitest';
import { getRuntimeCapabilities } from './runtimeCapabilities';

describe('runtimeCapabilities (Desktop Tauri+Rust vs Web fallback)', () => {
  it('enables native Rust audio, PDF tab upload, and Track Extraction in Desktop Tauri mode', () => {
    const caps = getRuntimeCapabilities(true);
    expect(caps.isDesktopApp).toBe(true);
    expect(caps.audioBackend).toBe('native');
    expect(caps.isTabUploadAvailable).toBe(true);
    expect(caps.isTrackExtractionAvailable).toBe(true);
    expect(caps.inputShortLabel).toBe('Interface');
  });

  it('falls back to Web Audio getUserMedia and disables Desktop-only features in Web mode', () => {
    const caps = getRuntimeCapabilities(false);
    expect(caps.isDesktopApp).toBe(false);
    expect(caps.audioBackend).toBe('web-audio');
    expect(caps.isTabUploadAvailable).toBe(true);
    expect(caps.isTrackExtractionAvailable).toBe(false);
    expect(caps.inputShortLabel).toBe('Mic');
  });

  it('enables native Rust audio on Mobile Tauri while keeping Desktop-only Python sidecar disabled', () => {
    const caps = getRuntimeCapabilities(true, true);
    expect(caps.isDesktopApp).toBe(true);
    expect(caps.isMobileNativeApp).toBe(true);
    expect(caps.audioBackend).toBe('native');
    expect(caps.isTabUploadAvailable).toBe(true);
    expect(caps.isTrackExtractionAvailable).toBe(false);
    expect(caps.inputShortLabel).toBe('Interface');
  });

  it('defaults to Web mode when __TAURI_INTERNALS__ is absent', () => {
    const caps = getRuntimeCapabilities();
    expect(caps.isDesktopApp).toBe(false);
    expect(caps.isTabUploadAvailable).toBe(true);
    expect(caps.isTrackExtractionAvailable).toBe(false);
    expect(caps.audioBackend).toBe('web-audio');
  });
});

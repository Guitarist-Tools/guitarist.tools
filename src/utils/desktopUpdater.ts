import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { flushPracticeToDisk } from '../state/practiceFlush';
import type { UpdateChannel } from './appUpdates';

export interface DesktopUpdateCapability {
  readonly canAutoUpdate: boolean;
  readonly unavailableReason: string | null;
}

export interface DesktopUpdateInfo {
  readonly canAutoUpdate: boolean;
  readonly unavailableReason: string | null;
  readonly updateAvailable: boolean;
  readonly currentVersion: string;
  readonly version: string | null;
  readonly date: string | null;
  readonly body: string | null;
}

export type DesktopUpdateProgressEvent =
  | {
      readonly event: 'started';
      readonly contentLength: number | null;
    }
  | {
      readonly event: 'progress';
      readonly chunkLength: number;
      readonly downloadedBytes: number;
      readonly contentLength: number | null;
    }
  | {
      readonly event: 'finished';
      readonly downloadedBytes: number;
    };

export interface DesktopUpdateInstallResult {
  readonly version: string;
  readonly requiresRestart: boolean;
}

/** Returns true when running inside the Tauri desktop shell (macOS, Windows, Linux). */
export function isDesktopUpdaterEnvironment(): boolean {
  if (!isTauriRuntime()) return false;
  return !getRuntimeCapabilities().isMobileNativeApp;
}

/** Queries the Rust backend to check whether signed in-app updates are available for the given channel. */
export async function checkDesktopUpdate(
  channel: UpdateChannel = 'stable',
): Promise<DesktopUpdateInfo | null> {
  if (!isDesktopUpdaterEnvironment()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DesktopUpdateInfo>('check_desktop_update', { channel });
}

/** Downloads, verifies, and installs/stages the pending desktop update while streaming progress. */
export async function installDesktopUpdate(
  onProgress: (event: DesktopUpdateProgressEvent) => void,
  channel: UpdateChannel = 'stable',
): Promise<DesktopUpdateInstallResult> {
  if (!isDesktopUpdaterEnvironment()) {
    throw new Error('In-app updates are only supported in the desktop app.');
  }
  const { Channel, invoke } = await import('@tauri-apps/api/core');
  const progressChannel = new Channel<DesktopUpdateProgressEvent>();
  progressChannel.onmessage = onProgress;
  return invoke<DesktopUpdateInstallResult>('install_desktop_update', {
    onProgress: progressChannel,
    channel,
  });
}

/** Flushes pending desktop disk writes, shuts down audio/sidecars, and restarts into the updated app. */
export async function relaunchDesktopApp(): Promise<void> {
  if (!isDesktopUpdaterEnvironment()) {
    throw new Error('App restart is only supported in the desktop app.');
  }
  await Promise.allSettled([
    import('../state/tabLibraryDb').then(({ flushTabLibraryToDisk }) => flushTabLibraryToDisk()),
    flushPracticeToDisk(),
  ]);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('relaunch_desktop_app');
}

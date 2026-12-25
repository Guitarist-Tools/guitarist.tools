import {
  buildReleaseInfoForVersion,
  fetchLatestRelease,
  getCurrentAppVersion,
  getDismissedUpdateVersion,
  getSnoozedUpdate,
  getUpdateChannel,
  isNewerVersion,
  isVersionSnoozed,
  readPreviewUpdateOverride,
  setDismissedUpdateVersion,
  setSnoozedUpdate,
  setUpdateChannel,
  UPDATE_SNOOZE_DURATION_MS,
  type AppReleaseInfo,
  type SnoozedUpdate,
  type UpdateChannel,
} from '../utils/appUpdates';
import {
  checkDesktopUpdate,
  installDesktopUpdate,
  isDesktopUpdaterEnvironment,
  relaunchDesktopApp,
  type DesktopUpdateInfo,
  type DesktopUpdateInstallResult,
  type DesktopUpdateProgressEvent,
} from '../utils/desktopUpdater';

export type UpdateCheckStatus = 'idle' | 'checking' | 'available' | 'up-to-date' | 'error';

export type UpdateInstallPhase =
  | 'idle'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'relaunching'
  | 'error';

export type UpdateErrorOrigin = 'install' | 'relaunch' | null;

export interface UpdateDownloadProgress {
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
}

export interface AppUpdatesSnapshot {
  readonly currentVersion: string;
  readonly updateChannel: UpdateChannel;
  readonly status: UpdateCheckStatus;
  readonly availableRelease: AppReleaseInfo | null;
  readonly canAutoUpdate: boolean;
  readonly unavailableReason: string | null;
  readonly dismissedVersion: string | null;
  readonly snoozedUpdate: SnoozedUpdate | null;
  readonly lastCheckedAt: number | null;
  readonly installPhase: UpdateInstallPhase;
  readonly progress: UpdateDownloadProgress | null;
  readonly installError: string | null;
  readonly errorOrigin: UpdateErrorOrigin;
}

export interface AppUpdatesDependencies {
  readonly getCurrentVersion: () => string;
  readonly isDesktopEnv: () => boolean;
  readonly readPreviewOverride: () => AppReleaseInfo | null;
  readonly checkDesktopUpdate: (channel: UpdateChannel) => Promise<DesktopUpdateInfo | null>;
  readonly installDesktopUpdate: (
    onProgress: (event: DesktopUpdateProgressEvent) => void,
    channel: UpdateChannel,
  ) => Promise<DesktopUpdateInstallResult>;
  readonly relaunchDesktopApp: () => Promise<void>;
  readonly fetchLatestRelease: (channel: UpdateChannel) => Promise<AppReleaseInfo | null>;
  readonly now: () => number;
}

const DEFAULT_DEPS: AppUpdatesDependencies = {
  getCurrentVersion: getCurrentAppVersion,
  isDesktopEnv: isDesktopUpdaterEnvironment,
  readPreviewOverride: readPreviewUpdateOverride,
  checkDesktopUpdate,
  installDesktopUpdate,
  relaunchDesktopApp,
  fetchLatestRelease: (channel) => fetchLatestRelease(fetch, channel),
  now: () => Date.now(),
};

function formatErrorMessage(err: unknown): string | null {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === 'string' && err.trim()) return err.trim();
  return null;
}

function computeProgressPercent(downloadedBytes: number, totalBytes: number | null): number | null {
  if (totalBytes === null || totalBytes <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
}

function isLockedInstallPhase(phase: UpdateInstallPhase): boolean {
  return (
    phase === 'downloading' ||
    phase === 'installing' ||
    phase === 'ready' ||
    phase === 'relaunching'
  );
}

export class AppUpdatesStore {
  private snapshot: AppUpdatesSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly deps: AppUpdatesDependencies;
  private inFlightCheck: Promise<void> | null = null;
  private generation = 0;

  constructor(deps: Partial<AppUpdatesDependencies> = {}) {
    this.deps = { ...DEFAULT_DEPS, ...deps };
    const preview = this.deps.readPreviewOverride();
    const currentVersion = this.deps.getCurrentVersion();
    const updateChannel = getUpdateChannel();
    const isPreviewNewer =
      preview !== null && isNewerVersion(preview.version, currentVersion, true);
    const now = this.deps.now();
    this.snapshot = {
      currentVersion,
      updateChannel,
      status: isPreviewNewer ? 'available' : 'idle',
      availableRelease: isPreviewNewer ? preview : null,
      canAutoUpdate: isPreviewNewer ? this.deps.isDesktopEnv() : false,
      unavailableReason: null,
      dismissedVersion: isPreviewNewer ? null : getDismissedUpdateVersion(),
      snoozedUpdate: isPreviewNewer ? null : getSnoozedUpdate(now),
      lastCheckedAt: null,
      installPhase: 'idle',
      progress: null,
      installError: null,
      errorOrigin: null,
    };
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): AppUpdatesSnapshot => this.snapshot;

  public async checkNow(options?: { readonly clearDismissed?: boolean }): Promise<void> {
    if (this.deps.readPreviewOverride()) return;
    if (isLockedInstallPhase(this.snapshot.installPhase)) return;

    if (options?.clearDismissed) {
      this.clearSnoozeAndDismiss();
    }
    if (this.inFlightCheck) {
      await this.inFlightCheck;
      return;
    }

    const runGen = ++this.generation;
    this.update({ status: 'checking' });

    const pending = this.executeCheck(runGen);
    this.inFlightCheck = pending;
    try {
      await pending;
    } finally {
      if (this.inFlightCheck === pending) {
        this.inFlightCheck = null;
      }
    }
  }

  public setUpdateChannel(channel: UpdateChannel): void {
    if (isLockedInstallPhase(this.snapshot.installPhase)) return;
    const normalized = setUpdateChannel(channel);
    if (normalized === this.snapshot.updateChannel) return;
    this.generation += 1;
    this.inFlightCheck = null;
    setDismissedUpdateVersion(null);
    setSnoozedUpdate(null);
    this.update({
      updateChannel: normalized,
      status: 'idle',
      availableRelease: null,
      dismissedVersion: null,
      snoozedUpdate: null,
      installPhase: 'idle',
      installError: null,
      errorOrigin: null,
      progress: null,
    });
    void this.checkNow({ clearDismissed: true });
  }

  public remindMeLater(): void {
    const target = this.snapshot.availableRelease?.version;
    if (!target) return;
    const snoozed = setSnoozedUpdate(target, UPDATE_SNOOZE_DURATION_MS, this.deps.now());
    this.update({
      snoozedUpdate: snoozed,
      ...(this.snapshot.installPhase === 'error'
        ? { installPhase: 'idle', installError: null, errorOrigin: null }
        : {}),
    });
  }

  public dismissAvailable(): void {
    const target = this.snapshot.availableRelease?.version;
    if (!target) return;
    setDismissedUpdateVersion(target);
    setSnoozedUpdate(null);
    this.update({
      dismissedVersion: target,
      snoozedUpdate: null,
      ...(this.snapshot.installPhase === 'error'
        ? { installPhase: 'idle', installError: null, errorOrigin: null }
        : {}),
    });
  }

  public async downloadAndInstall(): Promise<void> {
    if (!this.snapshot.availableRelease || !this.snapshot.canAutoUpdate) return;
    if (isLockedInstallPhase(this.snapshot.installPhase)) return;

    this.generation += 1;
    this.inFlightCheck = null;
    this.clearSnoozeAndDismiss();
    this.update({
      status: 'available',
      installPhase: 'downloading',
      progress: { downloadedBytes: 0, totalBytes: null, percent: null },
      installError: null,
      errorOrigin: null,
    });

    try {
      await this.deps.installDesktopUpdate(
        (event) => this.applyProgressEvent(event),
        this.snapshot.updateChannel,
      );
      this.update({
        installPhase: 'ready',
        installError: null,
        errorOrigin: null,
        progress: this.snapshot.progress
          ? { ...this.snapshot.progress, percent: 100 }
          : { downloadedBytes: 0, totalBytes: null, percent: 100 },
      });
    } catch (err) {
      this.update({
        installPhase: 'error',
        installError: formatErrorMessage(err),
        errorOrigin: 'install',
      });
    }
  }

  public async relaunch(): Promise<void> {
    if (
      this.snapshot.installPhase === 'downloading' ||
      this.snapshot.installPhase === 'installing' ||
      this.snapshot.installPhase === 'relaunching'
    ) {
      return;
    }
    this.generation += 1;
    this.inFlightCheck = null;
    this.update({ installPhase: 'relaunching', installError: null, errorOrigin: null });
    try {
      await this.deps.relaunchDesktopApp();
    } catch (err) {
      this.update({
        installPhase: 'error',
        installError: formatErrorMessage(err),
        errorOrigin: 'relaunch',
      });
    }
  }

  public async retry(): Promise<void> {
    if (this.snapshot.errorOrigin === 'relaunch') {
      await this.relaunch();
      return;
    }
    await this.downloadAndInstall();
  }

  public clearAvailableWhenDisabled(): void {
    if (this.deps.readPreviewOverride()) return;
    if (this.snapshot.installPhase !== 'idle') return;
    this.generation += 1;
    this.inFlightCheck = null;
    if (!this.snapshot.availableRelease && this.snapshot.status === 'idle') return;
    this.update({ status: 'idle', availableRelease: null, canAutoUpdate: false });
  }

  public isBannerVisible(isAutoCheckEnabled: boolean): boolean {
    const { availableRelease, installPhase, dismissedVersion, snoozedUpdate } = this.snapshot;
    if (!availableRelease) return false;

    if (
      installPhase === 'downloading' ||
      installPhase === 'installing' ||
      installPhase === 'relaunching' ||
      installPhase === 'error'
    ) {
      return true;
    }

    const hiddenByUser =
      dismissedVersion === availableRelease.version ||
      isVersionSnoozed(availableRelease.version, snoozedUpdate, this.deps.now());

    if (installPhase === 'ready') {
      return !hiddenByUser;
    }
    return isAutoCheckEnabled && !hiddenByUser;
  }

  private async executeCheck(runGen: number): Promise<void> {
    const channel = this.snapshot.updateChannel;
    const includePrerelease = channel === 'beta';
    let fallbackReason: string | null = null;
    if (this.deps.isDesktopEnv()) {
      const desktopResult = await this.tryDesktopUpdateCheck(runGen, channel);
      if (desktopResult.handled) return;
      fallbackReason = desktopResult.unavailableReason;
    }

    const latest = await this.deps.fetchLatestRelease(channel);
    if (runGen !== this.generation || isLockedInstallPhase(this.snapshot.installPhase)) return;

    const checkedAt = this.deps.now();
    if (!latest) {
      this.update({
        status: 'error',
        canAutoUpdate: false,
        unavailableReason: fallbackReason,
        lastCheckedAt: checkedAt,
      });
      return;
    }

    if (isNewerVersion(latest.version, this.snapshot.currentVersion, includePrerelease)) {
      this.applyAvailableResult(latest, false, fallbackReason, checkedAt);
      return;
    }

    this.applyUpToDateResult(false, fallbackReason, checkedAt);
  }

  private async tryDesktopUpdateCheck(
    runGen: number,
    channel: UpdateChannel,
  ): Promise<{ readonly handled: boolean; readonly unavailableReason: string | null }> {
    const includePrerelease = channel === 'beta';
    try {
      const info = await this.deps.checkDesktopUpdate(channel);
      if (runGen !== this.generation || isLockedInstallPhase(this.snapshot.installPhase)) {
        return { handled: true, unavailableReason: null };
      }
      if (!info || !info.canAutoUpdate) {
        return { handled: false, unavailableReason: info?.unavailableReason ?? null };
      }

      const checkedAt = this.deps.now();
      if (
        info.updateAvailable &&
        info.version &&
        isNewerVersion(info.version, this.snapshot.currentVersion, includePrerelease)
      ) {
        const release = buildReleaseInfoForVersion(info.version, info.date, '', {
          includePrerelease,
        });
        if (release) {
          this.applyAvailableResult(release, true, null, checkedAt);
          return { handled: true, unavailableReason: null };
        }
      }

      this.applyUpToDateResult(true, null, checkedAt);
      return { handled: true, unavailableReason: null };
    } catch {
      return { handled: false, unavailableReason: 'manifest_unavailable' };
    }
  }

  private applyAvailableResult(
    release: AppReleaseInfo,
    canAutoUpdate: boolean,
    unavailableReason: string | null,
    checkedAt: number,
  ): void {
    const versionChanged = this.snapshot.availableRelease?.version !== release.version;
    const resetStaleError = this.snapshot.installPhase === 'error' && versionChanged;
    this.update({
      status: 'available',
      availableRelease: release,
      canAutoUpdate,
      unavailableReason,
      lastCheckedAt: checkedAt,
      ...(resetStaleError
        ? { installPhase: 'idle', installError: null, errorOrigin: null, progress: null }
        : {}),
    });
  }

  private applyUpToDateResult(
    canAutoUpdate: boolean,
    unavailableReason: string | null,
    checkedAt: number,
  ): void {
    const resetError = this.snapshot.installPhase === 'error';
    this.update({
      status: 'up-to-date',
      availableRelease: null,
      canAutoUpdate,
      unavailableReason,
      lastCheckedAt: checkedAt,
      ...(resetError
        ? { installPhase: 'idle', installError: null, errorOrigin: null, progress: null }
        : {}),
    });
  }

  private applyProgressEvent(event: DesktopUpdateProgressEvent): void {
    const prev = this.snapshot.progress;
    if (event.event === 'started') {
      const totalBytes = event.contentLength;
      this.update({
        installPhase: 'downloading',
        progress: {
          downloadedBytes: 0,
          totalBytes,
          percent: computeProgressPercent(0, totalBytes),
        },
      });
      return;
    }
    if (event.event === 'progress') {
      const totalBytes = event.contentLength ?? prev?.totalBytes ?? null;
      this.update({
        installPhase: 'downloading',
        progress: {
          downloadedBytes: event.downloadedBytes,
          totalBytes,
          percent: computeProgressPercent(event.downloadedBytes, totalBytes),
        },
      });
      return;
    }
    this.update({
      installPhase: 'installing',
      progress: {
        downloadedBytes: event.downloadedBytes,
        totalBytes: prev?.totalBytes ?? event.downloadedBytes,
        percent: 100,
      },
    });
  }

  private clearSnoozeAndDismiss(): void {
    if (this.snapshot.dismissedVersion !== null) {
      setDismissedUpdateVersion(null);
    }
    if (this.snapshot.snoozedUpdate !== null) {
      setSnoozedUpdate(null);
    }
    if (this.snapshot.dismissedVersion !== null || this.snapshot.snoozedUpdate !== null) {
      this.update({ dismissedVersion: null, snoozedUpdate: null });
    }
  }

  private update(patch: Partial<AppUpdatesSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function createAppUpdatesStore(deps?: Partial<AppUpdatesDependencies>): AppUpdatesStore {
  return new AppUpdatesStore(deps);
}

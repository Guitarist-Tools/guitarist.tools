import { useEffect, useId, useRef } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { useAppUpdates, type UpdateInstallPhase } from '../../state/useAppUpdates';
import {
  formatByteSize,
  formatVersionTag,
  isPrereleaseVersion,
  openReleaseDownloadUrl,
  type UpdateChannel,
} from '../../utils/appUpdates';
import { Badge, Button, Card, Switch } from '../ui/Primitives';
import { UpdateProgressBar } from '../ui/UpdateProgressBar';
import settingsStyles from '../../pages/SettingsPage.module.css';
import styles from './AppUpdatesSettingsCard.module.css';

/**
 * Lets users toggle automatic update checks (on launch & every 2 hours), manually check
 * for updates, and download/install/restart in-app desktop updates from Settings.
 */
export function AppUpdatesSettingsCard() {
  const { t } = useI18n();
  const { guardAction } = useNavigationGuard();
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();
  const titleId = useId();
  const subId = useId();
  const channelLabelId = useId();
  const channelSubId = useId();
  const {
    currentVersion,
    updateChannel,
    status,
    availableRelease,
    canAutoUpdate,
    installPhase,
    progress,
    installError,
    isAutoCheckEnabled,
    isBannerVisible,
    setAutoCheckEnabled,
    setUpdateChannel,
    checkForUpdatesNow,
    downloadAndInstallUpdate,
    restartToUpdate,
    retryUpdate,
  } = useAppUpdates();

  const statusAreaRef = useRef<HTMLDivElement | null>(null);
  const progressFocusRef = useRef<HTMLDivElement | null>(null);
  const restartBtnRef = useRef<HTMLButtonElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const trackFocusRef = useRef(false);
  const prevPhaseRef = useRef<UpdateInstallPhase>(installPhase);

  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    prevPhaseRef.current = installPhase;
    if (prevPhase === installPhase || !trackFocusRef.current) return;

    if (installPhase === 'downloading' || installPhase === 'installing') {
      progressFocusRef.current?.focus();
    } else if (installPhase === 'ready') {
      restartBtnRef.current?.focus();
      trackFocusRef.current = false;
    } else if (installPhase === 'error') {
      retryBtnRef.current?.focus();
      trackFocusRef.current = false;
    } else if (installPhase === 'idle') {
      trackFocusRef.current = false;
    }
  }, [installPhase]);

  const currentTag = formatVersionTag(currentVersion);
  const nextTag = availableRelease?.tagName ?? '';
  const isChecking = status === 'checking';
  const isDownloading = installPhase === 'downloading' || installPhase === 'installing';
  const isReady = installPhase === 'ready' || installPhase === 'relaunching';
  const isDesktopUpdater = isDesktopApp && !isMobileNativeApp && canAutoUpdate;
  const showChannelSelector = isDesktopApp && !isMobileNativeApp;
  const showBetaBadge = isPrereleaseVersion(currentVersion) || updateChannel === 'beta';
  const channelControlsDisabled = isChecking || isDownloading || isReady;

  const handleChannelChange = (nextChannel: UpdateChannel) => {
    if (channelControlsDisabled || nextChannel === updateChannel) return;
    setUpdateChannel(nextChannel);
  };

  // Suppress duplicate screen-reader live announcements when UpdateBanner is already live.
  const announceStatus = !(isBannerVisible && (installPhase !== 'idle' || status === 'available'));

  const handleStartDownload = () => {
    trackFocusRef.current = true;
    void downloadAndInstallUpdate();
  };

  const handleRetry = () => {
    trackFocusRef.current = true;
    void retryUpdate();
  };

  const handleRestart = () => {
    trackFocusRef.current = true;
    guardAction(() => {
      void restartToUpdate();
    });
  };

  const handleBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && statusAreaRef.current && !statusAreaRef.current.contains(nextTarget)) {
      trackFocusRef.current = false;
    }
  };

  const statusMessage =
    installPhase === 'ready'
      ? t('settings.updates.ready', { version: nextTag })
      : installPhase === 'relaunching'
        ? t('updates.banner.restarting')
        : installPhase === 'downloading'
          ? t('updates.banner.downloading', { version: nextTag })
          : installPhase === 'installing'
            ? t('updates.banner.installing', { version: nextTag })
            : status === 'available' && availableRelease
              ? t('settings.updates.available', { version: nextTag })
              : status === 'up-to-date'
                ? t('settings.updates.upToDate', { version: currentTag })
                : status === 'error'
                  ? t('settings.updates.error')
                  : '';

  const showStatusArea = Boolean(statusMessage) || installPhase === 'error';
  const progressMeta =
    progress && progress.totalBytes && progress.totalBytes > 0
      ? `${progress.percent ?? 0}% · ${formatByteSize(progress.downloadedBytes)} / ${formatByteSize(progress.totalBytes)}`
      : progress && progress.downloadedBytes > 0
        ? formatByteSize(progress.downloadedBytes)
        : '';
  const progressAriaLabel =
    installPhase === 'installing'
      ? t('updates.banner.installing', { version: nextTag })
      : t('updates.banner.progressLabel', { version: nextTag });

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <div className={styles.titleRow}>
            <h3 id={titleId} className={settingsStyles.sectionTitle}>
              {t('settings.updates.title')}
            </h3>
            <Badge tone="neutral">{currentTag}</Badge>
            {showBetaBadge && (
              <Badge tone="accent">{t('settings.updates.betaBadge')}</Badge>
            )}
          </div>
          <p id={subId} className={settingsStyles.sectionSub}>
            {t('settings.updates.sub')}
          </p>
        </div>

        <div className={styles.controls}>
          <Switch
            checked={isAutoCheckEnabled}
            ariaLabelledBy={titleId}
            ariaDescribedBy={subId}
            onChange={setAutoCheckEnabled}
          />

          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            disabled={isChecking || isDownloading || isReady}
            onClick={() => void checkForUpdatesNow()}
          >
            {isChecking ? t('settings.updates.checking') : t('settings.updates.checkNow')}
          </Button>
        </div>
      </div>

      {showChannelSelector && (
        <div className={styles.channelRow}>
          <div className={styles.channelCopy}>
            <span id={channelLabelId} className={styles.channelTitle}>
              {t('settings.updates.channelTitle')}
            </span>
            <p id={channelSubId} className={styles.channelSub}>
              {t('settings.updates.channelSub')}
              {updateChannel === 'beta' ? ` ${t('settings.updates.channelBetaNote')}` : ''}
            </p>
          </div>
          <div
            role="radiogroup"
            aria-labelledby={channelLabelId}
            aria-describedby={channelSubId}
            className={styles.channelGroup}
          >
            <button
              type="button"
              role="radio"
              aria-checked={updateChannel === 'stable'}
              disabled={channelControlsDisabled}
              className={`${styles.channelBtn} ${updateChannel === 'stable' ? styles.channelBtnActive : ''}`}
              onClick={() => handleChannelChange('stable')}
            >
              {t('settings.updates.channelStable')}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={updateChannel === 'beta'}
              disabled={channelControlsDisabled}
              className={`${styles.channelBtn} ${updateChannel === 'beta' ? styles.channelBtnActive : ''}`}
              onClick={() => handleChannelChange('beta')}
            >
              {t('settings.updates.channelBeta')}
            </button>
          </div>
        </div>
      )}

      <div
        ref={statusAreaRef}
        className={showStatusArea ? styles.statusRow : 'sr-only'}
        onBlurCapture={handleBlurCapture}
      >
        {installPhase === 'error' ? (
          <div className={styles.statusColumn}>
            <span
              role={announceStatus ? 'alert' : undefined}
              className={`${styles.statusText} ${styles.statusDanger}`}
              title={installError ?? undefined}
            >
              {t('updates.banner.errorTitle')}
              {installError ? `: ${installError}` : ''}
            </span>
          </div>
        ) : (
          <div
            ref={progressFocusRef}
            tabIndex={isDownloading ? -1 : undefined}
            className={styles.statusColumn}
          >
            <span
              role={announceStatus ? 'status' : undefined}
              aria-live={announceStatus ? 'polite' : undefined}
              className={`${styles.statusText} ${status === 'available' || isReady ? styles.statusAccent : ''}`}
            >
              {statusMessage}
            </span>
            {isDownloading && (
              <div className={styles.progressWrap}>
                <UpdateProgressBar
                  value={installPhase === 'installing' ? 100 : (progress?.percent ?? undefined)}
                  ariaLabel={progressAriaLabel}
                />
                {progressMeta && (
                  <span className={`${styles.progressMeta} mono-tabular`} aria-live="off">
                    {progressMeta}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {availableRelease && (
          <div className={styles.actionGroup}>
            {isReady ? (
              <Button
                ref={restartBtnRef}
                variant="primary"
                size="sm"
                icon="restart_alt"
                disabled={installPhase === 'relaunching'}
                onClick={handleRestart}
              >
                {installPhase === 'relaunching'
                  ? t('updates.banner.restarting')
                  : t('updates.banner.restartNow')}
              </Button>
            ) : installPhase === 'error' ? (
              <>
                <Button
                  ref={retryBtnRef}
                  variant="primary"
                  size="sm"
                  icon="refresh"
                  onClick={handleRetry}
                >
                  {t('updates.banner.retry')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="open_in_new"
                  onClick={() => void openReleaseDownloadUrl(availableRelease.releaseUrl)}
                >
                  {t('updates.banner.downloadManually')}
                </Button>
              </>
            ) : !isDownloading && isDesktopUpdater ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  icon="download"
                  onClick={handleStartDownload}
                >
                  {t('updates.banner.downloadAndUpdate')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="open_in_new"
                  onClick={() => void openReleaseDownloadUrl(availableRelease.releaseUrl)}
                >
                  {t('updates.banner.releaseNotes')}
                </Button>
              </>
            ) : !isDownloading ? (
              <Button
                variant="primary"
                size="sm"
                icon={isDesktopApp && !isMobileNativeApp ? 'download' : 'open_in_new'}
                onClick={() => void openReleaseDownloadUrl(availableRelease.releaseUrl)}
              >
                {isDesktopApp && !isMobileNativeApp
                  ? t('updates.banner.download', { version: nextTag })
                  : t('updates.banner.releaseNotes')}
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </Card>
  );
}

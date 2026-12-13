import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { useAppUpdates, type UpdateDownloadProgress } from '../../state/useAppUpdates';
import { formatByteSize, formatVersionTag, openReleaseDownloadUrl } from '../../utils/appUpdates';
import styles from './UpdateBanner.module.css';

function formatProgressMeta(progress: UpdateDownloadProgress | null): string {
  if (!progress) return '';
  const downloaded = formatByteSize(progress.downloadedBytes);
  if (progress.totalBytes && progress.totalBytes > 0) {
    const pct = progress.percent ?? 0;
    return `${pct}% · ${downloaded} / ${formatByteSize(progress.totalBytes)}`;
  }
  return progress.downloadedBytes > 0 ? downloaded : '';
}

/**
 * Compact, non-blocking top notification bar shown when a newer stable release is available,
 * or while an in-app desktop update is downloading, ready to restart, or needs retry.
 */
export function UpdateBanner() {
  const { t } = useI18n();
  const { guardAction } = useNavigationGuard();
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();
  const {
    currentVersion,
    availableRelease,
    canAutoUpdate,
    installPhase,
    progress,
    installError,
    isBannerVisible,
    remindMeLater,
    dismissBanner,
    downloadAndInstallUpdate,
    restartToUpdate,
  } = useAppUpdates();

  if (!isBannerVisible || !availableRelease) return null;

  const currentTag = formatVersionTag(currentVersion);
  const nextTag = availableRelease.tagName;
  const isDesktopUpdater = isDesktopApp && !isMobileNativeApp && canAutoUpdate;

  const handleOpenRelease = () => {
    void openReleaseDownloadUrl(availableRelease.releaseUrl);
  };

  const handleRestart = () => {
    guardAction(() => {
      void restartToUpdate();
    });
  };

  if (installPhase === 'downloading' || installPhase === 'installing') {
    const isInstalling = installPhase === 'installing';
    const progressMeta = formatProgressMeta(progress);
    const labelText = isInstalling
      ? t('updates.banner.installing', { version: nextTag })
      : t('updates.banner.downloading', { version: nextTag });

    return (
      <div className={styles.banner} data-update-banner="true" data-update-phase={installPhase}>
        <div className={`${styles.inner} ${styles.innerExpandable}`}>
          <div className={styles.messageGroup}>
            <span className={styles.iconBadge} aria-hidden="true">
              <span className="material-symbols-outlined">system_update_alt</span>
            </span>
            <div className={styles.progressGroup}>
              <div className={styles.progressHeader}>
                <span className={styles.label} role="status" aria-live="polite">
                  {labelText}
                </span>
                {progressMeta && (
                  <span className={`${styles.progressMeta} mono-tabular`} aria-live="off">
                    {progressMeta}
                  </span>
                )}
              </div>
              <progress
                className={styles.progressBar}
                max={100}
                value={isInstalling ? 100 : (progress?.percent ?? undefined)}
                aria-label={t('updates.banner.progressLabel', { version: nextTag })}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (installPhase === 'ready' || installPhase === 'relaunching') {
    const isRelaunching = installPhase === 'relaunching';
    return (
      <div
        className={`${styles.banner} ${styles.bannerReady}`}
        data-update-banner="true"
        data-update-phase={installPhase}
        role="status"
        aria-live="polite"
      >
        <div className={`${styles.inner} ${styles.innerExpandable}`}>
          <div className={styles.messageGroup}>
            <span className={`${styles.iconBadge} ${styles.iconBadgeReady}`} aria-hidden="true">
              <span className="material-symbols-outlined">check_circle</span>
            </span>
            <div className={styles.textGroup}>
              <span className={styles.label}>
                {isRelaunching ? t('updates.banner.restarting') : t('updates.banner.readyTitle')}
              </span>
              <span className={`${styles.versionPill} mono-tabular`}>{nextTag}</span>
            </div>
          </div>

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={isRelaunching}
              onClick={handleRestart}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                restart_alt
              </span>
              <span>
                {isRelaunching ? t('updates.banner.restarting') : t('updates.banner.restartNow')}
              </span>
            </button>
            {!isRelaunching && (
              <button type="button" className={styles.secondaryBtn} onClick={remindMeLater}>
                <span>{t('updates.banner.restartLater')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (installPhase === 'error') {
    return (
      <div
        className={`${styles.banner} ${styles.bannerError}`}
        data-update-banner="true"
        data-update-phase="error"
      >
        <div className={`${styles.inner} ${styles.innerExpandable}`}>
          <div className={styles.messageGroup}>
            <span className={`${styles.iconBadge} ${styles.iconBadgeError}`} aria-hidden="true">
              <span className="material-symbols-outlined">error</span>
            </span>
            <div className={styles.errorTextGroup} role="alert">
              <span className={styles.label}>{t('updates.banner.errorTitle')}</span>
              {installError && <span className={styles.errorDetail}>{installError}</span>}
            </div>
          </div>

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => void downloadAndInstallUpdate()}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                refresh
              </span>
              <span>{t('updates.banner.retry')}</span>
            </button>
            <button type="button" className={styles.secondaryBtn} onClick={handleOpenRelease}>
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_new
              </span>
              <span>{t('updates.banner.downloadManually')}</span>
            </button>
            <button
              type="button"
              className={styles.dismissBtn}
              onClick={dismissBanner}
              aria-label={t('updates.banner.dismiss')}
              title={t('updates.banner.dismiss')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={styles.banner}
      data-update-banner="true"
      data-update-phase="available"
      role="status"
      aria-live="polite"
    >
      <div className={`${styles.inner} ${isDesktopApp && !isMobileNativeApp ? styles.innerExpandable : ''}`}>
        <div className={styles.messageGroup}>
          <span className={styles.iconBadge} aria-hidden="true">
            <span className="material-symbols-outlined">system_update_alt</span>
          </span>
          <div className={styles.textGroup}>
            <span className={styles.label}>{t('updates.banner.title')}</span>
            <span className={`${styles.versionPill} mono-tabular`}>
              {currentTag} → {nextTag}
            </span>
          </div>
        </div>

        <div className={styles.actions}>
          {isMobileNativeApp ? (
            <button type="button" className={styles.primaryBtn} onClick={handleOpenRelease}>
              <span>{t('updates.banner.releaseNotes')}</span>
              <span className="sr-only"> {nextTag}</span>
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_new
              </span>
            </button>
          ) : isDesktopUpdater ? (
            <>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void downloadAndInstallUpdate()}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  download
                </span>
                <span>{t('updates.banner.downloadAndUpdate')}</span>
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={remindMeLater}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  schedule
                </span>
                <span>{t('updates.banner.remindLater')}</span>
              </button>
            </>
          ) : isDesktopApp ? (
            <>
              <button type="button" className={styles.primaryBtn} onClick={handleOpenRelease}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  download
                </span>
                <span>{t('updates.banner.download', { version: nextTag })}</span>
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={remindMeLater}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  schedule
                </span>
                <span>{t('updates.banner.remindLater')}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => window.location.reload()}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  refresh
                </span>
                <span>{t('updates.banner.reload')}</span>
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={handleOpenRelease}>
                <span className={styles.secondaryLabel}>{t('updates.banner.releaseNotes')}</span>
                <span className="material-symbols-outlined" aria-hidden="true">
                  open_in_new
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            className={styles.dismissBtn}
            onClick={dismissBanner}
            aria-label={t('updates.banner.dismiss')}
            title={t('updates.banner.dismiss')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

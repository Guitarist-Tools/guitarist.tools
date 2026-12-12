import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { useAppUpdates } from '../../state/useAppUpdates';
import { formatVersionTag, openReleaseDownloadUrl } from '../../utils/appUpdates';
import styles from './UpdateBanner.module.css';

/**
 * Compact, non-blocking top notification bar shown when a newer stable release is available.
 * Automatically respects the Settings toggle and per-version dismissal.
 */
export function UpdateBanner() {
  const { t } = useI18n();
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();
  const { currentVersion, availableRelease, isBannerVisible, dismissBanner } = useAppUpdates();

  if (!isBannerVisible || !availableRelease) return null;

  const currentTag = formatVersionTag(currentVersion);
  const nextTag = availableRelease.tagName;

  const handleOpenRelease = () => {
    void openReleaseDownloadUrl(availableRelease.releaseUrl);
  };

  return (
    <div className={styles.banner} data-update-banner="true" role="status" aria-live="polite">
      <div className={styles.inner}>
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
            <button
              type="button"
              className={styles.primaryBtn}
              aria-label={`${t('updates.banner.releaseNotes')} ${nextTag}`}
              onClick={handleOpenRelease}
            >
              <span>{t('updates.banner.releaseNotes')}</span>
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_new
              </span>
            </button>
          ) : isDesktopApp ? (
            <button type="button" className={styles.primaryBtn} onClick={handleOpenRelease}>
              <span className="material-symbols-outlined" aria-hidden="true">
                download
              </span>
              <span>{t('updates.banner.download', { version: nextTag })}</span>
            </button>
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
              <button
                type="button"
                className={styles.secondaryBtn}
                aria-label={t('updates.banner.releaseNotes')}
                onClick={handleOpenRelease}
              >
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

import { useId } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { useAppUpdates } from '../../state/useAppUpdates';
import { formatVersionTag, openReleaseDownloadUrl } from '../../utils/appUpdates';
import { Badge, Button, Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import styles from './AppUpdatesSettingsCard.module.css';

/**
 * Lets users toggle automatic update checks (on launch & every 2 hours) and manually check
 * GitHub Releases for newer versions of guitarist.tools.
 */
export function AppUpdatesSettingsCard() {
  const { t } = useI18n();
  const { isDesktopApp } = getRuntimeCapabilities();
  const switchId = useId();
  const {
    currentVersion,
    status,
    availableRelease,
    isAutoCheckEnabled,
    setAutoCheckEnabled,
    checkForUpdatesNow,
  } = useAppUpdates();

  const currentTag = formatVersionTag(currentVersion);
  const isChecking = status === 'checking';

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <div className={styles.titleRow}>
            <h2 className={settingsStyles.sectionTitle}>{t('settings.updates.title')}</h2>
            <Badge tone="neutral">{currentTag}</Badge>
          </div>
          <p className={settingsStyles.sectionSub}>{t('settings.updates.sub')}</p>
        </div>

        <div className={styles.controls}>
          <label htmlFor={switchId} className={styles.switchLabel}>
            <input
              id={switchId}
              type="checkbox"
              role="switch"
              className={styles.switchInput}
              checked={isAutoCheckEnabled}
              onChange={(e) => setAutoCheckEnabled(e.target.checked)}
              {...({ switch: '' } as Record<string, string>)}
            />
            <span className={styles.switchText}>
              {isAutoCheckEnabled ? t('settings.updates.enabled') : t('settings.updates.disabled')}
            </span>
          </label>

          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            disabled={isChecking}
            onClick={() => void checkForUpdatesNow()}
          >
            {isChecking ? t('settings.updates.checking') : t('settings.updates.checkNow')}
          </Button>
        </div>
      </div>

      {status === 'available' && availableRelease && (
        <div className={styles.statusRow} role="status" aria-live="polite">
          <span className={`${styles.statusText} ${styles.statusAccent}`}>
            {t('settings.updates.available', { version: availableRelease.tagName })}
          </span>
          <Button
            variant="primary"
            size="sm"
            icon={isDesktopApp ? 'download' : 'open_in_new'}
            onClick={() => void openReleaseDownloadUrl(availableRelease.releaseUrl)}
          >
            {isDesktopApp
              ? t('updates.banner.download', { version: availableRelease.tagName })
              : t('updates.banner.releaseNotes')}
          </Button>
        </div>
      )}

      {status === 'up-to-date' && (
        <div className={styles.statusRow} role="status" aria-live="polite">
          <span className={styles.statusText}>
            {t('settings.updates.upToDate', { version: currentTag })}
          </span>
        </div>
      )}

      {status === 'error' && (
        <div className={styles.statusRow} role="status" aria-live="polite">
          <span className={styles.statusText}>{t('settings.updates.error')}</span>
        </div>
      )}
    </Card>
  );
}

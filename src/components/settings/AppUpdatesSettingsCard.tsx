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
  const titleId = useId();
  const subId = useId();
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

  const statusMessage =
    status === 'available' && availableRelease
      ? t('settings.updates.available', { version: availableRelease.tagName })
      : status === 'up-to-date'
        ? t('settings.updates.upToDate', { version: currentTag })
        : status === 'error'
          ? t('settings.updates.error')
          : '';

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <div className={styles.titleRow}>
            <h3 id={titleId} className={settingsStyles.sectionTitle}>
              {t('settings.updates.title')}
            </h3>
            <Badge tone="neutral">{currentTag}</Badge>
          </div>
          <p id={subId} className={settingsStyles.sectionSub}>
            {t('settings.updates.sub')}
          </p>
        </div>

        <div className={styles.controls}>
          <label htmlFor={switchId} className={styles.switchLabel}>
            <input
              id={switchId}
              type="checkbox"
              role="switch"
              className={styles.switchInput}
              checked={isAutoCheckEnabled}
              aria-labelledby={titleId}
              aria-describedby={subId}
              onChange={(e) => setAutoCheckEnabled(e.target.checked)}
              {...({ switch: '' } as Record<string, string>)}
            />
            <span className={styles.switchText} aria-hidden="true">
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

      <div className={statusMessage ? styles.statusRow : 'sr-only'}>
        <span
          role="status"
          aria-live="polite"
          className={`${styles.statusText} ${status === 'available' ? styles.statusAccent : ''}`}
        >
          {statusMessage}
        </span>
        {status === 'available' && availableRelease && (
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
        )}
      </div>
    </Card>
  );
}

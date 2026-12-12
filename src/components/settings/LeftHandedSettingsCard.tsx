import { useId } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import styles from './LeftHandedSettingsCard.module.css';

/**
 * Lets left-handed players mirror fretboard views horizontally (CAGED shapes, scale maps,
 * bend diagrams, chord boards) so the nut is on the right and frets run right-to-left.
 */
export function LeftHandedSettingsCard() {
  const { t } = useI18n();
  const { data, setLeftHandedMode } = usePractice();
  const switchId = useId();
  const titleId = useId();
  const subId = useId();
  const enabled = data.leftHandedMode === true;

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <h3 id={titleId} className={settingsStyles.sectionTitle}>
            {t('settings.leftHanded.title')}
          </h3>
          <p id={subId} className={settingsStyles.sectionSub}>
            {t('settings.leftHanded.sub')}
          </p>
        </div>

        <label htmlFor={switchId} className={styles.switchLabel}>
          <input
            id={switchId}
            type="checkbox"
            role="switch"
            className={styles.switchInput}
            checked={enabled}
            aria-labelledby={titleId}
            aria-describedby={subId}
            onChange={(e) => setLeftHandedMode(e.target.checked)}
            {...({ switch: '' } as Record<string, string>)}
          />
          <span className={styles.switchText} aria-hidden="true">
            {enabled ? t('settings.leftHanded.enabled') : t('settings.leftHanded.disabled')}
          </span>
        </label>
      </div>
    </Card>
  );
}
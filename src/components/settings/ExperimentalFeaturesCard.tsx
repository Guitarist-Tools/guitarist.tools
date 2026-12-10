import { useId } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import switchStyles from './LeftHandedSettingsCard.module.css';

/**
 * Opt-in toggle for experimental studio capabilities (currently AI Jam Mode with Magenta MRT3).
 */
export function ExperimentalFeaturesCard() {
  const { t } = useI18n();
  const { data, setExperimentalAiJam } = usePractice();
  const switchId = useId();
  const titleId = useId();
  const subId = useId();
  const enabled = data.experimentalAiJam === true;

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <h2 id={titleId} className={settingsStyles.sectionTitle}>
              {t('settings.experimental.aiJamTitle')}
            </h2>
            <Badge tone="info">{t('settings.experimental.badge')}</Badge>
          </div>
          <p id={subId} className={settingsStyles.sectionSub}>
            {t('settings.experimental.aiJamSub')}
          </p>
        </div>

        <label htmlFor={switchId} className={switchStyles.switchLabel}>
          <input
            id={switchId}
            type="checkbox"
            role="switch"
            className={switchStyles.switchInput}
            checked={enabled}
            aria-labelledby={titleId}
            aria-describedby={subId}
            onChange={(e) => setExperimentalAiJam(e.target.checked)}
            {...({ switch: '' } as Record<string, string>)}
          />
          <span className={switchStyles.switchText} aria-hidden="true">
            {enabled ? t('settings.leftHanded.enabled') : t('settings.leftHanded.disabled')}
          </span>
        </label>
      </div>
    </Card>
  );
}

import { useId } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Card, Switch } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';

/**
 * Lets left-handed players mirror fretboard views horizontally (CAGED shapes, scale maps,
 * bend diagrams, chord boards) so the nut is on the right and frets run right-to-left.
 */
export function LeftHandedSettingsCard() {
  const { t } = useI18n();
  const { data, setLeftHandedMode } = usePractice();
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

        <Switch
          checked={enabled}
          ariaLabelledBy={titleId}
          ariaDescribedBy={subId}
          onChange={setLeftHandedMode}
        />
      </div>
    </Card>
  );
}
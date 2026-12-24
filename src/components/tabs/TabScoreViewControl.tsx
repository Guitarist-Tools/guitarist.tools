import { memo } from 'react';
import type { TabScoreView } from '../../domain/tabScoreView';
import { useI18n } from '../../i18n/useI18n';
import { SegmentedControl } from '../ui/Primitives';
import styles from './TabScoreViewControl.module.css';

interface TabScoreViewControlProps {
  readonly value: TabScoreView;
  readonly onChange: (value: TabScoreView) => void;
}

export const TabScoreViewControl = memo(function TabScoreViewControl({
  value,
  onChange,
}: TabScoreViewControlProps) {
  const { t } = useI18n();
  return (
    <div className={styles.control} data-tab-score-view-control="true">
      <SegmentedControl<TabScoreView>
        ariaLabel={t('syncedTab.scoreView')}
        options={[
          { value: 'tab', label: t('syncedTab.viewTab') },
          { value: 'staff', label: t('syncedTab.viewStaff') },
          { value: 'both', label: t('syncedTab.viewBoth') },
        ]}
        value={value}
        onChange={onChange}
      />
    </div>
  );
});

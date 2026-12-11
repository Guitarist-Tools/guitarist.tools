import { FretboardExplorer } from '../components/fretboard/FretboardExplorer';
import { useI18n } from '../i18n/useI18n';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './ToolsPage.module.css';

export default function ScaleExplorerPage() {
  const { t } = useI18n();
  return (
    <div className={styles.page}>
      <PageHeader title={t('tools.scaleExplorer')} subtitle={t('tools.scaleExplorerSub')} />
      <FretboardExplorer profile="advanced" />
    </div>
  );
}

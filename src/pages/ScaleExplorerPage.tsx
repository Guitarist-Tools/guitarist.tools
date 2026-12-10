import { FretboardExplorer } from '../components/fretboard/FretboardExplorer';
import { useI18n } from '../i18n/useI18n';
import styles from './ToolsPage.module.css';

export default function ScaleExplorerPage() {
  const { t } = useI18n();
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t('tools.scaleExplorer')}</h1>
      <FretboardExplorer profile="advanced" />
    </div>
  );
}

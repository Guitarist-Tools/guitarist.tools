import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Card } from '../ui/Primitives';
import { PageHeader } from '../ui/PageHeader';
import styles from '../../pages/TrackExtractionPage.module.css';

const RELEASES_URL = 'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest';

/**
 * Shown in the Web app when visiting Studio -> Track Extraction.
 * Clearly communicates why local AI stem separation & multi-track storage require the Desktop app.
 */
export function TrackExtractionWebGate() {
  const { t } = useI18n();
  return (
    <div className={styles.page}>
      <PageHeader
        title={t('songs.title')}
        subtitle={t('songs.webSubtitle')}
        badges={<Badge tone="info">{t('songs.desktopOnly')}</Badge>}
      />

      <Card className={styles.webGateCard}>
        <div className={styles.webGateHeader}>
          <span className={styles.webGateIcon} aria-hidden="true">
            <span className="material-symbols-outlined">desktop_windows</span>
          </span>
          <div>
            <h2 className={styles.webGateTitle}>{t('songs.webGateTitle')}</h2>
            <p className={styles.webGateDesc}>{t('songs.webGateDesc')}</p>
          </div>
        </div>

        <details className={styles.webDetails}>
          <summary>{t('songs.technicalDetails')}</summary>
          <p>{t('songs.stemModels')}</p>
          <p>{t('songs.storageDetail')}</p>
          <p>{t('songs.technicalAudio')}</p>
        </details>

        <div className={styles.webGateActions}>
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.releaseLink}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              download
            </span>
            <span>{t('songs.downloadDesktop')} (macOS / Windows / Linux)</span>
          </a>
          <Link to="/tabs" className={styles.browseLabel} style={{ marginBlockStart: 0 }}>
            <span className="material-symbols-outlined" aria-hidden="true">
              queue_music
            </span>
            <span>{t('songs.openTabsWeb')}</span>
          </Link>
        </div>
      </Card>
    </div>
  );
}

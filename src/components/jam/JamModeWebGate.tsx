import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Card } from '../ui/Primitives';
import styles from '../../pages/TrackExtractionPage.module.css';

const RELEASES_URL = 'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest';
const MAGENTA_MRT3_URL = 'https://magenta.withgoogle.com/mrt3';

/**
 * Shown in the Web and Mobile apps when visiting Studio -> AI Jam.
 * Clearly communicates that real-time Magenta MRT3 accompaniment runs locally on Apple Silicon Desktop Macs.
 */
export function JamModeWebGate() {
  const { t } = useI18n();
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('jam.kicker')}</span>
          <h1 className={styles.title}>{t('jam.title')}</h1>
          <p className={styles.subtitle}>{t('jam.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge tone="info">{t('settings.experimental.badge')}</Badge>
          <Badge tone="info">{t('jam.desktopOnly')}</Badge>
        </div>
      </header>

      <Card className={styles.webGateCard}>
        <div className={styles.webGateHeader}>
          <span className={styles.webGateIcon} aria-hidden="true">
            <span className="material-symbols-outlined">auto_awesome</span>
          </span>
          <div>
            <h2 className={styles.webGateTitle}>{t('jam.webGateTitle')}</h2>
            <p className={styles.webGateDesc}>{t('jam.webGateDesc')}</p>
          </div>
        </div>

        <div className={styles.webGateReasons}>
          <div className={styles.webGateReason}>
            <strong>{t('jam.webGateReason1Title')}</strong>
            <p>{t('jam.webGateReason1Body')}</p>
          </div>

          <div className={styles.webGateReason}>
            <strong>{t('jam.webGateReason2Title')}</strong>
            <p>{t('jam.webGateReason2Body')}</p>
          </div>

          <div className={styles.webGateReason}>
            <strong>{t('jam.webGateReason3Title')}</strong>
            <p>{t('jam.webGateReason3Body')}</p>
          </div>
        </div>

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
            <span>{t('jam.downloadDesktop')}</span>
          </a>
          <a
            href={MAGENTA_MRT3_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.browseLabel}
            style={{ marginBlockStart: 0 }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              open_in_new
            </span>
            <span>{t('jam.learnMagenta')}</span>
          </a>
          <Link to="/rig-builder" className={styles.browseLabel} style={{ marginBlockStart: 0 }}>
            <span className="material-symbols-outlined" aria-hidden="true">
              settings_input_component
            </span>
            <span>{t('nav.rigBuilder')}</span>
          </Link>
        </div>
      </Card>
    </div>
  );
}

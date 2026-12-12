import type { Ref } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Card } from '../ui/Primitives';
import { PageHeader } from '../ui/PageHeader';
import styles from '../../pages/JamPage.module.css';

const RELEASES_URL = 'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest';
const MAGENTA_MRT3_URL = 'https://magenta.withgoogle.com/mrt3';

/**
 * Shown in the Web and Mobile apps when visiting Studio -> AI Jam.
 * Clearly communicates that real-time Magenta MRT3 accompaniment runs locally on Apple Silicon Desktop Macs.
 */
export function JamModeWebGate({ pageRef }: { readonly pageRef?: Ref<HTMLDivElement> } = {}) {
  const { t } = useI18n();
  return (
    <div ref={pageRef} className={styles.page}>
      <PageHeader
        title={t('jam.title')}
        subtitle={t('jam.subtitle')}
        badges={
          <>
            <Badge tone="info">{t('settings.experimental.badge')}</Badge>
            <Badge tone="neutral">{t('jam.desktopOnly')}</Badge>
          </>
        }
      />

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

        <details className={styles.webDetails}>
          <summary>{t('songs.technicalDetails')}</summary>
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
        </details>

        <div className={styles.webGateActions}>
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.webGatePrimaryLink}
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
            className={styles.webGateSecondaryLink}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              open_in_new
            </span>
            <span>{t('jam.learnMagenta')}</span>
          </a>
          <Link to="/rig-builder" className={styles.webGateSecondaryLink}>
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

import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Card } from '../ui/Primitives';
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
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('songs.kickerWeb')}</span>
          <h1 className={styles.title}>{t('songs.title')}</h1>
          <p className={styles.subtitle}>{t('songs.subtitle')}</p>
        </div>
        <Badge tone="info">{t('songs.desktopOnly')}</Badge>
      </header>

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

        <div className={styles.webGateReasons}>
          <div className={styles.webGateReason}>
            <strong>Local Neural Inference (MPS / CoreML / CUDA / CPU)</strong>
            <p>
              Separating a full track with UVR MDX-Net HQ4, BS-RoFormer, HT-Demucs 6-Stem, and Lead/Rhythm guitar
              splitting exceeds browser memory and WebAssembly compute limits.
            </p>
          </div>

          <div className={styles.webGateReason}>
            <strong>Portable Local Filesystem Storage</strong>
            <p>
              Each separated song produces 6–8 stereo WAV or 320 kbps MP3 stems (often 250–600 MB per song), saved into
              your Desktop data folder for instant DAW reuse and easy backups.
            </p>
          </div>

          <div className={styles.webGateReason}>
            <strong>Zero-Latency Native Audio Integration</strong>
            <p>
              The Desktop app pairs Track Extraction with low-latency CoreAudio / WASAPI / ALSA interface support and
              offline JSON + audio folder backups.
            </p>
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

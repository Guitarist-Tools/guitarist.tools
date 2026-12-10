import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { getDeviceSyncStatus, type DeviceSyncStatus } from '../../sync/syncApi';
import { DeviceSyncCard } from '../settings/DeviceSyncCard';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './MobileJamCompanion.module.css';

interface MobileJamCompanionProps {
  readonly forcePreview?: boolean;
}

export function MobileJamCompanion({ forcePreview = false }: MobileJamCompanionProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [syncStatus, setSyncStatus] = useState<DeviceSyncStatus | null>(null);
  const [showPairPanel, setShowPairPanel] = useState(false);

  useEffect(() => {
    void getDeviceSyncStatus()
      .then((st) => setSyncStatus(st))
      .catch(() => {});
  }, []);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.kickerRow}>
          <span className={styles.kicker}>{t('jam.kicker')}</span>
          <Badge tone="neutral">Apple Silicon Mac Engine</Badge>
        </div>
        <h1 className={styles.title}>{t('jam.title')}</h1>
        <p className={styles.subtitle}>{t('sync.mobileJamSubtitle')}</p>
      </header>

      <Card className={styles.infoCard}>
        <div className={styles.infoHeader}>
          <h2 className={styles.infoTitle}>
            {syncStatus?.isPaired
              ? `Paired with ${syncStatus.pairedDeviceName ?? 'Mac'}`
              : 'Magenta RealTime 3 (3.4 GB MLX)'}
          </h2>
          <Badge tone={syncStatus?.isPaired ? 'success' : 'accent'}>
            {syncStatus?.isPaired ? t('sync.pairedBadge') : 'Desktop Host'}
          </Badge>
        </div>
        <p className={styles.subtitle}>{t('sync.mobileJamHardwareNote')}</p>
        <div>
          <Button
            variant="primary"
            size="sm"
            icon="sync"
            onClick={() => setShowPairPanel((prev) => !prev)}
          >
            {showPairPanel ? t('common.close') : t('sync.pairAndSyncBtn')}
          </Button>
        </div>
      </Card>

      {showPairPanel && <DeviceSyncCard forceMobileClientPreview={forcePreview} />}

      <div className={styles.quickGrid}>
        <Card className={styles.quickCard}>
          <div className={styles.quickTop}>
            <span className={styles.quickIcon} aria-hidden="true">
              <span className="material-symbols-outlined">album</span>
            </span>
            <div className={styles.quickCopy}>
              <h3 className={styles.quickTitle}>Jam Along with Synced Songs</h3>
              <p className={styles.quickDesc}>
                Mute the guitar stem on synced songs from your computer and play live over drums,
                bass, and vocals offline.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon="arrow_forward"
            onClick={() => navigate('/track-extraction')}
          >
            Open Song Studio
          </Button>
        </Card>

        <Card className={styles.quickCard}>
          <div className={styles.quickTop}>
            <span className={styles.quickIcon} aria-hidden="true">
              <span className="material-symbols-outlined">settings_input_component</span>
            </span>
            <div className={styles.quickCopy}>
              <h3 className={styles.quickTitle}>Live NAM Amp &amp; Pedalboard</h3>
              <p className={styles.quickDesc}>
                Plug in your USB-C / Lightning interface and monitor your guitar live through
                low-latency CoreAudio + NAM.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon="arrow_forward"
            onClick={() => navigate('/rig-builder')}
          >
            Open Rig Builder
          </Button>
        </Card>

        <Card className={styles.quickCard}>
          <div className={styles.quickTop}>
            <span className={styles.quickIcon} aria-hidden="true">
              <span className="material-symbols-outlined">graphic_eq</span>
            </span>
            <div className={styles.quickCopy}>
              <h3 className={styles.quickTitle}>Call &amp; Response Groove</h3>
              <p className={styles.quickDesc}>
                Trade 1- and 2-bar rhythmic phrases live with real-time onset grading and tempo
                ramping on iPhone.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon="arrow_forward"
            onClick={() => navigate('/exercises')}
          >
            Open Exercises
          </Button>
        </Card>
      </div>
    </div>
  );
}

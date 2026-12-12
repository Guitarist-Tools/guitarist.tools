import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { formatStorageBytes } from '../../state/desktopStorage';
import type { RemoteRigSummary } from '../../sync/syncApi';
import { Badge, Button } from '../ui/Primitives';
import styles from './DeviceSyncCard.module.css';

interface RemoteRigsSectionProps {
  readonly headingTag: 'h3' | 'h4';
  readonly remoteRigs: readonly RemoteRigSummary[];
  readonly busyAction: string | null;
  readonly onDownloadRig: (rig: RemoteRigSummary) => void;
  readonly onSyncAllRigs: () => void;
}

/**
 * Displays user-created & TONE3000 rigs hosted on the paired computer so mobile users
 * can download individual rigs (including their `.nam` amp captures and `.wav` cabinet IRs)
 * or sync all rigs in one tap.
 */
export function RemoteRigsSection({
  headingTag: Heading,
  remoteRigs,
  busyAction,
  onDownloadRig,
  onSyncAllRigs,
}: RemoteRigsSectionProps) {
  const { t } = useI18n();
  const { isTone3000Available } = getRuntimeCapabilities();
  const unsyncedCount = remoteRigs.filter((r) => !r.syncedLocally).length;

  return (
    <div className={styles.songsSection}>
      <div className={styles.songsHeader}>
        <Heading className={styles.songsTitle}>
          {t('sync.computerRigs')} ({remoteRigs.length})
        </Heading>
        {unsyncedCount > 0 && (
          <Button
            variant="secondary"
            size="sm"
            icon="download"
            disabled={busyAction !== null}
            onClick={onSyncAllRigs}
          >
            {t('sync.syncAllRigs')} ({unsyncedCount})
          </Button>
        )}
      </div>

      {remoteRigs.length === 0 ? (
        <p className={styles.subtitle}>{t('sync.noComputerRigs')}</p>
      ) : (
        <div className={styles.songList}>
          {remoteRigs.map((rig) => {
            const detailParts: string[] = [];
            if (rig.ampName) detailParts.push(rig.ampName);
            if (rig.irName) detailParts.push(rig.irName);
            if (rig.assetCount > 0 && rig.totalBytes > 0) {
              detailParts.push(formatStorageBytes(rig.totalBytes));
            }
            const subtitle = detailParts.join(' · ') || rig.tagline;
            return (
              <div key={rig.id} className={styles.songRow}>
                <div className={styles.songInfo}>
                  <span className={styles.songTitleRow}>
                    <span className={styles.songTitle}>{rig.name}</span>
                    {isTone3000Available && rig.isTone3000 && <Badge tone="accent">TONE3000</Badge>}
                  </span>
                  {subtitle && <span className={styles.songMeta}>{subtitle}</span>}
                </div>
                {rig.syncedLocally ? (
                  <Badge tone="success">{t('sync.syncedBadge')}</Badge>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="download"
                    disabled={busyAction !== null}
                    onClick={() => onDownloadRig(rig)}
                  >
                    {busyAction === `rig:${rig.id}` ? t('sync.syncing') : t('sync.downloadRig')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

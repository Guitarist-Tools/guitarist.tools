import { useI18n } from '../../i18n/useI18n';
import type {
  PairedPeerSummary,
  RemoteRigSummary,
  RemoteSongSummary,
  SongSyncProgressEvent,
} from '../../sync/syncApi';
import { Button } from '../ui/Primitives';
import { RemoteRigsSection } from './RemoteRigsSection';
import { RemoteSongsSection } from './RemoteSongsSection';
import styles from './DeviceSyncCard.module.css';

interface PairedPeersSectionProps {
  readonly headingTag: 'h3' | 'h4';
  readonly peers: readonly PairedPeerSummary[];
  readonly activePeerId: string | null;
  readonly fallbackLastSyncLabel: string | null;
  readonly busyAction: string | null;
  readonly remoteSongs: readonly RemoteSongSummary[];
  readonly remoteRigs: readonly RemoteRigSummary[];
  readonly routineSongIds: ReadonlySet<string>;
  readonly songProgress: SongSyncProgressEvent | null;
  readonly onSelectPeer: (peerId: string) => void;
  readonly onSyncPeer: (peerId: string) => void;
  readonly onSyncAllPeers: () => void;
  readonly onRefresh: () => void;
  readonly onUnpairPeer: (peerId: string) => void;
  readonly onDownloadSong: (song: RemoteSongSummary) => void;
  readonly onRequestDeleteSong: (song: RemoteSongSummary) => void;
  readonly onSyncAllSongs: () => void;
  readonly onDownloadRig: (rig: RemoteRigSummary) => void;
  readonly onSyncAllRigs: () => void;
}

function formatPeerLastSync(iso: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Displays all paired peer devices, one-tap two-way sync controls (single peer or all peers),
 * and the selected peer's remote songs and rigs library.
 */
export function PairedPeersSection({
  headingTag: Heading,
  peers,
  activePeerId,
  fallbackLastSyncLabel,
  busyAction,
  remoteSongs,
  remoteRigs,
  routineSongIds,
  songProgress,
  onSelectPeer,
  onSyncPeer,
  onSyncAllPeers,
  onRefresh,
  onUnpairPeer,
  onDownloadSong,
  onRequestDeleteSong,
  onSyncAllSongs,
  onDownloadRig,
  onSyncAllRigs,
}: PairedPeersSectionProps) {
  const { t } = useI18n();
  const activePeer = peers.find((p) => p.id === activePeerId) ?? peers[0] ?? null;
  if (!activePeer) return null;

  return (
    <section className={styles.syncSection}>
      {peers.length > 1 && (
        <div className={styles.songsHeader}>
          <Heading className={styles.songsTitle}>
            {t('sync.pairedDevicesTitle')} ({peers.length})
          </Heading>
          <Button
            variant="primary"
            size="sm"
            icon="sync"
            disabled={busyAction !== null}
            onClick={onSyncAllPeers}
          >
            {busyAction === 'sync-all' ? t('sync.syncing') : t('sync.syncAllDevices')}
          </Button>
        </div>
      )}

      <div className={styles.peerList}>
        {peers.map((peer) => {
          const isSelected = peer.id === activePeer.id;
          const peerTime = formatPeerLastSync(peer.lastSyncIso) ?? (isSelected ? fallbackLastSyncLabel : null);
          return (
            <div
              key={peer.id}
              className={`${styles.pairedBanner} ${isSelected && peers.length > 1 ? styles.pairedBannerActive : ''}`}
            >
              <div className={styles.pairedMeta}>
                <span className={styles.pairedName}>{peer.deviceName}</span>
                <span className={styles.pairedSub}>
                  {peer.host}
                  {peerTime ? ` · ${t('sync.lastSync', { time: peerTime })}` : ''}
                </span>
              </div>
              <div className={styles.peerActions}>
                {peers.length > 1 && !isSelected && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() => onSelectPeer(peer.id)}
                  >
                    {t('sync.browsePeer')}
                  </Button>
                )}
                {peers.length > 1 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="sync"
                    disabled={busyAction !== null}
                    onClick={() => onSyncPeer(peer.id)}
                  >
                    {busyAction === `sync:${peer.id}` ? t('sync.syncing') : t('sync.syncNow')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  icon="link_off"
                  disabled={busyAction !== null}
                  onClick={() => onUnpairPeer(peer.id)}
                >
                  {t('sync.unpair')}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {peers.length === 1 && (
        <div className={styles.actionsRow}>
          <Button
            variant="primary"
            size="md"
            icon="sync"
            disabled={busyAction !== null}
            onClick={() => onSyncPeer(activePeer.id)}
          >
            {busyAction === `sync:${activePeer.id}` || busyAction === 'sync'
              ? t('sync.syncing')
              : t('sync.syncNow')}
          </Button>
          <Button
            variant="secondary"
            size="md"
            icon="refresh"
            disabled={busyAction !== null}
            onClick={onRefresh}
          >
            {t('settings.refresh')}
          </Button>
        </div>
      )}

      {peers.length > 1 && (
        <div className={styles.actionsRow}>
          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            disabled={busyAction !== null}
            onClick={onRefresh}
          >
            {t('settings.refresh')}
          </Button>
        </div>
      )}

      <RemoteSongsSection
        headingTag={Heading}
        remoteSongs={remoteSongs}
        routineSongIds={routineSongIds}
        songProgress={songProgress}
        busyAction={busyAction}
        onDownloadSong={onDownloadSong}
        onRequestDeleteSong={onRequestDeleteSong}
        onSyncAllSongs={onSyncAllSongs}
      />

      <RemoteRigsSection
        headingTag={Heading}
        remoteRigs={remoteRigs}
        busyAction={busyAction}
        onDownloadRig={onDownloadRig}
        onSyncAllRigs={onSyncAllRigs}
      />
    </section>
  );
}

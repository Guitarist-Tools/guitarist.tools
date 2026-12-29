import { useI18n } from '../../i18n/useI18n';
import { formatStorageBytes } from '../../state/desktopStorage';
import type { RemoteSongSummary, SongSyncProgressEvent } from '../../sync/syncApi';
import { Badge, Button, ProgressBar } from '../ui/Primitives';
import styles from './DeviceSyncCard.module.css';

interface RemoteSongsSectionProps {
  readonly headingTag: 'h3' | 'h4';
  readonly remoteSongs: readonly RemoteSongSummary[];
  readonly routineSongIds: ReadonlySet<string>;
  readonly songProgress: SongSyncProgressEvent | null;
  readonly busyAction: string | null;
  readonly onDownloadSong: (song: RemoteSongSummary) => void;
  readonly onRequestDeleteSong: (song: RemoteSongSummary) => void;
  readonly onSyncAllSongs: () => void;
}

/**
 * Displays extracted or synced multi-track songs hosted on the active paired peer
 * so any device (desktop or mobile) can download stems for offline playback.
 */
export function RemoteSongsSection({
  headingTag: Heading,
  remoteSongs,
  routineSongIds,
  songProgress,
  busyAction,
  onDownloadSong,
  onRequestDeleteSong,
  onSyncAllSongs,
}: RemoteSongsSectionProps) {
  const { t } = useI18n();
  const unsyncedCount = remoteSongs.filter((s) => !s.syncedLocally).length;
  const routineUnsyncedCount = remoteSongs.filter(
    (s) => !s.syncedLocally && routineSongIds.has(s.id),
  ).length;

  return (
    <div className={styles.songsSection}>
      <div className={styles.songsHeader}>
        <Heading className={styles.songsTitle}>
          {t('sync.computerSongs')} ({remoteSongs.length})
        </Heading>
        {unsyncedCount > 0 && (
          <Button
            variant="secondary"
            size="sm"
            icon="download"
            disabled={busyAction !== null}
            onClick={onSyncAllSongs}
          >
            {t('sync.syncAllSongs')} ({unsyncedCount})
          </Button>
        )}
      </div>

      {songProgress && (
        <div className={styles.field}>
          <span className={styles.songMeta}>
            {songProgress.songTitle}: {songProgress.currentFile} ({songProgress.completedFiles}/
            {songProgress.totalFiles})
          </span>
          <ProgressBar
            percent={Math.round(
              (songProgress.completedFiles / Math.max(1, songProgress.totalFiles)) * 100,
            )}
            label={t('settings.models.download', { name: songProgress.songTitle })}
          />
        </div>
      )}

      {remoteSongs.length === 0 ? (
        <p className={styles.subtitle}>{t('sync.noComputerSongs')}</p>
      ) : (
        <div className={styles.songList}>
          {remoteSongs.map((song) => {
            const inRoutine = routineSongIds.has(song.id);
            return (
              <div key={song.id} className={styles.songRow}>
                <div className={styles.songInfo}>
                  <span className={styles.songTitleRow}>
                    <span className={styles.songTitle}>{song.title}</span>
                    {inRoutine && <Badge tone="accent">{t('sync.inRoutineBadge')}</Badge>}
                  </span>
                  <span className={styles.songMeta}>
                    {song.artist ? `${song.artist} · ` : ''}
                    {t('sync.stems', { count: song.stemCount })} ·{' '}
                    {formatStorageBytes(song.totalBytes)}
                  </span>
                </div>
                {song.syncedLocally ? (
                  <div className={styles.songSyncedActions}>
                    <Badge tone="success">{t('sync.syncedBadge')}</Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="delete_outline"
                      disabled={busyAction !== null}
                      aria-label={t('sync.removeSong', { name: song.title })}
                      onClick={() => onRequestDeleteSong(song)}
                    />
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="download"
                    disabled={busyAction !== null}
                    onClick={() => onDownloadSong(song)}
                  >
                    {t('sync.downloadSong')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {routineUnsyncedCount > 0 && (
        <p className={styles.subtitle}>
          {t('sync.routineSongsHint', { count: routineUnsyncedCount })}
        </p>
      )}
    </div>
  );
}

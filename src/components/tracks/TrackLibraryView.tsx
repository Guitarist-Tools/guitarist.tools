import { useI18n } from '../../i18n/useI18n';
import { useIsPhone } from '../../hooks/useIsPhone';
import { formatTrackFileSize, formatTrackTime } from '../../tracks/audioWaveforms';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import { Badge, Button, Card } from '../ui/Primitives';
import { TrackArtwork } from './TrackArtwork';
import styles from './TrackLibraryView.module.css';

interface TrackLibraryViewProps {
  readonly apiBaseUrl: string | null;
  readonly jobs: readonly TrackJobRecord[];
  readonly isEngineReady: boolean;
  readonly isLoading?: boolean;
  readonly onAddNewTrack: () => void;
  readonly onOpenTrack: (jobId: string) => void;
  readonly onEditMetadata?: (job: TrackJobRecord) => void;
  readonly onContextMenuTrack: (job: TrackJobRecord, x: number, y: number) => void;
  readonly onRequestDeleteJob: (job: TrackJobRecord) => void;
}

function pipelineLabel(mode: TrackJobRecord['mode']): string {
  if (mode === 'ultra_roformer') return 'BS-RoFormer + HT-Demucs 6s';
  if (mode === 'ensemble') return 'MDX-Net HQ4 + HT-Demucs 6s';
  return 'HT-Demucs 6s';
}

function formatCreatedDate(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function computeTotalBytes(job: TrackJobRecord): number {
  return job.stems.reduce((sum, stem) => sum + (stem.size_bytes || 0), 0);
}

/**
 * Full-width extracted tracks catalog displaying complete filenames and rich metadata
 * (stems, duration, BPM, pipeline, format, file size, and date) with one-click full-screen open.
 */
export function TrackLibraryView({
  apiBaseUrl,
  jobs,
  isEngineReady,
  isLoading = false,
  onAddNewTrack,
  onOpenTrack,
  onEditMetadata,
  onContextMenuTrack,
  onRequestDeleteJob,
}: TrackLibraryViewProps) {
  const { locale } = useI18n();
  const isPhone = useIsPhone();
  if (jobs.length === 0 && isLoading) {
    return (
      <Card className={styles.emptyCard}>
        <div className={styles.emptyIcon} aria-hidden="true">
          <span className="material-symbols-outlined">album</span>
        </div>
        <div className={styles.emptyCopy}>
          <h2 className={styles.emptyTitle}>Connecting to local Songs library…</h2>
          <p className={styles.emptyDesc}>
            Reading your extracted songs from local Desktop storage.
          </p>
        </div>
      </Card>
    );
  }

  if (jobs.length === 0) {
    return (
      <Card className={styles.emptyCard}>
        <div className={styles.emptyIcon} aria-hidden="true">
          <span className="material-symbols-outlined">album</span>
        </div>
        <div className={styles.emptyCopy}>
          <h2 className={styles.emptyTitle}>No songs yet</h2>
          <p className={styles.emptyDesc}>
            Add a song to separate vocals, drums, bass, lead &amp; rhythm guitar, piano, and other stems locally on your
            computer.
          </p>
        </div>
        <Button
          variant="primary"
          size="md"
          icon="add"
          disabled={!isEngineReady}
          onClick={onAddNewTrack}
        >
          Add a New Song
        </Button>
      </Card>
    );
  }

  return (
    <Card className={styles.libraryCard}>
      <div className={styles.listToolbar}>
        <div className={styles.listSummary}>
          <h2 className={styles.listHeading}>Songs Library</h2>
          <Badge tone="neutral">{jobs.length} {jobs.length === 1 ? 'song' : 'songs'}</Badge>
        </div>
        <span className={styles.listHint}>
          {isPhone
            ? 'Tap any song to open the multi-stem mixer'
            : 'Click any song to open full-screen · Right-click to edit song & artist metadata'}
        </span>
      </div>

      <div className={styles.columnHeader} aria-hidden="true">
        <span>Song</span>
        <span>Pipeline &amp; Stems</span>
        <span>Tempo &amp; Length</span>
        <span>Added</span>
        <span className={styles.actionsColHead}>Actions</span>
      </div>

      <ul className={styles.trackList} role="list" aria-label="Extracted tracks library">
        {jobs.map((job) => {
          const isCompleted = job.status === 'completed';
          const isFailed = job.status === 'failed';
          const totalBytes = computeTotalBytes(job);
          const meta = getTrackDisplayMetadata(job);
          const artistAlbum = [meta.artist, meta.album].filter(Boolean).join(' · ');
          const bpmText =
            job.median_bpm && job.median_bpm > 0
              ? `${Math.round(job.median_bpm)} BPM${
                  job.dominant_beats_per_bar ? ` · ${job.dominant_beats_per_bar}/4` : ''
                }`
              : job.beat_map_status === 'analyzing'
                ? 'Analyzing BPM…'
                : '—';

          return (
            <li
              key={job.id}
              className={styles.trackRow}
              onContextMenu={(event) => {
                event.preventDefault();
                if (event.clientX === 0 && event.clientY === 0) {
                  const rect = event.currentTarget.getBoundingClientRect();
                  onContextMenuTrack(job, rect.left + 32, rect.top + rect.height / 2);
                }
              }}
              onPointerUp={(event) => {
                if (event.button === 2 || (event.ctrlKey && event.button === 0)) {
                  event.preventDefault();
                  onContextMenuTrack(job, event.clientX, event.clientY);
                }
              }}
            >
              <button
                type="button"
                className={styles.trackOpenBtn}
                onClick={() => onOpenTrack(job.id)}
              >
                <div className={styles.trackIdentity}>
                  <TrackArtwork
                    apiBaseUrl={apiBaseUrl}
                    jobId={job.id}
                    hasArtwork={job.has_artwork}
                    cacheKey={job.updated_at}
                    size="lg"
                  />
                  <div className={styles.trackTitleCol}>
                    <span className={styles.trackName}>{meta.title}</span>
                    {artistAlbum && <span className={styles.trackArtist}>{artistAlbum}</span>}
                    <div className={styles.trackSubRow}>
                      {isCompleted ? (
                        <Badge tone="success">Ready</Badge>
                      ) : isFailed ? (
                        <Badge tone="danger">Failed</Badge>
                      ) : (
                        <Badge tone="accent">Processing</Badge>
                      )}
                      {job.split_guitar && <Badge tone="neutral">Lead / Rhythm Split</Badge>}
                      {job.is_variable_tempo && <Badge tone="neutral">Variable Tempo</Badge>}
                    </div>
                  </div>
                </div>

                <div className={styles.metaCell}>
                  <span className={styles.metaPrimary}>{pipelineLabel(job.mode)}</span>
                  <span className={`${styles.metaSecondary} mono-tabular`}>
                    {isCompleted
                      ? `${job.stems.length} stems · ${job.output_format.toUpperCase()}${
                          totalBytes > 0 ? ` · ${formatTrackFileSize(totalBytes)}` : ''
                        }`
                      : job.output_format.toUpperCase()}
                  </span>
                </div>

                <div className={styles.metaCell}>
                  <span className={`${styles.metaPrimary} mono-tabular`}>
                    {job.duration_seconds && job.duration_seconds > 0
                      ? formatTrackTime(job.duration_seconds)
                      : '—'}
                  </span>
                  <span className={`${styles.metaSecondary} mono-tabular`}>{bpmText}</span>
                </div>

                <div className={styles.metaCell}>
                  <span className={`${styles.metaSecondary} mono-tabular`}>
                    {formatCreatedDate(job.created_at, locale)}
                  </span>
                </div>
              </button>

              <div className={styles.rowActions}>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="open_in_full"
                  onClick={() => onOpenTrack(job.id)}
                >
                  Open
                </Button>
                {onEditMetadata && (
                  <button
                    type="button"
                    className={styles.editBtn}
                    aria-label={`Edit metadata for ${meta.title}`}
                    title="Edit Song Metadata & Artwork"
                    onClick={() => onEditMetadata(job)}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      edit
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className={styles.deleteBtn}
                  aria-label={`Delete ${job.original_filename}`}
                  title={`Delete ${job.original_filename}`}
                  onClick={() => onRequestDeleteJob(job)}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    delete
                  </span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

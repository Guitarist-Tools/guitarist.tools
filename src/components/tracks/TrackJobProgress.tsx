import { useEffect, useId, useState } from 'react';
import {
  computeElapsedSeconds,
  formatElapsedClock,
  formatEtaDuration,
  formatStageCounter,
} from '../../tracks/jobProgressMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { JobStatus, TrackJobRecord } from '../../tracks/types';
import { Badge, Button, Card } from '../ui/Primitives';
import { TrackArtwork } from './TrackArtwork';
import pageStyles from '../../pages/TrackExtractionPage.module.css';
import styles from './TrackJobProgress.module.css';

interface TrackJobProgressProps {
  readonly apiBaseUrl: string | null;
  readonly job: TrackJobRecord;
  readonly lastHeartbeatAt?: string | null;
  readonly onReset: () => void;
  readonly onBackToLibrary?: () => void;
  readonly onEditMetadata?: (job: TrackJobRecord) => void;
  readonly onRequestDeleteJob?: (job: TrackJobRecord) => void;
}

interface PipelineStepSpec {
  readonly status: JobStatus;
  readonly label: string;
}

const PIPELINE_STEPS: readonly PipelineStepSpec[] = [
  { status: 'extracting_audio', label: 'Extract & Normalize Audio (44.1 kHz Stereo WAV)' },
  { status: 'separating_vocals', label: 'Vocal & Instrumental Isolation' },
  { status: 'separating_instruments', label: 'HT-Demucs 6-Stem Instrument Separation' },
  { status: 'splitting_guitar', label: 'Lead & Rhythm Guitar Sub-Split' },
  { status: 'encoding_stems', label: 'Encode Stems to Desktop Storage' },
  { status: 'analyzing_beats', label: 'AI Beat & Tempo Map Detection (Beat This! final0)' },
];

const STATUS_RANK: Record<JobStatus, number> = {
  queued: 0,
  extracting_audio: 1,
  separating_vocals: 2,
  separating_instruments: 3,
  splitting_guitar: 4,
  encoding_stems: 5,
  analyzing_beats: 6,
  completed: 7,
  failed: -1,
};

function modeLabel(mode: TrackJobRecord['mode']): string {
  if (mode === 'ultra_roformer') return 'BS-RoFormer + HT-Demucs 6-Stem';
  if (mode === 'ensemble') return 'MDX-Net HQ4 + HT-Demucs 6-Stem';
  return 'Fast HT-Demucs 6-Stem';
}

function useLiveClock(isActive: boolean): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!isActive) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isActive]);
  return nowMs;
}

function StageStepRow({
  step,
  index,
  currentRank,
}: {
  readonly step: PipelineStepSpec;
  readonly index: number;
  readonly currentRank: number;
}) {
  const stepRank = STATUS_RANK[step.status];
  const isDone = currentRank > stepRank;
  const isActive = currentRank === stepRank;
  const cardStateClass = isDone
    ? styles.stageCardDone
    : isActive
      ? styles.stageCardActive
      : styles.stageCardPending;

  return (
    <li className={`${styles.stageCard} ${cardStateClass}`}>
      <div className={styles.stageTopRow}>
        <div className={styles.stageLeft}>
          {isDone ? (
            <span className={`material-symbols-outlined ${styles.doneIcon}`} aria-hidden="true">
              check_circle
            </span>
          ) : isActive ? (
            <span className={styles.activeDot} aria-hidden="true" />
          ) : (
            <span className={styles.stepNumber} aria-hidden="true">
              {index + 1}
            </span>
          )}
          <span className={styles.stageTitle}>{step.label}</span>
        </div>

        <span className={styles.stageStateTag}>
          {isDone ? 'Done' : isActive ? 'In progress' : 'Pending'}
        </span>
      </div>
    </li>
  );
}

function TrackJobHeader({
  apiBaseUrl,
  job,
  onBackToLibrary,
  onEditMetadata,
  onRequestDeleteJob,
}: {
  readonly apiBaseUrl: string | null;
  readonly job: TrackJobRecord;
  readonly onBackToLibrary?: () => void;
  readonly onEditMetadata?: (job: TrackJobRecord) => void;
  readonly onRequestDeleteJob?: (job: TrackJobRecord) => void;
}) {
  const displayMeta = getTrackDisplayMetadata(job);
  const artistAlbumLine = [displayMeta.artist, displayMeta.album].filter(Boolean).join(' · ');
  const isProcessing = job.status !== 'completed' && job.status !== 'failed';

  return (
    <div className={pageStyles.mixerHeader}>
      <div className={pageStyles.mixerHero}>
        {onBackToLibrary && (
          <Button variant="secondary" size="sm" icon="arrow_back" onClick={onBackToLibrary}>
            Back to Songs
          </Button>
        )}
        <TrackArtwork
          apiBaseUrl={apiBaseUrl}
          jobId={job.id}
          hasArtwork={job.has_artwork}
          cacheKey={job.updated_at}
          size="lg"
        />
        <div>
          <h1 className={pageStyles.mixerTitle}>{displayMeta.title}</h1>
          {artistAlbumLine && <p className={pageStyles.mixerArtist}>{artistAlbumLine}</p>}
          <div className={pageStyles.mixerMeta}>
            <Badge tone="accent">{modeLabel(job.mode)}</Badge>
            <Badge tone="neutral">{job.output_format.toUpperCase()}</Badge>
          </div>
        </div>
      </div>

      <div className={pageStyles.headerActions}>
        {onEditMetadata && (
          <Button variant="secondary" size="sm" icon="edit" onClick={() => onEditMetadata(job)}>
            Edit Metadata
          </Button>
        )}
        {onRequestDeleteJob && (
          <Button variant="danger" size="sm" icon="delete" onClick={() => onRequestDeleteJob(job)}>
            {isProcessing ? 'Cancel & Delete' : 'Delete'}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Single authoritative extraction progress view: displays one progress bar, one percentage,
 * one status summary with optional ETA/elapsed time, and a clean scannable stage checklist.
 */
export function TrackJobProgress({
  apiBaseUrl,
  job,
  lastHeartbeatAt,
  onReset,
  onBackToLibrary,
  onEditMetadata,
  onRequestDeleteJob,
}: TrackJobProgressProps) {
  const progressId = useId();
  const isFailed = job.status === 'failed';
  const isActiveJob = job.status !== 'completed' && !isFailed;
  const nowMs = useLiveClock(isActiveJob);

  const visibleSteps = PIPELINE_STEPS.filter((step) => {
    if (step.status === 'separating_vocals' && job.mode === 'fast_6stem') return false;
    if (step.status === 'splitting_guitar' && !job.split_guitar) return false;
    return true;
  });

  const currentRank = STATUS_RANK[job.status];
  const isOverallIndeterminate = job.status === 'queued' && job.progress === 0;
  const totalElapsedSec = computeElapsedSeconds(job.created_at, nowMs);
  const stageEtaText = formatEtaDuration(job.stage_eta_seconds);
  const counterText = formatStageCounter(
    job.stage_items_completed,
    job.stage_items_total,
    job.stage_unit,
  );
  const sublineParts = [
    job.stage_detail && job.stage_detail !== job.stage_message ? job.stage_detail : null,
    counterText && !(job.stage_detail ?? '').includes(counterText) ? counterText : null,
  ].filter(Boolean);
  const heartbeatStaleSec = computeElapsedSeconds(lastHeartbeatAt ?? job.updated_at, nowMs);
  const isHeavyRoformerStage =
    job.mode === 'ultra_roformer' && job.status === 'separating_vocals';

  return (
    <>
      <TrackJobHeader
        apiBaseUrl={apiBaseUrl}
        job={job}
        onBackToLibrary={onBackToLibrary}
        onEditMetadata={onEditMetadata}
        onRequestDeleteJob={onRequestDeleteJob}
      />

      <Card>
        {isFailed ? (
          <div role="alert" className={pageStyles.errorBox}>
            <span className="material-symbols-outlined" aria-hidden="true">
              error
            </span>
            <div style={{ flex: 1 }}>
              <strong>Separation failed: </strong>
              <span>{job.error_message ?? 'An unexpected error occurred.'}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={onReset}>
              Try Another File
            </Button>
          </div>
        ) : (
          <div className={styles.statusPanel}>
            <div className={styles.statusHeader}>
              <div className={styles.statusPrimary}>
                <label
                  htmlFor={progressId}
                  className={styles.statusLabel}
                  role="status"
                  aria-live="polite"
                >
                  <span className={styles.liveDot} aria-hidden="true" />
                  <span>{job.stage_message}</span>
                </label>
                {sublineParts.length > 0 && (
                  <span className={styles.statusSubline}>{sublineParts.join(' · ')}</span>
                )}
              </div>

              <div className={styles.telemetryPills}>
                {heartbeatStaleSec >= 45 && (
                  <span className={`${styles.telemetryPill} mono-tabular`}>
                    Waiting on worker…
                  </span>
                )}
                <span className={`${styles.telemetryPill} mono-tabular`}>
                  {formatElapsedClock(totalElapsedSec)}
                </span>
                {stageEtaText && (
                  <span className={`${styles.telemetryPill} ${styles.telemetryPillAccent} mono-tabular`}>
                    {stageEtaText}
                  </span>
                )}
                <span className={`${styles.telemetryPill} ${styles.telemetryPct} mono-tabular`}>
                  {job.progress}%
                </span>
              </div>
            </div>

            <progress
              id={progressId}
              className={styles.nativeProgress}
              max={100}
              value={isOverallIndeterminate ? undefined : job.progress}
            />

            {isHeavyRoformerStage && (
              <p className={styles.stageHint}>
                BS-RoFormer processes overlapping audio chunks on Apple Silicon MPS; progress updates as each chunk completes.
              </p>
            )}

            <ol className={styles.stageList}>
              {visibleSteps.map((step, index) => (
                <StageStepRow
                  key={step.status}
                  step={step}
                  index={index}
                  currentRank={currentRank}
                />
              ))}
            </ol>
          </div>
        )}
      </Card>
    </>
  );
}

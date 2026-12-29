import { useEffect, useId, useState } from 'react';
import {
  computeElapsedSeconds,
  formatElapsedClock,
  formatEtaDuration,
  formatStageCounter,
} from '../../tracks/jobProgressMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import {
  getSeparationModeLabelKey,
  isHeavyRoformerStage,
  isSinglePassSeparationMode,
} from '../../tracks/separationModes';
import type { JobStatus, TrackJobRecord } from '../../tracks/types';
import { Badge, Button, Card } from '../ui/Primitives';
import { useI18n, type TranslateFn } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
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
  readonly labelKey: TranslationKey;
}

const PIPELINE_STEPS: readonly PipelineStepSpec[] = [
  { status: 'extracting_audio', labelKey: 'songs.stepExtractAudio' },
  { status: 'separating_vocals', labelKey: 'songs.stepVocals' },
  { status: 'separating_instruments', labelKey: 'songs.stepInstruments' },
  { status: 'splitting_guitar', labelKey: 'songs.stepSplitGuitar' },
  { status: 'encoding_stems', labelKey: 'songs.stepEncode' },
  { status: 'analyzing_beats', labelKey: 'songs.stepBeatMap' },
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

function buildPipelineSteps(mode: TrackJobRecord['mode']): readonly PipelineStepSpec[] {
  if (mode === 'stem_fission') {
    return [
      { status: 'extracting_audio', labelKey: 'songs.stepExtractAudio' },
      { status: 'separating_vocals', labelKey: 'songs.stepStemFission' },
      { status: 'separating_instruments', labelKey: 'songs.stepGuitarPianoRefinement' },
      { status: 'splitting_guitar', labelKey: 'songs.stepSplitGuitar' },
      { status: 'encoding_stems', labelKey: 'songs.stepEncode' },
      { status: 'analyzing_beats', labelKey: 'songs.stepBeatMap' },
    ];
  }
  return PIPELINE_STEPS;
}

function modeLabel(mode: TrackJobRecord['mode'], t: TranslateFn): string {
  return t(getSeparationModeLabelKey(mode));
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
  const { t } = useI18n();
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
          <span className={styles.stageTitle}>{t(step.labelKey)}</span>
        </div>

        <span className={styles.stageStateTag}>
          {t(isDone ? 'songs.stageDone' : isActive ? 'songs.stageInProgress' : 'songs.stagePending')}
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
  const { t } = useI18n();
  const displayMeta = getTrackDisplayMetadata(job);
  const artistAlbumLine = [displayMeta.artist, displayMeta.album].filter(Boolean).join(' · ');
  const isProcessing = job.status !== 'completed' && job.status !== 'failed';

  return (
    <div className={pageStyles.mixerHeader}>
      <div className={pageStyles.mixerHero}>
        {onBackToLibrary && (
          <Button variant="secondary" size="sm" icon="arrow_back" onClick={onBackToLibrary}>
            {t('songs.backToSongs')}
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
            <Badge tone="accent">{modeLabel(job.mode, t)}</Badge>
            <Badge tone="neutral">{job.output_format.toUpperCase()}</Badge>
          </div>
        </div>
      </div>

      <div className={pageStyles.headerActions}>
        {onEditMetadata && (
          <Button variant="secondary" size="sm" icon="edit" onClick={() => onEditMetadata(job)}>
            {t('songs.editMetadata')}
          </Button>
        )}
        {onRequestDeleteJob && (
          <Button variant="danger" size="sm" icon="delete" onClick={() => onRequestDeleteJob(job)}>
            {t(isProcessing ? 'songs.cancelAndDelete' : 'common.delete')}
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
  const { t } = useI18n();
  const progressId = useId();
  const isFailed = job.status === 'failed';
  const isActiveJob = job.status !== 'completed' && !isFailed;
  const nowMs = useLiveClock(isActiveJob);

  const visibleSteps = buildPipelineSteps(job.mode).filter((step) => {
    if (step.status === 'separating_vocals' && isSinglePassSeparationMode(job.mode)) return false;
    if (step.status === 'splitting_guitar' && !job.split_guitar) return false;
    return true;
  });

  const currentRank = STATUS_RANK[job.status];
  const isOverallIndeterminate = job.status === 'queued' && job.progress === 0;
  const totalElapsedSec = computeElapsedSeconds(
    job.separation_started_at ?? job.created_at,
    nowMs,
  );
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
  const isHeavyRoformerStageActive = isHeavyRoformerStage(job.mode, job.status);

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
              <strong>{t('songs.separationFailed')}</strong>
              <span>{job.error_message ?? t('songs.unexpectedError')}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={onReset}>
              {t('songs.tryAnotherFile')}
            </Button>
          </div>
        ) : (
          <div className={styles.statusPanel}>
            <div className={styles.statusHeader}>
              <div className={styles.statusPrimary}>
                <label htmlFor={progressId} className={styles.statusLabel}>
                  <span className={styles.liveDot} aria-hidden="true" />
                  <span role="status" aria-live="polite">
                    {job.stage_message}
                  </span>
                </label>
                {sublineParts.length > 0 && (
                  <span className={styles.statusSubline}>{sublineParts.join(' · ')}</span>
                )}
              </div>

              <div className={styles.telemetryPills}>
                {heartbeatStaleSec >= 45 && (
                  <span className={`${styles.telemetryPill} mono-tabular`}>
                    {t('songs.waitingWorker')}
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

            {isHeavyRoformerStageActive && (
              <p className={styles.stageHint}>
                {t(job.mode === 'stem_fission' ? 'songs.stemFissionChunkHint' : 'songs.roformerChunkHint')}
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

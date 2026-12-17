import { memo, type CSSProperties } from 'react';
import { formatTrackFileSize } from '../../tracks/audioWaveforms';
import { useI18n } from '../../i18n/useI18n';
import { getStemVisualMeta } from '../../tracks/mobileMixPresets';
import { stemAudioUrl } from '../../tracks/tracksApi';
import type { StemMetadata, TrackMixState } from '../../tracks/types';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import { Badge } from '../ui/Primitives';
import { PercentLevelInput } from './PercentLevelInput';
import { WaveformCanvas } from './WaveformCanvas';
import styles from '../../pages/TrackExtractionPage.module.css';

interface StemTrackRowProps {
  readonly apiBaseUrl: string;
  readonly jobId: string;
  readonly stem: StemMetadata;
  readonly peaks: Float32Array | undefined;
  readonly downbeatRatios?: readonly number[];
  readonly loopRatios?: readonly [number, number] | null;
  readonly mixState: TrackMixState;
  readonly isDimmed: boolean;
  readonly duration: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly viewStartRatio?: number;
  readonly viewEndRatio?: number;
  readonly onVolumeChange: (stemId: string, volume: number) => void;
  readonly onToggleMute: (stemId: string) => void;
  readonly onToggleSolo: (stemId: string) => void;
  readonly onRequestDelete?: (target: { stem: StemMetadata; label: string }) => void;
  readonly deleteDisabled?: boolean;
  readonly onResetStem: (stemId: string) => void;
  readonly onSeekRatio: (ratio: number, snapToBar: boolean) => void;
  readonly onWheelNavigate?: (
    deltaX: number,
    deltaY: number,
    isZoomGesture: boolean,
    anchorRatio: number,
  ) => void;
}

export const StemTrackRow = memo(function StemTrackRow({
  apiBaseUrl,
  jobId,
  stem,
  peaks,
  downbeatRatios,
  loopRatios,
  mixState,
  isDimmed,
  duration,
  getCurrentTime,
  subscribeTime,
  viewStartRatio = 0,
  viewEndRatio = 1,
  onVolumeChange,
  onToggleMute,
  onToggleSolo,
  onResetStem,
  onRequestDelete,
  deleteDisabled,
  onSeekRatio,
  onWheelNavigate,
}: StemTrackRowProps) {
  const { t } = useI18n();
  const visualMeta = getStemVisualMeta(stem);
  const accent = visualMeta.accent;
  const stemLabel = visualMeta.fullNameKey ? t(visualMeta.fullNameKey) : stem.label;
  const volumePercent = Math.round(mixState.volume * 100);
  const isStemModified = volumePercent !== 100 || mixState.isMuted || mixState.isSolo;
  const sliderId = `stem-volume-${jobId}-${stem.id}`;
  const deleteHintId = `stem-delete-hint-${jobId}-${stem.id}`;
  const rowVars = { '--stem-accent': accent } as CSSProperties;
  const sliderVars = {
    '--attr-min': 0,
    '--attr-max': 150,
    '--control-value': volumePercent,
    '--slider-fill-color': accent,
  } as CSSProperties;

  return (
    <li className={`${styles.stemRow} ${isDimmed ? styles.stemRowDimmed : ''}`} style={rowVars}>
      <div className={styles.stemIdentity}>
        <span className={styles.stemBar} aria-hidden="true" />
        <div className={styles.stemTitles}>
          <div className={styles.stemNameLine}>
            <span className={styles.stemName}>{stemLabel}</span>
            {stem.is_experimental && <Badge tone="neutral">{t('songs.stage2Badge')}</Badge>}
          </div>
          <span className={`${styles.stemMeta} mono-tabular`}>
            {stem.format.toUpperCase()} &middot; {formatTrackFileSize(stem.size_bytes)}
          </span>
        </div>
      </div>

      <div className={styles.stemControls}>
        <button
          type="button"
          className={`${styles.mixBtn} ${mixState.isMuted ? styles.mixBtnMute : ''}`}
          aria-pressed={mixState.isMuted}
          aria-label={t('songs.muteAria', { label: stemLabel })}
          onClick={() => onToggleMute(stem.id)}
        >
          M
        </button>

        <button
          type="button"
          className={`${styles.mixBtn} ${mixState.isSolo ? styles.mixBtnSolo : ''}`}
          aria-pressed={mixState.isSolo}
          aria-label={t('songs.soloAria', { label: stemLabel })}
          onClick={() => onToggleSolo(stem.id)}
        >
          S
        </button>

        <div className={styles.volGroup}>
          <label htmlFor={sliderId} className="sr-only">
            {t('songs.volumeAria', { label: stemLabel })}
          </label>
          <input
            id={sliderId}
            type="range"
            className={styles.studioSlider}
            style={sliderVars}
            min={0}
            max={150}
            step={1}
            value={volumePercent}
            aria-valuetext={t('songs.percentText', { pct: volumePercent })}
            onChange={(event) => onVolumeChange(stem.id, Number(event.target.value) / 100)}
          />
          <PercentLevelInput
            value={volumePercent}
            min={0}
            max={150}
            defaultValue={100}
            isModified={isStemModified}
            isMuted={mixState.isMuted}
            ariaLabel={t('songs.stemVolPctAria', { label: stemLabel })}
            onCommit={(pct) => onVolumeChange(stem.id, pct / 100)}
            onReset={() => onResetStem(stem.id)}
            resetAriaLabel={t('songs.resetStemAria', { label: stemLabel })}
          />
        </div>
      </div>

      <div className={styles.waveformLane}>
        <WaveformCanvas
          peaks={peaks}
          downbeatRatios={downbeatRatios}
          loopRatios={loopRatios}
          duration={duration}
          getCurrentTime={getCurrentTime}
          subscribeTime={subscribeTime}
          viewStartRatio={viewStartRatio}
          viewEndRatio={viewEndRatio}
          color={accent}
          colorFallback={visualMeta.accentFallback}
          isInactive={isDimmed}
          onSeekRatio={onSeekRatio}
          onWheelNavigate={onWheelNavigate}
        />
      </div>

      <div className={styles.stemActions}>
        <a
          href={stemAudioUrl(apiBaseUrl, jobId, stem.id, true)}
          download
          className={styles.stemDownloadLink}
          aria-label={t('songs.downloadStemAria', { stem: stemLabel })}
          title={t('songs.downloadStemTitle', { stem: stemLabel })}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            download
          </span>
        </a>
        {onRequestDelete && (
          <>
            <button
              type="button"
              className={styles.stemDeleteButton}
              disabled={deleteDisabled}
              aria-haspopup="dialog"
              aria-label={t('songs.deleteStemAria', { stem: stemLabel })}
              aria-describedby={deleteDisabled ? deleteHintId : undefined}
              title={
                deleteDisabled
                  ? t('songs.deleteStemDisabledRecorder')
                  : t('songs.deleteStemAria', { stem: stemLabel })
              }
              onClick={(event) => {
                // WebKit doesn't focus clicked buttons. Give the dialog a return target.
                event.currentTarget.focus({ preventScroll: true });
                onRequestDelete({ stem, label: stemLabel });
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                delete
              </span>
            </button>
            {deleteDisabled && (
              <span id={deleteHintId} className="sr-only">
                {t('songs.deleteStemDisabledRecorder')}
              </span>
            )}
          </>
        )}
      </div>
    </li>
  );
});

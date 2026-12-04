import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { formatStorageBytes } from '../../state/desktopStorage';
import {
  MAX_SYNC_COMPENSATION_MS,
  MIN_SYNC_COMPENSATION_MS,
} from '../../tracks/recordingSyncCalibration';
import {
  formatRecordingDuration,
  RECORDING_CHANNEL_OPTIONS,
  type RecordingChannelMode,
} from '../../tracks/recordingUtils';
import type {
  PlayAlongRecorderController,
  RecorderElapsedListener,
  RecorderMeterListener,
  RecorderMeterSnapshot,
} from '../../tracks/usePlayAlongRecorder';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './VideoRecorderPanel.module.css';

interface VideoRecorderPanelProps {
  readonly recorder: PlayAlongRecorderController;
  readonly onClose: () => void;
}

type WebkitPipVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

function canUseNativePip(videoEl: HTMLVideoElement | null): boolean {
  if (!videoEl) return false;
  if (
    typeof document !== 'undefined' &&
    document.pictureInPictureEnabled &&
    typeof videoEl.requestPictureInPicture === 'function'
  ) {
    return true;
  }
  const wk = videoEl as WebkitPipVideo;
  return (
    typeof wk.webkitSupportsPresentationMode === 'function' &&
    wk.webkitSupportsPresentationMode('picture-in-picture')
  );
}

function formatDbfs(db: number): string {
  return db <= -58 ? '-- dB' : `${db} dB`;
}

/** Zero-re-render recording clock driven directly via DOM textContent from `subscribeElapsed`. */
export const RecorderElapsedText = memo(function RecorderElapsedText({
  getElapsedSec,
  subscribeElapsed,
  prefix = '',
  suffix = '',
}: {
  readonly getElapsedSec: () => number;
  readonly subscribeElapsed: (listener: RecorderElapsedListener) => () => void;
  readonly prefix?: string;
  readonly suffix?: string;
}) {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const sync = (sec: number) => {
      if (spanRef.current) {
        spanRef.current.textContent = `${prefix}${formatRecordingDuration(sec)}${suffix}`;
      }
    };
    sync(getElapsedSec());
    return subscribeElapsed(sync);
  }, [getElapsedSec, subscribeElapsed, prefix, suffix]);

  return (
    <span ref={spanRef} className="mono-tabular">
      {prefix}
      {formatRecordingDuration(getElapsedSec())}
      {suffix}
    </span>
  );
});

/** Zero-re-render compositor-only (`scaleX`) dual loudness meter driven via `subscribeMeters`. */
const RecorderDualMeters = memo(function RecorderDualMeters({
  getMeterSnapshot,
  subscribeMeters,
}: {
  readonly getMeterSnapshot: () => RecorderMeterSnapshot;
  readonly subscribeMeters: (listener: RecorderMeterListener) => () => void;
}) {
  const guitarFillRef = useRef<HTMLDivElement | null>(null);
  const trackFillRef = useRef<HTMLDivElement | null>(null);
  const guitarDbRef = useRef<HTMLSpanElement | null>(null);
  const trackDbRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let lastGuitarText = '';
    let lastTrackText = '';
    const sync = (snap: RecorderMeterSnapshot) => {
      const gScale = Math.max(0, Math.min(1, snap.guitarLevel));
      const bScale = Math.max(0, Math.min(1, snap.backingLevel));
      if (guitarFillRef.current) {
        guitarFillRef.current.style.transform = `scaleX(${gScale.toFixed(3)})`;
      }
      if (trackFillRef.current) {
        trackFillRef.current.style.transform = `scaleX(${bScale.toFixed(3)})`;
      }
      const nextGuitarText = formatDbfs(snap.guitarDbfs);
      if (guitarDbRef.current && nextGuitarText !== lastGuitarText) {
        lastGuitarText = nextGuitarText;
        guitarDbRef.current.textContent = nextGuitarText;
      }
      const nextTrackText = formatDbfs(snap.backingDbfs);
      if (trackDbRef.current && nextTrackText !== lastTrackText) {
        lastTrackText = nextTrackText;
        trackDbRef.current.textContent = nextTrackText;
      }
    };
    sync(getMeterSnapshot());
    return subscribeMeters(sync);
  }, [getMeterSnapshot, subscribeMeters]);

  return (
    <>
      <div className={styles.meterRow}>
        <span className={styles.meterLabel}>GUITAR</span>
        <div className={styles.meterTrack}>
          <div ref={guitarFillRef} className={styles.meterFill} />
        </div>
        <span ref={guitarDbRef} className={styles.meterPct}>
          -- dB
        </span>
      </div>

      <div className={styles.meterRow}>
        <span className={styles.meterLabel}>TRACK</span>
        <div className={styles.meterTrack}>
          <div ref={trackFillRef} className={`${styles.meterFill} ${styles.meterFillTrack}`} />
        </div>
        <span ref={trackDbRef} className={styles.meterPct}>
          -- dB
        </span>
      </div>
    </>
  );
});

const RecorderPipGuitarMeter = memo(function RecorderPipGuitarMeter({
  getMeterSnapshot,
  subscribeMeters,
}: {
  readonly getMeterSnapshot: () => RecorderMeterSnapshot;
  readonly subscribeMeters: (listener: RecorderMeterListener) => () => void;
}) {
  const fillRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = (snap: RecorderMeterSnapshot) => {
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, snap.guitarLevel)).toFixed(3)})`;
      }
    };
    sync(getMeterSnapshot());
    return subscribeMeters(sync);
  }, [getMeterSnapshot, subscribeMeters]);

  return (
    <div className={styles.pipMeterCompact} aria-label="Guitar input level">
      <div ref={fillRef} className={styles.meterFill} />
    </div>
  );
});

export const VideoRecorderPanel = memo(function VideoRecorderPanel({
  recorder,
  onClose,
}: VideoRecorderPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFloatingPip, setIsFloatingPip] = useState(false);

  const cameraSelectId = useId();
  const audioSelectId = useId();
  const channelSelectId = useId();
  const guitarGainId = useId();
  const backingGainId = useId();
  const syncOffsetId = useId();

  const isRecording = recorder.status === 'recording';
  const isSaving = recorder.status === 'saving';
  const isBusy = isRecording || isSaving;
  const isReady = recorder.status === 'ready';
  const isCalibrating =
    recorder.calibration.phase === 'count-in' || recorder.calibration.phase === 'listening';
  const isAutoBalancing = recorder.autoBalance.phase === 'listening';

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    // Keep preview element strictly muted before attaching srcObject so macOS WKWebView never
    // treats the camera preview as an audible media session interrupting AudioContext playback.
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.volume = 0;
    videoEl.srcObject = recorder.previewStream;
    if (recorder.previewStream) {
      void videoEl.play().catch(() => {});
    }
    return () => {
      videoEl.srcObject = null;
    };
  }, [recorder.previewStream, isFloatingPip]);

  const handleToggleNativePip = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    try {
      if (document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture();
        return;
      }
      if (
        document.pictureInPictureEnabled &&
        typeof videoEl.requestPictureInPicture === 'function'
      ) {
        await videoEl.requestPictureInPicture();
        return;
      }
      const wk = videoEl as WebkitPipVideo;
      if (
        typeof wk.webkitSupportsPresentationMode === 'function' &&
        wk.webkitSupportsPresentationMode('picture-in-picture') &&
        typeof wk.webkitSetPresentationMode === 'function'
      ) {
        wk.webkitSetPresentationMode(
          wk.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture',
        );
      }
    } catch {
      setIsFloatingPip(true);
    }
  }, []);

  const suggestion = recorder.balanceSuggestion;

  const renderVideoBox = (compactFloating: boolean) => (
    <div
      className={`${styles.previewFrame} ${isRecording ? styles.previewFrameRecording : ''}`}
    >
      <video
        ref={videoRef}
        className={`${styles.video} ${recorder.mirrorPreview ? styles.videoMirrored : ''}`}
        autoPlay
        muted
        playsInline
      />

      {!recorder.previewStream && (
        <div className={styles.previewPlaceholder}>
          <span
            className={`material-symbols-outlined ${styles.previewPlaceholderIcon}`}
            aria-hidden="true"
          >
            {recorder.status === 'error' ? 'videocam_off' : 'progress_activity'}
          </span>
          <span>
            {recorder.status === 'error'
              ? 'Camera unavailable'
              : 'Connecting camera & guitar input…'}
          </span>
        </div>
      )}

      <div className={styles.previewOverlayTop}>
        {isRecording ? (
          <span className={styles.recBadge} role="status" aria-live="polite">
            <span className={styles.recDot} aria-hidden="true" />
            <RecorderElapsedText
              getElapsedSec={recorder.getElapsedSec}
              subscribeElapsed={recorder.subscribeElapsed}
              prefix="REC "
            />
          </span>
        ) : (
          <span className={styles.liveBadge}>LIVE PREVIEW</span>
        )}

        <div className={styles.overlayBtnGroup}>
          <button
            type="button"
            className={styles.overlayIconBtn}
            aria-pressed={recorder.mirrorPreview}
            aria-label="Mirror live video preview"
            title="Mirror live preview only (saved video stays unmirrored)"
            onClick={() => recorder.setMirrorPreview(!recorder.mirrorPreview)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              flip
            </span>
          </button>

          <button
            type="button"
            className={styles.overlayIconBtn}
            aria-pressed={compactFloating}
            aria-label={compactFloating ? 'Dock video back into right panel' : 'Float as Picture-in-Picture'}
            title={compactFloating ? 'Dock video back into right panel' : 'Float as Picture-in-Picture'}
            onClick={() => setIsFloatingPip((prev) => !prev)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {compactFloating ? 'pip_exit' : 'picture_in_picture_alt'}
            </span>
          </button>

          {recorder.previewStream && (
            <button
              type="button"
              className={styles.overlayIconBtn}
              aria-label="Open native OS Picture-in-Picture window"
              title="Open native OS Picture-in-Picture window"
              onClick={() => {
                if (canUseNativePip(videoRef.current)) {
                  void handleToggleNativePip();
                } else {
                  setIsFloatingPip((prev) => !prev);
                }
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_new
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <Card className={`${styles.panel} ${isRecording ? styles.panelRecording : ''}`}>
        <div className={styles.panelHeader}>
          <div className={styles.headerTitleGroup}>
            <span className={`material-symbols-outlined ${styles.titleIcon}`} aria-hidden="true">
              videocam
            </span>
            <div className={styles.titleTextBlock}>
              <h2 className={styles.heading}>Record Video</h2>
              <Badge tone={isRecording ? 'danger' : isSaving ? 'info' : 'neutral'}>
                {isRecording ? (
                  <RecorderElapsedText
                    getElapsedSec={recorder.getElapsedSec}
                    subscribeElapsed={recorder.subscribeElapsed}
                    prefix="REC "
                  />
                ) : isSaving ? (
                  'Saving…'
                ) : recorder.status === 'initializing' ? (
                  'Connecting…'
                ) : recorder.status === 'error' ? (
                  'Camera Error'
                ) : (
                  'Ready'
                )}
              </Badge>
            </div>
          </div>

          <div className={styles.headerRight}>
            <button
              type="button"
              className={`${styles.iconActionBtn} ${isFloatingPip ? styles.iconActionBtnActive : ''}`}
              aria-pressed={isFloatingPip}
              aria-label={isFloatingPip ? 'Dock video in right panel' : 'Float video as Picture-in-Picture'}
              title={isFloatingPip ? 'Dock video in right panel' : 'Float as Picture-in-Picture'}
              onClick={() => setIsFloatingPip((prev) => !prev)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {isFloatingPip ? 'pip_exit' : 'picture_in_picture_alt'}
              </span>
            </button>
            <button
              type="button"
              className={styles.iconActionBtn}
              disabled={isBusy}
              aria-label="Refresh connected cameras and audio interfaces"
              title="Refresh connected cameras and audio interfaces"
              onClick={() => void recorder.refreshDevices()}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                refresh
              </span>
            </button>
            <button
              type="button"
              className={styles.iconActionBtn}
              disabled={isBusy}
              aria-label="Close video recorder panel"
              title={isBusy ? 'Stop recording before closing' : 'Close video panel'}
              onClick={() => {
                setIsFloatingPip(false);
                onClose();
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </div>

        {recorder.moviesDir && (
          <span
            className={styles.destinationHint}
            title={`Automatically saves recordings to ${recorder.moviesDir}`}
          >
            Auto-saves to {recorder.moviesDir}
          </span>
        )}

        {recorder.error && (
          <div role="alert" className={styles.errorBanner}>
            <span className="material-symbols-outlined" aria-hidden="true">
              error
            </span>
            <span>{recorder.error}</span>
          </div>
        )}

        <div className={styles.bodyStack}>
          {isFloatingPip ? (
            <div className={styles.pipCollapsedStrip}>
              <span className={styles.toggleHintInline}>
                Video is floating in Picture-in-Picture mode.
              </span>
              <Button
                variant="secondary"
                size="sm"
                icon="pip_exit"
                onClick={() => setIsFloatingPip(false)}
              >
                Dock Here
              </Button>
            </div>
          ) : (
            <div className={styles.previewColumn}>{renderVideoBox(false)}</div>
          )}

          <div className={styles.metersCard} aria-label="Live recorded guitar and track loudness meters">
            <RecorderDualMeters
              getMeterSnapshot={recorder.getMeterSnapshot}
              subscribeMeters={recorder.subscribeMeters}
            />

            <div
              className={[
                styles.balanceBanner,
                suggestion
                  ? suggestion.status === 'balanced'
                    ? styles.balanceBannerOk
                    : styles.balanceBannerWarn
                  : '',
              ]
                .filter(Boolean)
                .join(' ')}
              role="status"
              aria-live="polite"
            >
              <span
                className={styles.balanceSummary}
                title={
                  !recorder.isAudioInputArmed
                    ? 'Guitar audio input waits until playback pauses or Record is pressed so macOS CoreAudio never interrupts active song playback.'
                    : suggestion?.summary ??
                      'Play along with the track to observe live guitar vs. track balance'
                }
              >
                {!recorder.isAudioInputArmed
                  ? recorder.isArmingAudio
                    ? 'Connecting guitar input…'
                    : 'Input arms on pause or Record'
                  : suggestion
                    ? suggestion.status === 'balanced'
                      ? `Balanced (${suggestion.currentDiffDb >= 0 ? '+' : ''}${suggestion.currentDiffDb.toFixed(1)} dB)`
                      : suggestion.status === 'guitar-loud'
                        ? `Guitar +${suggestion.currentDiffDb.toFixed(1)} dB louder`
                        : `Guitar ${suggestion.currentDiffDb.toFixed(1)} dB quieter`
                    : 'Play along to check mix balance…'}
              </span>
              {!recorder.isAudioInputArmed && isReady && !recorder.isArmingAudio && (
                <button
                  type="button"
                  className={styles.balanceApplyBtn}
                  onClick={() => void recorder.armAudioInput()}
                >
                  Arm Now
                </button>
              )}
              {recorder.isAudioInputArmed && suggestion && suggestion.status !== 'balanced' && (
                <button
                  type="button"
                  className={styles.balanceApplyBtn}
                  onClick={recorder.applyBalanceSuggestion}
                >
                  Apply {Math.round(suggestion.recommendedGuitarGain * 100)}% /{' '}
                  {Math.round(suggestion.recommendedBackingGain * 100)}%
                </button>
              )}
            </div>
          </div>

          <Button
            variant={isRecording ? 'danger' : 'primary'}
            size="md"
            icon={
              isSaving
                ? 'progress_activity'
                : isRecording
                  ? 'stop_circle'
                  : 'fiber_manual_record'
            }
            disabled={isSaving || isCalibrating || isAutoBalancing || (!isReady && !isRecording)}
            className={styles.recordActionBtn}
            onClick={() => {
              if (isRecording) {
                void recorder.stopRecording();
              } else {
                void recorder.startRecording();
              }
            }}
          >
            {isSaving ? (
              'Saving Video…'
            ) : isRecording ? (
              <RecorderElapsedText
                getElapsedSec={recorder.getElapsedSec}
                subscribeElapsed={recorder.subscribeElapsed}
                prefix="Stop & Save ("
                suffix=")"
              />
            ) : (
              'Start Recording'
            )}
          </Button>

          <div className={styles.syncBox}>
            <div className={styles.syncHeaderRow}>
              <span className={styles.fieldLabel}>Recorded Mix Balance</span>
              <Button
                variant={isAutoBalancing ? 'danger' : 'secondary'}
                size="sm"
                icon={isAutoBalancing ? 'close' : 'graphic_eq'}
                disabled={isBusy || isCalibrating || (!isReady && !isAutoBalancing)}
                title="Observe live guitar & track loudness for 5 seconds and balance automatically — no headphone monitoring needed"
                onClick={() => {
                  if (isAutoBalancing) {
                    recorder.cancelAutoBalance();
                  } else {
                    void recorder.runAutoBalance();
                  }
                }}
              >
                {isAutoBalancing
                  ? `Cancel (${recorder.autoBalance.secondsLeft}s)`
                  : 'Auto-Balance (5s)'}
              </Button>
            </div>

            <div className={styles.slidersGrid}>
              <div className={styles.fieldGroup}>
                <div className={styles.fieldLabelRow}>
                  <label htmlFor={guitarGainId} className={styles.fieldLabel}>
                    Recorded Guitar
                  </label>
                  <span className={styles.fieldValue}>
                    {Math.round(recorder.guitarGain * 100)}%
                  </span>
                </div>
                <input
                  id={guitarGainId}
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.02}
                  value={recorder.guitarGain}
                  aria-valuetext={`${Math.round(recorder.guitarGain * 100)} percent`}
                  className={styles.slider}
                  onChange={(e) => recorder.setGuitarGain(Number(e.target.value))}
                />
              </div>

              <div className={styles.fieldGroup}>
                <div className={styles.fieldLabelRow}>
                  <label htmlFor={backingGainId} className={styles.fieldLabel}>
                    Recorded Track
                  </label>
                  <span className={styles.fieldValue}>
                    {Math.round(recorder.backingGain * 100)}%
                  </span>
                </div>
                <input
                  id={backingGainId}
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.02}
                  value={recorder.backingGain}
                  aria-valuetext={`${Math.round(recorder.backingGain * 100)} percent`}
                  className={styles.slider}
                  onChange={(e) => recorder.setBackingGain(Number(e.target.value))}
                />
              </div>
            </div>

            <span className={styles.syncHint}>
              Compares live guitar &amp; track loudness with zero headphone monitoring; saved
              automatically.
            </span>

            {recorder.autoBalance.message && (
              <div
                role="status"
                aria-live="polite"
                className={[
                  styles.calibrationStatus,
                  recorder.autoBalance.phase === 'done' ? styles.calibrationDone : '',
                  recorder.autoBalance.phase === 'failed' ? styles.calibrationFailed : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {recorder.autoBalance.message}
              </div>
            )}
          </div>

          <div className={styles.controlsColumn}>
            <div className={styles.fieldGroup}>
              <label htmlFor={cameraSelectId} className={styles.fieldLabel}>
                Camera
              </label>
              <select
                id={cameraSelectId}
                className={styles.select}
                value={recorder.selectedCameraId}
                disabled={isBusy || isCalibrating || isAutoBalancing || recorder.cameras.length === 0}
                onChange={(e) => recorder.setSelectedCameraId(e.target.value)}
              >
                {recorder.cameras.length === 0 ? (
                  <option value="">Detecting cameras…</option>
                ) : (
                  recorder.cameras.map((cam) => (
                    <option key={cam.deviceId} value={cam.deviceId}>
                      {cam.label}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className={styles.fieldGroup}>
              <div className={styles.fieldLabelRow}>
                <label htmlFor={audioSelectId} className={styles.fieldLabel}>
                  Guitar Audio Input
                </label>
                <span className={styles.fieldValue}>{recorder.detectedChannels}ch raw</span>
              </div>
              <select
                id={audioSelectId}
                className={styles.select}
                value={recorder.selectedAudioId}
                disabled={
                  isBusy || isCalibrating || isAutoBalancing || recorder.audioInputs.length === 0
                }
                onChange={(e) => recorder.setSelectedAudioId(e.target.value)}
              >
                {recorder.audioInputs.length === 0 ? (
                  <option value="">Detecting inputs…</option>
                ) : (
                  recorder.audioInputs.map((dev) => (
                    <option key={dev.deviceId} value={dev.deviceId}>
                      {dev.label}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor={channelSelectId} className={styles.fieldLabel}>
                Input Channels
              </label>
              <select
                id={channelSelectId}
                className={styles.select}
                value={recorder.channelMode}
                disabled={isSaving}
                onChange={(e) =>
                  recorder.setChannelMode(e.target.value as RecordingChannelMode)
                }
              >
                {RECORDING_CHANNEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.syncBox}>
              <div className={styles.syncHeaderRow}>
                <label htmlFor={syncOffsetId} className={styles.fieldLabel}>
                  Guitar Audio Sync: <strong>{recorder.syncCompensationMs} ms</strong>
                </label>
                <Button
                  variant={isCalibrating ? 'danger' : 'secondary'}
                  size="sm"
                  icon={isCalibrating ? 'close' : 'tune'}
                  disabled={isBusy || isAutoBalancing || (!isReady && !isCalibrating)}
                  onClick={() => {
                    if (isCalibrating) {
                      recorder.cancelSyncCalibration();
                    } else {
                      void recorder.runSyncCalibration();
                    }
                  }}
                >
                  {isCalibrating ? 'Cancel' : 'Auto-Calibrate (4 beats)'}
                </Button>
              </div>
              <input
                id={syncOffsetId}
                type="range"
                min={MIN_SYNC_COMPENSATION_MS}
                max={MAX_SYNC_COMPENSATION_MS}
                step={5}
                value={recorder.syncCompensationMs}
                aria-valuetext={`${recorder.syncCompensationMs} milliseconds`}
                disabled={isCalibrating}
                className={styles.slider}
                onChange={(e) => recorder.setSyncCompensationMs(Number(e.target.value))}
              />
              <span className={styles.syncHint}>
                Compensates interface capture delay in the recorded video (your live headphones stay
                zero-delay).
              </span>
              {recorder.calibration.message && (
                <div
                  role="status"
                  aria-live="polite"
                  className={[
                    styles.calibrationStatus,
                    recorder.calibration.phase === 'done' ? styles.calibrationDone : '',
                    recorder.calibration.phase === 'failed' ? styles.calibrationFailed : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {recorder.calibration.message}
                </div>
              )}
            </div>

            <div className={styles.togglesList}>
              <label className={styles.toggleRow}>
                <input
                  type="checkbox"
                  className={styles.toggleCheckbox}
                  checked={recorder.syncWithPlayback}
                  onChange={(e) => recorder.setSyncWithPlayback(e.target.checked)}
                />
                <span>Sync with Track Playback</span>
              </label>

              <label
                className={styles.toggleRow}
                title="Keep off if your amp modeler (e.g. AM4) already feeds your headphones"
              >
                <input
                  type="checkbox"
                  className={styles.toggleCheckbox}
                  checked={recorder.monitorGuitar}
                  onChange={(e) => recorder.setMonitorGuitar(e.target.checked)}
                />
                <span>Monitor Guitar in Headphones</span>
                <span className={styles.toggleHintInline}>(off for AM4)</span>
              </label>
            </div>
          </div>

          {recorder.lastSaved && (
            <div role="status" aria-live="polite" className={styles.savedBanner}>
              <div className={styles.savedInfo}>
                <span
                  className={`material-symbols-outlined ${styles.savedIcon}`}
                  aria-hidden="true"
                >
                  check_circle
                </span>
                <div className={styles.savedText}>
                  <span className={styles.savedFileName}>{recorder.lastSaved.fileName}</span>
                  <span className={styles.savedMeta}>
                    {formatStorageBytes(recorder.lastSaved.bytesWritten)} ·{' '}
                    {recorder.lastSaved.savedToMovies
                      ? `Saved to ${recorder.lastSaved.path}`
                      : 'Downloaded via browser'}
                  </span>
                </div>
              </div>

              {recorder.lastSaved.savedToMovies && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="folder_open"
                  onClick={() => void recorder.revealLastSaved()}
                >
                  Show in Finder
                </Button>
              )}
            </div>
          )}
        </div>
      </Card>

      {isFloatingPip && (
        <aside
          className={`${styles.pipFloating} ${isRecording ? styles.pipFloatingRecording : ''}`}
          aria-label="Picture-in-Picture camera preview"
        >
          {renderVideoBox(true)}
          <div className={styles.pipFooter}>
            <RecorderPipGuitarMeter
              getMeterSnapshot={recorder.getMeterSnapshot}
              subscribeMeters={recorder.subscribeMeters}
            />
            <Button
              variant={isRecording ? 'danger' : 'primary'}
              size="sm"
              icon={isRecording ? 'stop' : 'fiber_manual_record'}
              disabled={isSaving || isCalibrating || isAutoBalancing || (!isReady && !isRecording)}
              onClick={() => {
                if (isRecording) {
                  void recorder.stopRecording();
                } else {
                  void recorder.startRecording();
                }
              }}
            >
              {isRecording ? 'Stop' : 'Rec'}
            </Button>
          </div>
        </aside>
      )}
    </>
  );
});

import { useI18n, type TranslateFn } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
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
  type RecordingMediaMode,
} from '../../tracks/recordingUtils';
import type {
  PlayAlongRecorderController,
  RecorderElapsedListener,
  RecorderMeterListener,
  RecorderMeterSnapshot,
} from '../../tracks/usePlayAlongRecorder';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from './VideoRecorderPanel.module.css';

interface VideoRecorderPanelProps {
  readonly recorder: PlayAlongRecorderController;
  readonly onClose: () => void;
  /** False in Rig Builder (hides backing-track meter, mix balance, and song sync controls). */
  readonly hasBackingTrack?: boolean;
  /** 'side' for Songs right-hand split; 'wide' for Rig Builder top dock under header buttons. */
  readonly layout?: 'side' | 'wide';
}

const RECORDING_MODE_OPTIONS: readonly { value: RecordingMediaMode; labelKey: TranslationKey }[] = [
  { value: 'video', labelKey: 'recorder.audioVideo' },
  { value: 'audio', labelKey: 'recorder.audioOnly' },
];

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

function formatDbfs(db: number, t: TranslateFn): string {
  return db <= -58 ? t('recorder.dbfsEmpty') : t('recorder.dbfsUnit', { db });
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

/** Zero-re-render compositor-only (`scaleX`) loudness meter(s) driven via `subscribeMeters`. */
const RecorderDualMeters = memo(function RecorderDualMeters({
  getMeterSnapshot,
  subscribeMeters,
  showTrackMeter = true,
}: {
  readonly getMeterSnapshot: () => RecorderMeterSnapshot;
  readonly subscribeMeters: (listener: RecorderMeterListener) => () => void;
  readonly showTrackMeter?: boolean;
}) {
  const { t } = useI18n();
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
      const nextGuitarText = formatDbfs(snap.guitarDbfs, t);
      if (guitarDbRef.current && nextGuitarText !== lastGuitarText) {
        lastGuitarText = nextGuitarText;
        guitarDbRef.current.textContent = nextGuitarText;
      }
      const nextTrackText = formatDbfs(snap.backingDbfs, t);
      if (trackDbRef.current && nextTrackText !== lastTrackText) {
        lastTrackText = nextTrackText;
        trackDbRef.current.textContent = nextTrackText;
      }
    };
    sync(getMeterSnapshot());
    return subscribeMeters(sync);
  }, [getMeterSnapshot, subscribeMeters, t]);

  return (
    <>
      <div className={styles.meterRow}>
        <span className={styles.meterLabel}>{t('recorder.meterGuitarLabel')}</span>
        <div className={styles.meterTrack}>
          <div ref={guitarFillRef} className={styles.meterFill} />
        </div>
        <span ref={guitarDbRef} className={styles.meterPct}>
          {t('recorder.dbfsEmpty')}
        </span>
      </div>

      {showTrackMeter && (
        <div className={styles.meterRow}>
          <span className={styles.meterLabel}>{t('recorder.meterTrackLabel')}</span>
          <div className={styles.meterTrack}>
            <div ref={trackFillRef} className={`${styles.meterFill} ${styles.meterFillTrack}`} />
          </div>
          <span ref={trackDbRef} className={styles.meterPct}>
            {t('recorder.dbfsEmpty')}
          </span>
        </div>
      )}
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
    <div className={styles.pipMeterCompact} aria-hidden="true">
      <div ref={fillRef} className={styles.meterFill} />
    </div>
  );
});

export const VideoRecorderPanel = memo(function VideoRecorderPanel({
  recorder,
  onClose,
  hasBackingTrack = recorder.hasBackingTrack,
  layout = 'side',
}: VideoRecorderPanelProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFloatingPip, setIsFloatingPip] = useState(false);

  const cameraSelectId = useId();
  const audioSelectId = useId();
  const channelSelectId = useId();
  const guitarGainId = useId();
  const backingGainId = useId();
  const syncOffsetId = useId();

  const isAudioOnly = recorder.recordingMode === 'audio';
  const isWide = layout === 'wide';
  const isRecording = recorder.status === 'recording';
  const isSaving = recorder.status === 'saving';
  const isBusy = isRecording || isSaving;
  const isReady = recorder.status === 'ready';
  const isCalibrating =
    recorder.calibration.phase === 'count-in' || recorder.calibration.phase === 'listening';
  const isAutoBalancing = recorder.autoBalance.phase === 'listening';
  const activeFloatingPip = !isAudioOnly && isFloatingPip;
  const targetDir = isAudioOnly ? recorder.musicDir : recorder.moviesDir;
  const isModeSwitchDisabled = isBusy || isCalibrating || isAutoBalancing;
  const hasAudioInputError =
    isAudioOnly && !recorder.isAudioInputArmed && Boolean(recorder.error);

  const handleRecordingModeChange = useCallback(
    (nextMode: RecordingMediaMode) => {
      if (isModeSwitchDisabled) return;
      if (nextMode === 'audio') {
        setIsFloatingPip(false);
      }
      recorder.setRecordingMode(nextMode);
    },
    [isModeSwitchDisabled, recorder],
  );

  useEffect(() => {
    if (isAudioOnly) return;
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
  }, [isAudioOnly, recorder.previewStream, activeFloatingPip]);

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
            {t(recorder.status === 'error' ? 'recorder.cameraUnavailable' : 'recorder.connectingCameraGuitar')}
          </span>
        </div>
      )}

      <div className={styles.previewOverlayTop}>
        {isRecording ? (
          <span className={styles.recBadge} role="timer" aria-live="off">
            <span className={styles.recDot} aria-hidden="true" />
            <RecorderElapsedText
              getElapsedSec={recorder.getElapsedSec}
              subscribeElapsed={recorder.subscribeElapsed}
              prefix={t('recorder.recPrefix')}
            />
          </span>
        ) : (
          <span className={styles.liveBadge}>{t('recorder.livePreview')}</span>
        )}

        <div className={styles.overlayBtnGroup}>
          <button
            type="button"
            className={styles.overlayIconBtn}
            disabled={!recorder.previewStream}
            aria-pressed={recorder.mirrorPreview}
            aria-label={t('recorder.mirrorPreviewAria')}
            title={t('recorder.mirrorPreviewTitle')}
            onClick={() => recorder.setMirrorPreview(!recorder.mirrorPreview)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              flip
            </span>
          </button>

          <button
            type="button"
            className={styles.overlayIconBtn}
            disabled={!recorder.previewStream && !compactFloating}
            aria-pressed={compactFloating}
            aria-label={t(compactFloating ? 'recorder.dockBackAria' : 'recorder.floatPipTitle')}
            title={t(compactFloating ? 'recorder.dockBackAria' : 'recorder.floatPipTitle')}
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
              aria-label={t('recorder.nativePipAria')}
              title={t('recorder.nativePipAria')}
              onClick={() => {
                if (canUseNativePip(videoRef.current)) {
                  void handleToggleNativePip();
                } else if (!compactFloating) {
                  setIsFloatingPip(true);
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

  const primaryColumn = (
    <div className={styles.bodyPrimaryCol}>
      {isAudioOnly ? (
        <div
          className={`${styles.audioOnlyStrip} ${isRecording ? styles.audioOnlyStripRecording : ''}`}
          role={isRecording ? 'timer' : undefined}
          aria-live={isRecording ? 'off' : undefined}
        >
          <span className={styles.audioOnlyLead}>
            {isRecording ? (
              <>
                <span className={styles.audioOnlyRecDot} aria-hidden="true" />
                <RecorderElapsedText
                  getElapsedSec={recorder.getElapsedSec}
                  subscribeElapsed={recorder.subscribeElapsed}
                  prefix={t('recorder.recPrefix')}
                  suffix={t('recorder.recWavSuffix')}
                />
              </>
            ) : (
              <>
                <span className="material-symbols-outlined" aria-hidden="true">
                  mic
                </span>
                <span>{t('recorder.audioOnlyDesc')}</span>
              </>
            )}
          </span>
          {hasBackingTrack && <span className={styles.audioOnlyTag}>{t('recorder.songSynced')}</span>}
        </div>
      ) : activeFloatingPip ? (
        <div className={styles.pipCollapsedStrip}>
          <span className={styles.toggleHintInline}>
            {t('recorder.floatingPipNote')}
          </span>
          <Button
            variant="secondary"
            size="sm"
            icon="pip_exit"
            onClick={() => setIsFloatingPip(false)}
          >
            {t('recorder.dockHere')}
          </Button>
        </div>
      ) : (
        <div className={styles.previewColumn}>{renderVideoBox(false)}</div>
      )}

      <div
        className={styles.metersCard}
        role="group"
        aria-label={t(hasBackingTrack ? 'recorder.metersTrackAria' : 'recorder.metersGuitarAria')}
      >
        <RecorderDualMeters
          getMeterSnapshot={recorder.getMeterSnapshot}
          subscribeMeters={recorder.subscribeMeters}
          showTrackMeter={hasBackingTrack}
        />

        {hasBackingTrack ? (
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
                  ? t('recorder.inputWaitTooltip')
                  : suggestion?.summary ??
                    t('recorder.playAlongBalanceHint')
              }
            >
              {!recorder.isAudioInputArmed
                ? t(recorder.isArmingAudio ? 'recorder.connectingGuitarInput' : 'recorder.armsOnPauseOrRec')
                : suggestion
                  ? suggestion.status === 'balanced'
                    ? t('recorder.balancedDb', {
                        diff: `${suggestion.currentDiffDb >= 0 ? '+' : ''}${suggestion.currentDiffDb.toFixed(1)}`,
                      })
                    : suggestion.status === 'guitar-loud'
                      ? t('recorder.guitarLouderDb', { diff: suggestion.currentDiffDb.toFixed(1) })
                      : t('recorder.guitarQuieterDb', { diff: suggestion.currentDiffDb.toFixed(1) })
                  : t('recorder.playAlongCheckBalance')}
            </span>
            {!recorder.isAudioInputArmed && isReady && !recorder.isArmingAudio && (
              <button
                type="button"
                className={styles.balanceApplyBtn}
                onClick={() => void recorder.armAudioInput()}
              >
                {t('recorder.armNow')}
              </button>
            )}
            {recorder.isAudioInputArmed && suggestion && suggestion.status !== 'balanced' && (
              <button
                type="button"
                className={styles.balanceApplyBtn}
                onClick={recorder.applyBalanceSuggestion}
              >
                {t('recorder.applySplit', {
                  gtr: Math.round(suggestion.recommendedGuitarGain * 100),
                  backing: Math.round(suggestion.recommendedBackingGain * 100),
                })}
              </button>
            )}
          </div>
        ) : (
          <div
            className={`${styles.balanceBanner} ${recorder.isAudioInputArmed ? styles.balanceBannerOk : ''}`}
            role="status"
            aria-live="polite"
          >
            <span className={styles.balanceSummary}>
              {!recorder.isAudioInputArmed
                ? t(
                    recorder.isArmingAudio
                      ? 'recorder.connectingGuitarInput'
                      : recorder.isLiveRigInput
                        ? 'recorder.liveRigAutoArm'
                        : 'recorder.armsOnRec',
                  )
                : t(recorder.isLiveRigInput ? 'recorder.capturingLiveRig' : 'recorder.directInputArmed')}
            </span>
            {!recorder.isAudioInputArmed && isReady && !recorder.isArmingAudio && (
              <button
                type="button"
                className={styles.balanceApplyBtn}
                onClick={() => void recorder.armAudioInput()}
              >
                {t('recorder.armNow')}
              </button>
            )}
          </div>
        )}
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
          t(isAudioOnly ? 'recorder.savingAudio' : 'recorder.savingVideo')
        ) : isRecording ? (
          <RecorderElapsedText
            getElapsedSec={recorder.getElapsedSec}
            subscribeElapsed={recorder.subscribeElapsed}
            prefix={t('recorder.stopAndSavePrefix')}
            suffix=")"
          />
        ) : (
          t('recorder.startRecording')
        )}
      </Button>
    </div>
  );

  const secondaryColumn = (
    <div className={styles.bodySecondaryCol}>
      {hasBackingTrack ? (
        <div className={styles.syncBox}>
          <div className={styles.syncHeaderRow}>
            <span className={styles.fieldLabel}>{t('recorder.recordedMixBalance')}</span>
            <Button
              variant={isAutoBalancing ? 'danger' : 'secondary'}
              size="sm"
              icon={isAutoBalancing ? 'close' : 'graphic_eq'}
              disabled={isBusy || isCalibrating || (!isReady && !isAutoBalancing)}
              title={t('recorder.autoBalanceTitle')}
              onClick={() => {
                if (isAutoBalancing) {
                  recorder.cancelAutoBalance();
                } else {
                  void recorder.runAutoBalance();
                }
              }}
            >
              {isAutoBalancing
                ? t('recorder.cancelTimed', { sec: recorder.autoBalance.secondsLeft })
                : t('recorder.autoBalance5s')}
            </Button>
          </div>

          <div className={styles.slidersGrid}>
            <div className={styles.fieldGroup}>
              <div className={styles.fieldLabelRow}>
                <label htmlFor={guitarGainId} className={styles.fieldLabel}>
                  {t('recorder.recordedGuitar')}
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
                aria-valuetext={t('songs.percentText', { pct: Math.round(recorder.guitarGain * 100) })}
                className={styles.slider}
                onChange={(e) => recorder.setGuitarGain(Number(e.target.value))}
              />
            </div>

            <div className={styles.fieldGroup}>
              <div className={styles.fieldLabelRow}>
                <label htmlFor={backingGainId} className={styles.fieldLabel}>
                  {t('recorder.recordedTrack')}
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
                aria-valuetext={t('songs.percentText', { pct: Math.round(recorder.backingGain * 100) })}
                className={styles.slider}
                onChange={(e) => recorder.setBackingGain(Number(e.target.value))}
              />
            </div>
          </div>

          <span className={styles.syncHint}>
            {t('recorder.autoBalanceHint')}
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
      ) : (
        <div className={styles.syncBox}>
          <div className={styles.fieldGroup}>
            <div className={styles.fieldLabelRow}>
              <label htmlFor={guitarGainId} className={styles.fieldLabel}>
                {t('recorder.recordedGuitarLevel')}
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
              aria-valuetext={t('songs.percentText', { pct: Math.round(recorder.guitarGain * 100) })}
              className={styles.slider}
              onChange={(e) => recorder.setGuitarGain(Number(e.target.value))}
            />
          </div>
        </div>
      )}

      <div className={styles.controlsColumn}>
        {!isAudioOnly && (
          <div className={styles.fieldGroup}>
            <label htmlFor={cameraSelectId} className={styles.fieldLabel}>
              {t('recorder.camera')}
            </label>
            <select
              id={cameraSelectId}
              className={styles.select}
              value={recorder.selectedCameraId}
              disabled={isBusy || isCalibrating || isAutoBalancing || recorder.cameras.length === 0}
              onChange={(e) => recorder.setSelectedCameraId(e.target.value)}
            >
              {recorder.cameras.length === 0 ? (
                <option value="">{t('recorder.detectingCameras')}</option>
              ) : (
                recorder.cameras.map((cam) => (
                  <option key={cam.deviceId} value={cam.deviceId}>
                    {cam.label}
                  </option>
                ))
              )}
            </select>
          </div>
        )}

        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <label htmlFor={audioSelectId} className={styles.fieldLabel}>
              {t('recorder.guitarAudioInput')}
            </label>
            <span className={styles.fieldValue}>
              {recorder.isLiveRigInput
                ? t('recorder.wetStereo2ch')
                : t('recorder.rawChannels', { count: recorder.detectedChannels })}
            </span>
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
              <option value="">{t('recorder.detectingInputs')}</option>
            ) : (
              recorder.audioInputs.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label}
                </option>
              ))
            )}
          </select>
        </div>

        {!recorder.isLiveRigInput && (
          <div className={styles.fieldGroup}>
            <label htmlFor={channelSelectId} className={styles.fieldLabel}>
              {t('recorder.inputChannels')}
            </label>
            <select
              id={channelSelectId}
              className={styles.select}
              value={recorder.channelMode}
              disabled={isBusy || isCalibrating || isAutoBalancing}
              onChange={(e) =>
                recorder.setChannelMode(e.target.value as RecordingChannelMode)
              }
            >
              {RECORDING_CHANNEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
          </div>
        )}

        {hasBackingTrack && (
          <div className={styles.syncBox}>
            <div className={styles.syncHeaderRow}>
              <label htmlFor={syncOffsetId} className={styles.fieldLabel}>
                {t('recorder.guitarAudioSync')}
                <strong>{t('recorder.msValue', { ms: recorder.syncCompensationMs })}</strong>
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
                {t(isCalibrating ? 'common.cancel' : 'recorder.autoCalibrate4')}
              </Button>
            </div>
            <input
              id={syncOffsetId}
              type="range"
              min={MIN_SYNC_COMPENSATION_MS}
              max={MAX_SYNC_COMPENSATION_MS}
              step={5}
              value={recorder.syncCompensationMs}
              aria-valuetext={t('recorder.msAria', { ms: recorder.syncCompensationMs })}
              disabled={isCalibrating}
              className={styles.slider}
              onChange={(e) => recorder.setSyncCompensationMs(Number(e.target.value))}
            />
            <span className={styles.syncHint}>
              {t('songs.monitorVideo')}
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
        )}

        {(hasBackingTrack || !recorder.isLiveRigInput) && (
          <div className={styles.togglesList}>
            {hasBackingTrack && (
              <label className={styles.toggleRow}>
                <input
                  type="checkbox"
                  className={styles.toggleCheckbox}
                  checked={recorder.syncWithPlayback}
                  onChange={(e) => recorder.setSyncWithPlayback(e.target.checked)}
                />
                <span>{t('recorder.syncWithPlayback')}</span>
              </label>
            )}

            {!recorder.isLiveRigInput && (
              <label
                className={styles.toggleRow}
                title={t('songs.monitorHeadphones')}
              >
                <input
                  type="checkbox"
                  className={styles.toggleCheckbox}
                  checked={recorder.monitorGuitar}
                  onChange={(e) => recorder.setMonitorGuitar(e.target.checked)}
                />
                <span>{t('recorder.monitorGuitarHeadphones')}</span>
                <span className={styles.toggleHintInline}>{t('recorder.offForAm4')}</span>
              </label>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <Card
        className={`${styles.panel} ${isWide ? styles.panelWide : ''} ${isRecording ? styles.panelRecording : ''}`}
      >
        <div className={styles.panelHeader}>
          <div className={styles.headerTitleGroup}>
            <span className={`material-symbols-outlined ${styles.titleIcon}`} aria-hidden="true">
              {isAudioOnly ? 'mic' : 'videocam'}
            </span>
            <div className={styles.titleTextBlock}>
              <h2 className={styles.heading}>
                {t(isAudioOnly ? 'recorder.recordAudioTitle' : 'recorder.recordVideoTitle')}
              </h2>
              <Badge
                tone={
                  isRecording || recorder.status === 'error' || hasAudioInputError
                    ? 'danger'
                    : isSaving
                      ? 'info'
                      : 'neutral'
                }
              >
                {isRecording ? (
                  <RecorderElapsedText
                    getElapsedSec={recorder.getElapsedSec}
                    subscribeElapsed={recorder.subscribeElapsed}
                    prefix={t('recorder.recPrefix')}
                  />
                ) : isSaving ? (
                  t('recordings.saving')
                ) : recorder.status === 'initializing' ? (
                  t('drill.connectingEllipsis')
                ) : recorder.status === 'error' || hasAudioInputError ? (
                  t(isAudioOnly ? 'recorder.needsInput' : 'recorder.cameraError')
                ) : (
                  t('recorder.ready')
                )}
              </Badge>
            </div>
          </div>

          <div className={styles.headerRight}>
            {!isAudioOnly && (
              <button
                type="button"
                className={`${styles.iconActionBtn} ${activeFloatingPip ? styles.iconActionBtnActive : ''}`}
                disabled={!recorder.previewStream && !activeFloatingPip}
                aria-pressed={activeFloatingPip}
                aria-label={t(activeFloatingPip ? 'recorder.dockPipAria' : 'recorder.floatPipAria')}
                title={t(activeFloatingPip ? 'recorder.dockPipAria' : 'recorder.floatPipTitle')}
                onClick={() => setIsFloatingPip((prev) => !prev)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {activeFloatingPip ? 'pip_exit' : 'picture_in_picture_alt'}
                </span>
              </button>
            )}
            <button
              type="button"
              className={styles.iconActionBtn}
              disabled={isBusy}
              aria-label={t('recorder.refreshDevicesAria')}
              title={t('recorder.refreshDevicesAria')}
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
              aria-label={t('recorder.closePanelAria')}
              title={t(isBusy ? 'recorder.stopBeforeCloseTitle' : 'recorder.closePanelAria')}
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

        <div className={styles.modeSwitchRow}>
          <SegmentedControl
            options={RECORDING_MODE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: t(opt.labelKey),
            }))}
            value={recorder.recordingMode}
            onChange={handleRecordingModeChange}
            ariaLabel={t('recorder.modeAria')}
            disabled={isModeSwitchDisabled}
          />
        </div>

        {targetDir && (
          <span
            className={styles.destinationHint}
            title={t('recorder.autoSavesTitle', { dir: targetDir })}
          >
            {t(isAudioOnly ? 'recorder.autoSavesWav' : 'recorder.autoSavesVideo', { dir: targetDir })}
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

        <div className={`${styles.bodyStack} ${isWide ? styles.bodyStackWide : ''}`}>
          {primaryColumn}
          {secondaryColumn}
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
                    ? t('recorder.savedTo', { path: recorder.lastSaved.path })
                    : t('recorder.downloadedViaBrowser')}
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
                {t('recorder.showInFinder')}
              </Button>
            )}
          </div>
        )}
      </Card>

      {activeFloatingPip && (
        <aside
          className={`${styles.pipFloating} ${isRecording ? styles.pipFloatingRecording : ''}`}
          aria-label={t('recorder.pipPreviewAria')}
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
              {t(isRecording ? 'common.stop' : 'recorder.recShort')}
            </Button>
          </div>
        </aside>
      )}
    </>
  );
});

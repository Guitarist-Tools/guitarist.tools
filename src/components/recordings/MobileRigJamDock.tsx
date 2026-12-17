import type { Dispatch, SetStateAction } from 'react';
import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { getSharedNativeLiveRig, peakToMeter } from '../../audio/nativeLiveRig';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { EMPTY_LIVE_STATUS } from '../../recordings/mobileRecordingApi';
import { formatLiveRecTimer } from '../../recordings/mobileRecordingMath';
import type { CaptureMode, RecordingTake, RigRecordingLiveStatus } from '../../recordings/mobileRecordingTypes';
import type {
  MobileRecorderLiveStatusListener,
  UseMobileRecorderReturn,
} from '../../recordings/useMobileRecorder';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import { MobileTakesSheet } from './MobileTakesSheet';
import setupStyles from './MobileRecordSetupSheet.module.css';
import styles from './MobileRigJamDock.module.css';

const NOOP_SUBSCRIBE = () => () => {};

interface MobileRigJamDockProps {
  readonly recorder: UseMobileRecorderReturn;
  readonly rigName: string;
  readonly captureMode: CaptureMode;
  readonly onChangeCaptureMode: (mode: CaptureMode) => void;
  readonly setupOpen: boolean;
  readonly onCloseSetup: () => void;
  readonly onStartRecording: () => void;
  readonly jamTakesCount: number;
  readonly onOpenRecordings: () => void;
  readonly reviewTake: RecordingTake | null;
  readonly onReviewTakeChange: Dispatch<SetStateAction<RecordingTake | null>>;
  readonly apiBaseUrl: string | null;
}

const RIG_CAPTURE_OPTIONS: readonly {
  readonly id: CaptureMode;
  readonly labelKey: TranslationKey;
  readonly hintKey: TranslationKey;
}[] = [
  { id: 'rig_only', labelKey: 'recordings.modeRigOnly', hintKey: 'recordings.modeRigOnlyHint' },
  { id: 'rig_di', labelKey: 'recordings.modeRigDi', hintKey: 'recordings.modeRigDiHint' },
];

/**
 * Isolated 8 Hz native live-rig status & input meter card mounted ONLY while
 * the setup sheet is open (`setupOpen === true`), preventing idle re-renders.
 */
export const RigSetupLiveStatusCard = memo(function RigSetupLiveStatusCard({
  rigName,
  jamTakesCount,
  onCloseSetup,
  onOpenRecordings,
}: {
  readonly rigName: string;
  readonly jamTakesCount: number;
  readonly onCloseSetup: () => void;
  readonly onOpenRecordings: () => void;
}) {
  const { t } = useI18n();
  const liveRig = getSharedNativeLiveRig();
  const rigSnap = useSyncExternalStore(liveRig.subscribe, liveRig.getSnapshot);
  const [livePeak, setLivePeak] = useState(
    () => liveRig.getLiveInputPeak?.() ?? rigSnap.rig?.inputPeak ?? 0,
  );
  useEffect(() => {
    const syncPeak = () => setLivePeak(liveRig.getLiveInputPeak?.() ?? rigSnap.rig?.inputPeak ?? 0);
    syncPeak();
    return liveRig.subscribeMeter?.(setLivePeak);
  }, [liveRig, rigSnap.rig?.inputPeak]);
  const isRigLive = rigSnap.status === 'live';
  const peakPct = Math.round(
    Math.min(1, Math.max(0, peakToMeter(livePeak))) * 100,
  );

  return (
    <div className={setupStyles.rigCard}>
      <div className={setupStyles.rigCardTop}>
        <div className={setupStyles.rigMeta}>
          <span className={setupStyles.fieldLabel}>{t('recordings.inputAndRig')}</span>
          <span className={setupStyles.rigName}>
            <span
              className={`${setupStyles.liveDot} ${isRigLive ? setupStyles.liveDotOn : ''}`}
              aria-hidden="true"
            />
            {rigName}
          </span>
        </div>
        <button
          type="button"
          className={styles.recordingsLinkBtn}
          onClick={() => {
            onCloseSetup();
            onOpenRecordings();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            graphic_eq
          </span>
          <span>{t('recordings.takesCount', { count: jamTakesCount })}</span>
        </button>
      </div>
      <div
        className={setupStyles.meterRow}
        role="meter"
        aria-valuenow={peakPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={`${peakPct}%`}
        aria-label={t('recordings.liveInputAria')}
      >
        <span className={setupStyles.meterTag}>{t('recordings.inputMeterTag')}</span>
        <div className={setupStyles.meterTrack}>
          <div
            className={`${setupStyles.meterFill} ${peakPct >= 92 ? setupStyles.meterHot : ''}`}
            style={{ width: `${Math.max(4, peakPct)}%` }}
          />
        </div>
        <span className={`${setupStyles.meterVal} mono-tabular`}>{peakPct}%</span>
      </div>
    </div>
  );
});

/**
 * Isolated 15 Hz live recording timer & waveform strip subscribed directly to
 * `recorder.subscribeLiveStatus` so `RigBuilderPage` and `MobileRigJamDock` do not re-render.
 */
const LiveRigJamTelemetry = memo(function LiveRigJamTelemetry({
  getLiveStatus,
  subscribeLiveStatus,
  captureMode,
  markersCount,
}: {
  readonly getLiveStatus?: () => RigRecordingLiveStatus;
  readonly subscribeLiveStatus?: (listener: MobileRecorderLiveStatusListener) => () => void;
  readonly captureMode: CaptureMode;
  readonly markersCount: number;
}) {
  const { t } = useI18n();
  const subscribe = subscribeLiveStatus ?? NOOP_SUBSCRIBE;
  const getSnapshot = useCallback(
    () => (getLiveStatus ? getLiveStatus() : EMPTY_LIVE_STATUS),
    [getLiveStatus],
  );
  const liveStatus = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const peaks = Array.isArray(liveStatus?.recentPeaks) ? liveStatus.recentPeaks : [];
  const elapsedSec = liveStatus?.elapsedSec ?? 0;

  return (
    <>
      <div className={styles.liveTopRow}>
        <div className={styles.liveBadge}>
          <span className={styles.pulseDot} aria-hidden="true" />
          <span className="mono-tabular">
            {t('recordings.recPrefix', { time: formatLiveRecTimer(elapsedSec) })}
          </span>
        </div>
        <span className={styles.liveMeta}>
          {captureMode === 'rig_di'
            ? t('recordings.liveMetaDi')
            : t('recordings.liveMetaWet')}
        </span>
        {markersCount > 0 && (
          <span className={`${styles.markerChip} mono-tabular`}>⚑ {markersCount}</span>
        )}
      </div>

      <div className={styles.waveStrip} aria-hidden="true">
        {Array.from({ length: 32 }, (_, idx) => {
          const peak = peaks[peaks.length - 32 + idx] ?? 0.12;
          const pct = Math.max(12, Math.min(100, Math.round(peak * 100)));
          return (
            <span
              key={idx}
              className={styles.waveBar}
              style={{ height: `${pct}%` }}
            />
          );
        })}
      </div>
    </>
  );
});

/**
 * Mobile-only Rig Jam recording setup sheet and live recording strip.
 * Setup sheet aligns with Song Studio (capture source + live input check + recordings link);
 * live dock appears while actively recording so the pedalboard stays editable above.
 */
export function MobileRigJamDock({
  recorder,
  rigName,
  captureMode,
  onChangeCaptureMode,
  setupOpen,
  onCloseSetup,
  onStartRecording,
  jamTakesCount,
  onOpenRecordings,
  reviewTake,
  onReviewTakeChange,
  apiBaseUrl,
}: MobileRigJamDockProps) {
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const hasCaptureChecked = RIG_CAPTURE_OPTIONS.some((opt) => opt.id === captureMode);
  const markersCount = recorder.markers?.length ?? 0;

  return (
    <>
      {(recorder.isRecording || recorder.isStopping) && (
        <section
          className={`${styles.dock} ${styles.dockLive}`}
          aria-label={t('recordings.liveRigJamAria')}
        >
          <div className={styles.liveWrap}>
            <LiveRigJamTelemetry
              getLiveStatus={recorder.getLiveStatus}
              subscribeLiveStatus={recorder.subscribeLiveStatus}
              captureMode={captureMode}
              markersCount={markersCount}
            />

            <div className={styles.liveControls}>
              <button
                type="button"
                className={styles.markBtn}
                disabled={recorder.isStopping}
                onClick={() => recorder.addRiffMarker()}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  flag
                </span>
                <span>{t('recordings.markRiff')}</span>
              </button>

              <button
                type="button"
                className={styles.stopBtn}
                disabled={recorder.isStopping}
                onClick={() => void recorder.stopRecording()}
              >
                <span className={styles.stopSquare} aria-hidden="true" />
                <span>
                  {recorder.isStopping ? t('recordings.saving') : t('recordings.stopAndSave')}
                </span>
              </button>

              <button
                type="button"
                className={styles.restartBtn}
                disabled={recorder.isStopping}
                aria-label={t('recordings.restartJamAria')}
                onClick={() => void recorder.retryRecording()}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  replay
                </span>
              </button>
            </div>
          </div>
        </section>
      )}

      <MobileActionSheet
        open={setupOpen}
        onClose={onCloseSetup}
        title={t('recordings.recordNamedTitle', { name: rigName })}
      >
        <div className={setupStyles.sheetStack}>
          <div className={setupStyles.fieldGroup}>
            <span className={setupStyles.fieldLabel}>{t('recordings.captureSource')}</span>
            <div
              className={styles.rigModeGrid}
              role="radiogroup"
              aria-label={t('recordings.captureSourceAria')}
              onKeyDown={radioNav.onKeyDown}
            >
              {RIG_CAPTURE_OPTIONS.map((opt, idx) => {
                const active = captureMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    tabIndex={radioNav.getTabIndex(active, idx, hasCaptureChecked)}
                    aria-checked={active}
                    className={`${setupStyles.modeCard} ${active ? setupStyles.modeCardActive : ''}`}
                    onClick={() => onChangeCaptureMode(opt.id)}
                  >
                    <span className={setupStyles.modeTitle}>{t(opt.labelKey)}</span>
                    <span className={setupStyles.modeHint}>{t(opt.hintKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {setupOpen && (
            <RigSetupLiveStatusCard
              rigName={rigName}
              jamTakesCount={jamTakesCount}
              onCloseSetup={onCloseSetup}
              onOpenRecordings={onOpenRecordings}
            />
          )}

          <button
            type="button"
            className={setupStyles.startRecBtn}
            onClick={() => {
              onCloseSetup();
              onStartRecording();
            }}
          >
            <span className={setupStyles.recDot} aria-hidden="true" />
            <span>{t('recordings.startRecording')}</span>
          </button>
        </div>
      </MobileActionSheet>

      <MobileTakesSheet
        open={Boolean(reviewTake)}
        take={reviewTake}
        apiBaseUrl={apiBaseUrl}
        onClose={() => onReviewTakeChange(null)}
        onTakeUpdated={(updated) =>
          onReviewTakeChange((current) => (current?.id === updated.id ? updated : current))
        }
        onTakeDeleted={() => onReviewTakeChange(null)}
      />
    </>
  );
}

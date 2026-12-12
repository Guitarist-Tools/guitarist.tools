import { formatLiveRecTimer } from '../../recordings/mobileRecordingMath';
import type { CaptureMode, RecordingTake } from '../../recordings/mobileRecordingTypes';
import type { UseMobileRecorderReturn } from '../../recordings/useMobileRecorder';
import { MobileTakesSheet } from './MobileTakesSheet';
import styles from './MobileRigJamDock.module.css';

interface MobileRigJamDockProps {
  readonly recorder: UseMobileRecorderReturn;
  readonly captureMode: CaptureMode;
  readonly reviewTake: RecordingTake | null;
  readonly onReviewTakeChange: (take: RecordingTake | null) => void;
  readonly apiBaseUrl: string | null;
}

/**
 * Mobile-only live Rig Jam recording strip.
 * Hidden when idle so the Rig Builder stays clean; appears only while actively recording
 * so the pedalboard & NAM amp chain stay 100% live-editable above.
 */
export function MobileRigJamDock({
  recorder,
  captureMode,
  reviewTake,
  onReviewTakeChange,
  apiBaseUrl,
}: MobileRigJamDockProps) {
  const peaks = recorder.liveStatus.recentPeaks;

  return (
    <>
      {(recorder.isRecording || recorder.isStopping) && (
        <section
          className={`${styles.dock} ${styles.dockLive}`}
          aria-label="Live Rig Jam Recording"
        >
          <div className={styles.liveWrap}>
            <div className={styles.liveTopRow}>
              <div className={styles.liveBadge}>
                <span className={styles.pulseDot} aria-hidden="true" />
                <span className="mono-tabular">
                  REC {formatLiveRecTimer(recorder.liveStatus.elapsedSec)}
                </span>
              </div>
              <span className={styles.liveMeta}>
                {captureMode === 'rig_di' ? '24-bit Wet + DI' : '24-bit Wet'} · Chain Live
              </span>
              {recorder.markers.length > 0 && (
                <span className={`${styles.markerChip} mono-tabular`}>
                  ⚑ {recorder.markers.length}
                </span>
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
                <span>Mark Riff</span>
              </button>

              <button
                type="button"
                className={styles.stopBtn}
                disabled={recorder.isStopping}
                onClick={() => void recorder.stopRecording()}
              >
                <span className={styles.stopSquare} aria-hidden="true" />
                <span>{recorder.isStopping ? 'Saving…' : 'Stop & Save'}</span>
              </button>

              <button
                type="button"
                className={styles.restartBtn}
                disabled={recorder.isStopping}
                aria-label="Restart jam take"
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

      <MobileTakesSheet
        open={Boolean(reviewTake)}
        take={reviewTake}
        apiBaseUrl={apiBaseUrl}
        onClose={() => onReviewTakeChange(null)}
        onTakeUpdated={(updated) => onReviewTakeChange(updated)}
        onTakeDeleted={() => onReviewTakeChange(null)}
      />
    </>
  );
}

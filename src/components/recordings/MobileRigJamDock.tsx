import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PedalboardConfig } from '../../domain/pedalboard';
import { getSharedNativeLiveRig } from '../../audio/nativeLiveRig';
import { isTauriRuntime } from '../../audio/nativeRhythmBridge';
import {
  listMobileRecordings,
  subscribeMobileRecordingsChanged,
} from '../../recordings/mobileRecordingApi';
import { formatLiveRecTimer } from '../../recordings/mobileRecordingMath';
import type { CaptureMode, RecordingTake } from '../../recordings/mobileRecordingTypes';
import { useMobileRecorder } from '../../recordings/useMobileRecorder';
import { showAppToast } from '../ui/AppToast';
import { MobileTakesSheet } from './MobileTakesSheet';
import styles from './MobileRigJamDock.module.css';

interface MobileRigJamDockProps {
  readonly rigName: string;
  readonly board: PedalboardConfig;
  readonly apiBaseUrl: string | null;
}

/**
 * Mobile-only Rig Builder Jam Recorder Dock.
 * Keeps the entire pedalboard & NAM amp chain 100% live-editable above while recording Wet or Wet + Dry DI.
 */
export function MobileRigJamDock({ rigName, board, apiBaseUrl }: MobileRigJamDockProps) {
  const navigate = useNavigate();
  const [captureMode, setCaptureMode] = useState<CaptureMode>('rig_di');
  const [jamTakesCount, setJamTakesCount] = useState(0);
  const [reviewTake, setReviewTake] = useState<RecordingTake | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void listMobileRecordings()
        .then((list) => {
          if (active) {
            setJamTakesCount(list.filter((item) => item.source === 'rig_jam').length);
          }
        })
        .catch(() => {});
    };
    refresh();
    const unsub = subscribeMobileRecordingsChanged(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const ensureRigArmed = async () => {
    if (!isTauriRuntime()) return;
    const engine = getSharedNativeLiveRig();
    const snap = engine.getSnapshot();
    if (snap.status !== 'live') {
      await engine.start(board);
    }
    const after = engine.getSnapshot();
    if (after.awaitingHeadphones) {
      throw new Error(
        'Connect headphones and confirm monitoring in Live Input before recording wet rig audio.',
      );
    }
  };

  const recorder = useMobileRecorder({
    ensureRigArmed,
    onRecordingStopped: (take) => {
      setReviewTake(take);
      showAppToast({ tone: 'success', message: `Saved "${take.title}"` });
    },
    onError: (message) => {
      showAppToast({ tone: 'danger', message });
    },
  });

  const handleStartJam = () => {
    void recorder.startRecording(
      {
        source: 'rig_jam',
        captureMode,
        rigName,
        bpm: 120,
      },
      0,
    );
  };

  const toggleDiMode = () => {
    setCaptureMode((prev) => (prev === 'rig_di' ? 'rig_only' : 'rig_di'));
  };

  const peaks = recorder.liveStatus.recentPeaks;

  return (
    <>
      <section
        className={`${styles.dock} ${recorder.isRecording ? styles.dockLive : ''}`}
        aria-label="Mobile Rig Jam Recorder"
      >
        {!recorder.isRecording ? (
          <div className={styles.idleRow}>
            <button
              type="button"
              className={styles.recordBtn}
              disabled={recorder.phase !== 'idle'}
              onClick={handleStartJam}
            >
              <span className={styles.recDot} aria-hidden="true" />
              <span>{recorder.phase === 'starting' ? 'Arming…' : 'Record Jam'}</span>
            </button>

            <button
              type="button"
              className={`${styles.modePill} ${captureMode === 'rig_di' ? styles.modePillActive : ''}`}
              aria-pressed={captureMode === 'rig_di'}
              onClick={toggleDiMode}
            >
              {captureMode === 'rig_di' ? 'Wet + DI' : 'Wet Only'}
            </button>

            <button
              type="button"
              className={styles.takesLinkBtn}
              onClick={() => navigate('/track-extraction?view=recordings&filter=rig_jam')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                graphic_eq
              </span>
              <span className="mono-tabular">Takes ({jamTakesCount})</span>
            </button>
          </div>
        ) : (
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
        )}
      </section>

      <MobileTakesSheet
        open={Boolean(reviewTake)}
        take={reviewTake}
        apiBaseUrl={apiBaseUrl}
        onClose={() => setReviewTake(null)}
        onTakeUpdated={(updated) => setReviewTake(updated)}
        onTakeDeleted={() => setReviewTake(null)}
      />
    </>
  );
}

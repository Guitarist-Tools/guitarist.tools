import { useCallback, useEffect } from 'react';
import { getSharedNativeLiveRig } from '../../audio/nativeLiveRig';
import { isTauriRuntime } from '../../audio/nativeRhythmBridge';
import type { PedalboardConfig } from '../../domain/pedalboard';
import { useI18n } from '../../i18n/useI18n';
import type { RecordingMediaMode } from '../../tracks/recordingUtils';
import {
  usePlayAlongRecorder,
  type RecorderElapsedListener,
  type RecorderStatus,
} from '../../tracks/usePlayAlongRecorder';
import { VideoRecorderPanel } from '../tracks/VideoRecorderPanel';

export interface DesktopRecorderHeaderState {
  readonly status: RecorderStatus;
  readonly recordingMode: RecordingMediaMode;
  readonly getElapsedSec: () => number;
  readonly subscribeElapsed: (listener: RecorderElapsedListener) => () => void;
  readonly resetPreview: () => void;
}

export interface RigDesktopRecorderHostProps {
  readonly activeRigDisplayName: string;
  readonly board: PedalboardConfig;
  readonly onClose: () => void;
  readonly onRecorderStateChange?: (state: DesktopRecorderHeaderState | null) => void;
  readonly onRecordingActiveChange?: (isActive: boolean) => void;
}

/**
 * Lazy-loaded Desktop video/audio recorder host for Rig Builder so
 * `usePlayAlongRecorder` and `VideoRecorderPanel` stay out of the initial
 * `RigBuilderPage` chunk until the user opens the recorder.
 */
export function RigDesktopRecorderHost({
  activeRigDisplayName,
  board,
  onClose,
  onRecorderStateChange,
  onRecordingActiveChange,
}: RigDesktopRecorderHostProps) {
  const { t } = useI18n();

  const ensureDesktopLiveRigRunning = useCallback(async (): Promise<boolean> => {
    if (!isTauriRuntime()) return false;
    const engine = getSharedNativeLiveRig();
    const before = engine.getSnapshot();
    if (before.status === 'live') return true;
    try {
      await engine.start(board);
    } catch {
      return false;
    }
    return engine.getSnapshot().status === 'live';
  }, [board]);

  const recorder = usePlayAlongRecorder({
    isEnabled: true,
    songTitle: activeRigDisplayName || t('rig.guitarRigSession'),
    hasBackingTrack: false,
    activeRigName: activeRigDisplayName,
    ensureLiveRigRunning: ensureDesktopLiveRigRunning,
  });

  const { status, recordingMode, getElapsedSec, subscribeElapsed, resetPreview } = recorder;
  const isActive = status === 'recording' || status === 'saving';

  useEffect(() => {
    onRecorderStateChange?.({
      status,
      recordingMode,
      getElapsedSec,
      subscribeElapsed,
      resetPreview,
    });
  }, [getElapsedSec, onRecorderStateChange, recordingMode, resetPreview, status, subscribeElapsed]);

  useEffect(() => {
    onRecordingActiveChange?.(isActive);
  }, [isActive, onRecordingActiveChange]);

  useEffect(
    () => () => {
      onRecorderStateChange?.(null);
      onRecordingActiveChange?.(false);
    },
    [onRecorderStateChange, onRecordingActiveChange],
  );

  const handleClose = useCallback(() => {
    if (isActive) return;
    resetPreview();
    onClose();
  }, [isActive, onClose, resetPreview]);

  return (
    <section aria-label={t('rig.recorderSectionAria')}>
      <VideoRecorderPanel
        recorder={recorder}
        hasBackingTrack={false}
        layout="wide"
        onClose={handleClose}
      />
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { PedalboardConfig } from '../../domain/pedalboard';
import { getSharedNativeLiveRig } from '../../audio/nativeLiveRig';
import { isTauriRuntime } from '../../audio/nativeRhythmBridge';
import {
  listMobileRecordings,
  subscribeMobileRecordingsChanged,
} from '../../recordings/mobileRecordingApi';
import type { CaptureMode, RecordingTake } from '../../recordings/mobileRecordingTypes';
import { useMobileRecorder, type UseMobileRecorderReturn } from '../../recordings/useMobileRecorder';
import { showAppToast } from '../ui/AppToast';

export interface UseRigJamRecorderOptions {
  readonly enabled: boolean;
  readonly rigName: string;
  readonly board: PedalboardConfig;
}

export interface UseRigJamRecorderReturn {
  readonly recorder: UseMobileRecorderReturn;
  readonly captureMode: CaptureMode;
  readonly setCaptureMode: (mode: CaptureMode) => void;
  readonly toggleCaptureMode: () => void;
  readonly jamTakesCount: number;
  readonly reviewTake: RecordingTake | null;
  readonly setReviewTake: React.Dispatch<React.SetStateAction<RecordingTake | null>>;
  readonly startJam: () => void;
}

/**
 * Manages mobile-only Rig Builder jam recording state without rendering an always-visible dock.
 */
export function useRigJamRecorder({
  enabled,
  rigName,
  board,
}: UseRigJamRecorderOptions): UseRigJamRecorderReturn {
  const [captureMode, setCaptureMode] = useState<CaptureMode>('rig_di');
  const [jamTakesCount, setJamTakesCount] = useState(0);
  const [reviewTake, setReviewTake] = useState<RecordingTake | null>(null);

  useEffect(() => {
    if (!enabled) return;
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
  }, [enabled]);

  const ensureRigArmed = useCallback(async () => {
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
  }, [board]);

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

  const { startRecording } = recorder;
  const startJam = useCallback(() => {
    void startRecording(
      {
        source: 'rig_jam',
        captureMode,
        rigName,
        bpm: 120,
      },
      0,
    );
  }, [captureMode, rigName, startRecording]);

  const toggleCaptureMode = useCallback(() => {
    setCaptureMode((prev) => (prev === 'rig_di' ? 'rig_only' : 'rig_di'));
  }, []);

  return {
    recorder,
    captureMode,
    setCaptureMode,
    toggleCaptureMode,
    jamTakesCount,
    reviewTake,
    setReviewTake,
    startJam,
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSharedNativeLiveRig } from '../audio/nativeLiveRig';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { acquireWebAudioRecordSessionLease } from '../audio/webAudioSession';
import {
  AUTO_BALANCE_MANUAL_HOLD_MS,
  createInitialAutoBalanceState,
  stepAutoBalance,
} from './autoBalanceMath';

interface UseSongAutoBalanceOptions {
  readonly enabled: boolean;
  readonly isPlaying: boolean;
  readonly masterVolume: number;
  readonly getMasterRms: () => number;
  readonly onAdjustMasterVolume: (nextVolume: number) => void;
  readonly onCommitSettledMasterVolume?: (settledVolume: number) => void;
}

export interface SongAutoBalanceState {
  /** True while actively trimming/recovering song volume to match live guitar input. */
  readonly isAdjusting: boolean;
  /** Call when the user manually moves the Master volume control so Auto-Balance yields briefly. */
  readonly notifyManualMasterChange: () => void;
}

const POLL_INTERVAL_MS = 150;
const SETTLED_COMMIT_MS = 1_500;

/**
 * Continuously balances backing song master volume against live guitar input while playing.
 *
 * - In Tauri native (Desktop & iOS), reads live input peak from the shared `NativeLiveRig`
 *   (automatically engaging zero-DSP silent metering if the rig is in Bypass, including
 *   mid-song Rig -> Bypass transitions).
 * - In Web browsers, attaches a silent `getUserMedia` `AnalyserNode` tap (unconnected to speakers,
 *   4096-sample window, explicitly resumed and cleaned up on disable/unmount).
 * - Persists the settled master volume only after adjustments stabilize (or on pause/unmount)
 *   to avoid root store / localStorage thrash during playback.
 */
export function useSongAutoBalance({
  enabled,
  isPlaying,
  masterVolume,
  getMasterRms,
  onAdjustMasterVolume,
  onCommitSettledMasterVolume,
}: UseSongAutoBalanceOptions): SongAutoBalanceState {
  const [isAdjusting, setIsAdjusting] = useState(false);
  const stateRef = useRef(createInitialAutoBalanceState());
  const masterVolumeRef = useRef(masterVolume);
  const getMasterRmsRef = useRef(getMasterRms);
  const onAdjustRef = useRef(onAdjustMasterVolume);
  const onCommitRef = useRef(onCommitSettledMasterVolume);
  const webPeakReaderRef = useRef<(() => number) | null>(null);
  const pendingCommitVolRef = useRef<number | null>(null);
  const commitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    masterVolumeRef.current = masterVolume;
  }, [masterVolume]);

  useEffect(() => {
    getMasterRmsRef.current = getMasterRms;
  }, [getMasterRms]);

  useEffect(() => {
    onAdjustRef.current = onAdjustMasterVolume;
  }, [onAdjustMasterVolume]);

  useEffect(() => {
    onCommitRef.current = onCommitSettledMasterVolume;
  }, [onCommitSettledMasterVolume]);

  const flushSettledCommit = useCallback(() => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const vol = pendingCommitVolRef.current;
    if (vol !== null) {
      pendingCommitVolRef.current = null;
      onCommitRef.current?.(vol);
    }
  }, []);

  const notifyManualMasterChange = useCallback(() => {
    pendingCommitVolRef.current = null;
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    stateRef.current = {
      ...stateRef.current,
      manualHoldUntilMs: Date.now() + AUTO_BALANCE_MANUAL_HOLD_MS,
      isAdjusting: false,
    };
    setIsAdjusting(false);
  }, []);

  // Manage input metering source & 150ms balance loop only while enabled && isPlaying.
  useEffect(() => {
    if (!enabled || !isPlaying) {
      flushSettledCommit();
      stateRef.current = {
        ...createInitialAutoBalanceState(),
        manualHoldUntilMs: stateRef.current.manualHoldUntilMs,
      };
      return;
    }

    let cancelled = false;
    const nativeRig = getSharedNativeLiveRig();
    let startedNativeMeter = false;
    let unsubNativeRig: (() => void) | null = null;
    let webStream: MediaStream | null = null;
    let webCtx: AudioContext | null = null;
    let webSrc: MediaStreamAudioSourceNode | null = null;
    let webAnalyser: AnalyserNode | null = null;
    let releaseRecordSessionLease: (() => void) | null = null;

    if (isTauriRuntime()) {
      const syncNativeMeter = () => {
        if (cancelled) return;
        const snap = nativeRig.getSnapshot();
        if (snap.status === 'idle') {
          startedNativeMeter = true;
          void nativeRig.startMeterOnly();
        } else if (snap.status === 'live' || snap.status === 'connecting') {
          startedNativeMeter = false;
        }
      };
      syncNativeMeter();
      unsubNativeRig = nativeRig.subscribe(syncNativeMeter);
    } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      releaseRecordSessionLease = acquireWebAudioRecordSessionLease();
      void navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((track) => track.stop());
            releaseRecordSessionLease?.();
            releaseRecordSessionLease = null;
            return;
          }
          const Ctor = window.AudioContext;
          if (!Ctor) {
            stream.getTracks().forEach((track) => track.stop());
            releaseRecordSessionLease?.();
            releaseRecordSessionLease = null;
            return;
          }
          let createdCtx: AudioContext | null = null;
          try {
            const ctx = new Ctor();
            createdCtx = ctx;
            if (ctx.state === 'suspended') {
              void ctx.resume().catch(() => {});
            }
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 4096;
            src.connect(analyser);
            webStream = stream;
            webCtx = ctx;
            webSrc = src;
            webAnalyser = analyser;
            const buf = new Float32Array(analyser.fftSize);
            webPeakReaderRef.current = () => {
              analyser.getFloatTimeDomainData(buf);
              let peak = 0;
              for (let i = 0; i < buf.length; i += 1) {
                const a = Math.abs(buf[i]!);
                if (a > peak) peak = a;
              }
              return peak;
            };
          } catch {
            if (createdCtx && createdCtx !== webCtx) {
              void createdCtx.close().catch(() => {});
            }
            stream.getTracks().forEach((track) => track.stop());
            releaseRecordSessionLease?.();
            releaseRecordSessionLease = null;
          }
        })
        .catch(() => {
          // Microphone permission denied or unavailable; degrade silently without errors.
          releaseRecordSessionLease?.();
          releaseRecordSessionLease = null;
        });
    }

    let lastTickMs = Date.now();
    const timerId = window.setInterval(() => {
      if (cancelled) return;
      const nowMs = Date.now();
      const dtSec = Math.max(0.05, Math.min(0.5, (nowMs - lastTickMs) / 1000));
      lastTickMs = nowMs;

      const guitarPeak = isTauriRuntime()
        ? nativeRig.getLiveInputPeak()
        : (webPeakReaderRef.current?.() ?? 0);
      const songRms = getMasterRmsRef.current();

      const res = stepAutoBalance(stateRef.current, {
        guitarPeak,
        songRms,
        currentMasterVolume: masterVolumeRef.current,
        dtSec,
        nowMs,
        isPlaying: true,
      });
      stateRef.current = res.nextState;
      setIsAdjusting((prev) =>
        prev === res.nextState.isAdjusting ? prev : res.nextState.isAdjusting,
      );
      if (res.adjusted) {
        masterVolumeRef.current = res.nextMasterVolume;
        onAdjustRef.current(res.nextMasterVolume);
        pendingCommitVolRef.current = res.nextMasterVolume;
        if (commitTimerRef.current !== null) {
          window.clearTimeout(commitTimerRef.current);
        }
        commitTimerRef.current = window.setTimeout(flushSettledCommit, SETTLED_COMMIT_MS);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timerId);
      unsubNativeRig?.();
      flushSettledCommit();
      webPeakReaderRef.current = null;
      if (startedNativeMeter) {
        void nativeRig.stopMeterOnly();
      }
      try {
        webSrc?.disconnect();
      } catch {
        // Ignore teardown errors.
      }
      try {
        webAnalyser?.disconnect();
      } catch {
        // Ignore teardown errors.
      }
      if (webStream) {
        webStream.getTracks().forEach((track) => track.stop());
      }
      releaseRecordSessionLease?.();
      releaseRecordSessionLease = null;
      if (webCtx) {
        void webCtx.close().catch(() => {});
      }
      setIsAdjusting(false);
    };
  }, [enabled, isPlaying, flushSettledCommit]);

  return {
    isAdjusting: enabled && isPlaying && isAdjusting,
    notifyManualMasterChange,
  };
}

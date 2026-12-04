import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerMetronomeClick } from '../audio/clickSynth';
import {
  formatRecordingError,
  getDesktopMoviesDir,
  openRecordingSink,
  revealSavedVideo,
  type RecordingSink,
  type SavedVideoRecording,
} from './desktopRecordingBridge';
import { PlayAlongAudioGraph } from './recordingAudioGraph';
import {
  RecordingLoudnessObserver,
  rmsToDbfs,
  type LoudnessBalanceRecommendation,
} from './recordingLoudnessMath';
import {
  clampSyncCompensationMs,
  computeCalibratedLatencyMs,
  estimateDefaultSyncCompensationMs,
  loadSavedSyncCompensationMs,
  saveSyncCompensationMs,
} from './recordingSyncCalibration';
import {
  buildRecordingFilename,
  doesOpenedTrackMatchTarget,
  isAudioContextInterrupted,
  pickPreferredAudioInput,
  pickPreferredCamera,
  pickSupportedVideoMimeType,
  type RecordingChannelMode,
  type SimpleMediaDevice,
} from './recordingUtils';
import type { TrackAudioOutputBus } from './useMultiTrackAudio';

export type RecorderStatus = 'idle' | 'initializing' | 'ready' | 'recording' | 'saving' | 'error';

export interface SyncCalibrationState {
  readonly phase: 'idle' | 'count-in' | 'listening' | 'done' | 'failed';
  readonly beat: number;
  readonly detectedHits: number;
  readonly message: string | null;
}

const IDLE_CALIBRATION: SyncCalibrationState = {
  phase: 'idle',
  beat: 0,
  detectedHits: 0,
  message: null,
};

export interface AutoBalanceState {
  readonly phase: 'idle' | 'listening' | 'done' | 'failed';
  readonly secondsLeft: number;
  readonly message: string | null;
}

const IDLE_AUTO_BALANCE: AutoBalanceState = {
  phase: 'idle',
  secondsLeft: 0,
  message: null,
};

export interface PlayAlongRecorderOptions {
  readonly isEnabled: boolean;
  readonly songTitle: string;
  readonly ensureAudioOutputBus: () => TrackAudioOutputBus;
  readonly isTrackPlaying: boolean;
  readonly onStartTrackPlayback: () => void;
  readonly onStopTrackPlayback: () => void;
  readonly initialGuitarGain?: number;
  readonly initialBackingGain?: number;
  readonly onGainsChange?: (gains: { readonly guitarGain: number; readonly backingGain: number }) => void;
}

export interface RecorderMeterSnapshot {
  readonly guitarLevel: number;
  readonly backingLevel: number;
  readonly guitarDbfs: number;
  readonly backingDbfs: number;
}

export type RecorderMeterListener = (snapshot: RecorderMeterSnapshot) => void;
export type RecorderElapsedListener = (elapsedSec: number) => void;

const IDLE_METER_SNAPSHOT: RecorderMeterSnapshot = {
  guitarLevel: 0,
  backingLevel: 0,
  guitarDbfs: -60,
  backingDbfs: -60,
};

function isSameBalanceSuggestion(
  a: LoudnessBalanceRecommendation | null,
  b: LoudnessBalanceRecommendation | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.status === b.status &&
    Math.round(a.currentDiffDb * 2) === Math.round(b.currentDiffDb * 2) &&
    a.recommendedGuitarGain === b.recommendedGuitarGain &&
    a.recommendedBackingGain === b.recommendedBackingGain
  );
}

export interface PlayAlongRecorderController {
  readonly status: RecorderStatus;
  readonly error: string | null;
  readonly previewStream: MediaStream | null;
  readonly cameras: readonly SimpleMediaDevice[];
  readonly audioInputs: readonly SimpleMediaDevice[];
  readonly selectedCameraId: string;
  readonly selectedAudioId: string;
  readonly channelMode: RecordingChannelMode;
  readonly detectedChannels: number;
  readonly guitarGain: number;
  readonly backingGain: number;
  readonly monitorGuitar: boolean;
  readonly syncWithPlayback: boolean;
  readonly mirrorPreview: boolean;
  readonly syncCompensationMs: number;
  readonly calibration: SyncCalibrationState;
  readonly autoBalance: AutoBalanceState;
  readonly balanceSuggestion: LoudnessBalanceRecommendation | null;
  readonly getMeterSnapshot: () => RecorderMeterSnapshot;
  readonly subscribeMeters: (listener: RecorderMeterListener) => () => void;
  readonly getElapsedSec: () => number;
  readonly subscribeElapsed: (listener: RecorderElapsedListener) => () => void;
  readonly moviesDir: string | null;
  readonly lastSaved: SavedVideoRecording | null;
  readonly setSelectedCameraId: (deviceId: string) => void;
  readonly setSelectedAudioId: (deviceId: string) => void;
  readonly setChannelMode: (mode: RecordingChannelMode) => void;
  readonly setGuitarGain: (gain: number) => void;
  readonly setBackingGain: (gain: number) => void;
  readonly setMonitorGuitar: (enabled: boolean) => void;
  readonly setSyncWithPlayback: (enabled: boolean) => void;
  readonly setMirrorPreview: (enabled: boolean) => void;
  readonly setSyncCompensationMs: (ms: number) => void;
  readonly runSyncCalibration: () => Promise<void>;
  readonly cancelSyncCalibration: () => void;
  readonly runAutoBalance: () => Promise<void>;
  readonly cancelAutoBalance: () => void;
  readonly applyBalanceSuggestion: () => void;
  readonly startRecording: () => Promise<void>;
  readonly stopRecording: () => Promise<void>;
  readonly revealLastSaved: () => Promise<void>;
  readonly refreshDevices: () => Promise<void>;
  readonly resetPreview: () => void;
}

const CHUNK_TIMESLICE_MS = 2000;
const METER_INTERVAL_MS = 66;

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Track already stopped.
    }
  }
}

function buildAudioConstraints(deviceId: string): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
    channelCount: { ideal: 4 },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
}

function buildVideoConstraints(deviceId: string): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 },
  };
}

function toSimpleDevices(
  devices: readonly MediaDeviceInfo[],
  kind: 'videoinput' | 'audioinput',
): SimpleMediaDevice[] {
  let index = 1;
  return devices
    .filter((d) => d.kind === kind && d.deviceId !== '')
    .map((d) => {
      const fallback = kind === 'videoinput' ? `Camera ${index}` : `Audio Input ${index}`;
      index += 1;
      return { deviceId: d.deviceId, label: d.label.trim() || fallback };
    });
}

function formatMediaError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return 'Camera or microphone permission was denied. Enable access in System Settings → Privacy & Security.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'No camera or audio input device was found.';
    }
    if (err.name === 'NotReadableError') {
      return 'Camera or audio interface is currently in use by another app.';
    }
  }
  return err instanceof Error ? err.message : 'Unable to initialize camera and audio capture.';
}

export function usePlayAlongRecorder(
  options: PlayAlongRecorderOptions,
): PlayAlongRecorderController {
  const {
    isEnabled,
    songTitle,
    ensureAudioOutputBus,
    isTrackPlaying,
    onStartTrackPlayback,
    onStopTrackPlayback,
    initialGuitarGain = 0.7,
    initialBackingGain = 1.0,
    onGainsChange,
  } = options;

  const [recordingPhase, setRecordingPhase] = useState<'idle' | 'recording' | 'saving'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<readonly SimpleMediaDevice[]>([]);
  const [audioInputs, setAudioInputs] = useState<readonly SimpleMediaDevice[]>([]);
  const [selectedCameraId, setSelectedCameraIdState] = useState('');
  const [selectedAudioId, setSelectedAudioIdState] = useState('');
  const [channelMode, setChannelMode] = useState<RecordingChannelMode>('ch1-2');
  const [detectedChannels, setDetectedChannels] = useState(2);
  const [guitarGain, setGuitarGainState] = useState(initialGuitarGain);
  const [backingGain, setBackingGainState] = useState(initialBackingGain);
  const [monitorGuitar, setMonitorGuitar] = useState(false);
  const [syncWithPlayback, setSyncWithPlayback] = useState(true);
  const [mirrorPreview, setMirrorPreview] = useState(true);
  const [syncCompensationMs, setSyncCompensationMsState] = useState(140);
  const [calibration, setCalibration] = useState<SyncCalibrationState>(IDLE_CALIBRATION);
  const [autoBalance, setAutoBalance] = useState<AutoBalanceState>(IDLE_AUTO_BALANCE);
  const [balanceSuggestion, setBalanceSuggestion] = useState<LoudnessBalanceRecommendation | null>(
    null,
  );
  const [moviesDir, setMoviesDir] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<SavedVideoRecording | null>(null);

  const meterSnapshotRef = useRef<RecorderMeterSnapshot>(IDLE_METER_SNAPSHOT);
  const meterListenersRef = useRef<Set<RecorderMeterListener>>(new Set());
  const elapsedSecRef = useRef<number>(0);
  const elapsedListenersRef = useRef<Set<RecorderElapsedListener>>(new Set());

  const emitMeters = useCallback((next: RecorderMeterSnapshot) => {
    const prev = meterSnapshotRef.current;
    if (
      prev.guitarLevel === next.guitarLevel &&
      prev.backingLevel === next.backingLevel &&
      prev.guitarDbfs === next.guitarDbfs &&
      prev.backingDbfs === next.backingDbfs
    ) {
      return;
    }
    meterSnapshotRef.current = next;
    for (const listener of meterListenersRef.current) {
      listener(next);
    }
  }, []);

  const emitElapsed = useCallback((nextSec: number) => {
    if (elapsedSecRef.current === nextSec) return;
    elapsedSecRef.current = nextSec;
    for (const listener of elapsedListenersRef.current) {
      listener(nextSec);
    }
  }, []);

  const getMeterSnapshot = useCallback(() => meterSnapshotRef.current, []);
  const subscribeMeters = useCallback((listener: RecorderMeterListener) => {
    meterListenersRef.current.add(listener);
    return () => {
      meterListenersRef.current.delete(listener);
    };
  }, []);

  const getElapsedSec = useCallback(() => elapsedSecRef.current, []);
  const subscribeElapsed = useCallback((listener: RecorderElapsedListener) => {
    elapsedListenersRef.current.add(listener);
    return () => {
      elapsedListenersRef.current.delete(listener);
    };
  }, []);

  const activeAudioLabelRef = useRef('');
  const syncCompensationMsRef = useRef(140);
  const guitarGainRef = useRef(initialGuitarGain);
  const backingGainRef = useRef(initialBackingGain);
  const onGainsChangeRef = useRef(onGainsChange);
  const calibrationCleanupRef = useRef<(() => void) | null>(null);
  const autoBalanceCleanupRef = useRef<(() => void) | null>(null);
  const passiveObserverRef = useRef(new RecordingLoudnessObserver(80, 14));
  const videoStreamRef = useRef<MediaStream | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const graphRef = useRef<PlayAlongAudioGraph | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const sinkRef = useRef<RecordingSink | null>(null);
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  const writeErrorRef = useRef<Error | null>(null);
  const stopResolverRef = useRef<(() => void) | null>(null);
  const hasAutoPickedDevicesRef = useRef(false);
  const openedCameraIdRef = useRef<string | null>(null);
  const openedAudioIdRef = useRef<string | null>(null);
  const openedCameraLabelRef = useRef('');
  const openedAudioLabelRef = useRef('');
  const requestedCameraIdRef = useRef<string | null>(null);
  const requestedAudioIdRef = useRef<string | null>(null);
  const camerasRef = useRef<readonly SimpleMediaDevice[]>([]);
  const audioInputsRef = useRef<readonly SimpleMediaDevice[]>([]);

  const mediaUnavailableError =
    isEnabled && typeof navigator !== 'undefined' && !navigator.mediaDevices?.getUserMedia
      ? 'Camera and audio recording is not supported in this runtime.'
      : null;

  const effectiveCameraError = isEnabled ? (cameraError ?? mediaUnavailableError) : null;
  const effectiveError = isEnabled ? (recordingError ?? effectiveCameraError) : null;
  const effectivePreviewStream = isEnabled ? previewStream : null;
  const status: RecorderStatus = !isEnabled
    ? 'idle'
    : recordingPhase === 'recording'
      ? 'recording'
      : recordingPhase === 'saving'
        ? 'saving'
        : effectiveCameraError
          ? 'error'
          : effectivePreviewStream
            ? 'ready'
            : 'initializing';

  const statusRef = useRef<RecorderStatus>(status);
  const isTrackPlayingRef = useRef(isTrackPlaying);

  const setSelectedCameraId = useCallback((deviceId: string) => {
    setCameraError(null);
    setRecordingError(null);
    setPreviewStream(null);
    openedCameraIdRef.current = null;
    openedCameraLabelRef.current = '';
    requestedCameraIdRef.current = null;
    setSelectedCameraIdState(deviceId);
  }, []);

  const setSelectedAudioId = useCallback((deviceId: string) => {
    setCameraError(null);
    setRecordingError(null);
    openedAudioIdRef.current = null;
    openedAudioLabelRef.current = '';
    requestedAudioIdRef.current = null;
    setSelectedAudioIdState(deviceId);
  }, []);

  const setGuitarGain = useCallback((gain: number) => {
    const clamped = Math.max(0, Math.min(1.5, Math.round(gain * 100) / 100));
    guitarGainRef.current = clamped;
    setGuitarGainState(clamped);
    graphRef.current?.setGuitarGain(clamped);
    onGainsChangeRef.current?.({ guitarGain: clamped, backingGain: backingGainRef.current });
  }, []);

  const setBackingGain = useCallback((gain: number) => {
    const clamped = Math.max(0, Math.min(1.5, Math.round(gain * 100) / 100));
    backingGainRef.current = clamped;
    setBackingGainState(clamped);
    graphRef.current?.setBackingGain(clamped);
    onGainsChangeRef.current?.({ guitarGain: guitarGainRef.current, backingGain: clamped });
  }, []);

  const setSyncCompensationMs = useCallback((ms: number) => {
    const clamped = clampSyncCompensationMs(ms);
    syncCompensationMsRef.current = clamped;
    setSyncCompensationMsState(clamped);
    graphRef.current?.setSyncCompensationMs(clamped);
    saveSyncCompensationMs(activeAudioLabelRef.current, clamped);
  }, []);

  const cancelSyncCalibration = useCallback(() => {
    calibrationCleanupRef.current?.();
    calibrationCleanupRef.current = null;
    setCalibration(IDLE_CALIBRATION);
  }, []);

  const cancelAutoBalance = useCallback(() => {
    autoBalanceCleanupRef.current?.();
    autoBalanceCleanupRef.current = null;
    setAutoBalance(IDLE_AUTO_BALANCE);
  }, []);

  const resetPreview = useCallback(() => {
    calibrationCleanupRef.current?.();
    calibrationCleanupRef.current = null;
    autoBalanceCleanupRef.current?.();
    autoBalanceCleanupRef.current = null;
    passiveObserverRef.current.reset();
    setCalibration(IDLE_CALIBRATION);
    setAutoBalance(IDLE_AUTO_BALANCE);
    setBalanceSuggestion(null);
    setCameraError(null);
    setRecordingError(null);
    setPreviewStream(null);
    setRecordingPhase('idle');
    emitMeters(IDLE_METER_SNAPSHOT);
    emitElapsed(0);
  }, [emitElapsed, emitMeters]);

  useEffect(() => {
    onGainsChangeRef.current = onGainsChange;
  }, [onGainsChange]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    isTrackPlayingRef.current = isTrackPlaying;
  }, [isTrackPlaying]);

  // Keep live audio graph parameters synced without rebuilding streams
  useEffect(() => {
    graphRef.current?.setChannelMode(channelMode);
  }, [channelMode]);

  useEffect(() => {
    graphRef.current?.setGuitarGain(guitarGain);
  }, [guitarGain]);

  useEffect(() => {
    graphRef.current?.setBackingGain(backingGain);
  }, [backingGain]);

  useEffect(() => {
    graphRef.current?.setMonitorGuitar(monitorGuitar);
  }, [monitorGuitar]);

  useEffect(() => {
    graphRef.current?.setSyncCompensationMs(syncCompensationMs);
  }, [syncCompensationMs]);

  // Fetch Desktop Movies directory path once when studio opens
  useEffect(() => {
    if (!isEnabled) return;
    let cancelled = false;
    void getDesktopMoviesDir()
      .then((dir) => {
        if (!cancelled) setMoviesDir(dir);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isEnabled]);

  const refreshDevices = useCallback(async (openedVideoId?: string, openedAudioId?: string) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const all = await navigator.mediaDevices.enumerateDevices();
    const nextCameras = toSimpleDevices(all, 'videoinput');
    const nextAudio = toSimpleDevices(all, 'audioinput');
    camerasRef.current = nextCameras;
    audioInputsRef.current = nextAudio;
    setCameras(nextCameras);
    setAudioInputs(nextAudio);

    if (!hasAutoPickedDevicesRef.current) {
      hasAutoPickedDevicesRef.current = true;
      const preferredCam =
        (openedVideoId && nextCameras.some((d) => d.deviceId === openedVideoId) ? openedVideoId : null) ??
        pickPreferredCamera(nextCameras);
      const preferredAudio =
        (openedAudioId && nextAudio.some((d) => d.deviceId === openedAudioId) ? openedAudioId : null) ??
        pickPreferredAudioInput(nextAudio);
      if (preferredCam) {
        if (
          openedCameraIdRef.current !== null &&
          (openedVideoId === preferredCam || requestedCameraIdRef.current === preferredCam)
        ) {
          openedCameraIdRef.current = preferredCam;
          requestedCameraIdRef.current = preferredCam;
        }
        setSelectedCameraIdState((prev) => prev || preferredCam);
      }
      if (preferredAudio) {
        if (
          openedAudioIdRef.current !== null &&
          (openedAudioId === preferredAudio || requestedAudioIdRef.current === preferredAudio)
        ) {
          openedAudioIdRef.current = preferredAudio;
          requestedAudioIdRef.current = preferredAudio;
        }
        setSelectedAudioIdState((prev) => prev || preferredAudio);
      }
    }
  }, []);

  // Acquire/update video + guitar audio streams independently without double-opening hardware
  // or interrupting live song playback when the side panel opens or when only one device changes.
  useEffect(() => {
    if (!isEnabled) {
      calibrationCleanupRef.current?.();
      calibrationCleanupRef.current = null;
      autoBalanceCleanupRef.current?.();
      autoBalanceCleanupRef.current = null;
      const activeRecorder = mediaRecorderRef.current;
      if (activeRecorder) {
        activeRecorder.ondataavailable = null;
        activeRecorder.onerror = null;
        activeRecorder.onstop = null;
        if (activeRecorder.state !== 'inactive') {
          try {
            activeRecorder.stop();
          } catch {
            // Ignore stop race on unmount/close.
          }
        }
      }
      mediaRecorderRef.current = null;
      const openSink = sinkRef.current;
      sinkRef.current = null;
      if (openSink) void openSink.cancel();

      graphRef.current?.dispose();
      graphRef.current = null;
      stopStreamTracks(videoStreamRef.current);
      stopStreamTracks(audioStreamRef.current);
      videoStreamRef.current = null;
      audioStreamRef.current = null;
      openedCameraIdRef.current = null;
      openedAudioIdRef.current = null;
      openedCameraLabelRef.current = '';
      openedAudioLabelRef.current = '';
      requestedCameraIdRef.current = null;
      requestedAudioIdRef.current = null;
      hasAutoPickedDevicesRef.current = false;
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      return;
    }

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    const resumePlaybackIfInterrupted = () => {
      try {
        const { ctx } = ensureAudioOutputBus();
        if (isTrackPlayingRef.current && isAudioContextInterrupted(ctx.state)) {
          void ctx.resume().catch(() => {});
        }
      } catch {
        // Ignore if AudioContext is unavailable.
      }
    };

    const yieldFrame = () =>
      new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

    const openStreams = async () => {
      // Pre-enumerate devices before getUserMedia so we open the preferred camera/audio interface
      // directly on the first pass instead of opening defaults and immediately reopening.
      let targetCameraId = selectedCameraId;
      let targetAudioId = selectedAudioId;
      let knownCameras = camerasRef.current;
      let knownAudio = audioInputsRef.current;

      if (!hasAutoPickedDevicesRef.current && navigator.mediaDevices.enumerateDevices) {
        try {
          const preDevices = await navigator.mediaDevices.enumerateDevices();
          if (cancelled) return;
          const preCams = toSimpleDevices(preDevices, 'videoinput');
          const preAudio = toSimpleDevices(preDevices, 'audioinput');
          if (preCams.length > 0 && preCams.some((d) => d.label && !/^Camera \d+$/.test(d.label))) {
            knownCameras = preCams;
            camerasRef.current = preCams;
            setCameras(preCams);
            if (!targetCameraId) targetCameraId = pickPreferredCamera(preCams) ?? '';
          }
          if (preAudio.length > 0 && preAudio.some((d) => d.label && !/^Audio Input \d+$/.test(d.label))) {
            knownAudio = preAudio;
            audioInputsRef.current = preAudio;
            setAudioInputs(preAudio);
            if (!targetAudioId) targetAudioId = pickPreferredAudioInput(preAudio) ?? '';
          }
        } catch {
          // Permissions not yet granted; fall back to default constraints.
        }
      }

      const videoAlreadyMatches = doesOpenedTrackMatchTarget({
        hasStream: videoStreamRef.current !== null,
        openedId: openedCameraIdRef.current,
        requestedId: requestedCameraIdRef.current,
        openedLabel: openedCameraLabelRef.current,
        targetId: targetCameraId,
        devices: knownCameras,
      });
      const audioAlreadyMatches = doesOpenedTrackMatchTarget({
        hasStream: audioStreamRef.current !== null && graphRef.current !== null,
        openedId: openedAudioIdRef.current,
        requestedId: requestedAudioIdRef.current,
        openedLabel: openedAudioLabelRef.current,
        targetId: targetAudioId,
        devices: knownAudio,
      });
      const needVideo = !videoAlreadyMatches;
      const needAudio = !audioAlreadyMatches;

      if (!needVideo && !needAudio) {
        return;
      }

      if (needVideo) requestedCameraIdRef.current = targetCameraId || '__default__';
      if (needAudio) requestedAudioIdRef.current = targetAudioId || '__default__';

      // Acquire video first, yield a frame, then acquire guitar audio so AVFoundation camera
      // initialization and CoreAudio input activation never contend simultaneously with live
      // song stem playback on macOS WKWebView.
      const nextVideo = needVideo
        ? await navigator.mediaDevices.getUserMedia({
            video: buildVideoConstraints(targetCameraId),
            audio: false,
          })
        : null;

      if (cancelled) {
        stopStreamTracks(nextVideo);
        return;
      }

      if (nextVideo) {
        stopStreamTracks(videoStreamRef.current);
        videoStreamRef.current = nextVideo;
        const videoTrack = nextVideo.getVideoTracks()[0];
        const actualCamId = videoTrack?.getSettings?.().deviceId;
        openedCameraIdRef.current = actualCamId || targetCameraId || '__default__';
        openedCameraLabelRef.current = videoTrack?.label ?? '';
        setPreviewStream(nextVideo);
        resumePlaybackIfInterrupted();
      }

      if (needVideo && needAudio) {
        await yieldFrame();
        if (cancelled) return;
      }

      const nextAudio = needAudio
        ? await navigator.mediaDevices.getUserMedia({
            video: false,
            audio: buildAudioConstraints(targetAudioId),
          })
        : null;

      if (cancelled) {
        stopStreamTracks(nextAudio);
        return;
      }

      if (nextAudio) {
        graphRef.current?.dispose();
        stopStreamTracks(audioStreamRef.current);
        audioStreamRef.current = nextAudio;

        const { ctx, mixOutputBus } = ensureAudioOutputBus();
        if (isAudioContextInterrupted(ctx.state)) {
          void ctx.resume().catch(() => {});
        }

        const audioTrack = nextAudio.getAudioTracks()[0];
        const actualAudioId = audioTrack?.getSettings?.().deviceId;
        openedAudioIdRef.current = actualAudioId || targetAudioId || '__default__';
        const audioLabel = audioTrack?.label ?? '';
        openedAudioLabelRef.current = audioLabel;
        activeAudioLabelRef.current = audioLabel;
        const trackSettings = audioTrack?.getSettings?.() as
          | (MediaTrackSettings & { latency?: number })
          | undefined;
        const savedSyncMs = loadSavedSyncCompensationMs(audioLabel);
        const resolvedSyncMs =
          savedSyncMs ??
          estimateDefaultSyncCompensationMs(
            ctx.baseLatency,
            ctx.outputLatency,
            trackSettings?.latency,
          );
        syncCompensationMsRef.current = resolvedSyncMs;
        setSyncCompensationMsState(resolvedSyncMs);

        const graph = new PlayAlongAudioGraph({
          ctx,
          mixOutputBus,
          guitarStream: nextAudio,
          channelMode,
          guitarGain: guitarGainRef.current,
          backingGain: backingGainRef.current,
          monitorGuitar,
          syncCompensationMs: resolvedSyncMs,
        });
        graphRef.current = graph;
        setDetectedChannels(graph.detectedChannels);
        resumePlaybackIfInterrupted();
      }

      setCameraError(null);

      await refreshDevices(
        openedCameraIdRef.current ?? undefined,
        openedAudioIdRef.current ?? undefined,
      );
      resumePlaybackIfInterrupted();
    };

    // Defer hardware stream initialization by two animation frames so the split-pane UI paints
    // smoothly first without competing with AVFoundation/CoreAudio stream bring-up.
    raf1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        void openStreams().catch((err: unknown) => {
          if (cancelled) return;
          stopStreamTracks(videoStreamRef.current);
          videoStreamRef.current = null;
          openedCameraIdRef.current = null;
          setPreviewStream(null);
          setCameraError(formatMediaError(err));
        });
      });
    });

    const handleDeviceChange = () => {
      void refreshDevices(
        openedCameraIdRef.current ?? undefined,
        openedAudioIdRef.current ?? undefined,
      ).catch(() => {});
    };
    navigator.mediaDevices.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      navigator.mediaDevices.removeEventListener?.('devicechange', handleDeviceChange);
    };
    // Intentionally exclude live audio gain/channel/monitor knobs so tweaking them never restarts hardware streams.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEnabled, selectedCameraId, selectedAudioId, ensureAudioOutputBus, refreshDevices]);

  // Always release hardware camera, mic, audio graph, and unfinished file handles on unmount
  useEffect(() => {
    return () => {
      calibrationCleanupRef.current?.();
      calibrationCleanupRef.current = null;
      autoBalanceCleanupRef.current?.();
      autoBalanceCleanupRef.current = null;
      const activeRecorder = mediaRecorderRef.current;
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        try {
          activeRecorder.stop();
        } catch {
          // Already stopped.
        }
      }
      mediaRecorderRef.current = null;
      const openSink = sinkRef.current;
      sinkRef.current = null;
      if (openSink) void openSink.cancel();
      graphRef.current?.dispose();
      graphRef.current = null;
      stopStreamTracks(videoStreamRef.current);
      stopStreamTracks(audioStreamRef.current);
      videoStreamRef.current = null;
      audioStreamRef.current = null;
    };
  }, []);

  // Dual-channel live level metering + passive loudness observation (ref-driven: 0 React re-renders)
  useEffect(() => {
    if (!isEnabled || (status !== 'ready' && status !== 'recording')) {
      emitMeters(IDLE_METER_SNAPSHOT);
      return;
    }
    let tickCount = 0;
    const id = window.setInterval(() => {
      const snap = graphRef.current?.readLoudnessSnapshot();
      if (!snap) return;

      emitMeters({
        guitarLevel: Math.round(snap.guitarPeak * 100) / 100,
        backingLevel: Math.round(snap.backingPeak * 100) / 100,
        guitarDbfs: Math.round(rmsToDbfs(snap.guitarRms)),
        backingDbfs: Math.round(rmsToDbfs(snap.backingRms)),
      });

      passiveObserverRef.current.push(snap.rawGuitarRms, snap.rawBackingRms);
      tickCount += 1;
      if (tickCount % 12 === 0) {
        const nextRec = passiveObserverRef.current.evaluate(
          guitarGainRef.current,
          backingGainRef.current,
        );
        if (nextRec) {
          setBalanceSuggestion((prev) => (isSameBalanceSuggestion(prev, nextRec) ? prev : nextRec));
        }
      }
    }, METER_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [isEnabled, status, emitMeters]);

  // Live recording timer (ref-driven: 0 React re-renders on StemMixer or VideoRecorderPanel)
  useEffect(() => {
    if (status !== 'recording') {
      emitElapsed(0);
      return;
    }
    const startedAt = Date.now();
    emitElapsed(0);
    const id = window.setInterval(() => {
      emitElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [status, emitElapsed]);

  const runSyncCalibration = useCallback(async () => {
    if (statusRef.current !== 'ready') return;
    const graph = graphRef.current;
    if (!graph) return;

    calibrationCleanupRef.current?.();
    calibrationCleanupRef.current = null;

    if (isTrackPlayingRef.current) {
      onStopTrackPlayback();
    }

    const { ctx } = ensureAudioOutputBus();
    if (isAudioContextInterrupted(ctx.state)) {
      await ctx.resume().catch(() => {});
    }

    const clickGain = ctx.createGain();
    clickGain.gain.value = 0.9;
    clickGain.connect(ctx.destination);

    const beatIntervalSec = 0.6; // 100 BPM — comfortable, unambiguous beat grid
    const startAt = ctx.currentTime + 0.15;
    const measureBeats = [0, 1, 2, 3].map((i) => startAt + (4 + i) * beatIntervalSec);

    for (let i = 0; i < 8; i += 1) {
      const isAccent = i % 4 === 0;
      triggerMetronomeClick(
        ctx,
        clickGain,
        startAt + i * beatIntervalSec,
        isAccent ? 1.0 : 0.78,
        'woodblock',
        isAccent,
        true,
      );
    }

    const deltasMs: number[] = [];
    const hitRecorded = [false, false, false, false];
    let noiseSamples = 0;
    let noiseSum = 0;
    let armed = true;
    let finished = false;

    setCalibration({
      phase: 'count-in',
      beat: 1,
      detectedHits: 0,
      message: 'Listen to the 4 count-in clicks, then pick 4 muted notes right on the beat…',
    });

    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.clearInterval(pollId);
      try {
        clickGain.disconnect();
      } catch {
        // Already disconnected.
      }
    };

    const pollId = window.setInterval(() => {
      if (finished) return;
      if (ctx.state === 'closed') {
        cleanup();
        calibrationCleanupRef.current = null;
        setCalibration(IDLE_CALIBRATION);
        return;
      }
      const now = ctx.currentTime;
      const level = graph.readGuitarPeakLevel();

      // Measure quiet guitar channel noise floor during count-in beats
      if (now < measureBeats[0]! - 0.12) {
        noiseSamples += 1;
        noiseSum += level;
        const countBeat = Math.max(1, Math.min(4, Math.floor((now - startAt) / beatIntervalSec) + 1));
        setCalibration((prev) =>
          prev.phase === 'count-in' && prev.beat === countBeat
            ? prev
            : {
                phase: 'count-in',
                beat: countBeat,
                detectedHits: 0,
                message: `Count-in ${countBeat}/4 — get ready to pick on the beat…`,
              },
        );
        return;
      }

      const noiseFloor = noiseSamples > 0 ? noiseSum / noiseSamples : 0.01;
      const triggerThreshold = Math.max(0.055, noiseFloor * 3.2);
      const rearmThreshold = triggerThreshold * 0.55;

      // Determine active beat slot (accepts hits from -30ms early up to +440ms late)
      let currentBeatIdx = -1;
      for (let i = 0; i < measureBeats.length; i += 1) {
        const beatTime = measureBeats[i]!;
        if (now >= beatTime - 0.03 && now <= beatTime + 0.44) {
          currentBeatIdx = i;
          break;
        }
      }

      if (level < rearmThreshold) {
        armed = true;
      }

      if (currentBeatIdx >= 0 && !hitRecorded[currentBeatIdx] && armed && level >= triggerThreshold) {
        hitRecorded[currentBeatIdx] = true;
        armed = false;
        const deltaMs = (now - measureBeats[currentBeatIdx]!) * 1000;
        deltasMs.push(deltaMs);
      }

      const displayBeat = Math.max(
        1,
        Math.min(4, Math.floor((now - measureBeats[0]!) / beatIntervalSec) + 1),
      );
      setCalibration((prev) =>
        prev.phase === 'listening' &&
        prev.beat === displayBeat &&
        prev.detectedHits === deltasMs.length
          ? prev
          : {
              phase: 'listening',
              beat: displayBeat,
              detectedHits: deltasMs.length,
              message: `Pick on beat ${displayBeat}/4 (${deltasMs.length} detected)`,
            },
      );

      // End calibration shortly after the 4th beat window closes
      if (now >= measureBeats[3]! + 0.48) {
        cleanup();
        calibrationCleanupRef.current = null;
        const measured = deltasMs.length >= 2 ? computeCalibratedLatencyMs(deltasMs) : null;
        if (measured !== null) {
          setSyncCompensationMs(measured);
          setCalibration({
            phase: 'done',
            beat: 4,
            detectedHits: deltasMs.length,
            message: `Synced! Measured ${measured} ms round-trip latency (${deltasMs.length}/4 hits) and saved for this interface.`,
          });
        } else {
          setCalibration({
            phase: 'failed',
            beat: 4,
            detectedHits: deltasMs.length,
            message: `Only detected ${deltasMs.length}/4 hits — make sure your guitar input meter moves and pick firmly on beats 1–4.`,
          });
        }
      }
    }, 6);

    calibrationCleanupRef.current = cleanup;
  }, [ensureAudioOutputBus, onStopTrackPlayback, setSyncCompensationMs]);

  const applyBalanceSuggestion = useCallback(() => {
    const rec = passiveObserverRef.current.evaluate(guitarGainRef.current, backingGainRef.current);
    const chosen = rec ?? balanceSuggestion;
    if (!chosen) return;
    guitarGainRef.current = chosen.recommendedGuitarGain;
    backingGainRef.current = chosen.recommendedBackingGain;
    setGuitarGainState(chosen.recommendedGuitarGain);
    setBackingGainState(chosen.recommendedBackingGain);
    graphRef.current?.setGuitarGain(chosen.recommendedGuitarGain);
    graphRef.current?.setBackingGain(chosen.recommendedBackingGain);
    onGainsChangeRef.current?.({
      guitarGain: chosen.recommendedGuitarGain,
      backingGain: chosen.recommendedBackingGain,
    });
    const refreshed = passiveObserverRef.current.evaluate(
      chosen.recommendedGuitarGain,
      chosen.recommendedBackingGain,
    );
    setBalanceSuggestion(refreshed);
  }, [balanceSuggestion]);

  const runAutoBalance = useCallback(async () => {
    if (statusRef.current !== 'ready') return;
    const graph = graphRef.current;
    if (!graph) return;

    autoBalanceCleanupRef.current?.();
    autoBalanceCleanupRef.current = null;
    calibrationCleanupRef.current?.();
    calibrationCleanupRef.current = null;
    setCalibration(IDLE_CALIBRATION);

    const { ctx } = ensureAudioOutputBus();
    if (isAudioContextInterrupted(ctx.state)) {
      await ctx.resume().catch(() => {});
    }

    const startedPlaybackLocally = !isTrackPlayingRef.current;
    if (startedPlaybackLocally) {
      onStartTrackPlayback();
    }

    const sessionObserver = new RecordingLoudnessObserver(140, 10);
    const durationMs = 5000;
    const startedAt = Date.now();
    let finished = false;

    setAutoBalance({
      phase: 'listening',
      secondsLeft: 5,
      message: 'Play a normal riff along with the track for 5s (no headphone monitoring needed)…',
    });

    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.clearInterval(pollId);
      if (startedPlaybackLocally && isTrackPlayingRef.current) {
        onStopTrackPlayback();
      }
    };

    const pollId = window.setInterval(() => {
      if (finished) return;
      const snap = graph.readLoudnessSnapshot();
      sessionObserver.push(snap.rawGuitarRms, snap.rawBackingRms);

      const elapsedMs = Date.now() - startedAt;
      const remainingSec = Math.max(0, Math.ceil((durationMs - elapsedMs) / 1000));
      const counts = sessionObserver.sampleCounts;

      if (elapsedMs < durationMs) {
        setAutoBalance((prev) =>
          prev.phase === 'listening' && prev.secondsLeft === remainingSec
            ? prev
            : {
                phase: 'listening',
                secondsLeft: remainingSec,
                message: `Measuring loudness (${remainingSec}s)… Guitar ${Math.round(rmsToDbfs(snap.guitarRms))} dB · Track ${Math.round(rmsToDbfs(snap.backingRms))} dB`,
              },
        );
        return;
      }

      cleanup();
      autoBalanceCleanupRef.current = null;

      const rec = sessionObserver.evaluate(guitarGainRef.current, backingGainRef.current);
      if (rec) {
        guitarGainRef.current = rec.recommendedGuitarGain;
        backingGainRef.current = rec.recommendedBackingGain;
        setGuitarGainState(rec.recommendedGuitarGain);
        setBackingGainState(rec.recommendedBackingGain);
        graph.setGuitarGain(rec.recommendedGuitarGain);
        graph.setBackingGain(rec.recommendedBackingGain);
        onGainsChangeRef.current?.({
          guitarGain: rec.recommendedGuitarGain,
          backingGain: rec.recommendedBackingGain,
        });
        const refreshed = sessionObserver.evaluate(
          rec.recommendedGuitarGain,
          rec.recommendedBackingGain,
        );
        setBalanceSuggestion(refreshed ?? rec);
        setAutoBalance({
          phase: 'done',
          secondsLeft: 0,
          message: `Balanced! Set Recorded Guitar to ${Math.round(rec.recommendedGuitarGain * 100)}% & Recorded Track to ${Math.round(rec.recommendedBackingGain * 100)}% (was ${rec.currentDiffDb >= 0 ? '+' : ''}${rec.currentDiffDb.toFixed(1)} dB).`,
        });
      } else {
        setAutoBalance({
          phase: 'failed',
          secondsLeft: 0,
          message:
            counts.guitar < 10
              ? 'Did not hear enough guitar signal — check Input Channels and play steadily during the 5s window.'
              : 'Did not hear enough backing track signal — unmute stems or raise Song Vol and try again.',
        });
      }
    }, 50);

    autoBalanceCleanupRef.current = cleanup;
  }, [ensureAudioOutputBus, onStartTrackPlayback, onStopTrackPlayback]);

  const startRecording = useCallback(async () => {
    if (statusRef.current !== 'ready') return;
    const videoStream = videoStreamRef.current;
    const graph = graphRef.current;
    if (!videoStream || !graph) {
      setRecordingError('Camera or audio graph is not ready yet.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setRecordingError('MediaRecorder is unavailable in this environment.');
      return;
    }

    setRecordingError(null);
    setLastSaved(null);

    const { ctx } = ensureAudioOutputBus();
    if (isAudioContextInterrupted(ctx.state)) {
      await ctx.resume().catch(() => {});
    }

    const mime = pickSupportedVideoMimeType();
    const fileName = buildRecordingFilename(songTitle, mime.extension);

    let sink: RecordingSink;
    try {
      sink = await openRecordingSink(fileName, mime.mimeType);
    } catch (err: unknown) {
      setRecordingError(formatRecordingError(err, 'Could not open video file in Movies folder.'));
      return;
    }

    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...graph.recordedStream.getAudioTracks(),
    ]);

    const recorderOptions: MediaRecorderOptions = {
      videoBitsPerSecond: 4_500_000,
      audioBitsPerSecond: 192_000,
      ...(mime.mimeType ? { mimeType: mime.mimeType } : {}),
    };

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(combinedStream, recorderOptions);
    } catch (err: unknown) {
      await sink.cancel();
      setRecordingError(formatRecordingError(err, 'Failed to initialize video encoder.'));
      return;
    }

    sinkRef.current = sink;
    mediaRecorderRef.current = recorder;
    writeChainRef.current = Promise.resolve();
    writeErrorRef.current = null;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (!event.data || event.data.size === 0) return;
      const chunk = event.data;
      writeChainRef.current = writeChainRef.current.then(async () => {
        if (writeErrorRef.current) return;
        try {
          await sink.appendChunk(chunk);
        } catch (chunkErr: unknown) {
          writeErrorRef.current =
            chunkErr instanceof Error ? chunkErr : new Error('Failed writing video chunk.');
        }
      });
    };

    recorder.onstop = () => {
      stopResolverRef.current?.();
      stopResolverRef.current = null;
    };

    recorder.onerror = () => {
      writeErrorRef.current = new Error('Video encoder encountered an unexpected error.');
    };

    recorder.start(CHUNK_TIMESLICE_MS);
    emitElapsed(0);
    setRecordingPhase('recording');

    // Keep live song playback uninterrupted if starting MediaRecorder briefly interrupted AudioContext on WKWebView.
    if (isTrackPlayingRef.current && isAudioContextInterrupted(ctx.state)) {
      void ctx.resume().catch(() => {});
    } else if (syncWithPlayback && !isTrackPlayingRef.current) {
      onStartTrackPlayback();
    }
  }, [ensureAudioOutputBus, songTitle, syncWithPlayback, onStartTrackPlayback, emitElapsed]);

  const stopRecording = useCallback(async () => {
    const recorder = mediaRecorderRef.current;
    const sink = sinkRef.current;
    if (!recorder || !sink || statusRef.current !== 'recording') return;

    setRecordingPhase('saving');
    if (syncWithPlayback && isTrackPlayingRef.current) {
      onStopTrackPlayback();
    }

    try {
      await new Promise<void>((resolve) => {
        if (recorder.state === 'inactive') {
          resolve();
          return;
        }
        stopResolverRef.current = resolve;
        recorder.stop();
      });

      await writeChainRef.current;
      if (writeErrorRef.current) {
        throw writeErrorRef.current;
      }

      const saved = await sink.finish();
      setLastSaved(saved);
      setRecordingPhase('idle');
    } catch (err: unknown) {
      await sink.cancel();
      setRecordingError(formatRecordingError(err, 'Failed to save recorded video.'));
      setRecordingPhase('idle');
    } finally {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      mediaRecorderRef.current = null;
      sinkRef.current = null;
      stopResolverRef.current = null;
      writeChainRef.current = Promise.resolve();
    }
  }, [syncWithPlayback, onStopTrackPlayback]);

  const revealLastSaved = useCallback(async () => {
    if (!lastSaved?.savedToMovies) return;
    await revealSavedVideo(lastSaved.path);
  }, [lastSaved]);

  return useMemo(
    () => ({
      status,
      error: effectiveError,
      previewStream: effectivePreviewStream,
      cameras,
      audioInputs,
      selectedCameraId,
      selectedAudioId,
      channelMode,
      detectedChannels,
      guitarGain,
      backingGain,
      monitorGuitar,
      syncWithPlayback,
      mirrorPreview,
      syncCompensationMs,
      calibration,
      autoBalance,
      balanceSuggestion,
      getMeterSnapshot,
      subscribeMeters,
      getElapsedSec,
      subscribeElapsed,
      moviesDir,
      lastSaved,
      setSelectedCameraId,
      setSelectedAudioId,
      setChannelMode,
      setGuitarGain,
      setBackingGain,
      setMonitorGuitar,
      setSyncWithPlayback,
      setMirrorPreview,
      setSyncCompensationMs,
      runSyncCalibration,
      cancelSyncCalibration,
      runAutoBalance,
      cancelAutoBalance,
      applyBalanceSuggestion,
      startRecording,
      stopRecording,
      revealLastSaved,
      refreshDevices,
      resetPreview,
    }),
    [
      status,
      effectiveError,
      effectivePreviewStream,
      cameras,
      audioInputs,
      selectedCameraId,
      selectedAudioId,
      channelMode,
      detectedChannels,
      guitarGain,
      backingGain,
      monitorGuitar,
      syncWithPlayback,
      mirrorPreview,
      syncCompensationMs,
      calibration,
      autoBalance,
      balanceSuggestion,
      getMeterSnapshot,
      subscribeMeters,
      getElapsedSec,
      subscribeElapsed,
      moviesDir,
      lastSaved,
      setSelectedCameraId,
      setSelectedAudioId,
      setGuitarGain,
      setBackingGain,
      setSyncCompensationMs,
      runSyncCalibration,
      cancelSyncCalibration,
      runAutoBalance,
      cancelAutoBalance,
      applyBalanceSuggestion,
      startRecording,
      stopRecording,
      revealLastSaved,
      refreshDevices,
      resetPreview,
    ],
  );
}

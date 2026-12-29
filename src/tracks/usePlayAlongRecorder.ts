import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerMetronomeClick } from '../audio/clickSynth';
import { getSharedNativeLiveRig } from '../audio/nativeLiveRig';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import {
  acquireWebAudioRecordSessionLease,
  ensureWebAudioPlaybackSession,
} from '../audio/webAudioSession';
import {
  formatRecordingError,
  getDesktopMoviesDir,
  getDesktopMusicDir,
  openRecordingSink,
  revealSavedVideo,
  type RecordingSink,
  type SavedVideoRecording,
} from './desktopRecordingBridge';
import {
  listNativeAudioInputDevices,
  NATIVE_PCM_BATCH_SEC,
  NATIVE_WORKLET_TARGET_SEC,
  setNativePlayAlongChannelMode,
  setNativePlayAlongStreaming,
  startNativePlayAlongCapture,
  stopNativePlayAlongCapture,
} from './nativeRecordingAudioBridge';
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
  findMatchingDeviceId,
  isAudioContextInterrupted,
  LIVE_RIG_CAPTURE_DEVICE_ID,
  loadSavedRecorderDevicePrefs,
  pickPreferredAudioInput,
  pickPreferredCamera,
  pickSupportedVideoMimeType,
  resolvePostOpenDeviceSelection,
  saveRecorderDevicePrefs,
  type RecordingChannelMode,
  type RecordingMediaMode,
  type SimpleMediaDevice,
} from './recordingUtils';
import type { TrackAudioOutputBus } from './useMultiTrackAudio';
import { buildPcm24WavHeader } from './wavCaptureWorklet';
import { DiEnvelopeRecorder, type CapturedDiEnvelope } from './diEnvelopeRecorder';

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
  /** True in Songs (mixes guitar with song stems); false in Rig Builder (guitar-only capture). */
  readonly hasBackingTrack?: boolean;
  readonly ensureAudioOutputBus?: () => TrackAudioOutputBus;
  readonly isTrackPlaying?: boolean;
  readonly onStartTrackPlayback?: () => void;
  readonly onStopTrackPlayback?: () => void;
  readonly activeRigName?: string | null;
  readonly ensureLiveRigRunning?: () => Promise<boolean>;
  readonly initialGuitarGain?: number;
  readonly initialBackingGain?: number;
  readonly onGainsChange?: (gains: { readonly guitarGain: number; readonly backingGain: number }) => void;
  readonly getSongTimeSec?: () => number;
  readonly getPlaybackRate?: () => number;
  readonly isCountInActive?: () => boolean;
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
    Math.round(a.currentDiffDb) === Math.round(b.currentDiffDb) &&
    a.recommendedGuitarGain === b.recommendedGuitarGain &&
    a.recommendedBackingGain === b.recommendedBackingGain
  );
}

export interface PlayAlongRecorderController {
  readonly status: RecorderStatus;
  readonly error: string | null;
  readonly recordingMode: RecordingMediaMode;
  readonly hasBackingTrack: boolean;
  readonly isLiveRigInput: boolean;
  readonly previewStream: MediaStream | null;
  readonly isAudioInputArmed: boolean;
  readonly isArmingAudio: boolean;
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
  readonly musicDir: string | null;
  readonly lastSaved: SavedVideoRecording | null;
  readonly lastCapturedEnvelope?: CapturedDiEnvelope | null;
  readonly setRecordingMode: (mode: RecordingMediaMode) => void;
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
  readonly armAudioInput: () => Promise<boolean>;
  readonly revealLastSaved: () => Promise<void>;
  readonly refreshDevices: () => Promise<void>;
  readonly resetPreview: () => void;
}

const CHUNK_TIMESLICE_MS = 2000;
const METER_INTERVAL_MS = 66;
const SYNC_CALIBRATION_WALL_CLOCK_CEILING_MS = 12_000;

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

const NOOP = () => {};

function formatLiveRigOptionLabel(rigName?: string | null): string {
  const trimmed = rigName?.trim();
  return trimmed
    ? `Active Live Rig (${trimmed})`
    : 'Active Live Rig (Processed Stereo)';
}

export function usePlayAlongRecorder(
  options: PlayAlongRecorderOptions,
): PlayAlongRecorderController {
  const {
    isEnabled,
    songTitle,
    hasBackingTrack = true,
    ensureAudioOutputBus: externalEnsureAudioOutputBus,
    isTrackPlaying = false,
    onStartTrackPlayback = NOOP,
    onStopTrackPlayback = NOOP,
    activeRigName = null,
    ensureLiveRigRunning,
    initialGuitarGain = hasBackingTrack ? 0.7 : 1.0,
    initialBackingGain = hasBackingTrack ? 1.0 : 0,
    onGainsChange,
    getSongTimeSec,
    getPlaybackRate,
    isCountInActive,
  } = options;

  const getSongTimeSecRef = useRef(getSongTimeSec);
  const getPlaybackRateRef = useRef(getPlaybackRate);
  const isCountInActiveRef = useRef(isCountInActive);
  useEffect(() => {
    getSongTimeSecRef.current = getSongTimeSec;
    getPlaybackRateRef.current = getPlaybackRate;
    isCountInActiveRef.current = isCountInActive;
  }, [getPlaybackRate, getSongTimeSec, isCountInActive]);
  const diRecorderRef = useRef<DiEnvelopeRecorder>(new DiEnvelopeRecorder());
  const [lastCapturedEnvelope, setLastCapturedEnvelope] = useState<CapturedDiEnvelope | null>(null);

  const savedDevicePrefsRef = useRef(loadSavedRecorderDevicePrefs());
  const [recordingMode, setRecordingModeState] = useState<RecordingMediaMode>(
    () => loadSavedRecorderDevicePrefs().recordingMode ?? 'video',
  );
  const [audioModeInitialized, setAudioModeInitialized] = useState(false);
  const [recordingPhase, setRecordingPhase] = useState<'idle' | 'recording' | 'saving'>('idle');
  if (!isEnabled && recordingPhase !== 'idle') {
    setRecordingPhase('idle');
  }
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [isAudioInputArmed, setIsAudioInputArmed] = useState(false);
  const [isArmingAudio, setIsArmingAudio] = useState(false);
  const [cameras, setCameras] = useState<readonly SimpleMediaDevice[]>([]);
  const [audioInputs, setAudioInputs] = useState<readonly SimpleMediaDevice[]>([]);
  const [selectedCameraId, setSelectedCameraIdState] = useState('');
  const [selectedAudioId, setSelectedAudioIdState] = useState('');
  const [channelMode, setChannelMode] = useState<RecordingChannelMode>('ch1-2');
  const [detectedChannels, setDetectedChannels] = useState(2);
  const [guitarGain, setGuitarGainState] = useState(initialGuitarGain);
  const [backingGain, setBackingGainState] = useState(initialBackingGain);
  const [monitorGuitar, setMonitorGuitar] = useState(false);
  const [syncWithPlayback, setSyncWithPlayback] = useState(hasBackingTrack);
  const [mirrorPreview, setMirrorPreview] = useState(true);
  const [syncCompensationMs, setSyncCompensationMsState] = useState(140);
  const [calibration, setCalibration] = useState<SyncCalibrationState>(IDLE_CALIBRATION);
  const [autoBalance, setAutoBalance] = useState<AutoBalanceState>(IDLE_AUTO_BALANCE);
  const [balanceSuggestion, setBalanceSuggestion] = useState<LoudnessBalanceRecommendation | null>(
    null,
  );
  const [moviesDir, setMoviesDir] = useState<string | null>(null);
  const [musicDir, setMusicDir] = useState<string | null>(null);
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
  const audioRecordSessionLeaseRef = useRef<(() => void) | null>(null);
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
  const isEnabledRef = useRef(isEnabled);
  const selectedAudioIdRef = useRef(selectedAudioId);
  const channelModeRef = useRef(channelMode);
  const monitorGuitarRef = useRef(monitorGuitar);
  const audioArmInFlightRef = useRef<Promise<boolean> | null>(null);
  const audioArmGenRef = useRef(0);
  const sessionEpochRef = useRef(0);
  const startInFlightEpochRef = useRef<number | null>(null);
  const nativeAudioActiveRef = useRef(false);
  const autoArmAttemptedRef = useRef(false);
  const prevTrackPlayingRef = useRef(isTrackPlaying);
  const recordingModeRef = useRef<RecordingMediaMode>(recordingMode);
  const activeCaptureKindRef = useRef<RecordingMediaMode | null>(null);
  const ownedBusRef = useRef<TrackAudioOutputBus | null>(null);
  const activeRigNameRef = useRef(activeRigName);
  const ensureLiveRigRunningRef = useRef(ensureLiveRigRunning);

  const ensureAudioOutputBus = useCallback((): TrackAudioOutputBus => {
    if (externalEnsureAudioOutputBus) {
      return externalEnsureAudioOutputBus();
    }
    if (ownedBusRef.current && ownedBusRef.current.ctx.state !== 'closed') {
      return ownedBusRef.current;
    }
    ensureWebAudioPlaybackSession();
    const ctx = new AudioContext({ latencyHint: 'playback' });
    const mixOutputBus = ctx.createGain();
    mixOutputBus.gain.value = 0;
    const bus: TrackAudioOutputBus = { ctx, mixOutputBus };
    ownedBusRef.current = bus;
    return bus;
  }, [externalEnsureAudioOutputBus]);

  const disposeOwnedBus = useCallback(() => {
    const owned = ownedBusRef.current;
    if (!owned) return;
    ownedBusRef.current = null;
    if (owned.ctx.state !== 'closed') {
      void owned.ctx.close().catch(() => {});
    }
  }, []);

  const isVideoMode = recordingMode === 'video';
  const mediaUnavailableError =
    isEnabled &&
    isVideoMode &&
    typeof navigator !== 'undefined' &&
    !navigator.mediaDevices?.getUserMedia
      ? 'Camera and video recording is not supported in this runtime.'
      : null;

  const effectiveCameraError =
    isEnabled && isVideoMode ? (cameraError ?? mediaUnavailableError) : null;
  const effectiveError = isEnabled ? (recordingError ?? effectiveCameraError) : null;
  const effectivePreviewStream = isEnabled && isVideoMode ? previewStream : null;
  const effectiveIsAudioInputArmed = isEnabled && isAudioInputArmed;
  const effectiveIsArmingAudio = isEnabled && isArmingAudio;
  const isLiveRigInput = selectedAudioId === LIVE_RIG_CAPTURE_DEVICE_ID;
  const status: RecorderStatus = !isEnabled
    ? 'idle'
    : recordingPhase === 'recording'
      ? 'recording'
      : recordingPhase === 'saving'
        ? 'saving'
        : effectiveCameraError
          ? 'error'
          : isVideoMode
            ? effectivePreviewStream
              ? 'ready'
              : 'initializing'
            : audioModeInitialized || effectiveIsAudioInputArmed
              ? 'ready'
              : 'initializing';

  const statusRef = useRef<RecorderStatus>(status);
  const isTrackPlayingRef = useRef(isTrackPlaying);

  const setRecordingMode = useCallback((nextMode: RecordingMediaMode) => {
    if (statusRef.current === 'recording' || statusRef.current === 'saving') return;
    recordingModeRef.current = nextMode;
    savedDevicePrefsRef.current = {
      ...savedDevicePrefsRef.current,
      recordingMode: nextMode,
    };
    saveRecorderDevicePrefs({ recordingMode: nextMode });
    autoArmAttemptedRef.current = false;
    setCameraError(null);
    setRecordingError(null);
    if (nextMode === 'audio') {
      stopStreamTracks(videoStreamRef.current);
      videoStreamRef.current = null;
      openedCameraIdRef.current = null;
      openedCameraLabelRef.current = '';
      requestedCameraIdRef.current = null;
      setPreviewStream(null);
    }
    setRecordingModeState(nextMode);
  }, []);

  const setSelectedCameraId = useCallback((deviceId: string) => {
    setCameraError(null);
    setRecordingError(null);
    setPreviewStream(null);
    openedCameraIdRef.current = null;
    openedCameraLabelRef.current = '';
    requestedCameraIdRef.current = null;
    const label = camerasRef.current.find((d) => d.deviceId === deviceId)?.label ?? '';
    savedDevicePrefsRef.current = {
      ...savedDevicePrefsRef.current,
      cameraId: deviceId,
      cameraLabel: label,
    };
    saveRecorderDevicePrefs({ cameraId: deviceId, cameraLabel: label });
    setSelectedCameraIdState(deviceId);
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
    sessionEpochRef.current += 1;
    audioArmGenRef.current += 1;
    audioArmInFlightRef.current = null;
    setCalibration(IDLE_CALIBRATION);
    setAutoBalance(IDLE_AUTO_BALANCE);
    setBalanceSuggestion(null);
    setCameraError(null);
    setRecordingError(null);
    setPreviewStream(null);
    setIsAudioInputArmed(false);
    setIsArmingAudio(false);
    setAudioModeInitialized(false);
    setRecordingPhase('idle');
    emitMeters(IDLE_METER_SNAPSHOT);
    emitElapsed(0);
  }, [emitElapsed, emitMeters]);

  useEffect(() => {
    recordingModeRef.current = recordingMode;
  }, [recordingMode]);

  useEffect(() => {
    activeRigNameRef.current = activeRigName;
  }, [activeRigName]);

  useEffect(() => {
    ensureLiveRigRunningRef.current = ensureLiveRigRunning;
  }, [ensureLiveRigRunning]);

  useEffect(() => {
    onGainsChangeRef.current = onGainsChange;
  }, [onGainsChange]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    isTrackPlayingRef.current = isTrackPlaying;
  }, [isTrackPlaying]);

  useEffect(() => {
    isEnabledRef.current = isEnabled;
  }, [isEnabled]);

  useEffect(() => {
    selectedAudioIdRef.current = selectedAudioId;
  }, [selectedAudioId]);

  useEffect(() => {
    channelModeRef.current = channelMode;
  }, [channelMode]);

  useEffect(() => {
    monitorGuitarRef.current = monitorGuitar;
  }, [monitorGuitar]);

  // Keep live audio graph parameters synced without rebuilding streams
  useEffect(() => {
    graphRef.current?.setChannelMode(channelMode);
    if (nativeAudioActiveRef.current) {
      void setNativePlayAlongChannelMode(channelMode);
    }
  }, [channelMode]);

  useEffect(() => {
    graphRef.current?.setGuitarGain(guitarGain);
  }, [guitarGain]);

  useEffect(() => {
    graphRef.current?.setBackingGain(backingGain);
  }, [backingGain]);

  useEffect(() => {
    const effectiveMonitor = monitorGuitar && !isLiveRigInput;
    graphRef.current?.setMonitorGuitar(effectiveMonitor);
    if (nativeAudioActiveRef.current) {
      const shouldStream = effectiveMonitor || statusRef.current === 'recording';
      void setNativePlayAlongStreaming(shouldStream);
    }
  }, [monitorGuitar, isLiveRigInput]);

  useEffect(() => {
    graphRef.current?.setSyncCompensationMs(syncCompensationMs);
  }, [syncCompensationMs]);

  // Fetch Desktop Movies & Music directory paths once when studio opens
  useEffect(() => {
    if (!isEnabled) return;
    let cancelled = false;
    void getDesktopMoviesDir()
      .then((dir) => {
        if (!cancelled) setMoviesDir(dir);
      })
      .catch(() => {});
    void getDesktopMusicDir()
      .then((dir) => {
        if (!cancelled) setMusicDir(dir);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isEnabled]);

  const withLiveRigInputOption = useCallback(
    (devices: readonly SimpleMediaDevice[]): SimpleMediaDevice[] => {
      const cleaned = devices.filter((d) => d.deviceId !== LIVE_RIG_CAPTURE_DEVICE_ID);
      if (!isTauriRuntime()) return cleaned;
      const liveRigLive = getSharedNativeLiveRig().getSnapshot().status === 'live';
      if (!hasBackingTrack || liveRigLive) {
        return [
          {
            deviceId: LIVE_RIG_CAPTURE_DEVICE_ID,
            label: formatLiveRigOptionLabel(activeRigNameRef.current),
          },
          ...cleaned,
        ];
      }
      return cleaned;
    },
    [hasBackingTrack],
  );

  const refreshDevices = useCallback(
    async (openedVideoId?: string, openedAudioId?: string) => {
      const nextCameras = navigator.mediaDevices?.enumerateDevices
        ? toSimpleDevices(await navigator.mediaDevices.enumerateDevices(), 'videoinput')
        : [];

      // On Desktop, enumerate audio inputs natively via CoreAudio/WASAPI/ALSA (exact hardware names,
      // channel counts, and zero WebKit permission-masking issues).
      const nativeAudioList = isTauriRuntime() ? await listNativeAudioInputDevices() : null;
      const rawAudio =
        nativeAudioList?.devices ??
        (navigator.mediaDevices?.enumerateDevices
          ? toSimpleDevices(await navigator.mediaDevices.enumerateDevices(), 'audioinput')
          : []);
      const nextAudio = withLiveRigInputOption(rawAudio);

      camerasRef.current = nextCameras;
      audioInputsRef.current = nextAudio;
      setCameras(nextCameras);
      setAudioInputs(nextAudio);

      if (!hasAutoPickedDevicesRef.current) {
        hasAutoPickedDevicesRef.current = true;
        const saved = savedDevicePrefsRef.current;

        const camResolution = resolvePostOpenDeviceSelection({
          kind: 'video',
          devices: nextCameras,
          openedId: openedVideoId ?? openedCameraIdRef.current,
          openedLabel: openedCameraLabelRef.current,
          savedId: saved.cameraId,
          savedLabel: saved.cameraLabel,
        });
        if (camResolution.selectedId) {
          if (camResolution.adoptOpenedStream && videoStreamRef.current !== null) {
            openedCameraIdRef.current = camResolution.selectedId;
            requestedCameraIdRef.current = camResolution.selectedId;
          }
          const matchedCam = nextCameras.find((d) => d.deviceId === camResolution.selectedId);
          if (matchedCam) {
            savedDevicePrefsRef.current = {
              ...savedDevicePrefsRef.current,
              cameraId: matchedCam.deviceId,
              cameraLabel: matchedCam.label,
            };
            saveRecorderDevicePrefs({ cameraId: matchedCam.deviceId, cameraLabel: matchedCam.label });
          }
          setSelectedCameraIdState((prev) => prev || camResolution.selectedId);
        }

        const preferLiveRig =
          isTauriRuntime() &&
          nextAudio.some((d) => d.deviceId === LIVE_RIG_CAPTURE_DEVICE_ID) &&
          (!hasBackingTrack ||
            saved.audioId === LIVE_RIG_CAPTURE_DEVICE_ID ||
            getSharedNativeLiveRig().getSnapshot().status === 'live');
        const audioResolution = resolvePostOpenDeviceSelection({
          kind: 'audio',
          devices: nextAudio,
          openedId: openedAudioId ?? openedAudioIdRef.current,
          openedLabel: openedAudioLabelRef.current,
          savedId: saved.audioId,
          savedLabel: saved.audioLabel,
        });
        const resolvedAudioId = preferLiveRig
          ? LIVE_RIG_CAPTURE_DEVICE_ID
          : audioResolution.selectedId || nativeAudioList?.recommendedDeviceId || '';
        if (resolvedAudioId) {
          if (
            audioResolution.adoptOpenedStream &&
            (audioStreamRef.current !== null || nativeAudioActiveRef.current)
          ) {
            openedAudioIdRef.current = resolvedAudioId;
            requestedAudioIdRef.current = resolvedAudioId;
          }
          const matchedAudio = nextAudio.find((d) => d.deviceId === resolvedAudioId);
          if (matchedAudio && resolvedAudioId !== LIVE_RIG_CAPTURE_DEVICE_ID) {
            savedDevicePrefsRef.current = {
              ...savedDevicePrefsRef.current,
              audioId: matchedAudio.deviceId,
              audioLabel: matchedAudio.label,
            };
            saveRecorderDevicePrefs({
              audioId: matchedAudio.deviceId,
              audioLabel: matchedAudio.label,
            });
          }
          selectedAudioIdRef.current = selectedAudioIdRef.current || resolvedAudioId;
          setSelectedAudioIdState((prev) => prev || resolvedAudioId);
        }
      }
    },
    [hasBackingTrack, withLiveRigInputOption],
  );

  const ensurePreviewGraph = useCallback((): PlayAlongAudioGraph => {
    if (graphRef.current) return graphRef.current;
    const { ctx, mixOutputBus } = ensureAudioOutputBus();
    const graph = new PlayAlongAudioGraph({
      ctx,
      mixOutputBus,
      guitarStream: audioStreamRef.current,
      channelMode: channelModeRef.current,
      guitarGain: guitarGainRef.current,
      backingGain: backingGainRef.current,
      monitorGuitar: monitorGuitarRef.current,
      syncCompensationMs: syncCompensationMsRef.current,
    });
    graphRef.current = graph;
    return graph;
  }, [ensureAudioOutputBus]);

  const armAudioInputInternal = useCallback(
    async (overrideDeviceId?: string): Promise<boolean> => {
      if (!isEnabledRef.current) return false;

      if (!overrideDeviceId && audioArmInFlightRef.current) {
        return audioArmInFlightRef.current;
      }

      const run = async (): Promise<boolean> => {
        const gen = ++audioArmGenRef.current;
        const savedPrefs = savedDevicePrefsRef.current;

        // Desktop fast path: open an input-only native Rust CoreAudio/WASAPI/ALSA stream via cpal
        // (or tap processed stereo output directly off the running LiveRigEngine).
        if (isTauriRuntime()) {
          const nativeList = await listNativeAudioInputDevices();
          if (!isEnabledRef.current || gen !== audioArmGenRef.current) return false;

          const hardwareDevices = nativeList?.devices ?? [];
          const combinedDevices = withLiveRigInputOption(hardwareDevices);
          if (combinedDevices.length > 0) {
            audioInputsRef.current = combinedDevices;
            setAudioInputs(combinedDevices);

            let targetNativeName = overrideDeviceId ?? selectedAudioIdRef.current;
            const liveRigSnap = getSharedNativeLiveRig().getSnapshot();
            const liveRigOptionAvailable = combinedDevices.some(
              (d) => d.deviceId === LIVE_RIG_CAPTURE_DEVICE_ID,
            );
            if (
              !targetNativeName ||
              !combinedDevices.some((d) => d.deviceId === targetNativeName)
            ) {
              if (
                liveRigOptionAvailable &&
                (!hasBackingTrack || liveRigSnap.status === 'live')
              ) {
                targetNativeName = LIVE_RIG_CAPTURE_DEVICE_ID;
              } else {
                targetNativeName =
                  findMatchingDeviceId(combinedDevices, savedPrefs.audioId, savedPrefs.audioLabel) ||
                  nativeList?.recommendedDeviceId ||
                  combinedDevices[0]!.deviceId;
              }
            }

            if (targetNativeName === LIVE_RIG_CAPTURE_DEVICE_ID) {
              let snap = getSharedNativeLiveRig().getSnapshot();
              if (snap.status !== 'live' && ensureLiveRigRunningRef.current) {
                setIsArmingAudio(true);
                try {
                  await ensureLiveRigRunningRef.current();
                } catch {
                  // Handled below via status check.
                }
                if (!isEnabledRef.current || gen !== audioArmGenRef.current) return false;
                snap = getSharedNativeLiveRig().getSnapshot();
              }
              if (snap.status !== 'live' || snap.awaitingHeadphones) {
                setIsAudioInputArmed(false);
                setIsArmingAudio(false);
                selectedAudioIdRef.current = LIVE_RIG_CAPTURE_DEVICE_ID;
                setSelectedAudioIdState(LIVE_RIG_CAPTURE_DEVICE_ID);
                if (snap.awaitingHeadphones) {
                  setRecordingError(
                    'Confirm headphones in Live Input (or pick a direct audio interface) before recording Live Rig audio.',
                  );
                } else {
                  setRecordingError(
                    'Turn on Play Live to record processed Live Rig audio, or select a direct Guitar Audio Input.',
                  );
                }
                return false;
              }
            }

            if (
              nativeAudioActiveRef.current &&
              graphRef.current?.hasGuitarStream &&
              openedAudioIdRef.current === targetNativeName
            ) {
              setIsAudioInputArmed(true);
              return true;
            }

            requestedAudioIdRef.current = targetNativeName || '__default__';
            setIsArmingAudio(true);
            try {
              const info = await startNativePlayAlongCapture({
                deviceName: targetNativeName,
                channelMode:
                  targetNativeName === LIVE_RIG_CAPTURE_DEVICE_ID ? 'ch1-2' : channelModeRef.current,
                onPacket: (packet) => {
                  const graph = graphRef.current;
                  if (!graph) return;
                  graph.updateNativeGuitarLevels(packet.peak, packet.rms);
                  if (packet.pcmBuffer) {
                    graph.pushNativeGuitarPcm(packet.sampleRate, packet.pcmBuffer);
                  }
                  if (diRecorderRef.current.isActive()) {
                    const backingRms = graph.readLoudnessSnapshot().rawBackingRms;
                    diRecorderRef.current.push({
                      songTimeSec: getSongTimeSecRef.current?.() ?? 0,
                      peak: packet.peak,
                      rms: packet.rms,
                      backingRms,
                      playbackRate: getPlaybackRateRef.current?.() ?? 1.0,
                      isCountInActive: isCountInActiveRef.current?.() ?? false,
                    });
                  }
                },
              });

              if (!isEnabledRef.current || gen !== audioArmGenRef.current) {
                void stopNativePlayAlongCapture();
                return false;
              }

              stopStreamTracks(audioStreamRef.current);
              audioStreamRef.current = null;
              audioRecordSessionLeaseRef.current?.();
              audioRecordSessionLeaseRef.current = null;
              nativeAudioActiveRef.current = true;
              openedAudioIdRef.current = info.deviceName;
              openedAudioLabelRef.current = info.deviceName;
              activeAudioLabelRef.current = info.deviceName;
              selectedAudioIdRef.current = info.deviceName;
              setSelectedAudioIdState(info.deviceName);
              if (info.deviceName !== LIVE_RIG_CAPTURE_DEVICE_ID) {
                savedDevicePrefsRef.current = {
                  ...savedDevicePrefsRef.current,
                  audioId: info.deviceName,
                  audioLabel: info.deviceName,
                };
                saveRecorderDevicePrefs({ audioId: info.deviceName, audioLabel: info.deviceName });
              }

              const { ctx } = ensureAudioOutputBus();
              const rigLatencySec =
                info.deviceName === LIVE_RIG_CAPTURE_DEVICE_ID
                  ? (getSharedNativeLiveRig().getSnapshot().rig?.latencyMs ?? 8) / 1000
                  : info.sampleRate > 0
                    ? info.bufferFrames / info.sampleRate
                    : 0.006;
              const inputLatencySec =
                rigLatencySec + NATIVE_PCM_BATCH_SEC + NATIVE_WORKLET_TARGET_SEC;
              const savedSyncMs = loadSavedSyncCompensationMs(info.deviceName);
              const resolvedSyncMs =
                savedSyncMs ??
                estimateDefaultSyncCompensationMs(ctx.baseLatency, ctx.outputLatency, inputLatencySec);
              syncCompensationMsRef.current = resolvedSyncMs;
              setSyncCompensationMsState(resolvedSyncMs);

              const graph = ensurePreviewGraph();
              graph.setSyncCompensationMs(resolvedSyncMs);
              graph.setMonitorGuitar(
                monitorGuitarRef.current && info.deviceName !== LIVE_RIG_CAPTURE_DEVICE_ID,
              );
              graph.enableNativeInput(info.channels);
              setDetectedChannels(graph.detectedChannels);
              setIsAudioInputArmed(true);
              setRecordingError(null);

              if (
                (monitorGuitarRef.current && info.deviceName !== LIVE_RIG_CAPTURE_DEVICE_ID) ||
                statusRef.current === 'recording'
              ) {
                void setNativePlayAlongStreaming(true);
              }
              return true;
            } catch (err: unknown) {
              nativeAudioActiveRef.current = false;
              if (targetNativeName === LIVE_RIG_CAPTURE_DEVICE_ID) {
                setIsAudioInputArmed(false);
                setRecordingError(
                  formatRecordingError(
                    err,
                    'Turn on Play Live to record processed Live Rig audio, or select a direct Guitar Audio Input.',
                  ),
                );
                return false;
              }
              // Fall back to Web getUserMedia({ audio }) if hardware native input stream cannot open
            } finally {
              if (gen === audioArmGenRef.current) {
                setIsArmingAudio(false);
              }
            }
          }
        }

        if (!navigator.mediaDevices?.getUserMedia) return false;
        let targetAudioId = overrideDeviceId ?? selectedAudioIdRef.current;
        let knownAudio = audioInputsRef.current;

        if (!targetAudioId && navigator.mediaDevices.enumerateDevices) {
          try {
            const unlockedDevices = await navigator.mediaDevices.enumerateDevices();
            if (!isEnabledRef.current || gen !== audioArmGenRef.current) return false;
            const unlockedAudio = toSimpleDevices(unlockedDevices, 'audioinput');
            if (unlockedAudio.some((d) => d.label && !/^Audio Input \d+$/.test(d.label))) {
              knownAudio = unlockedAudio;
              audioInputsRef.current = unlockedAudio;
              setAudioInputs(unlockedAudio);
              targetAudioId =
                findMatchingDeviceId(unlockedAudio, savedPrefs.audioId, savedPrefs.audioLabel) ||
                pickPreferredAudioInput(unlockedAudio) ||
                '';
            }
          } catch {
            // Fall back to saved ID or system default constraints.
          }
        }
        if (!targetAudioId && savedPrefs.audioId) {
          targetAudioId = savedPrefs.audioId;
        }

        const audioAlreadyMatches = doesOpenedTrackMatchTarget({
          hasStream: audioStreamRef.current !== null && Boolean(graphRef.current?.hasGuitarStream),
          openedId: openedAudioIdRef.current,
          requestedId: requestedAudioIdRef.current,
          openedLabel: openedAudioLabelRef.current,
          targetId: targetAudioId,
          devices: knownAudio,
        });
        if (audioAlreadyMatches) {
          setIsAudioInputArmed(true);
          return true;
        }

        requestedAudioIdRef.current = targetAudioId || '__default__';
        setIsArmingAudio(true);

        let nextRecordSessionLease: (() => void) | null = null;
        try {
          nextRecordSessionLease = acquireWebAudioRecordSessionLease();
          const nextAudio = await navigator.mediaDevices.getUserMedia({
            video: false,
            audio: buildAudioConstraints(targetAudioId),
          });

          if (!isEnabledRef.current || gen !== audioArmGenRef.current) {
            stopStreamTracks(nextAudio);
            return false;
          }

          stopStreamTracks(audioStreamRef.current);
          audioRecordSessionLeaseRef.current?.();
          audioStreamRef.current = nextAudio;
          audioRecordSessionLeaseRef.current = nextRecordSessionLease;
          nextRecordSessionLease = null;

          const { ctx } = ensureAudioOutputBus();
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

          const graph = ensurePreviewGraph();
          graph.setSyncCompensationMs(resolvedSyncMs);
          graph.attachGuitarStream(nextAudio);
          setDetectedChannels(graph.detectedChannels);
          setIsAudioInputArmed(true);
          setRecordingError(null);

          await refreshDevices(
            openedCameraIdRef.current ?? undefined,
            openedAudioIdRef.current ?? undefined,
          );
          if (isTrackPlayingRef.current && isAudioContextInterrupted(ctx.state)) {
            void ctx.resume().catch(() => {});
          }
          return true;
        } catch (err: unknown) {
          if (isEnabledRef.current && gen === audioArmGenRef.current) {
            setRecordingError(formatMediaError(err));
          }
          return false;
        } finally {
          nextRecordSessionLease?.();
          if (gen === audioArmGenRef.current) {
            setIsArmingAudio(false);
          }
        }
      };

      const promise = run().finally(() => {
        if (audioArmInFlightRef.current === promise) {
          audioArmInFlightRef.current = null;
        }
      });
      audioArmInFlightRef.current = promise;
      return promise;
    },
    [ensureAudioOutputBus, ensurePreviewGraph, hasBackingTrack, refreshDevices, withLiveRigInputOption],
  );

  const armAudioInput = useCallback(() => armAudioInputInternal(), [armAudioInputInternal]);

  const setSelectedAudioId = useCallback(
    (deviceId: string) => {
      setCameraError(null);
      setRecordingError(null);
      openedAudioIdRef.current = null;
      openedAudioLabelRef.current = '';
      requestedAudioIdRef.current = null;
      const label = audioInputsRef.current.find((d) => d.deviceId === deviceId)?.label ?? '';
      if (deviceId !== LIVE_RIG_CAPTURE_DEVICE_ID) {
        savedDevicePrefsRef.current = {
          ...savedDevicePrefsRef.current,
          audioId: deviceId,
          audioLabel: label,
        };
        saveRecorderDevicePrefs({ audioId: deviceId, audioLabel: label });
      }
      selectedAudioIdRef.current = deviceId;
      autoArmAttemptedRef.current = false;
      setSelectedAudioIdState(deviceId);
      if (isEnabledRef.current) {
        void armAudioInputInternal(deviceId);
      }
    },
    [armAudioInputInternal],
  );

  const setMonitorGuitarWithArm = useCallback(
    (enabled: boolean) => {
      monitorGuitarRef.current = enabled;
      setMonitorGuitar(enabled);
      if (
        enabled &&
        isEnabledRef.current &&
        !audioStreamRef.current &&
        !nativeAudioActiveRef.current
      ) {
        void armAudioInputInternal();
      }
    },
    [armAudioInputInternal],
  );

  // Acquire/update video stream without touching CoreAudio while live song playback is active.
  // Calling getUserMedia({ audio }) on macOS WKWebView triggers a ~0.5-1s CoreAudio HAL
  // reconfiguration across active speakers, so audio input is deferred until playback pauses
  // (silent auto-arm) or the user explicitly starts Recording / Calibration / Auto-Balance / Arm Now.
  useEffect(() => {
    if (!isEnabled) {
      sessionEpochRef.current += 1;
      audioArmGenRef.current += 1;
      audioArmInFlightRef.current = null;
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
      const pendingStopResolver = stopResolverRef.current;
      stopResolverRef.current = null;
      pendingStopResolver?.();
      const openSink = sinkRef.current;
      sinkRef.current = null;
      if (openSink) void openSink.cancel();

      graphRef.current?.dispose();
      graphRef.current = null;
      disposeOwnedBus();
      if (nativeAudioActiveRef.current) {
        nativeAudioActiveRef.current = false;
        void stopNativePlayAlongCapture();
      }
      stopStreamTracks(videoStreamRef.current);
      stopStreamTracks(audioStreamRef.current);
      videoStreamRef.current = null;
      audioStreamRef.current = null;
      audioRecordSessionLeaseRef.current?.();
      audioRecordSessionLeaseRef.current = null;
      openedCameraIdRef.current = null;
      openedAudioIdRef.current = null;
      openedCameraLabelRef.current = '';
      openedAudioLabelRef.current = '';
      requestedCameraIdRef.current = null;
      requestedAudioIdRef.current = null;
      hasAutoPickedDevicesRef.current = false;
      autoArmAttemptedRef.current = false;
      activeCaptureKindRef.current = null;
      return;
    }

    if (recordingMode === 'audio') {
      let cancelled = false;
      const openAudioOnly = async () => {
        ensurePreviewGraph();
        await refreshDevices(undefined, openedAudioIdRef.current ?? undefined);
        if (cancelled) return;
        setAudioModeInitialized(true);
        if (
          (isTauriRuntime() || !isTrackPlayingRef.current) &&
          audioStreamRef.current === null &&
          !nativeAudioActiveRef.current
        ) {
          await armAudioInputInternal();
        }
      };
      void openAudioOnly();
      const handleAudioDeviceChange = () => {
        void refreshDevices(undefined, openedAudioIdRef.current ?? undefined).catch(() => {});
      };
      navigator.mediaDevices?.addEventListener?.('devicechange', handleAudioDeviceChange);
      return () => {
        cancelled = true;
        navigator.mediaDevices?.removeEventListener?.('devicechange', handleAudioDeviceChange);
      };
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      return;
    }

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    const yieldFrame = () =>
      new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

    const openVideoAndPreview = async () => {
      // Mount passive backing-track loudness tap immediately (never touches CoreAudio input)
      ensurePreviewGraph();

      const savedPrefs = savedDevicePrefsRef.current;
      let targetCameraId = selectedCameraId;
      let knownCameras = camerasRef.current;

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
            if (!targetCameraId) {
              targetCameraId =
                findMatchingDeviceId(preCams, savedPrefs.cameraId, savedPrefs.cameraLabel) ||
                pickPreferredCamera(preCams) ||
                '';
            }
          }
          if (preAudio.length > 0 && preAudio.some((d) => d.label && !/^Audio Input \d+$/.test(d.label))) {
            audioInputsRef.current = preAudio;
            setAudioInputs(preAudio);
          }
        } catch {
          // Permissions not yet granted; fall back to saved IDs or default constraints.
        }
      }
      if (!targetCameraId && savedPrefs.cameraId) targetCameraId = savedPrefs.cameraId;

      const videoAlreadyMatches = doesOpenedTrackMatchTarget({
        hasStream: videoStreamRef.current !== null,
        openedId: openedCameraIdRef.current,
        requestedId: requestedCameraIdRef.current,
        openedLabel: openedCameraLabelRef.current,
        targetId: targetCameraId,
        devices: knownCameras,
      });

      if (!videoAlreadyMatches) {
        requestedCameraIdRef.current = targetCameraId || '__default__';
        const nextVideo = await navigator.mediaDevices.getUserMedia({
          video: buildVideoConstraints(targetCameraId),
          audio: false,
        });

        if (cancelled) {
          stopStreamTracks(nextVideo);
          return;
        }

        stopStreamTracks(videoStreamRef.current);
        videoStreamRef.current = nextVideo;
        const videoTrack = nextVideo.getVideoTracks()[0];
        const actualCamId = videoTrack?.getSettings?.().deviceId;
        openedCameraIdRef.current = actualCamId || targetCameraId || '__default__';
        openedCameraLabelRef.current = videoTrack?.label ?? '';
        setPreviewStream(nextVideo);
      }

      setCameraError(null);

      await refreshDevices(
        openedCameraIdRef.current ?? undefined,
        openedAudioIdRef.current ?? undefined,
      );
      if (cancelled) return;

      // On Desktop, immediately start input-only native Rust CoreAudio capture — NEVER calls
      // WebKit getUserMedia({ audio }), so guitar/mic meters are live immediately with ZERO
      // speaker dropout even while a song is playing! On Web fallback, defer until paused.
      if (
        (isTauriRuntime() || !isTrackPlayingRef.current) &&
        audioStreamRef.current === null &&
        !nativeAudioActiveRef.current
      ) {
        await yieldFrame();
        if (cancelled) return;
        if (!isTauriRuntime() && isTrackPlayingRef.current) return;
        await armAudioInputInternal();
      }
    };

    // Defer hardware stream initialization by two animation frames so the split-pane UI paints
    // smoothly first without competing with AVFoundation camera bring-up.
    raf1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        void openVideoAndPreview().catch((err: unknown) => {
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
  }, [
    isEnabled,
    recordingMode,
    selectedCameraId,
    ensurePreviewGraph,
    refreshDevices,
    armAudioInputInternal,
    disposeOwnedBus,
  ]);

  // Keep the Active Live Rig input option synced when Play Live starts/stops, confirms headphones,
  // or switches sample rate while the recorder panel is open.
  useEffect(() => {
    if (!isEnabled || !isTauriRuntime()) return;
    const rig = getSharedNativeLiveRig();
    const initial = rig.getSnapshot();
    let prevStatus = initial.status;
    let prevAwaitingHeadphones = initial.awaitingHeadphones;
    let prevSampleRate = initial.rig?.sampleRate ?? 0;

    return rig.subscribe(() => {
      const snap = rig.getSnapshot();
      const nextStatus = snap.status;
      const nextAwaiting = snap.awaitingHeadphones;
      const nextRate = snap.rig?.sampleRate ?? 0;
      if (
        nextStatus === prevStatus &&
        nextAwaiting === prevAwaitingHeadphones &&
        nextRate === prevSampleRate
      ) {
        return;
      }
      const rateChanged = nextRate !== prevSampleRate && nextRate > 0;
      prevStatus = nextStatus;
      prevAwaitingHeadphones = nextAwaiting;
      prevSampleRate = nextRate;

      const liveRigReady = nextStatus === 'live' && !nextAwaiting;
      if (
        !liveRigReady &&
        (openedAudioIdRef.current === LIVE_RIG_CAPTURE_DEVICE_ID ||
          selectedAudioIdRef.current === LIVE_RIG_CAPTURE_DEVICE_ID)
      ) {
        if (nativeAudioActiveRef.current) {
          nativeAudioActiveRef.current = false;
          void stopNativePlayAlongCapture();
        }
        openedAudioIdRef.current = null;
        openedAudioLabelRef.current = '';
        requestedAudioIdRef.current = null;
        setIsAudioInputArmed(false);
        void refreshDevices(openedCameraIdRef.current ?? undefined, undefined).then(() => {
          if (hasBackingTrack && nextStatus !== 'live') {
            const fallbackId =
              audioInputsRef.current.find((d) => d.deviceId !== LIVE_RIG_CAPTURE_DEVICE_ID)
                ?.deviceId ?? '';
            selectedAudioIdRef.current = fallbackId;
            setSelectedAudioIdState(fallbackId);
            if (fallbackId) {
              void armAudioInputInternal(fallbackId);
            }
          }
        });
        return;
      }

      void refreshDevices(
        openedCameraIdRef.current ?? undefined,
        openedAudioIdRef.current ?? undefined,
      ).then(() => {
        if (
          liveRigReady &&
          selectedAudioIdRef.current === LIVE_RIG_CAPTURE_DEVICE_ID &&
          (!nativeAudioActiveRef.current || rateChanged)
        ) {
          if (rateChanged) {
            openedAudioIdRef.current = null;
          }
          void armAudioInputInternal(LIVE_RIG_CAPTURE_DEVICE_ID);
        }
      });
    });
  }, [isEnabled, hasBackingTrack, refreshDevices, armAudioInputInternal]);

  // Silently auto-arm guitar audio once when opening or when song playback transitions playing -> paused,
  // avoiding unbounded retry loops when arming fails (e.g. awaiting headphones or permission denied).
  useEffect(() => {
    const transitionedToPaused = prevTrackPlayingRef.current && !isTrackPlaying;
    prevTrackPlayingRef.current = isTrackPlaying;
    if (transitionedToPaused) {
      autoArmAttemptedRef.current = false;
    }

    const modeReady = recordingMode === 'audio' ? audioModeInitialized : Boolean(previewStream);
    if (
      !isEnabled ||
      isTrackPlaying ||
      !modeReady ||
      isAudioInputArmed ||
      autoArmAttemptedRef.current
    ) {
      return;
    }
    autoArmAttemptedRef.current = true;
    void armAudioInputInternal();
  }, [
    isEnabled,
    recordingMode,
    audioModeInitialized,
    isTrackPlaying,
    previewStream,
    isAudioInputArmed,
    armAudioInputInternal,
  ]);

  // Always release hardware camera, mic, audio graph, and unfinished file handles on unmount
  useEffect(() => {
    return () => {
      isEnabledRef.current = false;
      sessionEpochRef.current += 1;
      audioArmGenRef.current += 1;
      audioArmInFlightRef.current = null;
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
            // Already stopped.
          }
        }
      }
      mediaRecorderRef.current = null;
      const pendingStopResolver = stopResolverRef.current;
      stopResolverRef.current = null;
      pendingStopResolver?.();
      activeCaptureKindRef.current = null;
      const openSink = sinkRef.current;
      sinkRef.current = null;
      if (openSink) void openSink.cancel();
      graphRef.current?.dispose();
      graphRef.current = null;
      disposeOwnedBus();
      if (nativeAudioActiveRef.current) {
        nativeAudioActiveRef.current = false;
        void stopNativePlayAlongCapture();
      }
      stopStreamTracks(videoStreamRef.current);
      stopStreamTracks(audioStreamRef.current);
      videoStreamRef.current = null;
      audioStreamRef.current = null;
      audioRecordSessionLeaseRef.current?.();
      audioRecordSessionLeaseRef.current = null;
    };
  }, [disposeOwnedBus]);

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
    const epoch = sessionEpochRef.current;
    const isStale = () => !isEnabledRef.current || epoch !== sessionEpochRef.current;
    const isRecordingNow = () => statusRef.current === 'recording';
    const stopNativeStreamingIfSafe = () => {
      if (!isEnabledRef.current || (!monitorGuitarRef.current && !isRecordingNow())) {
        void setNativePlayAlongStreaming(false);
      }
    };

    if (isTrackPlayingRef.current) {
      onStopTrackPlayback();
    }
    const needsLiveRigRearm =
      selectedAudioIdRef.current === LIVE_RIG_CAPTURE_DEVICE_ID &&
      (!nativeAudioActiveRef.current ||
        getSharedNativeLiveRig().getSnapshot().status !== 'live' ||
        getSharedNativeLiveRig().getSnapshot().awaitingHeadphones);
    if (!graphRef.current?.hasGuitarStream || needsLiveRigRearm) {
      const armed = await armAudioInputInternal();
      if (!armed || isStale()) return;
    }
    const graph = graphRef.current;
    if (!graph || isStale()) return;

    calibrationCleanupRef.current?.();
    calibrationCleanupRef.current = null;

    const { ctx } = ensureAudioOutputBus();
    if (isAudioContextInterrupted(ctx.state)) {
      await ctx.resume().catch(() => {});
      if (isStale()) return;
    }

    // On Desktop native capture, route calibration through the actual AudioWorklet PCM bridge
    // so measured latency matches the real recording signal path to the millisecond (not 50ms meter packets).
    let activatedNativeCalibrationBranch = false;
    if (nativeAudioActiveRef.current) {
      let preparedNativeBranch = false;
      let enabledNativeStreaming = false;
      try {
        await graph.prepareRecordingStreamAsync();
        preparedNativeBranch = true;
        if (isStale()) {
          graph.releaseRecordingBranch();
          return;
        }
        await setNativePlayAlongStreaming(true);
        enabledNativeStreaming = true;
        if (isStale()) {
          stopNativeStreamingIfSafe();
          graph.releaseRecordingBranch();
          return;
        }
        await graph.waitForNativeBridgePrimed(140);
        if (isStale()) {
          stopNativeStreamingIfSafe();
          graph.releaseRecordingBranch();
          return;
        }
        activatedNativeCalibrationBranch = true;
      } catch {
        if (enabledNativeStreaming) {
          stopNativeStreamingIfSafe();
        }
        if (preparedNativeBranch && (isStale() || !isRecordingNow())) {
          graph.releaseRecordingBranch();
        }
        if (isStale()) return;
        // Fall back to pre-bridge metering if AudioWorklet initialization fails.
      }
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
        1,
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
    const wallClockStartedAt = Date.now();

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
      if (activatedNativeCalibrationBranch) {
        if (
          !isEnabledRef.current ||
          (nativeAudioActiveRef.current && !monitorGuitarRef.current && !isRecordingNow())
        ) {
          void setNativePlayAlongStreaming(false);
        }
        if (isStale() || !isRecordingNow()) {
          graph.releaseRecordingBranch();
        }
      }
      try {
        clickGain.disconnect();
      } catch {
        // Already disconnected.
      }
    };

    const pollId = window.setInterval(() => {
      if (finished) return;
      if (isStale() || ctx.state === 'closed') {
        cleanup();
        if (calibrationCleanupRef.current === cleanup) {
          calibrationCleanupRef.current = null;
        }
        if (!isStale()) {
          setCalibration(IDLE_CALIBRATION);
        }
        return;
      }
      if (Date.now() - wallClockStartedAt >= SYNC_CALIBRATION_WALL_CLOCK_CEILING_MS) {
        cleanup();
        if (calibrationCleanupRef.current === cleanup) {
          calibrationCleanupRef.current = null;
        }
        setCalibration({
          phase: 'failed',
          beat: 4,
          detectedHits: deltasMs.length,
          message:
            'Audio clock stalled before calibration finished — ensure your audio output is active and try again.',
        });
        return;
      }
      const now = ctx.currentTime;
      const level = graph.readRecordedPathGuitarPeakLevel();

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
  }, [armAudioInputInternal, ensureAudioOutputBus, onStopTrackPlayback, setSyncCompensationMs]);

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
    const epoch = sessionEpochRef.current;
    const isStale = () => !isEnabledRef.current || epoch !== sessionEpochRef.current;
    const needsLiveRigRearm =
      selectedAudioIdRef.current === LIVE_RIG_CAPTURE_DEVICE_ID &&
      (!nativeAudioActiveRef.current ||
        getSharedNativeLiveRig().getSnapshot().status !== 'live' ||
        getSharedNativeLiveRig().getSnapshot().awaitingHeadphones);
    if (!graphRef.current?.hasGuitarStream || needsLiveRigRearm) {
      const armed = await armAudioInputInternal();
      if (!armed || isStale()) return;
    }
    const graph = graphRef.current;
    if (!graph || isStale()) return;

    autoBalanceCleanupRef.current?.();
    autoBalanceCleanupRef.current = null;
    calibrationCleanupRef.current?.();
    calibrationCleanupRef.current = null;
    setCalibration(IDLE_CALIBRATION);

    const { ctx } = ensureAudioOutputBus();
    if (isAudioContextInterrupted(ctx.state)) {
      await ctx.resume().catch(() => {});
      if (isStale()) return;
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
      if (isStale()) {
        cleanup();
        if (autoBalanceCleanupRef.current === cleanup) {
          autoBalanceCleanupRef.current = null;
        }
        return;
      }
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
  }, [armAudioInputInternal, ensureAudioOutputBus, onStartTrackPlayback, onStopTrackPlayback]);

  const startRecording = useCallback(async () => {
    if (statusRef.current !== 'ready') return;
    const epoch = sessionEpochRef.current;
    if (startInFlightEpochRef.current === epoch) return;
    startInFlightEpochRef.current = epoch;

    const isStale = () => !isEnabledRef.current || epoch !== sessionEpochRef.current;
    const isRecordingNow = () => statusRef.current === 'recording';
    const stopNativeStreamingIfSafe = () => {
      if (!isEnabledRef.current || (!monitorGuitarRef.current && !isRecordingNow())) {
        void setNativePlayAlongStreaming(false);
      }
    };
    const rollbackRecordingAttempt = async ({
      graph,
      sink,
      releaseBranch = false,
      stopNativeStreaming = false,
      pendingWriteChain,
    }: {
      readonly graph: PlayAlongAudioGraph;
      readonly sink: RecordingSink;
      readonly releaseBranch?: boolean;
      readonly stopNativeStreaming?: boolean;
      readonly pendingWriteChain?: Promise<void>;
    }) => {
      if (
        stopNativeStreaming ||
        (releaseBranch && nativeAudioActiveRef.current && !monitorGuitarRef.current)
      ) {
        stopNativeStreamingIfSafe();
      }
      if (releaseBranch) {
        graph.releaseRecordingBranch();
      }
      if (pendingWriteChain) {
        await pendingWriteChain.catch(() => {});
      }
      await sink.cancel();
    };

    try {
      const captureMode = recordingModeRef.current;
      const videoStream = videoStreamRef.current;
      if (captureMode === 'video' && !videoStream) {
        setRecordingError('Camera is not ready yet.');
        return;
      }
      const needsLiveRigRearm =
        selectedAudioIdRef.current === LIVE_RIG_CAPTURE_DEVICE_ID &&
        (!nativeAudioActiveRef.current ||
          getSharedNativeLiveRig().getSnapshot().status !== 'live' ||
          getSharedNativeLiveRig().getSnapshot().awaitingHeadphones);
      if (!graphRef.current?.hasGuitarStream || needsLiveRigRearm) {
        const armed = await armAudioInputInternal();
        if (!armed || isStale()) return;
      }
      const graph = graphRef.current;
      if (!graph || !graph.hasGuitarStream) {
        if (!isStale()) {
          setRecordingError('Guitar audio input is not ready yet.');
        }
        return;
      }
      if (isStale()) return;

      setRecordingError(null);
      setLastSaved(null);

      const { ctx } = ensureAudioOutputBus();
      if (isAudioContextInterrupted(ctx.state)) {
        await ctx.resume().catch(() => {});
        if (isStale()) return;
      }

      if (captureMode === 'audio') {
        const fileName = buildRecordingFilename(songTitle, 'wav');
        let sink: RecordingSink;
        try {
          sink = await openRecordingSink(fileName, 'audio/wav', 'audio');
        } catch (err: unknown) {
          if (!isStale()) {
            setRecordingError(formatRecordingError(err, 'Could not open audio file in Music folder.'));
          }
          return;
        }
        if (isStale()) {
          await sink.cancel();
          return;
        }

        let localWriteChain = Promise.resolve();
        let localWriteError: Error | null = null;
        const enqueueAudioBytes = (bytes: Uint8Array) => {
          if (bytes.byteLength === 0 || isStale()) return;
          const copy = new Uint8Array(bytes);
          const nextChain = localWriteChain.then(async () => {
            if (localWriteError || writeErrorRef.current || isStale()) return;
            try {
              await sink.appendChunk(new Blob([copy], { type: 'audio/wav' }));
            } catch (chunkErr: unknown) {
              const errObj =
                chunkErr instanceof Error ? chunkErr : new Error('Failed writing audio chunk.');
              localWriteError = errObj;
              if (!isStale()) {
                writeErrorRef.current = errObj;
              }
            }
          });
          localWriteChain = nextChain;
          if (!isStale()) {
            writeChainRef.current = nextChain;
          }
        };

        let enabledNativeStreaming = false;
        try {
          writeChainRef.current = Promise.resolve();
          writeErrorRef.current = null;
          enqueueAudioBytes(buildPcm24WavHeader(ctx.sampleRate, 2, 0));
          await graph.startWavCaptureAsync(enqueueAudioBytes, async () => {
            if (isStale()) {
              throw new Error('Recording cancelled before WAV capture started.');
            }
            if (nativeAudioActiveRef.current) {
              await setNativePlayAlongStreaming(true);
              enabledNativeStreaming = true;
              if (isStale()) {
                throw new Error('Recording cancelled while starting native audio streaming.');
              }
              await graph.waitForNativeBridgePrimed(120);
              if (isStale()) {
                throw new Error('Recording cancelled while waiting for native audio bridge.');
              }
            }
          });
        } catch (err: unknown) {
          await rollbackRecordingAttempt({
            graph,
            sink,
            releaseBranch: true,
            stopNativeStreaming: enabledNativeStreaming,
            pendingWriteChain: localWriteChain,
          });
          if (!isStale()) {
            setRecordingError(
              formatRecordingError(err, 'Could not initialize lossless WAV audio capture.'),
            );
          }
          return;
        }

        if (isStale()) {
          await rollbackRecordingAttempt({
            graph,
            sink,
            releaseBranch: true,
            stopNativeStreaming: enabledNativeStreaming,
            pendingWriteChain: localWriteChain,
          });
          return;
        }

        writeChainRef.current = localWriteChain;
        writeErrorRef.current = localWriteError;
        sinkRef.current = sink;
        mediaRecorderRef.current = null;
        activeCaptureKindRef.current = 'audio';
        emitElapsed(0);
        setRecordingPhase('recording');

        if (hasBackingTrack) {
          if (isTrackPlayingRef.current && isAudioContextInterrupted(ctx.state)) {
            void ctx.resume().catch(() => {});
          } else if (syncWithPlayback && !isTrackPlayingRef.current) {
            onStartTrackPlayback();
          }
        }
        return;
      }

      if (typeof MediaRecorder === 'undefined') {
        setRecordingError('MediaRecorder is unavailable in this environment.');
        return;
      }

      const mime = pickSupportedVideoMimeType();
      const fileName = buildRecordingFilename(songTitle, mime.extension);

      let sink: RecordingSink;
      try {
        sink = await openRecordingSink(fileName, mime.mimeType, 'video');
      } catch (err: unknown) {
        if (!isStale()) {
          setRecordingError(formatRecordingError(err, 'Could not open video file in Movies folder.'));
        }
        return;
      }
      if (isStale()) {
        await sink.cancel();
        return;
      }

      let recordedAudioStream: MediaStream;
      try {
        recordedAudioStream = await graph.prepareRecordingStreamAsync();
      } catch (err: unknown) {
        await sink.cancel();
        if (!isStale()) {
          setRecordingError(formatRecordingError(err, 'Could not initialize recording audio mixer.'));
        }
        return;
      }
      if (isStale()) {
        await rollbackRecordingAttempt({ graph, sink, releaseBranch: true });
        return;
      }

      let enabledNativeStreaming = false;
      if (nativeAudioActiveRef.current) {
        try {
          await setNativePlayAlongStreaming(true);
          enabledNativeStreaming = true;
          if (isStale()) {
            await rollbackRecordingAttempt({
              graph,
              sink,
              releaseBranch: true,
              stopNativeStreaming: true,
            });
            return;
          }
          await graph.waitForNativeBridgePrimed(120);
          if (isStale()) {
            await rollbackRecordingAttempt({
              graph,
              sink,
              releaseBranch: true,
              stopNativeStreaming: true,
            });
            return;
          }
        } catch (err: unknown) {
          await rollbackRecordingAttempt({
            graph,
            sink,
            releaseBranch: true,
            stopNativeStreaming: enabledNativeStreaming,
          });
          if (!isStale()) {
            setRecordingError(
              formatRecordingError(err, 'Could not start native audio capture stream.'),
            );
          }
          return;
        }
      }

      const combinedStream = new MediaStream([
        ...(videoStream?.getVideoTracks() ?? []),
        ...recordedAudioStream.getAudioTracks(),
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
        await rollbackRecordingAttempt({
          graph,
          sink,
          releaseBranch: true,
          stopNativeStreaming: enabledNativeStreaming,
        });
        if (!isStale()) {
          setRecordingError(formatRecordingError(err, 'Failed to initialize video encoder.'));
        }
        return;
      }

      sinkRef.current = sink;
      mediaRecorderRef.current = recorder;
      activeCaptureKindRef.current = 'video';
      writeChainRef.current = Promise.resolve();
      writeErrorRef.current = null;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (!event.data || event.data.size === 0 || isStale()) return;
        const chunk = event.data;
        writeChainRef.current = writeChainRef.current.then(async () => {
          if (writeErrorRef.current || isStale()) return;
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
      if (hasBackingTrack) {
        if (isTrackPlayingRef.current && isAudioContextInterrupted(ctx.state)) {
          void ctx.resume().catch(() => {});
        } else if (syncWithPlayback && !isTrackPlayingRef.current) {
          onStartTrackPlayback();
        }
      }
    } finally {
      if (startInFlightEpochRef.current === epoch) {
        startInFlightEpochRef.current = null;
      }
    }
  }, [
    armAudioInputInternal,
    ensureAudioOutputBus,
    hasBackingTrack,
    songTitle,
    syncWithPlayback,
    onStartTrackPlayback,
    emitElapsed,
  ]);

  const stopRecording = useCallback(async () => {
    const sink = sinkRef.current;
    const captureKind = activeCaptureKindRef.current;
    const recorder = mediaRecorderRef.current;
    if (!sink || statusRef.current !== 'recording') return;
    if (captureKind !== 'audio' && !recorder) return;

    const epoch = sessionEpochRef.current;
    const isStale = () => !isEnabledRef.current || epoch !== sessionEpochRef.current;

    setRecordingPhase('saving');
    if (hasBackingTrack && syncWithPlayback && isTrackPlayingRef.current) {
      onStopTrackPlayback();
    }

    try {
      if (captureKind === 'audio') {
        await graphRef.current?.flushAndStopWavCapture();
        if (isStale()) return;
      } else if (recorder) {
        await new Promise<void>((resolve) => {
          if (recorder.state === 'inactive') {
            resolve();
            return;
          }
          stopResolverRef.current = resolve;
          recorder.stop();
        });
        if (isStale()) return;
      }

      await writeChainRef.current;
      if (isStale()) return;
      if (writeErrorRef.current) {
        throw writeErrorRef.current;
      }

      const saved = await sink.finish();
      if (isStale()) return;
      setLastSaved(saved);
      setRecordingPhase('idle');
    } catch (err: unknown) {
      if (isStale()) return;
      await sink.cancel();
      if (isStale()) return;
      setRecordingError(
        formatRecordingError(
          err,
          captureKind === 'audio'
            ? 'Failed to save recorded audio.'
            : 'Failed to save recorded video.',
        ),
      );
      setRecordingPhase('idle');
    } finally {
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
      }
      if (!isStale()) {
        if (nativeAudioActiveRef.current && !monitorGuitarRef.current) {
          void setNativePlayAlongStreaming(false);
        }
        graphRef.current?.releaseRecordingBranch();
        mediaRecorderRef.current = null;
        sinkRef.current = null;
        activeCaptureKindRef.current = null;
        stopResolverRef.current = null;
        writeChainRef.current = Promise.resolve();
      }
    }
  }, [hasBackingTrack, syncWithPlayback, onStopTrackPlayback]);

  const revealLastSaved = useCallback(async () => {
    if (!lastSaved?.savedToMovies) return;
    try {
      await revealSavedVideo(lastSaved.path);
    } catch (err: unknown) {
      setRecordingError(formatRecordingError(err, 'Could not reveal saved recording in file manager.'));
    }
  }, [lastSaved]);

  useEffect(() => {
    if (!hasBackingTrack) return;
    if (recordingPhase === 'recording') {
      diRecorderRef.current.start(songTitle);
      if (nativeAudioActiveRef.current) {
        return;
      }
      const timer = window.setInterval(() => {
        const graph = graphRef.current;
        if (!graph || !diRecorderRef.current.isActive()) return;
        const snap = graph.readLoudnessSnapshot();
        diRecorderRef.current.push({
          songTimeSec: getSongTimeSecRef.current?.() ?? 0,
          peak: snap.rawGuitarPeak,
          rms: snap.rawGuitarRms,
          backingRms: snap.rawBackingRms,
          playbackRate: getPlaybackRateRef.current?.() ?? 1.0,
          isCountInActive: isCountInActiveRef.current?.() ?? false,
        });
      }, 10);
      return () => window.clearInterval(timer);
    }
    if (diRecorderRef.current.isActive()) {
      const captured = diRecorderRef.current.finish();
      if (captured) {
        setLastCapturedEnvelope(captured);
      }
    }
  }, [hasBackingTrack, recordingPhase, songTitle]);

  return useMemo(
    () => ({
      status,
      error: effectiveError,
      recordingMode,
      hasBackingTrack,
      isLiveRigInput,
      previewStream: effectivePreviewStream,
      isAudioInputArmed: effectiveIsAudioInputArmed,
      isArmingAudio: effectiveIsArmingAudio,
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
      musicDir,
      lastSaved,
      lastCapturedEnvelope,
      setRecordingMode,
      setSelectedCameraId,
      setSelectedAudioId,
      setChannelMode,
      setGuitarGain,
      setBackingGain,
      setMonitorGuitar: setMonitorGuitarWithArm,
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
      armAudioInput,
      revealLastSaved,
      refreshDevices,
      resetPreview,
    }),
    [
      status,
      effectiveError,
      recordingMode,
      hasBackingTrack,
      isLiveRigInput,
      effectivePreviewStream,
      effectiveIsAudioInputArmed,
      effectiveIsArmingAudio,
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
      musicDir,
      lastSaved,
      lastCapturedEnvelope,
      setRecordingMode,
      setSelectedCameraId,
      setSelectedAudioId,
      setGuitarGain,
      setBackingGain,
      setMonitorGuitarWithArm,
      setSyncCompensationMs,
      runSyncCalibration,
      cancelSyncCalibration,
      runAutoBalance,
      cancelAutoBalance,
      applyBalanceSuggestion,
      startRecording,
      stopRecording,
      armAudioInput,
      revealLastSaved,
      refreshDevices,
      resetPreview,
    ],
  );
}

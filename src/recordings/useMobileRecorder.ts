import { useCallback, useEffect, useRef, useState } from 'react';
import { getDeviceSyncStatus } from '../sync/syncApi';
import {
  discardMobileRecording,
  EMPTY_LIVE_STATUS,
  getMobileRecordingStatus,
  normalizeLiveRecordingStatus,
  startMobileRecording,
  stopMobileRecording,
  syncMobileRecordingToComputer,
} from './mobileRecordingApi';
import type {
  RecordingTake,
  RigRecordingLiveStatus,
  RiffMarker,
  StartRecordingInput,
} from './mobileRecordingTypes';

export type RecorderPhase = 'idle' | 'starting' | 'count-in' | 'recording' | 'stopping';

export interface UseMobileRecorderOptions {
  readonly ensureRigArmed?: () => Promise<void>;
  readonly onRecordingStarted?: () => void;
  readonly onRecordingStopped?: (take: RecordingTake) => void;
  readonly onRecordingDiscarded?: () => void;
  readonly onError?: (message: string) => void;
}

const STATUS_POLL_MS = 66; // ~15 Hz smooth meter + scrolling waveform updates

/**
 * Shared state machine for mobile live recording (Song Studio & Rig Builder Jam).
 * Handles count-in countdown, auto-arming the native NAM rig, live peak/waveform polling,
 * riff markers, 1-tap retry, and optional background Wi-Fi auto-sync to paired computer.
 */
export function useMobileRecorder(options: UseMobileRecorderOptions = {}) {
  const [phase, setPhase] = useState<RecorderPhase>('idle');
  const [countInBeat, setCountInBeat] = useState<number>(0);
  const [liveStatus, setLiveStatus] = useState<RigRecordingLiveStatus>(EMPTY_LIVE_STATUS);
  const [markers, setMarkers] = useState<RiffMarker[]>([]);
  const [lastSavedTake, setLastSavedTake] = useState<RecordingTake | null>(null);

  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const phaseRef = useRef<RecorderPhase>('idle');
  const sessionGenRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const lastStartInputRef = useRef<StartRecordingInput | null>(null);
  const lastCountInBarsRef = useRef<number>(0);
  const lastBeatsPerBarRef = useRef<number>(4);
  const markersRef = useRef<RiffMarker[]>([]);
  const countInTimerRef = useRef<number | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);

  const setPhaseSync = useCallback((next: RecorderPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (countInTimerRef.current !== null) {
      window.clearInterval(countInTimerRef.current);
      countInTimerRef.current = null;
    }
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const beginLivePolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
    }
    pollTimerRef.current = window.setInterval(() => {
      if (pollInFlightRef.current || phaseRef.current !== 'recording') return;
      pollInFlightRef.current = true;
      void getMobileRecordingStatus()
        .then((st) => {
          if (st && phaseRef.current === 'recording') {
            setLiveStatus(normalizeLiveRecordingStatus(st));
          }
        })
        .catch(() => {})
        .finally(() => {
          pollInFlightRef.current = false;
        });
    }, STATUS_POLL_MS);
  }, []);

  const startCaptureNow = useCallback(
    async (input: StartRecordingInput, expectedGen: number) => {
      setPhaseSync('starting');
      let startedNative = false;
      try {
        if (optionsRef.current.ensureRigArmed) {
          await optionsRef.current.ensureRigArmed();
        }
        if (
          !mountedRef.current ||
          sessionGenRef.current !== expectedGen ||
          phaseRef.current !== 'starting'
        ) {
          return;
        }
        await startMobileRecording(input);
        startedNative = true;
        if (
          !mountedRef.current ||
          sessionGenRef.current !== expectedGen ||
          phaseRef.current !== 'starting'
        ) {
          await discardMobileRecording().catch(() => {});
          return;
        }
        markersRef.current = [];
        setMarkers([]);
        setLiveStatus({ ...EMPTY_LIVE_STATUS, active: true });
        setPhaseSync('recording');
        beginLivePolling();
        optionsRef.current.onRecordingStarted?.();
      } catch (err) {
        if (startedNative) {
          await discardMobileRecording().catch(() => {});
        }
        clearTimers();
        if (mountedRef.current && sessionGenRef.current === expectedGen) {
          setPhaseSync('idle');
          optionsRef.current.onError?.(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [beginLivePolling, clearTimers, setPhaseSync],
  );

  const startRecording = useCallback(
    async (input: StartRecordingInput, countInBars = 0, beatsPerBar = 4) => {
      if (phaseRef.current !== 'idle') return;
      const gen = sessionGenRef.current + 1;
      sessionGenRef.current = gen;
      lastStartInputRef.current = input;
      lastCountInBarsRef.current = countInBars;
      lastBeatsPerBarRef.current = beatsPerBar;

      const totalBeats = Math.max(0, Math.round(countInBars) * Math.max(2, beatsPerBar));
      if (totalBeats === 0) {
        await startCaptureNow(input, gen);
        return;
      }

      const bpm = Math.max(40, Math.min(260, input.bpm ?? 120));
      const beatMs = Math.round((60 / bpm) * 1000);
      let remaining = totalBeats;
      setCountInBeat(remaining);
      setPhaseSync('count-in');

      countInTimerRef.current = window.setInterval(() => {
        if (sessionGenRef.current !== gen || !mountedRef.current) {
          clearTimers();
          return;
        }
        remaining -= 1;
        if (remaining <= 0) {
          if (countInTimerRef.current !== null) {
            window.clearInterval(countInTimerRef.current);
            countInTimerRef.current = null;
          }
          setCountInBeat(0);
          void startCaptureNow(input, gen);
        } else {
          setCountInBeat(remaining);
        }
      }, beatMs);
    },
    [clearTimers, setPhaseSync, startCaptureNow],
  );

  const stopRecording = useCallback(async (): Promise<RecordingTake | null> => {
    if (phaseRef.current === 'count-in' || phaseRef.current === 'starting') {
      sessionGenRef.current += 1;
      clearTimers();
      setCountInBeat(0);
      setPhaseSync('idle');
      await discardMobileRecording().catch(() => {});
      return null;
    }
    if (phaseRef.current !== 'recording') return null;

    clearTimers();
    setPhaseSync('stopping');
    try {
      const take = await stopMobileRecording(markersRef.current);
      setLastSavedTake(take);
      setLiveStatus(EMPTY_LIVE_STATUS);
      setPhaseSync('idle');
      optionsRef.current.onRecordingStopped?.(take);

      // Fire-and-forget Wi-Fi auto-sync to paired computer when enabled.
      void getDeviceSyncStatus()
        .then((syncSt) => {
          if (syncSt?.isPaired && syncSt.autoSyncRecordings) {
            return syncMobileRecordingToComputer(take.id);
          }
          return null;
        })
        .catch(() => {});

      return take;
    } catch (err) {
      setLiveStatus(EMPTY_LIVE_STATUS);
      setPhaseSync('idle');
      optionsRef.current.onError?.(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [clearTimers, setPhaseSync]);

  const discardRecording = useCallback(async () => {
    sessionGenRef.current += 1;
    clearTimers();
    setCountInBeat(0);
    setLiveStatus(EMPTY_LIVE_STATUS);
    markersRef.current = [];
    setMarkers([]);
    const shouldDiscardNative = phaseRef.current === 'recording' || phaseRef.current === 'starting';
    setPhaseSync('idle');
    if (shouldDiscardNative) {
      await discardMobileRecording().catch(() => {});
    }
    optionsRef.current.onRecordingDiscarded?.();
  }, [clearTimers, setPhaseSync]);

  const retryRecording = useCallback(async () => {
    const prevInput = lastStartInputRef.current;
    const prevCountIn = lastCountInBarsRef.current;
    const prevBeatsPerBar = lastBeatsPerBarRef.current;
    await discardRecording();
    if (prevInput) {
      await startRecording(prevInput, prevCountIn, prevBeatsPerBar);
    }
  }, [discardRecording, startRecording]);

  const elapsedSec = liveStatus?.elapsedSec ?? 0;

  const addRiffMarker = useCallback((customLabel?: string) => {
    if (phaseRef.current !== 'recording') return;
    const idx = markersRef.current.length + 1;
    const next: RiffMarker = {
      id: `m-${Date.now().toString(36)}-${idx}`,
      timeSec: Number(elapsedSec.toFixed(2)),
      label: customLabel?.trim() || `Riff ${idx}`,
    };
    const updated = [...markersRef.current, next];
    markersRef.current = updated;
    setMarkers(updated);
  }, [elapsedSec]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionGenRef.current += 1;
      clearTimers();
      if (phaseRef.current === 'recording' || phaseRef.current === 'starting') {
        void discardMobileRecording();
      }
    };
  }, [clearTimers]);

  return {
    phase,
    isRecording: phase === 'recording',
    isCountIn: phase === 'count-in',
    isStopping: phase === 'stopping',
    countInBeat,
    liveStatus,
    markers,
    lastSavedTake,
    clearLastSavedTake: () => setLastSavedTake(null),
    startRecording,
    stopRecording,
    discardRecording,
    retryRecording,
    addRiffMarker,
  };
}

export type UseMobileRecorderReturn = ReturnType<typeof useMobileRecorder>;

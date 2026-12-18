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
export type MobileRecorderLiveStatusListener = (status: RigRecordingLiveStatus) => void;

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
 * Handles count-in countdown, auto-arming the native NAM rig, live peak/waveform polling
 * via ref-backed subscribers (0 parent re-renders per poll tick), riff markers, 1-tap retry,
 * and optional background Wi-Fi auto-sync to paired computer.
 */
export function useMobileRecorder(options: UseMobileRecorderOptions = {}) {
  const [phase, setPhase] = useState<RecorderPhase>('idle');
  const [countInBeat, setCountInBeat] = useState<number>(0);
  const [markers, setMarkers] = useState<RiffMarker[]>([]);
  const [lastSavedTake, setLastSavedTake] = useState<RecordingTake | null>(null);

  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const phaseRef = useRef<RecorderPhase>('idle');
  const liveStatusRef = useRef<RigRecordingLiveStatus>(EMPTY_LIVE_STATUS);
  const liveStatusListenersRef = useRef<Set<MobileRecorderLiveStatusListener>>(new Set());
  const sessionGenRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const lastStartInputRef = useRef<StartRecordingInput | null>(null);
  const lastCountInBarsRef = useRef<number>(0);
  const lastBeatsPerBarRef = useRef<number>(4);
  const markersRef = useRef<RiffMarker[]>([]);
  const countInTimerRef = useRef<number | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);

  const publishLiveStatus = useCallback((next: RigRecordingLiveStatus) => {
    liveStatusRef.current = next;
    liveStatusListenersRef.current.forEach((listener) => listener(next));
  }, []);

  const getLiveStatus = useCallback(() => liveStatusRef.current, []);

  const subscribeLiveStatus = useCallback((listener: MobileRecorderLiveStatusListener) => {
    liveStatusListenersRef.current.add(listener);
    return () => {
      liveStatusListenersRef.current.delete(listener);
    };
  }, []);

  const setPhaseSync = useCallback((next: RecorderPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (countInTimerRef.current !== null) {
      window.clearTimeout(countInTimerRef.current);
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
            publishLiveStatus(normalizeLiveRecordingStatus(st));
          }
        })
        .catch(() => {})
        .finally(() => {
          pollInFlightRef.current = false;
        });
    }, STATUS_POLL_MS);
  }, [publishLiveStatus]);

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
        publishLiveStatus({ ...EMPTY_LIVE_STATUS, active: true });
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
    [beginLivePolling, clearTimers, publishLiveStatus, setPhaseSync],
  );

  const startRecording = useCallback(
    async (input: StartRecordingInput, countInBars = 0, beatsPerBar = 4) => {
      if (phaseRef.current !== 'idle') return;
      const gen = sessionGenRef.current + 1;
      sessionGenRef.current = gen;
      lastStartInputRef.current = input;
      lastCountInBarsRef.current = countInBars;
      lastBeatsPerBarRef.current = beatsPerBar;

      const song = input.source === 'song_take';
      const meter = Math.max(song ? 1 : 2, Math.round(beatsPerBar));
      const totalBeats = Math.max(0, Math.round(countInBars) * meter);
      if (totalBeats === 0) {
        await startCaptureNow(input, gen);
        return;
      }

      // A song's BPM counts written pulses at practice speed, including fast eighths.
      const bpm = input.bpm && Number.isFinite(input.bpm) && input.bpm > 0 ? input.bpm : 120;
      const beatMs = song ? 60_000 / bpm : Math.round(60_000 / Math.max(40, Math.min(260, bpm)));
      const start = performance.now();
      setPhaseSync('count-in');

      // Anchor every tick to the same clock so delayed callbacks and rounding don't accumulate.
      const tick = () => {
        if (sessionGenRef.current !== gen || !mountedRef.current) return;
        const elapsed = performance.now() - start;
        const played = Math.floor(elapsed / beatMs);
        setCountInBeat(Math.max(0, totalBeats - played));
        if (played >= totalBeats) {
          countInTimerRef.current = null;
          void startCaptureNow(input, gen);
        } else {
          const delay = Math.ceil((played + 1) * beatMs - elapsed);
          countInTimerRef.current = window.setTimeout(tick, delay);
        }
      };
      tick();
    },
    [setPhaseSync, startCaptureNow],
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
      publishLiveStatus(EMPTY_LIVE_STATUS);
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
      publishLiveStatus(EMPTY_LIVE_STATUS);
      setPhaseSync('idle');
      optionsRef.current.onError?.(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [clearTimers, publishLiveStatus, setPhaseSync]);

  const discardRecording = useCallback(async () => {
    sessionGenRef.current += 1;
    clearTimers();
    setCountInBeat(0);
    publishLiveStatus(EMPTY_LIVE_STATUS);
    markersRef.current = [];
    setMarkers([]);
    const shouldDiscardNative = phaseRef.current === 'recording' || phaseRef.current === 'starting';
    setPhaseSync('idle');
    if (shouldDiscardNative) {
      await discardMobileRecording().catch(() => {});
    }
    optionsRef.current.onRecordingDiscarded?.();
  }, [clearTimers, publishLiveStatus, setPhaseSync]);

  const retryRecording = useCallback(async () => {
    const prevInput = lastStartInputRef.current;
    const prevCountIn = lastCountInBarsRef.current;
    const prevBeatsPerBar = lastBeatsPerBarRef.current;
    await discardRecording();
    if (prevInput) {
      await startRecording(prevInput, prevCountIn, prevBeatsPerBar);
    }
  }, [discardRecording, startRecording]);

  const addRiffMarker = useCallback((customLabel?: string) => {
    if (phaseRef.current !== 'recording') return;
    const idx = markersRef.current.length + 1;
    const currentElapsedSec = liveStatusRef.current.elapsedSec ?? 0;
    const next: RiffMarker = {
      id: `m-${Date.now().toString(36)}-${idx}`,
      timeSec: Number(currentElapsedSec.toFixed(2)),
      label: customLabel?.trim() || `Riff ${idx}`,
    };
    const updated = [...markersRef.current, next];
    markersRef.current = updated;
    setMarkers(updated);
  }, []);

  const clearLastSavedTake = useCallback(() => setLastSavedTake(null), []);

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
    getLiveStatus,
    subscribeLiveStatus,
    markers,
    lastSavedTake,
    clearLastSavedTake,
    startRecording,
    stopRecording,
    discardRecording,
    retryRecording,
    addRiffMarker,
  };
}

export type UseMobileRecorderReturn = ReturnType<typeof useMobileRecorder>;

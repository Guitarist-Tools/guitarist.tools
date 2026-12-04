import { useCallback, useEffect, useRef, useState } from 'react';
import { triggerMetronomeClick } from '../audio/clickSynth';
import {
  clampSongPlaybackRate,
  DEFAULT_SONG_PLAYBACK_RATE,
  type TrackMixPreset,
} from '../domain/trackStudioPrefs';
import type { EffectiveBeat } from './beatMapMath';
import { createPitchPreservingNode } from './pitchPreservingWorkletSource';
import { TrackBeatScheduler } from './trackBeatScheduler';
import {
  buildCountInPlan,
  getCountInLiveState,
  resolveLoopPassDisplay,
  type CountInLiveState,
  type CountInPlan,
  type ScheduledLoopPass,
} from './trackCountInMath';
import {
  mapElapsedToSongPosition,
  resolveTrackPlayStart,
  type TrackLoopRange,
} from './trackLoopMath';
import type {
  GuitarMixMode,
  SmartMetronomeSettings,
  StemMetadata,
  TrackMixState,
} from './types';
import { loadAndDecodeStems } from './audioWaveforms';
import { isAudioContextInterrupted } from './recordingUtils';

const ATOMIC_START_LEAD_SEC = 0.03;

export interface TrackAudioOutputBus {
  readonly ctx: AudioContext;
  readonly mixOutputBus: GainNode;
}

export type PlaybackTimeListener = (timeSeconds: number) => void;

export interface MultiTrackAudioController {
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly isPlaying: boolean;
  readonly countInState: CountInLiveState | null;
  readonly currentTime: number;
  readonly duration: number;
  readonly loopPass: number;
  readonly waveforms: Readonly<Record<string, Float32Array>>;
  readonly mixState: Readonly<Record<string, TrackMixState>>;
  readonly masterVolume: number;
  readonly playbackRate: number;
  readonly guitarMode: GuitarMixMode;
  readonly hasSplitGuitar: boolean;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly play: () => void;
  readonly togglePlay: () => void;
  readonly stop: (resetPositionSec?: number) => void;
  readonly seek: (timeSeconds: number) => void;
  readonly setMasterVolume: (volume: number) => void;
  readonly setPlaybackRate: (rate: number) => void;
  readonly setVolume: (stemId: string, volume: number) => void;
  readonly toggleMute: (stemId: string) => void;
  readonly toggleSolo: (stemId: string) => void;
  readonly setGuitarMode: (mode: GuitarMixMode) => void;
  readonly ensureAudioOutputBus: () => TrackAudioOutputBus;
}

interface ActiveNodes {
  readonly masterGain: GainNode;
  readonly sources: AudioBufferSourceNode[];
  readonly gains: Record<string, GainNode>;
}

function rampGainSmoothly(param: AudioParam, now: number, target: number, rampSec: number): void {
  const paramWithHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof paramWithHold.cancelAndHoldAtTime === 'function') {
    paramWithHold.cancelAndHoldAtTime(now);
  } else {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
  }
  param.linearRampToValueAtTime(target, now + Math.max(0.002, rampSec));
}

function buildInitialMixState(
  stems: readonly StemMetadata[],
  initialPreset?: TrackMixPreset,
): Record<string, TrackMixState> {
  const initial: Record<string, TrackMixState> = {};
  for (const stem of stems) {
    const savedVol = initialPreset?.stemVolumes[stem.id];
    const volume =
      typeof savedVol === 'number' && Number.isFinite(savedVol)
        ? Math.max(0, Math.min(1.5, savedVol))
        : 1;
    initial[stem.id] = { volume, isMuted: false, isSolo: false };
  }
  return initial;
}

function computeEffectiveGain(
  stem: StemMetadata,
  mixState: Readonly<Record<string, TrackMixState>>,
  hasAnySolo: boolean,
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
): number {
  const track = mixState[stem.id];
  if (!track) return 0;

  const isExcludedByGuitarMode =
    hasSplitGuitar &&
    ((guitarMode === 'split' && stem.id === 'guitar') ||
      (guitarMode === 'combined' && stem.is_sub_stem));

  if (isExcludedByGuitarMode || track.isMuted) return 0;
  if (hasAnySolo && !track.isSolo) return 0;
  return track.volume;
}

function createStemGainBus(
  ctx: AudioContext,
  destination: AudioNode,
  stems: readonly StemMetadata[],
  buffers: Readonly<Record<string, AudioBuffer>>,
  mixState: Readonly<Record<string, TrackMixState>>,
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
  fadeInAtAudioTime: number,
): { readonly masterGain: GainNode; readonly gains: Record<string, GainNode> } {
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0, ctx.currentTime);
  masterGain.gain.setValueAtTime(0, Math.max(ctx.currentTime, fadeInAtAudioTime));
  masterGain.gain.linearRampToValueAtTime(1, Math.max(ctx.currentTime, fadeInAtAudioTime) + 0.008);
  masterGain.connect(destination);

  const gains: Record<string, GainNode> = {};
  const hasAnySolo = stems.some((s) => mixState[s.id]?.isSolo);

  for (const stem of stems) {
    if (!buffers[stem.id]) continue;
    const gainNode = ctx.createGain();
    gainNode.gain.value = computeEffectiveGain(
      stem,
      mixState,
      hasAnySolo,
      hasSplitGuitar,
      guitarMode,
    );
    gainNode.connect(masterGain);
    gains[stem.id] = gainNode;
  }
  return { masterGain, gains };
}

function createPlaybackGraph(
  ctx: AudioContext,
  destination: AudioNode,
  stems: readonly StemMetadata[],
  buffers: Readonly<Record<string, AudioBuffer>>,
  mixState: Readonly<Record<string, TrackMixState>>,
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
  offsetSeconds: number,
  startAtAudioTime: number,
  activeLoopRange: TrackLoopRange | null,
  playbackRate: number,
): ActiveNodes {
  const sources: AudioBufferSourceNode[] = [];
  const { masterGain, gains } = createStemGainBus(
    ctx,
    destination,
    stems,
    buffers,
    mixState,
    hasSplitGuitar,
    guitarMode,
    startAtAudioTime,
  );

  for (const stem of stems) {
    const buffer = buffers[stem.id];
    const gainNode = gains[stem.id];
    if (!buffer || !gainNode) continue;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    if (activeLoopRange && activeLoopRange.endTime > activeLoopRange.startTime) {
      source.loop = true;
      source.loopStart = Math.max(0, Math.min(activeLoopRange.startTime, buffer.duration));
      source.loopEnd = Math.max(
        source.loopStart + 0.05,
        Math.min(activeLoopRange.endTime, buffer.duration),
      );
    }
    source.connect(gainNode);
    source.start(startAtAudioTime, offsetSeconds);
    sources.push(source);
  }

  return { masterGain, sources, gains };
}

function scheduleStemPassSources(
  ctx: AudioContext,
  stems: readonly StemMetadata[],
  buffers: Readonly<Record<string, AudioBuffer>>,
  gains: Readonly<Record<string, GainNode>>,
  activeSources: AudioBufferSourceNode[],
  startAtAudioTime: number,
  offsetSeconds: number,
  songDurationSeconds: number,
  playbackRate: number,
): void {
  if (songDurationSeconds <= 0.01) return;
  const safeRate = Math.max(0.25, playbackRate);
  for (const stem of stems) {
    const buffer = buffers[stem.id];
    const gainNode = gains[stem.id];
    if (!buffer || !gainNode) continue;
    const safeOffset = Math.max(0, Math.min(offsetSeconds, buffer.duration));
    const safeSongDur = Math.max(0, Math.min(songDurationSeconds, buffer.duration - safeOffset));
    if (safeSongDur <= 0.01) continue;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = safeRate;
    source.connect(gainNode);
    // Web Audio `duration` argument is in real output seconds, so divide song duration by playbackRate.
    source.start(startAtAudioTime, safeOffset, safeSongDur / safeRate);
    activeSources.push(source);
    source.onended = () => {
      const idx = activeSources.indexOf(source);
      if (idx >= 0) activeSources.splice(idx, 1);
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
    };
  }
}

function scheduleCountInClicks(
  ctx: AudioContext,
  destination: AudioNode,
  startAtAudioTime: number,
  plan: CountInPlan,
  settings: SmartMetronomeSettings,
): void {
  for (const click of plan.clicks) {
    triggerMetronomeClick(
      ctx,
      destination,
      startAtAudioTime + click.offsetSeconds,
      click.isAccent ? 1.0 : 0.78,
      settings.soundType,
      click.isAccent,
      true,
    );
  }
}

function serializeLoopKey(loop: TrackLoopRange | null, countInBars: number): string {
  const base = loop ? `${loop.startTime.toFixed(4)}:${loop.endTime.toFixed(4)}` : 'none';
  return `${base}|ci:${countInBars}`;
}

/**
 * Sample-accurate Web Audio multi-track mixer for a single separated job.
 * Callers should key the parent mixer component by `job.id` so switching jobs cleanly resets state.
 */
export function useMultiTrackAudio(
  apiBaseUrl: string,
  jobId: string,
  stems: readonly StemMetadata[],
  effectiveBeats: readonly EffectiveBeat[],
  metronomeSettings: SmartMetronomeSettings,
  activeLoopRange: TrackLoopRange | null = null,
  countInBars = 0,
  fallbackBpm?: number | null,
  fallbackBeatsPerBar?: number | null,
  initialMixPreset?: TrackMixPreset,
): MultiTrackAudioController {
  const hasSplitGuitar =
    stems.some((s) => s.id === 'lead_guitar') && stems.some((s) => s.id === 'guitar');

  const initialMasterVol =
    typeof initialMixPreset?.masterVolume === 'number' &&
    Number.isFinite(initialMixPreset.masterVolume)
      ? Math.max(0, Math.min(1.5, initialMixPreset.masterVolume))
      : 1.0;
  const initialPlaybackRate =
    typeof initialMixPreset?.playbackRate === 'number'
      ? clampSongPlaybackRate(initialMixPreset.playbackRate)
      : DEFAULT_SONG_PLAYBACK_RATE;

  const [isLoading, setIsLoading] = useState(stems.length > 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [countInState, setCountInState] = useState<CountInLiveState | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loopPass, setLoopPass] = useState(1);
  const [waveforms, setWaveforms] = useState<Record<string, Float32Array>>({});
  const [mixState, setMixState] = useState<Record<string, TrackMixState>>(() =>
    buildInitialMixState(stems, initialMixPreset),
  );
  const [masterVolume, setMasterVolumeState] = useState(initialMasterVol);
  const [playbackRate, setPlaybackRateState] = useState(initialPlaybackRate);
  const [guitarMode, setGuitarMode] = useState<GuitarMixMode>(
    initialMixPreset?.guitarMode ?? 'split',
  );

  const audioContextRef = useRef<AudioContext | null>(null);
  const ctxRecoveryCleanupRef = useRef<(() => void) | null>(null);
  const mixOutputBusRef = useRef<GainNode | null>(null);
  const stemInputBusRef = useRef<GainNode | null>(null);
  const pitchRestorerRef = useRef<AudioWorkletNode | null>(null);
  const pitchInitCtxRef = useRef<AudioContext | null>(null);
  const masterVolumeRef = useRef(initialMasterVol);
  const playbackRateRef = useRef(initialPlaybackRate);
  const activePlaybackRateRef = useRef(initialPlaybackRate);
  const buffersRef = useRef<Record<string, AudioBuffer>>({});
  const activeNodesRef = useRef<ActiveNodes | null>(null);
  const countInGainRef = useRef<GainNode | null>(null);
  const beatSchedulerRef = useRef<TrackBeatScheduler | null>(null);
  const effectiveBeatsRef = useRef<readonly EffectiveBeat[]>(effectiveBeats);
  const metronomeSettingsRef = useRef<SmartMetronomeSettings>(metronomeSettings);
  const startedAtContextTimeRef = useRef(0);
  const offsetSecondsRef = useRef(0);
  const durationRef = useRef(0);
  const pendingSeekRef = useRef<number | null>(null);
  const currentTimeRef = useRef(0);
  const lastReportedSecKeyRef = useRef('0:0');
  const timeListenersRef = useRef<Set<PlaybackTimeListener>>(new Set());
  const activeLoopRef = useRef<TrackLoopRange | null>(activeLoopRange);
  const appliedLoopKeyRef = useRef<string>(serializeLoopKey(activeLoopRange, countInBars));
  const loopPassesRef = useRef<ScheduledLoopPass[]>([]);
  const loopCountInPlanRef = useRef<CountInPlan | null>(null);
  const loopLookaheadTimerRef = useRef<number | null>(null);
  const pendingRateResyncTimerRef = useRef<number | null>(null);
  const playSessionIdRef = useRef(0);
  const isPlayingRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  const emitPlaybackTime = useCallback((songTime: number, forceReactSync = false) => {
    currentTimeRef.current = songTime;
    for (const listener of timeListenersRef.current) {
      listener(songTime);
    }
    // During active playback, only trigger a React update when crossing the 0 -> >0.01s boundary
    // (to enable Stop). Live timecode & playheads subscribe directly via `subscribeTime` with 0 React re-renders.
    const hasElapsed = songTime > 0.01 ? 1 : 0;
    const secKey = forceReactSync ? `${Math.floor(songTime)}:${hasElapsed}` : `play:${hasElapsed}`;
    if (forceReactSync || secKey !== lastReportedSecKeyRef.current) {
      lastReportedSecKeyRef.current = secKey;
      setCurrentTime(songTime);
    }
  }, []);

  const getCurrentTime = useCallback(() => currentTimeRef.current, []);

  const subscribeTime = useCallback((listener: PlaybackTimeListener) => {
    timeListenersRef.current.add(listener);
    return () => {
      timeListenersRef.current.delete(listener);
    };
  }, []);

  if (beatSchedulerRef.current === null) {
    beatSchedulerRef.current = new TrackBeatScheduler(metronomeSettings);
  }

  useEffect(() => {
    effectiveBeatsRef.current = effectiveBeats;
    beatSchedulerRef.current?.setEffectiveBeats(effectiveBeats);
  }, [effectiveBeats]);

  useEffect(() => {
    metronomeSettingsRef.current = metronomeSettings;
    beatSchedulerRef.current?.updateSettings(metronomeSettings);
  }, [metronomeSettings]);

  const stopActiveSources = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (loopLookaheadTimerRef.current !== null) {
      window.clearInterval(loopLookaheadTimerRef.current);
      loopLookaheadTimerRef.current = null;
    }
    if (pendingRateResyncTimerRef.current !== null) {
      window.clearTimeout(pendingRateResyncTimerRef.current);
      pendingRateResyncTimerRef.current = null;
    }
    loopPassesRef.current = [];
    loopCountInPlanRef.current = null;
    beatSchedulerRef.current?.stop();

    const ctx = audioContextRef.current;
    const oldCountIn = countInGainRef.current;
    const oldActive = activeNodesRef.current;
    countInGainRef.current = null;
    activeNodesRef.current = null;

    if (!oldCountIn && !oldActive) return;

    const finalize = () => {
      try {
        oldCountIn?.disconnect();
      } catch {
        // Already disconnected.
      }
      if (!oldActive) return;
      for (const source of oldActive.sources) {
        try {
          source.stop();
          source.disconnect();
        } catch {
          // Source already stopped at buffer end.
        }
      }
      for (const gainNode of Object.values(oldActive.gains)) {
        try {
          gainNode.disconnect();
        } catch {
          // Already disconnected.
        }
      }
      try {
        oldActive.masterGain.disconnect();
      } catch {
        // Already disconnected.
      }
    };

    // Soft-fade master bus & count-in bus over 16ms before stopping sources to prevent clicks/pops
    if (ctx && ctx.state === 'running') {
      const now = ctx.currentTime;
      try {
        if (oldActive) rampGainSmoothly(oldActive.masterGain.gain, now, 0, 0.016);
        if (oldCountIn) rampGainSmoothly(oldCountIn.gain, now, 0, 0.012);
        window.setTimeout(finalize, 28);
        return;
      } catch {
        // Fall through to immediate cleanup
      }
    }
    finalize();
  }, []);

  useEffect(() => {
    const active = activeNodesRef.current;
    const ctx = audioContextRef.current;
    if (!active || !ctx) return;

    const hasAnySolo = stems.some((s) => mixState[s.id]?.isSolo);
    for (const stem of stems) {
      const gainNode = active.gains[stem.id];
      if (!gainNode) continue;
      const targetGain = computeEffectiveGain(
        stem,
        mixState,
        hasAnySolo,
        hasSplitGuitar,
        guitarMode,
      );
      gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015);
    }
  }, [mixState, guitarMode, stems, hasSplitGuitar]);

  const ensureAudioOutputBus = useCallback((): TrackAudioOutputBus => {
    let ctx = audioContextRef.current;
    if (!ctx) {
      // Use playback-sized hardware render buffers so macOS WKWebView stem playback stays
      // glitch-free alongside live video preview and AudioWorklet pitch restoration.
      ctx = new AudioContext({ latencyHint: 'playback' });
      audioContextRef.current = ctx;

      // Auto-recover playback if macOS WKWebView / CoreAudio momentarily interrupts the AudioContext
      // when activating camera/microphone capture or starting MediaRecorder during active playback.
      const trackedCtx = ctx;
      const retryTimers: number[] = [];
      const clearRetryTimers = () => {
        while (retryTimers.length > 0) {
          const timerId = retryTimers.pop();
          if (timerId !== undefined) window.clearTimeout(timerId);
        }
      };
      const recoverIfPlaying = () => {
        if (audioContextRef.current !== trackedCtx || !isPlayingRef.current) return;
        if (!isAudioContextInterrupted(trackedCtx.state)) {
          clearRetryTimers();
          return;
        }
        void trackedCtx.resume().catch(() => {});
        clearRetryTimers();
        for (const delayMs of [80, 240, 520]) {
          const id = window.setTimeout(() => {
            if (
              audioContextRef.current === trackedCtx &&
              isPlayingRef.current &&
              isAudioContextInterrupted(trackedCtx.state)
            ) {
              void trackedCtx.resume().catch(() => {});
            }
          }, delayMs);
          retryTimers.push(id);
        }
      };
      trackedCtx.addEventListener?.('statechange', recoverIfPlaying);
      ctxRecoveryCleanupRef.current = () => {
        clearRetryTimers();
        trackedCtx.removeEventListener?.('statechange', recoverIfPlaying);
      };
    }
    let mixOutputBus = mixOutputBusRef.current;
    if (!mixOutputBus || mixOutputBus.context !== ctx) {
      mixOutputBus = ctx.createGain();
      mixOutputBus.gain.value = masterVolumeRef.current;
      mixOutputBus.connect(ctx.destination);
      mixOutputBusRef.current = mixOutputBus;
    }
    let stemInputBus = stemInputBusRef.current;
    if (!stemInputBus || stemInputBus.context !== ctx) {
      stemInputBus = ctx.createGain();
      stemInputBus.gain.value = 1;
      stemInputBus.connect(mixOutputBus);
      stemInputBusRef.current = stemInputBus;
    }
    if (pitchInitCtxRef.current !== ctx) {
      pitchInitCtxRef.current = ctx;
      const targetCtx = ctx;
      const targetStemBus = stemInputBus;
      const targetMixBus = mixOutputBus;
      void createPitchPreservingNode(targetCtx, playbackRateRef.current).then((node) => {
        if (!node || audioContextRef.current !== targetCtx) {
          try {
            node?.disconnect();
          } catch {
            // Ignore teardown race.
          }
          return;
        }
        const ratioParam = node.parameters.get('pitchRatio');
        ratioParam?.setValueAtTime(1 / playbackRateRef.current, targetCtx.currentTime);
        try {
          targetStemBus.disconnect(targetMixBus);
        } catch {
          // Already disconnected.
        }
        targetStemBus.connect(node);
        node.connect(targetMixBus);
        pitchRestorerRef.current = node;
      });
    }
    return { ctx, mixOutputBus };
  }, []);

  const setMasterVolume = useCallback((volume: number) => {
    const clamped = Math.max(0, Math.min(1.5, volume));
    masterVolumeRef.current = clamped;
    setMasterVolumeState(clamped);
    const bus = mixOutputBusRef.current;
    const ctx = audioContextRef.current;
    if (bus && ctx) {
      bus.gain.setTargetAtTime(clamped, ctx.currentTime, 0.015);
    }
  }, []);

  useEffect(() => {
    const abortController = new AbortController();
    let isCancelled = false;

    if (stems.length > 0) {
      const { ctx } = ensureAudioOutputBus();

      void loadAndDecodeStems(ctx, apiBaseUrl, jobId, stems, abortController.signal)
        .then((decoded) => {
          if (isCancelled) return;
          buffersRef.current = decoded.buffers;
          durationRef.current = decoded.duration;
          setWaveforms(decoded.waveforms);
          setDuration(decoded.duration);
          setLoadError(null);
          setIsLoading(false);

          const targetInitialPos =
            pendingSeekRef.current !== null
              ? pendingSeekRef.current
              : offsetSecondsRef.current <= 0.01 &&
                  activeLoopRef.current &&
                  activeLoopRef.current.startTime > 0.05
                ? activeLoopRef.current.startTime
                : null;
          pendingSeekRef.current = null;
          if (targetInitialPos !== null && decoded.duration > 0) {
            const clamped = Math.max(0, Math.min(targetInitialPos, decoded.duration));
            offsetSecondsRef.current = clamped;
            emitPlaybackTime(clamped, true);
          }
        })
        .catch((error: unknown) => {
          if (isCancelled || abortController.signal.aborted) return;
          setLoadError(error instanceof Error ? error.message : 'Failed to decode audio stems.');
          setIsLoading(false);
        });
    }

    return () => {
      isCancelled = true;
      abortController.abort();
      playSessionIdRef.current += 1;
      isPlayingRef.current = false;
      stopActiveSources();
      buffersRef.current = {};
      const busToDisconnect = mixOutputBusRef.current;
      mixOutputBusRef.current = null;
      const stemBusToDisconnect = stemInputBusRef.current;
      stemInputBusRef.current = null;
      const pitchNodeToDisconnect = pitchRestorerRef.current;
      pitchRestorerRef.current = null;
      pitchInitCtxRef.current = null;
      const ctxToClose = audioContextRef.current;
      audioContextRef.current = null;
      ctxRecoveryCleanupRef.current?.();
      ctxRecoveryCleanupRef.current = null;
      const closeContext = () => {
        try {
          stemBusToDisconnect?.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          pitchNodeToDisconnect?.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          busToDisconnect?.disconnect();
        } catch {
          // Already disconnected.
        }
        if (ctxToClose) {
          void ctxToClose.close().catch(() => {});
        }
      };
      if (ctxToClose && ctxToClose.state === 'running') {
        // Allow the 16ms fade-out to flush pure silence through CoreAudio before closing the device
        window.setTimeout(closeContext, 48);
      } else {
        closeContext();
      }
    };
  }, [apiBaseUrl, jobId, stems, stopActiveSources, ensureAudioOutputBus, emitPlaybackTime]);

  const startPlaybackFrom = useCallback(
    (startOffset: number, loopOverride?: TrackLoopRange | null, withCountIn = false) => {
      const { ctx, mixOutputBus } = ensureAudioOutputBus();
      if (duration <= 0) return;

      const sessionId = ++playSessionIdRef.current;
      stopActiveSources();

      const launch = () => {
        if (sessionId !== playSessionIdRef.current || audioContextRef.current !== ctx) return;

        const stemDestination = stemInputBusRef.current ?? mixOutputBus;
        const rate = playbackRateRef.current;
        activePlaybackRateRef.current = rate;
        const pitchParam = pitchRestorerRef.current?.parameters.get('pitchRatio');
        pitchParam?.setValueAtTime(1 / rate, ctx.currentTime);

        const resolvedLoop = loopOverride === undefined ? activeLoopRef.current : loopOverride;
        const clampedOffset = Math.max(0, Math.min(startOffset, duration));
        const baseStartAt = ctx.currentTime + ATOMIC_START_LEAD_SEC;

        // Repeated count-in loop mode: every loop repetition begins with a tempo-locked count-in
        if (resolvedLoop && resolvedLoop.endTime > resolvedLoop.startTime && countInBars > 0) {
          const loopPlan = buildCountInPlan(
            effectiveBeatsRef.current,
            resolvedLoop.startTime,
            fallbackBpm,
            fallbackBeatsPerBar,
            countInBars,
            rate,
          );
          if (loopPlan) {
            const { masterGain, gains } = createStemGainBus(
              ctx,
              stemDestination,
              stems,
              buffersRef.current,
              mixState,
              hasSplitGuitar,
              guitarMode,
              baseStartAt,
            );
            const sources: AudioBufferSourceNode[] = [];
            activeNodesRef.current = { masterGain, sources, gains };

            const countInGain = ctx.createGain();
            const metSettings = metronomeSettingsRef.current;
            countInGain.gain.value = Math.max(0.75, Math.min(1.4, metSettings.volume || 1));
            countInGain.connect(mixOutputBus);
            countInGainRef.current = countInGain;

            const passes: ScheduledLoopPass[] = [];
            loopPassesRef.current = passes;
            loopCountInPlanRef.current = loopPlan;
            let beatSchedulerPassNumber = 0;

            const schedulePass = (
              passNumber: number,
              countInStartAt: number,
              audioStartOffset: number,
              includeCountIn: boolean,
            ) => {
              const songStartAt = includeCountIn
                ? countInStartAt + loopPlan.totalDurationSec - loopPlan.leadInOffsetSec
                : countInStartAt;
              const songDur = Math.max(0.05, resolvedLoop.endTime - audioStartOffset);
              const songEndAt = songStartAt + songDur / rate;

              if (includeCountIn) {
                scheduleCountInClicks(
                  ctx,
                  countInGain,
                  countInStartAt,
                  loopPlan,
                  metronomeSettingsRef.current,
                );
              }
              scheduleStemPassSources(
                ctx,
                stems,
                buffersRef.current,
                gains,
                sources,
                songStartAt,
                audioStartOffset,
                songDur,
                rate,
              );
              passes.push({
                passNumber,
                countInStartAt,
                songStartAt,
                songEndAt,
                audioStartOffset,
                hasCountIn: includeCountIn,
              });
            };

            // Pass 1 starts from clampedOffset; Pass 2+ always count-in before resolvedLoop.startTime
            schedulePass(1, baseStartAt, clampedOffset, withCountIn);

            const maintainPasses = () => {
              if (!isPlayingRef.current || passes.length === 0) return;
              // Freeze pass lookahead while a speed-slider drag resync is pending so stale songEndAt never triggers a phantom count-in
              if (pendingRateResyncTimerRef.current !== null) return;
              const now = ctx.currentTime;

              // Prune finished passes once the next pass has begun
              while (passes.length > 1 && now >= passes[0]!.songEndAt) {
                passes.shift();
              }

              // Schedule the next pass (~0.35s ahead of current pass end) with a fresh count-in
              const tail = passes[passes.length - 1]!;
              if (now >= tail.songEndAt - 0.35) {
                schedulePass(tail.passNumber + 1, tail.songEndAt, resolvedLoop.startTime, true);
              }

              // Arm the per-pass BeatScheduler right before each pass's song audio begins
              const activePass = passes.find((p) => now < p.songEndAt) ?? passes[0];
              if (
                activePass &&
                beatSchedulerPassNumber !== activePass.passNumber &&
                now >= activePass.songStartAt - 0.18
              ) {
                beatSchedulerPassNumber = activePass.passNumber;
                beatSchedulerRef.current?.start(
                  ctx,
                  activePass.songStartAt,
                  activePass.audioStartOffset,
                  null,
                  resolvedLoop.endTime,
                  mixOutputBus,
                  rate,
                );
              }
            };

            maintainPasses();
            loopLookaheadTimerRef.current = window.setInterval(maintainPasses, 50);

            startedAtContextTimeRef.current = passes[0]!.songStartAt;
            offsetSecondsRef.current = clampedOffset;
            isPlayingRef.current = true;
            setLoopPass(1);
            setCountInState(
              withCountIn
                ? {
                    currentBeat: 1,
                    beatsPerBar: loopPlan.beatsPerBar,
                    totalBeats: loopPlan.totalBeats,
                    beatsRemaining: loopPlan.totalBeats,
                    bpm: Math.round(loopPlan.bpm),
                  }
                : null,
            );
            setIsPlaying(true);

            let lastPassNum = 1;
            let lastBeatKey = withCountIn ? '1:1' : 'none';

            const tickLoop = () => {
              maintainPasses();
              const display = resolveLoopPassDisplay(
                ctx.currentTime,
                passes,
                loopPlan,
                activePlaybackRateRef.current,
              );
              if (!display) {
                rafIdRef.current = requestAnimationFrame(tickLoop);
                return;
              }
              if (display.passNumber !== lastPassNum) {
                lastPassNum = display.passNumber;
                setLoopPass(display.passNumber);
              }
              // Never flash a newly entered count-in overlay while a speed-change resync is pending
              const effectiveCountIn =
                pendingRateResyncTimerRef.current !== null && lastBeatKey === 'none'
                  ? null
                  : display.countInState;
              const beatKey = effectiveCountIn
                ? `${display.passNumber}:${effectiveCountIn.currentBeat}`
                : 'none';
              if (beatKey !== lastBeatKey) {
                lastBeatKey = beatKey;
                setCountInState(effectiveCountIn);
              }
              emitPlaybackTime(display.songTime);
              rafIdRef.current = requestAnimationFrame(tickLoop);
            };
            rafIdRef.current = requestAnimationFrame(tickLoop);
            return;
          }
        }

        const countInPlan =
          withCountIn && countInBars > 0
            ? buildCountInPlan(
                effectiveBeatsRef.current,
                clampedOffset,
                fallbackBpm,
                fallbackBeatsPerBar,
                countInBars,
                rate,
              )
            : null;

        let songStartAt = baseStartAt;
        if (countInPlan) {
          const countInGain = ctx.createGain();
          const metSettings = metronomeSettingsRef.current;
          countInGain.gain.value = Math.max(0.75, Math.min(1.4, metSettings.volume || 1));
          countInGain.connect(mixOutputBus);
          countInGainRef.current = countInGain;

          scheduleCountInClicks(ctx, countInGain, baseStartAt, countInPlan, metSettings);
          songStartAt = baseStartAt + countInPlan.totalDurationSec - countInPlan.leadInOffsetSec;
          setCountInState({
            currentBeat: 1,
            beatsPerBar: countInPlan.beatsPerBar,
            totalBeats: countInPlan.totalBeats,
            beatsRemaining: countInPlan.totalBeats,
            bpm: Math.round(countInPlan.bpm),
          });
        } else {
          setCountInState(null);
        }

        activeNodesRef.current = createPlaybackGraph(
          ctx,
          stemDestination,
          stems,
          buffersRef.current,
          mixState,
          hasSplitGuitar,
          guitarMode,
          clampedOffset,
          songStartAt,
          resolvedLoop,
          rate,
        );
        beatSchedulerRef.current?.start(
          ctx,
          songStartAt,
          clampedOffset,
          resolvedLoop,
          null,
          mixOutputBus,
          rate,
        );
        startedAtContextTimeRef.current = songStartAt;
        offsetSecondsRef.current = clampedOffset;
        isPlayingRef.current = true;
        setLoopPass(1);
        setIsPlaying(true);

        let lastReportedBeat = countInPlan ? 1 : -1;
        let lastReportedPass = 1;

        const tick = () => {
          if (countInPlan) {
            const liveCountIn = getCountInLiveState(ctx.currentTime, baseStartAt, countInPlan);
            if (liveCountIn) {
              if (liveCountIn.currentBeat !== lastReportedBeat) {
                lastReportedBeat = liveCountIn.currentBeat;
                setCountInState(liveCountIn);
              }
              emitPlaybackTime(clampedOffset);
              rafIdRef.current = requestAnimationFrame(tick);
              return;
            }
            if (lastReportedBeat !== 0) {
              lastReportedBeat = 0;
              setCountInState(null);
            }
          }

          const liveRate = activePlaybackRateRef.current;
          const songElapsed = Math.max(0, ctx.currentTime - startedAtContextTimeRef.current) * liveRate;
          const { songTime, passNumber } = mapElapsedToSongPosition(
            offsetSecondsRef.current,
            songElapsed,
            resolvedLoop,
          );
          if (!resolvedLoop && songTime >= duration) {
            stopActiveSources();
            offsetSecondsRef.current = 0;
            isPlayingRef.current = false;
            emitPlaybackTime(0, true);
            setLoopPass(1);
            setCountInState(null);
            setIsPlaying(false);
            return;
          }
          emitPlaybackTime(songTime);
          if (passNumber !== lastReportedPass) {
            lastReportedPass = passNumber;
            setLoopPass(passNumber);
          }
          rafIdRef.current = requestAnimationFrame(tick);
        };
        rafIdRef.current = requestAnimationFrame(tick);
      };

      // Await AudioContext wake-up (suspended or WebKit interrupted) before computing hardware clock timestamps
      if (isAudioContextInterrupted(ctx.state)) {
        void ctx.resume().then(launch).catch(() => {});
      } else {
        launch();
      }
    },
    [
      duration,
      stems,
      mixState,
      hasSplitGuitar,
      guitarMode,
      stopActiveSources,
      ensureAudioOutputBus,
      emitPlaybackTime,
      countInBars,
      fallbackBpm,
      fallbackBeatsPerBar,
    ],
  );

  const resolveCurrentSongPosition = useCallback(
    (ctx: AudioContext, fallbackLoop: TrackLoopRange | null): number => {
      const rate = activePlaybackRateRef.current;
      if (loopPassesRef.current.length > 0 && loopCountInPlanRef.current) {
        const display = resolveLoopPassDisplay(
          ctx.currentTime,
          loopPassesRef.current,
          loopCountInPlanRef.current,
          rate,
        );
        if (display) return Math.min(duration, display.songTime);
      }
      const songElapsed = Math.max(0, ctx.currentTime - startedAtContextTimeRef.current) * rate;
      const { songTime } = mapElapsedToSongPosition(
        offsetSecondsRef.current,
        songElapsed,
        fallbackLoop,
      );
      return Math.min(duration, songTime);
    },
    [duration],
  );

  useEffect(() => {
    const nextKey = serializeLoopKey(activeLoopRange, countInBars);
    const previousLoop = activeLoopRef.current;
    activeLoopRef.current = activeLoopRange;
    if (nextKey === appliedLoopKeyRef.current) return;
    appliedLoopKeyRef.current = nextKey;

    if (!isPlayingRef.current) return;
    const ctx = audioContextRef.current;
    if (!ctx) return;

    const currentSongTime = resolveCurrentSongPosition(ctx, previousLoop);
    const nextPos = resolveTrackPlayStart(
      currentSongTime,
      activeLoopRange !== null,
      activeLoopRange,
    );
    startPlaybackFrom(nextPos, activeLoopRange, false);
  }, [activeLoopRange, countInBars, resolveCurrentSongPosition, startPlaybackFrom]);

  const play = useCallback(() => {
    const ctx = audioContextRef.current;
    if (!ctx || isLoading || duration <= 0 || isPlayingRef.current) return;
    const startPos = resolveTrackPlayStart(
      offsetSecondsRef.current,
      activeLoopRef.current !== null,
      activeLoopRef.current,
    );
    startPlaybackFrom(startPos, undefined, true);
  }, [isLoading, duration, startPlaybackFrom]);

  const togglePlay = useCallback(() => {
    const ctx = audioContextRef.current;
    if (!ctx || isLoading || duration <= 0) return;
    if (!isPlaying) {
      play();
      return;
    }
    playSessionIdRef.current += 1;
    offsetSecondsRef.current = resolveCurrentSongPosition(ctx, activeLoopRef.current);
    stopActiveSources();
    isPlayingRef.current = false;
    setCountInState(null);
    emitPlaybackTime(offsetSecondsRef.current, true);
    setIsPlaying(false);
  }, [isLoading, duration, isPlaying, play, resolveCurrentSongPosition, stopActiveSources, emitPlaybackTime]);

  const stop = useCallback(
    (resetPositionSec?: number) => {
      playSessionIdRef.current += 1;
      stopActiveSources();
      isPlayingRef.current = false;
      const defaultReset = activeLoopRef.current ? activeLoopRef.current.startTime : 0;
      const target = Math.max(0, Math.min(duration, resetPositionSec ?? defaultReset));
      offsetSecondsRef.current = target;
      setCountInState(null);
      emitPlaybackTime(target, true);
      setLoopPass(1);
      setIsPlaying(false);
    },
    [duration, stopActiveSources, emitPlaybackTime],
  );

  const seek = useCallback(
    (timeSeconds: number) => {
      const safeTarget = Math.max(0, timeSeconds);
      const knownDuration = durationRef.current;
      if (knownDuration <= 0) {
        // Stems are still decoding; queue the seek so it applies cleanly once duration is known
        pendingSeekRef.current = safeTarget;
        offsetSecondsRef.current = safeTarget;
        emitPlaybackTime(safeTarget, true);
        return;
      }
      pendingSeekRef.current = null;
      const clamped = Math.min(safeTarget, knownDuration);
      offsetSecondsRef.current = clamped;
      emitPlaybackTime(clamped, true);
      if (isPlayingRef.current) startPlaybackFrom(clamped, undefined, false);
    },
    [startPlaybackFrom, emitPlaybackTime],
  );

  const setPlaybackRate = useCallback(
    (nextRate: number) => {
      const clamped = clampSongPlaybackRate(nextRate);
      if (Math.abs(clamped - playbackRateRef.current) < 0.001) return;
      const ctx = audioContextRef.current;
      playbackRateRef.current = clamped;
      setPlaybackRateState(clamped);

      if (ctx) {
        const now = ctx.currentTime;
        const pitchParam = pitchRestorerRef.current?.parameters.get('pitchRatio');
        if (pitchParam) {
          pitchParam.cancelScheduledValues(now);
          pitchParam.setTargetAtTime(1 / clamped, now, 0.015);
        }

        if (isPlayingRef.current) {
          const activeNodes = activeNodesRef.current;
          const hasLoopPasses = loopPassesRef.current.length > 0;
          const pastInitialCountIn = now >= startedAtContextTimeRef.current;

          if (activeNodes && !hasLoopPasses && pastInitialCountIn) {
            // Zero-glitch in-place AudioParam speed change (no source teardown, no silence gap, no playhead jump)
            const currentPos = resolveCurrentSongPosition(ctx, activeLoopRef.current);
            offsetSecondsRef.current = currentPos;
            startedAtContextTimeRef.current = now;
            activePlaybackRateRef.current = clamped;
            for (const source of activeNodes.sources) {
              try {
                source.playbackRate.setValueAtTime(clamped, now);
              } catch {
                // Ignore if source already ended.
              }
            }
            beatSchedulerRef.current?.setPlaybackRate(clamped, now, currentPos);
            return;
          }

          // In repeated count-in loop mode or mid-count-in, adjust live pitch/speed immediately
          // and debounce pass rescheduling so continuous slider drags never stutter.
          if (activeNodes) {
            for (const source of activeNodes.sources) {
              try {
                source.playbackRate.setValueAtTime(clamped, now);
              } catch {
                // Ignore if source already ended.
              }
            }
          }
          if (pendingRateResyncTimerRef.current !== null) {
            window.clearTimeout(pendingRateResyncTimerRef.current);
          }
          pendingRateResyncTimerRef.current = window.setTimeout(() => {
            pendingRateResyncTimerRef.current = null;
            const liveCtx = audioContextRef.current;
            if (!isPlayingRef.current || !liveCtx) return;
            const pos = resolveCurrentSongPosition(liveCtx, activeLoopRef.current);
            offsetSecondsRef.current = pos;
            startPlaybackFrom(pos, undefined, false);
          }, 140);
        }
      }
    },
    [resolveCurrentSongPosition, startPlaybackFrom],
  );

  const setVolume = useCallback((stemId: string, volume: number) => {
    setMixState((prev) => {
      const current = prev[stemId] ?? { volume: 1, isMuted: false, isSolo: false };
      return {
        ...prev,
        [stemId]: { ...current, volume: Math.max(0, Math.min(1.5, volume)) },
      };
    });
  }, []);

  const toggleMute = useCallback((stemId: string) => {
    setMixState((prev) => {
      const current = prev[stemId] ?? { volume: 1, isMuted: false, isSolo: false };
      return {
        ...prev,
        [stemId]: { ...current, isMuted: !current.isMuted },
      };
    });
  }, []);

  const toggleSolo = useCallback((stemId: string) => {
    setMixState((prev) => {
      const current = prev[stemId] ?? { volume: 1, isMuted: false, isSolo: false };
      return {
        ...prev,
        [stemId]: { ...current, isSolo: !current.isSolo },
      };
    });
  }, []);

  return {
    isLoading,
    loadError,
    isPlaying,
    countInState,
    currentTime,
    duration,
    loopPass,
    waveforms,
    mixState,
    masterVolume,
    playbackRate,
    guitarMode,
    hasSplitGuitar,
    getCurrentTime,
    subscribeTime,
    play,
    togglePlay,
    stop,
    seek,
    setMasterVolume,
    setPlaybackRate,
    setVolume,
    toggleMute,
    toggleSolo,
    setGuitarMode,
    ensureAudioOutputBus,
  };
}

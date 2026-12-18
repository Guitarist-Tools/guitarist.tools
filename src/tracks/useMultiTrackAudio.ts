import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerMetronomeClick } from '../audio/clickSynth';
import {
  clampSongPlaybackRate,
  DEFAULT_SONG_PLAYBACK_RATE,
  type TrackMixPreset,
} from '../domain/trackStudioPrefs';
import type { EffectiveBeat } from './beatMapMath';
import { hasGuitarMixModes, isStemActiveForGuitarMode } from './guitarMix';
import {
  computePitchRestorerLatencySec,
  createPitchPreservingNode,
} from './pitchPreservingWorkletSource';
import { TrackBeatScheduler } from './trackBeatScheduler';
import {
  buildCountInPlan,
  getCountInLiveState,
  reanchorLoopPassesForRateChange,
  resolveLoopPassDisplay,
  type CountInLiveState,
  type CountInPlan,
  type ScheduledLoopPass,
} from './trackCountInMath';
import {
  mapElapsedToSongPosition,
  nudgeSongPosition,
  resolveTrackPlayStart,
  type TrackLoopRange,
} from './trackLoopMath';
import type {
  GuitarMixMode,
  SmartMetronomeSettings,
  StemMetadata,
  TrackMixState,
} from './types';
import {
  isPureStemSubsetDeletion,
  loadAndDecodeStems,
  remainingDecodedStems,
  type DecodedStemSet,
} from './audioWaveforms';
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
  readonly getDecodedBuffers: () => Readonly<Record<string, AudioBuffer>>;
  readonly masterVolume: number;
  readonly playbackRate: number;
  readonly guitarMode: GuitarMixMode;
  readonly hasSplitGuitar: boolean;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly play: () => void;
  readonly togglePlay: () => void;
  readonly stop: (resetPositionSec?: number) => void;
  readonly seek: (timeSeconds: number, nextLoop?: TrackLoopRange | null) => void;
  readonly nudge: (deltaSeconds: number) => void;
  readonly setMasterVolume: (volume: number) => void;
  readonly setPlaybackRate: (rate: number) => void;
  readonly setVolume: (stemId: string, volume: number) => void;
  readonly toggleMute: (stemId: string) => void;
  readonly toggleSolo: (stemId: string) => void;
  readonly resetStem: (stemId: string) => void;
  readonly resetMix: () => void;
  readonly setGuitarMode: (mode: GuitarMixMode) => void;
  readonly getMasterRms: () => number;
  readonly ensureAudioOutputBus: () => TrackAudioOutputBus;
}

interface ActiveNodes {
  readonly masterGain: GainNode;
  readonly sources: AudioBufferSourceNode[];
  readonly passSources?: Map<number, AudioBufferSourceNode[]>;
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
    const isMuted = initialPreset?.stemMuted?.[stem.id] === true;
    const isSolo = initialPreset?.stemSolo?.[stem.id] === true;
    initial[stem.id] = { volume, isMuted, isSolo };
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

  if (!isStemActiveForGuitarMode(stem, hasSplitGuitar, guitarMode) || track.isMuted) return 0;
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
  const hasAnySolo = stems.some(
    (s) => isStemActiveForGuitarMode(s, hasSplitGuitar, guitarMode) && mixState[s.id]?.isSolo,
  );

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
  passBucket?: AudioBufferSourceNode[],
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

    // Use explicit `start(when, offset)` + `stop(when)` in AudioContext real-time seconds so
    // WebKit (Safari/iOS WKWebView) and Chromium stop at the exact same sample regardless of rate.
    const realStopAt = startAtAudioTime + safeSongDur / safeRate;
    if (realStopAt <= ctx.currentTime + 0.005) continue;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = safeRate;
    source.connect(gainNode);
    source.start(startAtAudioTime, safeOffset);
    source.stop(realStopAt);
    activeSources.push(source);
    passBucket?.push(source);
    source.onended = () => {
      const idx = activeSources.indexOf(source);
      if (idx >= 0) activeSources.splice(idx, 1);
      if (passBucket) {
        const bIdx = passBucket.indexOf(source);
        if (bIdx >= 0) passBucket.splice(bIdx, 1);
      }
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
  const now = ctx.currentTime;
  for (const click of plan.clicks) {
    const clickTime = startAtAudioTime + click.offsetSeconds;
    // Never fire retroactively bunched past clicks after a WebKit/iOS Safari background stall.
    if (clickTime < now - 0.005) continue;
    triggerMetronomeClick(
      ctx,
      destination,
      Math.max(now, clickTime),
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
  separationToken = '',
  auditionStem?: string,
): MultiTrackAudioController {
  const hasSplitGuitar = hasGuitarMixModes(stems);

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
  const [savedMix, setMixState] = useState<Record<string, TrackMixState>>(() =>
    buildInitialMixState(stems, initialMixPreset),
  );
  const [masterVolume, setMasterVolumeState] = useState(initialMasterVol);
  const [playbackRate, setPlaybackRateState] = useState(initialPlaybackRate);
  const [savedMode, setGuitarMode] = useState<GuitarMixMode>(
    initialMixPreset?.guitarMode ?? 'split',
  );

  // Temporary solo for the beat editor. The mixer preset remains untouched.
  const mixState = useMemo(() => {
    if (auditionStem === undefined) return savedMix;
    return Object.fromEntries(stems.map(stem => [stem.id, {
      volume: 1, isMuted: false, isSolo: stem.id === auditionStem,
    }]));
  }, [savedMix, stems, auditionStem]);
  const guitarMode = !auditionStem ? savedMode : auditionStem === 'guitar' ? 'combined' : 'split';
  const audioContextRef = useRef<AudioContext | null>(null);
  const ctxRecoveryCleanupRef = useRef<(() => void) | null>(null);
  const mixOutputBusRef = useRef<GainNode | null>(null);
  const masterAnalyserRef = useRef<AnalyserNode | null>(null);
  const masterAnalyserBufRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const stemInputBusRef = useRef<GainNode | null>(null);
  const pitchRestorerRef = useRef<AudioWorkletNode | null>(null);
  const pitchInitCtxRef = useRef<AudioContext | null>(null);
  const masterVolumeRef = useRef(initialMasterVol);
  const playbackRateRef = useRef(initialPlaybackRate);
  const activePlaybackRateRef = useRef(initialPlaybackRate);
  const mixStateRef = useRef(mixState);
  const guitarModeRef = useRef(guitarMode);
  const decodedRef = useRef<{
    readonly apiBaseUrl: string;
    readonly jobId: string;
    readonly separationToken: string;
    readonly stems: readonly StemMetadata[];
    readonly audio: DecodedStemSet;
  } | null>(null);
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
  const activePassStopAudioTimeRef = useRef(0);
  const nonLoopCountInEndAtRef = useRef(0);
  const pendingCountInRestartRef = useRef<{ offset: number; passNumber: number } | null>(null);
  const loopLookaheadTimerRef = useRef<number | null>(null);
  const pendingRateResyncTimerRef = useRef<number | null>(null);
  const playSessionIdRef = useRef(0);
  const isPlayingRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);
  const visibilityCleanupRef = useRef<(() => void) | null>(null);

  const getStemPipelineLatencySec = useCallback((ctx: AudioContext, rate: number): number => {
    return pitchRestorerRef.current ? computePitchRestorerLatencySec(rate, ctx.sampleRate) : 0;
  }, []);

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
    visibilityCleanupRef.current?.();
    visibilityCleanupRef.current = null;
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
    activePassStopAudioTimeRef.current = 0;
    nonLoopCountInEndAtRef.current = 0;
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
    mixStateRef.current = mixState;
  }, [mixState]);

  useEffect(() => {
    guitarModeRef.current = guitarMode;
  }, [guitarMode]);

  useEffect(() => {
    const active = activeNodesRef.current;
    const ctx = audioContextRef.current;
    if (!active || !ctx) return;

    const hasAnySolo = stems.some(
      (s) => isStemActiveForGuitarMode(s, hasSplitGuitar, guitarMode) && mixState[s.id]?.isSolo,
    );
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
      if (typeof ctx.createAnalyser === 'function') {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        mixOutputBus.connect(analyser);
        masterAnalyserRef.current = analyser;
        masterAnalyserBufRef.current = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      } else {
        masterAnalyserRef.current = null;
        masterAnalyserBufRef.current = null;
      }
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
            node?.port.postMessage({ type: 'dispose' });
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

  const teardownAudioContext = useCallback(() => {
    playSessionIdRef.current += 1;
    const wasPlaying = isPlayingRef.current;
    isPlayingRef.current = false;
    if (wasPlaying || currentTimeRef.current > 0) {
      pendingSeekRef.current = currentTimeRef.current;
      offsetSecondsRef.current = currentTimeRef.current;
    }
    pendingCountInRestartRef.current = null;
    durationRef.current = 0;
    stopActiveSources();
    const busToDisconnect = mixOutputBusRef.current;
    mixOutputBusRef.current = null;
    const analyserToDisconnect = masterAnalyserRef.current;
    masterAnalyserRef.current = null;
    masterAnalyserBufRef.current = null;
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
        pitchNodeToDisconnect?.port.postMessage({ type: 'dispose' });
        pitchNodeToDisconnect?.disconnect();
      } catch {
        // Already disconnected.
      }
      try {
        analyserToDisconnect?.disconnect();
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
    if (wasPlaying && ctxToClose && ctxToClose.state === 'running') {
      // Allow the 16ms fade-out to flush pure silence through CoreAudio before closing the device
      window.setTimeout(closeContext, 48);
    } else {
      closeContext();
    }
  }, [stopActiveSources]);

  const stemsRef = useRef(stems);
  useEffect(() => {
    stemsRef.current = stems;
  }, [stems]);
  const stemsKey = stems
    .map((s) => `${s.id}:${s.filename ?? ''}:${s.size_bytes ?? 0}`)
    .join('|');
  // A stem can disappear while the mixer stays mounted. Keep the other faders & waveforms in place.
  const [previousLoadState, setPreviousLoadState] = useState<{
    readonly apiBaseUrl: string;
    readonly jobId: string;
    readonly separationToken: string;
    readonly stems: readonly StemMetadata[];
    readonly stemsKey: string;
  }>(() => ({ apiBaseUrl, jobId, separationToken, stems, stemsKey }));
  if (
    previousLoadState.apiBaseUrl !== apiBaseUrl ||
    previousLoadState.jobId !== jobId ||
    previousLoadState.separationToken !== separationToken ||
    previousLoadState.stemsKey !== stemsKey
  ) {
    const isSubsetDeletion =
      previousLoadState.apiBaseUrl === apiBaseUrl &&
      previousLoadState.jobId === jobId &&
      !isLoading &&
      isPureStemSubsetDeletion(
        previousLoadState.stems,
        stems,
        previousLoadState.separationToken,
        separationToken,
      );
    setPreviousLoadState({ apiBaseUrl, jobId, separationToken, stems, stemsKey });
    setLoadError(null);
    setIsPlaying(false);
    setCountInState(null);
    setLoopPass(1);
    const nextMix = buildInitialMixState(stems, initialMixPreset);
    for (const { id } of stems) {
      if (savedMix[id]) nextMix[id] = savedMix[id];
    }
    setMixState(nextMix);
    if (isSubsetDeletion) {
      const prunedWaveforms: Record<string, Float32Array> = {};
      for (const stem of stems) {
        const peaks = waveforms[stem.id];
        if (peaks) prunedWaveforms[stem.id] = peaks;
      }
      setWaveforms(prunedWaveforms);
    } else {
      setIsLoading(stems.length > 0);
      setWaveforms({});
      setDuration(0);
    }
  }

  // Tear down AudioContext and decoded audio only on unmount or when switching song/engine.
  useEffect(
    () => () => {
      decodedRef.current = null;
      teardownAudioContext();
    },
    [apiBaseUrl, jobId, teardownAudioContext],
  );

  useEffect(() => {
    const currentStems = stemsRef.current;
    const previous = decodedRef.current;
    const isSameSession =
      previous !== null && previous.apiBaseUrl === apiBaseUrl && previous.jobId === jobId;
    const retained = isSameSession
      ? remainingDecodedStems(
          previous.audio,
          previous.stems,
          currentStems,
          previous.separationToken,
          separationToken,
        )
      : null;

    // Stop active playback cleanly while keeping AudioContext & AudioWorklet alive.
    playSessionIdRef.current += 1;
    const wasPlaying = isPlayingRef.current;
    isPlayingRef.current = false;
    if (wasPlaying || currentTimeRef.current > 0) {
      pendingSeekRef.current = currentTimeRef.current;
      offsetSecondsRef.current = currentTimeRef.current;
    }
    pendingCountInRestartRef.current = null;
    stopActiveSources();

    if (currentStems.length === 0) {
      decodedRef.current = null;
      durationRef.current = 0;
      return;
    }

    // Pure subset deletion on the same separation run: prune buffers in place without reloading.
    if (retained) {
      let isCancelled = false;
      decodedRef.current = {
        apiBaseUrl,
        jobId,
        separationToken,
        stems: currentStems,
        audio: retained,
      };
      durationRef.current = retained.duration;
      const clampedPos =
        retained.duration > 0
          ? Math.max(0, Math.min(offsetSecondsRef.current, retained.duration))
          : 0;
      offsetSecondsRef.current = clampedPos;
      pendingSeekRef.current = null;
      window.queueMicrotask(() => {
        if (isCancelled) return;
        setWaveforms(retained.waveforms);
        setDuration(retained.duration);
        setLoadError(null);
        setIsLoading(false);
        emitPlaybackTime(clampedPos, true);
      });
      return () => {
        isCancelled = true;
      };
    }

    decodedRef.current = null;
    durationRef.current = 0;
    const abortController = new AbortController();
    let isCancelled = false;

    const { ctx } = ensureAudioOutputBus();
    const isCompactTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)')?.matches || window.innerWidth <= 640);
    const decodeConcurrency = isCompactTouch ? 1 : 2;

    void loadAndDecodeStems(
      ctx,
      apiBaseUrl,
      jobId,
      currentStems,
      abortController.signal,
      decodeConcurrency,
    )
      .then((decoded) => {
        if (isCancelled) return;
        decodedRef.current = {
          apiBaseUrl,
          jobId,
          separationToken,
          stems: currentStems,
          audio: decoded,
        };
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

    return () => {
      isCancelled = true;
      abortController.abort();
    };
  }, [
    apiBaseUrl,
    jobId,
    separationToken,
    stemsKey,
    stopActiveSources,
    ensureAudioOutputBus,
    emitPlaybackTime,
  ]);

  const startPlaybackFrom = useCallback(
    (
      startOffset: number | { nudgeSec: number },
      loopOverride?: TrackLoopRange | null,
      withCountIn = false,
      initialPassNumber = 1,
    ) => {
      const { ctx, mixOutputBus } = ensureAudioOutputBus();
      if (duration <= 0) return;

      const sessionId = ++playSessionIdRef.current;
      stopActiveSources();

      const launch = () => {
        if (sessionId !== playSessionIdRef.current || audioContextRef.current !== ctx) return;

        const buffers = decodedRef.current?.audio.buffers;
        if (!buffers) return;
        const stemDestination = stemInputBusRef.current ?? mixOutputBus;
        const rate = playbackRateRef.current;
        activePlaybackRateRef.current = rate;
        pendingCountInRestartRef.current = null;
        const latestMixState = mixStateRef.current;
        const latestGuitarMode = guitarModeRef.current;
        const pitchParam = pitchRestorerRef.current?.parameters.get('pitchRatio');
        pitchParam?.setValueAtTime(1 / rate, ctx.currentTime);

        const stemLatencySec = getStemPipelineLatencySec(ctx, rate);
        const resolvedLoop = loopOverride === undefined ? activeLoopRef.current : loopOverride;
        // Anchor `baseStartAt` in acoustic output time at `mixOutputBus`, including WSOLA group delay
        // so stem sources can start `stemLatencySec` earlier and emerge phase-locked with count-in/metronome clicks.
        let baseStartAt = ctx.currentTime + ATOMIC_START_LEAD_SEC + stemLatencySec;
        let clampedOffset: number;
        if (typeof startOffset === 'number') {
          clampedOffset = Math.max(0, Math.min(startOffset, duration));
        } else {
          // Overlap the outgoing 16 ms fade with the new 8 ms fade. Project the old
          // transport to the switch time so the launch delay never consumes a nudge.
          const previousStart = startedAtContextTimeRef.current;
          baseStartAt = Math.max(previousStart, ctx.currentTime + 0.004 + stemLatencySec);
          const { songTime } = mapElapsedToSongPosition(
            offsetSecondsRef.current, (baseStartAt - previousStart) * rate, resolvedLoop,
          );
          clampedOffset = nudgeSongPosition(songTime, startOffset.nudgeSec, resolvedLoop, duration);
        }
        const startingPass = Math.max(1, Math.round(initialPassNumber));

        // Repeated count-in loop mode: every loop repetition begins with a tempo-locked count-in
        if (resolvedLoop && resolvedLoop.endTime > resolvedLoop.startTime && countInBars > 0) {
          let planBeats = effectiveBeatsRef.current;
          const loopPlan = buildCountInPlan(
            planBeats,
            resolvedLoop.startTime,
            fallbackBpm,
            fallbackBeatsPerBar,
            countInBars,
            rate,
          );
          if (loopPlan) {
            let nextPlan = loopPlan;
            const firstPassPlan =
              withCountIn && Math.abs(clampedOffset - resolvedLoop.startTime) > 0.01
                ? (buildCountInPlan(
                    effectiveBeatsRef.current,
                    clampedOffset,
                    fallbackBpm,
                    fallbackBeatsPerBar,
                    countInBars,
                    rate,
                  ) ?? loopPlan)
                : loopPlan;
            const { masterGain, gains } = createStemGainBus(
              ctx,
              stemDestination,
              stems,
              buffers,
              latestMixState,
              hasSplitGuitar,
              latestGuitarMode,
              Math.max(ctx.currentTime, baseStartAt - stemLatencySec),
            );
            const sources: AudioBufferSourceNode[] = [];
            const passSources = new Map<number, AudioBufferSourceNode[]>();
            activeNodesRef.current = { masterGain, sources, passSources, gains };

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
              passPlan: CountInPlan = loopPlan,
            ) => {
              const songStartAt = includeCountIn
                ? countInStartAt + passPlan.totalDurationSec - passPlan.leadInOffsetSec
                : countInStartAt;
              const songDur = Math.max(0.05, resolvedLoop.endTime - audioStartOffset);
              const songEndAt = songStartAt + songDur / rate;
              const stemStartAt = Math.max(ctx.currentTime, songStartAt - stemLatencySec);

              if (includeCountIn) {
                scheduleCountInClicks(
                  ctx,
                  countInGain,
                  countInStartAt,
                  passPlan,
                  metronomeSettingsRef.current,
                );
              }
              const bucket: AudioBufferSourceNode[] = [];
              passSources.set(passNumber, bucket);
              scheduleStemPassSources(
                ctx,
                stems,
                buffers,
                gains,
                sources,
                stemStartAt,
                audioStartOffset,
                songDur,
                rate,
                bucket,
              );
              if (passes.length === 0) {
                activePassStopAudioTimeRef.current = stemStartAt + songDur / rate;
              }
              passes.push({
                passNumber,
                countInStartAt,
                songStartAt,
                songEndAt,
                audioStartOffset,
                hasCountIn: includeCountIn,
                countInPlan: passPlan === loopPlan ? undefined : passPlan,
              });
            };

            // Pass 1 starts from clampedOffset; Pass 2+ always count-in before resolvedLoop.startTime
            schedulePass(startingPass, baseStartAt, clampedOffset, withCountIn, firstPassPlan);

            const maintainPasses = () => {
              if (!isPlayingRef.current || passes.length === 0) return;
              // Freeze pass lookahead while a speed-slider drag resync is pending so stale songEndAt never triggers a phantom count-in
              if (pendingRateResyncTimerRef.current !== null) return;
              const now = ctx.currentTime;

              // Prune finished passes once the next pass has begun
              while (passes.length > 1 && now >= passes[0]!.songEndAt) {
                const finished = passes.shift();
                if (finished) passSources.delete(finished.passNumber);
                activePassStopAudioTimeRef.current = Math.max(
                  ctx.currentTime,
                  passes[0]!.songEndAt - stemLatencySec,
                );
              }

              // Schedule the next pass (~0.35s ahead of current pass end) with a fresh count-in.
              // Clamp to `now + lead + latency` so waking from a Safari/iOS background stall never bursts clicks.
              const tail = passes[passes.length - 1]!;
              if (now >= tail.songEndAt - 0.35) {
                const nextCountInStart = Math.max(
                  now + ATOMIC_START_LEAD_SEC + stemLatencySec,
                  tail.songEndAt,
                );
                // Changing the grid live should affect the next count-in without restarting the stems.
                if (planBeats !== effectiveBeatsRef.current) {
                  planBeats = effectiveBeatsRef.current;
                  nextPlan = buildCountInPlan(
                    planBeats, resolvedLoop.startTime, fallbackBpm, fallbackBeatsPerBar, countInBars, rate,
                  ) ?? loopPlan;
                }
                schedulePass(
                  tail.passNumber + 1,
                  nextCountInStart,
                  resolvedLoop.startTime,
                  true,
                  nextPlan,
                );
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
            setLoopPass(startingPass);
            setCountInState(
              withCountIn
                ? {
                    currentBeat: 1,
                    beatsPerBar: firstPassPlan.beatsPerBar,
                    totalBeats: firstPassPlan.totalBeats,
                    beatsRemaining: firstPassPlan.totalBeats,
                    bpm: Math.round(firstPassPlan.bpm),
                  }
                : null,
            );
            setIsPlaying(true);

            let lastPassNum = startingPass;
            let lastBeatKey = withCountIn ? `${startingPass}:1` : 'none';

            const scheduleLoopFrame = (fn: () => void) => {
              if (typeof document !== 'undefined' && document.hidden) {
                rafIdRef.current = null;
                return;
              }
              rafIdRef.current = requestAnimationFrame(fn);
            };

            const tickLoop = () => {
              if (playSessionIdRef.current !== sessionId || !isPlayingRef.current) {
                rafIdRef.current = null;
                return;
              }
              maintainPasses();
              const display = resolveLoopPassDisplay(
                ctx.currentTime,
                passes,
                loopPlan,
                activePlaybackRateRef.current,
              );
              if (!display) {
                scheduleLoopFrame(tickLoop);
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
              scheduleLoopFrame(tickLoop);
            };
            if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
              const onVis = () => {
                if (playSessionIdRef.current !== sessionId || !isPlayingRef.current) return;
                if (document.hidden) {
                  if (rafIdRef.current !== null) {
                    cancelAnimationFrame(rafIdRef.current);
                    rafIdRef.current = null;
                  }
                } else if (rafIdRef.current === null) {
                  tickLoop();
                }
              };
              document.addEventListener('visibilitychange', onVis);
              visibilityCleanupRef.current = () => document.removeEventListener('visibilitychange', onVis);
            }
            scheduleLoopFrame(tickLoop);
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
          nonLoopCountInEndAtRef.current = baseStartAt + countInPlan.totalDurationSec;
          setCountInState({
            currentBeat: 1,
            beatsPerBar: countInPlan.beatsPerBar,
            totalBeats: countInPlan.totalBeats,
            beatsRemaining: countInPlan.totalBeats,
            bpm: Math.round(countInPlan.bpm),
          });
        } else {
          nonLoopCountInEndAtRef.current = 0;
          setCountInState(null);
        }

        const stemStartAt = Math.max(ctx.currentTime, songStartAt - stemLatencySec);
        activeNodesRef.current = createPlaybackGraph(
          ctx,
          stemDestination,
          stems,
          buffers,
          latestMixState,
          hasSplitGuitar,
          latestGuitarMode,
          clampedOffset,
          stemStartAt,
          resolvedLoop,
          rate,
        );
        beatSchedulerRef.current?.start(
          ctx,
          songStartAt,
          clampedOffset,
          resolvedLoop,
          duration,
          mixOutputBus,
          rate,
        );
        startedAtContextTimeRef.current = songStartAt;
        offsetSecondsRef.current = clampedOffset;
        isPlayingRef.current = true;
        setLoopPass(startingPass);
        setIsPlaying(true);

        let lastReportedBeat = countInPlan ? 1 : -1;
        let lastReportedPass = startingPass;

        const scheduleTickFrame = (fn: () => void) => {
          if (typeof document !== 'undefined' && document.hidden) {
            rafIdRef.current = null;
            return;
          }
          rafIdRef.current = requestAnimationFrame(fn);
        };

        const tick = () => {
          if (playSessionIdRef.current !== sessionId || !isPlayingRef.current) {
            rafIdRef.current = null;
            return;
          }
          if (countInPlan) {
            const liveCountIn = getCountInLiveState(ctx.currentTime, baseStartAt, countInPlan);
            if (liveCountIn) {
              if (liveCountIn.currentBeat !== lastReportedBeat) {
                lastReportedBeat = liveCountIn.currentBeat;
                setCountInState(liveCountIn);
              }
              // Keep playhead parked before audio starts, then advance smoothly through any pickup lead-in
              if (ctx.currentTime < songStartAt) {
                emitPlaybackTime(clampedOffset);
                scheduleTickFrame(tick);
                return;
              }
            } else if (lastReportedBeat !== 0) {
              lastReportedBeat = 0;
              nonLoopCountInEndAtRef.current = 0;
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
          scheduleTickFrame(tick);
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          const onVis = () => {
            if (playSessionIdRef.current !== sessionId || !isPlayingRef.current) return;
            if (document.hidden) {
              if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current);
                rafIdRef.current = null;
              }
            } else if (rafIdRef.current === null) {
              tick();
            }
          };
          document.addEventListener('visibilitychange', onVis);
          visibilityCleanupRef.current = () => document.removeEventListener('visibilitychange', onVis);
        }
        scheduleTickFrame(tick);
      };

      // Await AudioContext wake-up (suspended or WebKit interrupted) before computing hardware clock timestamps
      if (isAudioContextInterrupted(ctx.state)) {
        void ctx.resume().then(launch).catch((err: unknown) => {
          if (playSessionIdRef.current === sessionId) {
            isPlayingRef.current = false;
            setIsPlaying(false);
            setLoadError(
              err instanceof Error
                ? `Audio output could not resume: ${err.message}`
                : 'Audio output could not resume. Tap Play again.',
            );
          }
        });
      } else {
        launch();
      }
    },
    [
      duration,
      stems,
      hasSplitGuitar,
      stopActiveSources,
      ensureAudioOutputBus,
      emitPlaybackTime,
      getStemPipelineLatencySec,
      countInBars,
      fallbackBpm,
      fallbackBeatsPerBar,
    ],
  );

  const resolveCurrentSongPosition = useCallback(
    (ctx: AudioContext, fallbackLoop: TrackLoopRange | null): number => {
      if (pendingCountInRestartRef.current) {
        return Math.min(duration, pendingCountInRestartRef.current.offset);
      }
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
    if (!isPlayingRef.current) {
      play();
      return;
    }
    playSessionIdRef.current += 1;
    offsetSecondsRef.current = resolveCurrentSongPosition(ctx, activeLoopRef.current);
    pendingCountInRestartRef.current = null;
    stopActiveSources();
    isPlayingRef.current = false;
    setCountInState(null);
    emitPlaybackTime(offsetSecondsRef.current, true);
    setIsPlaying(false);
  }, [isLoading, duration, play, resolveCurrentSongPosition, stopActiveSources, emitPlaybackTime]);

  const stop = useCallback(
    (resetPositionSec?: number) => {
      playSessionIdRef.current += 1;
      pendingCountInRestartRef.current = null;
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
    (timeSeconds: number, nextLoop?: TrackLoopRange | null) => {
      // When a single gesture changes both, start the new sources once. Otherwise
      // the loop effect can wrap the requested time through the previous range.
      if (nextLoop !== undefined) {
        activeLoopRef.current = nextLoop;
        appliedLoopKeyRef.current = serializeLoopKey(nextLoop, countInBars);
      }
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
    [startPlaybackFrom, emitPlaybackTime, countInBars],
  );

  const nudge = useCallback((deltaSeconds: number) => {
    if (!Number.isFinite(deltaSeconds) || duration <= 0) return;
    if (isPlayingRef.current) {
      startPlaybackFrom({ nudgeSec: deltaSeconds });
    } else {
      seek(nudgeSongPosition(offsetSecondsRef.current, deltaSeconds, activeLoopRef.current, duration));
    }
  }, [duration, seek, startPlaybackFrom]);

  const setPlaybackRate = useCallback(
    (nextRate: number) => {
      const clamped = clampSongPlaybackRate(nextRate);
      if (Math.abs(clamped - playbackRateRef.current) < 0.001) return;
      const ctx = audioContextRef.current;
      playbackRateRef.current = clamped;
      setPlaybackRateState(clamped);

      if (ctx) {
        const now = ctx.currentTime;
        const prevActiveRate = activePlaybackRateRef.current;
        const oldLatencySec = getStemPipelineLatencySec(ctx, prevActiveRate);
        const newLatencySec = getStemPipelineLatencySec(ctx, clamped);
        // Exact acoustic re-anchor delta across rate transition: L_new - L_old * (r_old / r_new)
        const latencyDeltaSec = newLatencySec - oldLatencySec * (prevActiveRate / clamped);
        const pitchParam = pitchRestorerRef.current?.parameters.get('pitchRatio');
        if (pitchParam) {
          pitchParam.cancelScheduledValues(now);
          pitchParam.setTargetAtTime(1 / clamped, now, 0.015);
        }

        if (isPlayingRef.current) {
          // If a count-in restart debounce is already pending (continuous slider drag during count-in),
          // keep debouncing cleanly while preserving the exact offset and loop pass number.
          if (pendingCountInRestartRef.current) {
            const pending = pendingCountInRestartRef.current;
            if (pendingRateResyncTimerRef.current !== null) {
              window.clearTimeout(pendingRateResyncTimerRef.current);
            }
            pendingRateResyncTimerRef.current = window.setTimeout(() => {
              pendingRateResyncTimerRef.current = null;
              if (!isPlayingRef.current || !audioContextRef.current) return;
              offsetSecondsRef.current = pending.offset;
              startPlaybackFrom(pending.offset, undefined, true, pending.passNumber);
            }, 120);
            return;
          }

          const activeNodes = activeNodesRef.current;
          const loopPasses = loopPassesRef.current;
          const loopPlan = loopCountInPlanRef.current;
          const activeLoop = activeLoopRef.current;
          const hasLoopPasses = loopPasses.length > 0 && loopPlan !== null && activeLoop !== null;

          // Case 1: Repeated count-in loop mode
          if (hasLoopPasses) {
            const reanchor = reanchorLoopPassesForRateChange(
              loopPasses,
              now,
              prevActiveRate,
              clamped,
              activeLoop.endTime,
              loopPlan,
              latencyDeltaSec,
            );

            if (reanchor?.wasInCountIn) {
              // Currently inside a count-in: silence stale-tempo clicks immediately and restart
              // a fresh count-in at the new tempo once slider drags settle.
              const target = { offset: reanchor.currentSongPos, passNumber: reanchor.passNumber };
              pendingCountInRestartRef.current = target;
              stopActiveSources();
              pendingRateResyncTimerRef.current = window.setTimeout(() => {
                pendingRateResyncTimerRef.current = null;
                if (!isPlayingRef.current || !audioContextRef.current) return;
                offsetSecondsRef.current = target.offset;
                startPlaybackFrom(target.offset, undefined, true, target.passNumber);
              }, 120);
              return;
            }

            if (reanchor) {
              // Immediately re-anchor the active pass & drop any pre-scheduled future Pass 2 so
              // stale `songEndAt` clicks NEVER fire early while slowing down the song.
              const droppedPasses = loopPasses.filter((p) => p.passNumber !== reanchor.passNumber);
              loopPasses.splice(0, loopPasses.length, ...reanchor.passes);
              activePlaybackRateRef.current = clamped;
              offsetSecondsRef.current = reanchor.currentSongPos;

              // Stop any pre-scheduled future pass stem sources immediately so they never leak.
              if (activeNodes?.passSources) {
                for (const dropped of droppedPasses) {
                  const futureSources = activeNodes.passSources.get(dropped.passNumber);
                  if (futureSources) {
                    for (const src of futureSources) {
                      try {
                        src.stop();
                        src.disconnect();
                      } catch {
                        // Already stopped.
                      }
                    }
                    activeNodes.passSources.delete(dropped.passNumber);
                  }
                }
              }

              // Cancel any pre-scheduled future count-in clicks on `countInGain` right now.
              const oldCountIn = countInGainRef.current;
              if (oldCountIn) {
                countInGainRef.current = null;
                try {
                  rampGainSmoothly(oldCountIn.gain, now, 0, 0.01);
                  window.setTimeout(() => {
                    try {
                      oldCountIn.disconnect();
                    } catch {
                      // Already disconnected.
                    }
                  }, 20);
                } catch {
                  try {
                    oldCountIn.disconnect();
                  } catch {
                    // Already disconnected.
                  }
                }
              }

              if (activeNodes) {
                for (const source of activeNodes.sources) {
                  try {
                    source.playbackRate.setValueAtTime(clamped, now);
                  } catch {
                    // Ignore if source already ended.
                  }
                }
              }
              beatSchedulerRef.current?.setPlaybackRate(
                clamped,
                now + latencyDeltaSec,
                reanchor.currentSongPos,
              );

              if (pendingRateResyncTimerRef.current !== null) {
                window.clearTimeout(pendingRateResyncTimerRef.current);
                pendingRateResyncTimerRef.current = null;
              }

              const targetPass = reanchor.passNumber;
              const newSongEndAt = reanchor.passes[0]!.songEndAt;
              const launchAtPosition = (pos: number) => {
                // If essentially at loop end, transition cleanly into the next pass's count-in
                // instead of playing a 50ms stub past `loop.endTime`.
                if (pos >= activeLoop.endTime - 0.03) {
                  offsetSecondsRef.current = activeLoop.startTime;
                  startPlaybackFrom(activeLoop.startTime, undefined, true, targetPass + 1);
                } else {
                  offsetSecondsRef.current = pos;
                  startPlaybackFrom(pos, undefined, false, targetPass);
                }
              };

              // Rebuild immediately if EITHER the old source's hardcoded `stop()` deadline is imminent
              // OR speeding up brought the new loop end within 0.25s.
              if (
                (activePassStopAudioTimeRef.current > 0 &&
                  now >= activePassStopAudioTimeRef.current - 0.2) ||
                newSongEndAt - now <= 0.25
              ) {
                launchAtPosition(reanchor.currentSongPos);
                return;
              }

              pendingRateResyncTimerRef.current = window.setTimeout(() => {
                pendingRateResyncTimerRef.current = null;
                const liveCtx = audioContextRef.current;
                if (!isPlayingRef.current || !liveCtx) return;
                const pos = resolveCurrentSongPosition(liveCtx, activeLoopRef.current);
                launchAtPosition(pos);
              }, 120);
              return;
            }
          }

          // Case 2: Non-loop playback currently inside its initial count-in (explicitly checked via
          // `nonLoopCountInEndAtRef`, never `now < startedAtContextTimeRef`, so WSOLA latency
          // re-anchoring during active song playback never triggers a phantom count-in).
          const inNonLoopCountIn =
            nonLoopCountInEndAtRef.current > 0 && now < nonLoopCountInEndAtRef.current;
          if (inNonLoopCountIn) {
            const target = { offset: offsetSecondsRef.current, passNumber: 1 };
            pendingCountInRestartRef.current = target;
            stopActiveSources();
            pendingRateResyncTimerRef.current = window.setTimeout(() => {
              pendingRateResyncTimerRef.current = null;
              if (!isPlayingRef.current || !audioContextRef.current) return;
              startPlaybackFrom(target.offset, undefined, true, target.passNumber);
            }, 120);
            return;
          }

          // Case 3: Non-loop active audio playback (or loop without count-in)
          if (activeNodes) {
            // Zero-glitch in-place AudioParam speed change (no source teardown, no silence gap, no playhead jump)
            const currentPos = resolveCurrentSongPosition(ctx, activeLoopRef.current);
            const anchorTime = now + latencyDeltaSec;
            offsetSecondsRef.current = currentPos;
            startedAtContextTimeRef.current = anchorTime;
            activePlaybackRateRef.current = clamped;
            for (const source of activeNodes.sources) {
              try {
                source.playbackRate.setValueAtTime(clamped, now);
              } catch {
                // Ignore if source already ended.
              }
            }
            beatSchedulerRef.current?.setPlaybackRate(clamped, anchorTime, currentPos);
          }
        }
      }
    },
    [getStemPipelineLatencySec, resolveCurrentSongPosition, startPlaybackFrom, stopActiveSources],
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

  const resetStem = useCallback((stemId: string) => {
    setMixState((prev) => {
      if (!prev[stemId]) return prev;
      return { ...prev, [stemId]: { volume: 1, isMuted: false, isSolo: false } };
    });
  }, []);

  const resetMix = useCallback(() => {
    setMixState((prev) => {
      const next: Record<string, TrackMixState> = {};
      for (const stem of stemsRef.current) {
        next[stem.id] = { volume: 1, isMuted: false, isSolo: false };
      }
      for (const key of Object.keys(prev)) {
        if (!next[key]) {
          next[key] = { volume: 1, isMuted: false, isSolo: false };
        }
      }
      return next;
    });
    setMasterVolume(1.0);
  }, [setMasterVolume]);

  const getMasterRms = useCallback((): number => {
    const analyser = masterAnalyserRef.current;
    const buf = masterAnalyserBufRef.current;
    if (!analyser || !buf || !isPlayingRef.current) return 0;
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i += 1) {
      const s = buf[i]!;
      sumSq += s * s;
    }
    return Math.sqrt(sumSq / buf.length);
  }, []);

  const getDecodedBuffers = useCallback(() => decodedRef.current?.audio.buffers ?? {}, []);

  return {
    getDecodedBuffers,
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
    nudge,
    setMasterVolume,
    setPlaybackRate,
    setVolume,
    toggleMute,
    toggleSolo,
    resetStem,
    resetMix,
    setGuitarMode,
    getMasterRms,
    ensureAudioOutputBus,
  };
}

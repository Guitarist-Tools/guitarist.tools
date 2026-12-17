import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getSharedAudioContext, unlockAudioContextSynchronously } from '../audio/audioContext';
import { computePitchRestorerLatencySec, createPitchPreservingNode } from './pitchPreservingWorkletSource';
import { mapElapsedToSongPosition } from './trackLoopMath';

export type TranscriptionPositionListener = (positionSeconds: number) => void;

interface PlaybackOptions {
  buffer: AudioBuffer | null;
  duration?: number;
  savedPosition: number;
  start: number;
  end: number;
  loop: boolean;
  speed: number;
}

function disposePitch(node: AudioWorkletNode | null) {
  node?.port.postMessage({ type: 'dispose' });
  node?.disconnect();
}

/** Loop on the audio thread. Live ticks publish via `subscribePosition` without re-rendering React trees. */
export function useTranscriptionAudio({ buffer, duration = buffer?.duration, savedPosition, start, end, loop, speed }: PlaybackOptions) {
  const [position, setPosition] = useState(savedPosition);
  const [checkpoint, setCheckpoint] = useState(savedPosition);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const [seekId, setSeekId] = useState(0);

  const positionRef = useRef(savedPosition);
  const listenersRef = useRef<Set<TranscriptionPositionListener>>(new Set());

  const notifyListeners = useCallback((next: number) => {
    listenersRef.current.forEach((listener) => listener(next));
  }, []);

  // Adopt a synced playhead before the next paused checkpoint can overwrite it.
  // A local playback checkpoint must never restart the running audio clock.
  if (checkpoint !== savedPosition) {
    setCheckpoint(savedPosition);
    if (!playing) setPosition(savedPosition);
  }

  useLayoutEffect(() => {
    if (playing) return;
    positionRef.current = position;
    notifyListeners(position);
  }, [playing, position, notifyListeners]);

  const getPosition = useCallback(() => positionRef.current, []);

  const subscribePosition = useCallback((listener: TranscriptionPositionListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const seek = useCallback((time: number) => {
    if (!Number.isFinite(time)) return;
    const clamped = Math.max(0, Math.min(time, duration ?? time));
    positionRef.current = clamped;
    notifyListeners(clamped);
    setPosition(clamped);
    setSeekId(id => id + 1);
  }, [duration, notifyListeners]);

  const pause = useCallback(() => {
    setPosition(positionRef.current);
    setPlaying(false);
  }, []);

  const play = useCallback(() => {
    if (!buffer) return;
    unlockAudioContextSynchronously(getSharedAudioContext());
    setError(false);
    setPlaying(true);
  }, [buffer]);

  useEffect(() => {
    if (!playing || !buffer) return;
    let cancelled = false;
    let frame = 0;
    let source: AudioBufferSourceNode | undefined;
    let pitch: AudioWorkletNode | null = null;
    let cleanupVisibility: (() => void) | null = null;

    const begin = async (audio: AudioBuffer) => {
      const ctx = getSharedAudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
        if (cancelled) return;
      }
      const rate = Math.max(0.25, Math.min(2, speed));
      if (rate !== 1) {
        pitch = await createPitchPreservingNode(ctx, rate, 'transcription');
        if (cancelled) return disposePitch(pitch);
        // Never offer a slowed, detuned recording for transcription.
        if (!pitch) throw new Error('Pitch preservation unavailable');
        pitch.connect(ctx.destination);
      }

      // The same file decoded at another sample rate can be a few frames shorter.
      const last = Math.min(audio.duration, duration ?? audio.duration);
      const limit = Math.min(end, last);
      const range = loop && limit > start ? { startTime: start, endTime: limit } : null;
      let offset = positionRef.current;
      if (range && (offset < start || offset >= limit)) offset = start;
      if (offset >= last) offset = 0;
      if (offset !== positionRef.current) {
        positionRef.current = offset;
        notifyListeners(offset);
      }
      source = ctx.createBufferSource();
      source.buffer = audio;
      source.playbackRate.value = rate;
      if (range) {
        source.loop = true;
        source.loopStart = start;
        source.loopEnd = limit;
      }
      source.connect(pitch ?? ctx.destination);
      const origin = ctx.currentTime;
      source.start(origin, offset);
      const latency = computePitchRestorerLatencySec(rate, ctx.sampleRate, 'transcription');
      const isHidden = () => typeof document !== 'undefined' && document.hidden;
      const tick = () => {
        if (cancelled) return;
        const elapsed = Math.max(0, ctx.currentTime - origin - latency) * rate;
        const { songTime } = mapElapsedToSongPosition(offset, elapsed, range);
        const next = Math.min(last, songTime);
        positionRef.current = next;
        notifyListeners(next);
        if (songTime >= last) {
          frame = 0;
          setPosition(last);
          setPlaying(false);
        } else if (isHidden()) {
          frame = 0;
        } else {
          frame = requestAnimationFrame(tick);
        }
      };
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        const onVis = () => {
          if (cancelled) return;
          if (document.hidden) {
            if (frame) {
              cancelAnimationFrame(frame);
              frame = 0;
            }
          } else if (!frame) {
            tick();
          }
        };
        document.addEventListener('visibilitychange', onVis);
        cleanupVisibility = () => document.removeEventListener('visibilitychange', onVis);
      }
      if (!isHidden()) {
        frame = requestAnimationFrame(tick);
      }
    };

    void begin(buffer).catch(() => {
      if (!cancelled) {
        setError(true);
        pause();
      }
    });
    return () => {
      cancelled = true;
      cleanupVisibility?.();
      cleanupVisibility = null;
      cancelAnimationFrame(frame);
      try {
        source?.stop();
      } catch {
        // Ignore InvalidStateError if the source already ended or never started.
      }
      source?.disconnect();
      disposePitch(pitch);
    };
  }, [buffer, duration, playing, loop, start, end, speed, seekId, pause, notifyListeners]);

  return {
    position,
    getPosition,
    subscribePosition,
    playing: playing && !!buffer,
    play,
    pause,
    seek,
    error,
  };
}

import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { getSharedAudioContext, unlockAudioContextSynchronously } from '../audio/audioContext';
import { computePitchRestorerLatencySec, createPitchPreservingNode } from './pitchPreservingWorkletSource';
import { mapElapsedToSongPosition } from './trackLoopMath';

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

/** Loop on the audio thread. The paint clock only reads the audible position for TAB and waveform. */
export function useTranscriptionAudio({ buffer, duration = buffer?.duration, savedPosition, start, end, loop, speed }: PlaybackOptions) {
  const [position, setPosition] = useState(savedPosition);
  const [checkpoint, setCheckpoint] = useState(savedPosition);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const [seekId, setSeekId] = useState(0);

  // Adopt a synced playhead before the next paused checkpoint can overwrite it.
  // A local playback checkpoint must never restart the running audio clock.
  if (checkpoint !== savedPosition) {
    setCheckpoint(savedPosition);
    if (!playing) setPosition(savedPosition);
  }
  const readPosition = useEffectEvent(() => position);
  const seek = useCallback((time: number) => {
    if (!Number.isFinite(time)) return;
    setPosition(Math.max(0, Math.min(time, duration ?? time)));
    setSeekId(id => id + 1);
  }, [duration]);
  const pause = useCallback(() => setPlaying(false), []);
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
      let offset = readPosition();
      if (range && (offset < start || offset >= limit)) offset = start;
      if (offset >= last) offset = 0;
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
      const tick = () => {
        const elapsed = Math.max(0, ctx.currentTime - origin - latency) * rate;
        const { songTime } = mapElapsedToSongPosition(offset, elapsed, range);
        setPosition(Math.min(last, songTime));
        if (songTime >= last) pause();
        else frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };

    void begin(buffer).catch(() => {
      if (!cancelled) {
        setError(true);
        pause();
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      try {
        source?.stop();
      } catch {
        // Ignore InvalidStateError if the source already ended or never started.
      }
      source?.disconnect();
      disposePitch(pitch);
    };
  }, [buffer, duration, playing, loop, start, end, speed, seekId, pause]);

  return { position, playing: playing && !!buffer, play, pause, seek, error };
}

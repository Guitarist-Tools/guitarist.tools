import { getSharedAudioContext } from '../audio/audioContext';
import { createPitchPreservingNode } from '../tracks/pitchPreservingWorkletSource';
import { DEMO_SONG_META, type DemoStemId } from './landingSongData';

const DEMO_STEM_IDS: readonly DemoStemId[] = [
  'vocals',
  'drums',
  'bass',
  'lead_guitar',
  'rhythm_guitar',
];

export interface SongAudioState {
  readonly isPlaying: boolean;
  readonly isLoading: boolean;
  readonly currentSec: number;
  readonly durationSec: number;
  readonly speedPct: number;
  readonly masterVolPct: number;
  readonly stemVols: Readonly<Record<DemoStemId, number>>;
}

type StateListener = (state: SongAudioState) => void;

let ctx: AudioContext | null = null;
let decodedStems: Record<DemoStemId, AudioBuffer> | null = null;
let loadPromise: Promise<Record<DemoStemId, AudioBuffer>> | null = null;

let stemGains: Record<DemoStemId, GainNode> | null = null;
let masterGain: GainNode | null = null;
let transportGate: GainNode | null = null;
let pitchNode: AudioWorkletNode | null = null;
let limiter: DynamicsCompressorNode | null = null;
let pitchReadyPromise: Promise<void> | null = null;

let activeSources: AudioBufferSourceNode[] = [];
let endTimerId: number | null = null;
let playSessionId = 0;

let isPlaying = false;
let isLoading = false;
let durationSec: number = DEMO_SONG_META.durationSec;
let speedPct = 100;
let masterVolPct = 100;
const stemVols: Record<DemoStemId, number> = {
  vocals: 100,
  drums: 100,
  bass: 100,
  lead_guitar: 100,
  rhythm_guitar: 100,
};

let anchorSongSec = 0;
let anchorCtxTime = 0;

const listeners = new Set<StateListener>();

function resolveStemUrl(id: DemoStemId): string {
  const base = import.meta.env.BASE_URL || './';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}demo-song/${id}.mp3`;
}

export function getDemoSongCurrentSec(): number {
  if (!isPlaying || !ctx) return anchorSongSec;
  const elapsed = Math.max(0, ctx.currentTime - anchorCtxTime);
  const pos = anchorSongSec + elapsed * (speedPct / 100);
  return Math.min(durationSec, Math.max(0, pos));
}

export function getDemoSongState(): SongAudioState {
  return {
    isPlaying,
    isLoading,
    currentSec: getDemoSongCurrentSec(),
    durationSec,
    speedPct,
    masterVolPct,
    stemVols: { ...stemVols },
  };
}

function emitState(): void {
  const snap = getDemoSongState();
  listeners.forEach((fn) => fn(snap));
}

export function subscribeDemoSongAudio(listener: StateListener): () => void {
  listeners.add(listener);
  listener(getDemoSongState());
  return () => {
    listeners.delete(listener);
  };
}

function ensureAudioGraph(): AudioContext {
  if (!ctx) {
    ctx = getSharedAudioContext();
  }
  if (!stemGains || !masterGain || !transportGate || !limiter) {
    masterGain = ctx.createGain();
    masterGain.gain.value = masterVolPct / 100;

    transportGate = ctx.createGain();
    transportGate.gain.value = 0;

    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 6;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;

    masterGain.connect(transportGate);
    transportGate.connect(limiter);
    limiter.connect(ctx.destination);

    const gains = {} as Record<DemoStemId, GainNode>;
    for (const id of DEMO_STEM_IDS) {
      const g = ctx.createGain();
      g.gain.value = stemVols[id] / 100;
      g.connect(masterGain);
      gains[id] = g;
    }
    stemGains = gains;

    // Attach our WSOLA pitch-preserving worklet asynchronously so Speed changes keep original pitch
    const targetCtx = ctx;
    pitchReadyPromise = createPitchPreservingNode(targetCtx, speedPct / 100).then((node) => {
      if (!node || !masterGain || !transportGate || !limiter) return;
      pitchNode = node;
      try {
        transportGate.disconnect(limiter);
      } catch {
        // Ignore if already disconnected
      }
      transportGate.connect(pitchNode);
      pitchNode.connect(limiter);
      const ratioParam = pitchNode.parameters.get('pitchRatio');
      ratioParam?.setValueAtTime(1 / (speedPct / 100), targetCtx.currentTime);
    });
  }
  return ctx;
}

async function ensureStemsLoaded(): Promise<Record<DemoStemId, AudioBuffer>> {
  if (decodedStems) return decodedStems;
  if (loadPromise) return loadPromise;

  const audioCtx = ensureAudioGraph();
  isLoading = true;
  emitState();

  loadPromise = Promise.all(
    DEMO_STEM_IDS.map(async (id) => {
      const res = await fetch(resolveStemUrl(id));
      if (!res.ok) throw new Error(`Failed to fetch stem ${id} (${res.status})`);
      const bytes = await res.arrayBuffer();
      const buffer = await audioCtx.decodeAudioData(bytes);
      return [id, buffer] as const;
    }),
  )
    .then((entries) => {
      const map = {} as Record<DemoStemId, AudioBuffer>;
      let maxDur: number = DEMO_SONG_META.durationSec;
      for (const [id, buf] of entries) {
        map[id] = buf;
        if (buf.duration > 0) maxDur = Math.min(maxDur, buf.duration);
      }
      decodedStems = map;
      durationSec = maxDur;
      isLoading = false;
      emitState();
      return map;
    })
    .catch((err) => {
      loadPromise = null;
      isLoading = false;
      emitState();
      throw err;
    });

  return loadPromise;
}

function clearEndTimer(): void {
  if (endTimerId !== null) {
    window.clearTimeout(endTimerId);
    endTimerId = null;
  }
}

function stopActiveSources(smoothFade = true): void {
  clearEndTimer();
  const sources = activeSources;
  activeSources = [];
  if (sources.length === 0) return;

  const now = ctx?.currentTime ?? 0;
  if (transportGate && ctx && smoothFade) {
    transportGate.gain.cancelScheduledValues(now);
    transportGate.gain.setValueAtTime(transportGate.gain.value, now);
    transportGate.gain.linearRampToValueAtTime(0, now + 0.012);
  }

  const stopAt = smoothFade && ctx ? now + 0.016 : now;
  for (const src of sources) {
    try {
      src.stop(stopAt);
    } catch {
      // Ignore already-stopped source
    }
  }
}

function scheduleEndTimer(session: number): void {
  clearEndTimer();
  const remainingSongSec = Math.max(0, durationSec - getDemoSongCurrentSec());
  const remainingRealMs = (remainingSongSec / (speedPct / 100)) * 1000;
  endTimerId = window.setTimeout(() => {
    endTimerId = null;
    if (session !== playSessionId || !isPlaying) return;
    stopDemoSong();
  }, Math.max(20, Math.ceil(remainingRealMs) + 40));
}

export async function playDemoSong(): Promise<void> {
  const session = ++playSessionId;
  const audioCtx = ensureAudioGraph();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  let stems: Record<DemoStemId, AudioBuffer>;
  try {
    [stems] = await Promise.all([ensureStemsLoaded(), pitchReadyPromise]);
  } catch {
    return;
  }
  if (session !== playSessionId || !ctx || !stemGains || !transportGate) return;
  if (ctx.state !== 'running') {
    await ctx.resume();
  }
  if (session !== playSessionId || !ctx || !stemGains || !transportGate) return;

  stopActiveSources(false);

  const startOffset = anchorSongSec >= durationSec - 0.08 ? 0 : Math.max(0, anchorSongSec);
  const rate = speedPct / 100;
  const startAt = ctx.currentTime + 0.04;

  const ratioParam = pitchNode?.parameters.get('pitchRatio');
  ratioParam?.setValueAtTime(1 / rate, startAt);

  transportGate.gain.cancelScheduledValues(ctx.currentTime);
  transportGate.gain.setValueAtTime(0, startAt);
  transportGate.gain.linearRampToValueAtTime(1, startAt + 0.012);

  const created: AudioBufferSourceNode[] = [];
  for (const id of DEMO_STEM_IDS) {
    const buf = stems[id];
    const gain = stemGains[id];
    if (!buf || !gain) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, startAt);
    src.connect(gain);
    src.start(startAt, startOffset);
    created.push(src);
  }

  activeSources = created;
  anchorSongSec = startOffset;
  anchorCtxTime = startAt;
  isPlaying = true;
  scheduleEndTimer(session);
  emitState();
}

export function pauseDemoSong(): void {
  if (!isPlaying && !isLoading) return;
  playSessionId++;
  anchorSongSec = getDemoSongCurrentSec();
  isPlaying = false;
  stopActiveSources(true);
  emitState();
}

export function stopDemoSong(): void {
  playSessionId++;
  isPlaying = false;
  anchorSongSec = 0;
  stopActiveSources(true);
  emitState();
}

export async function toggleDemoSongPlay(): Promise<void> {
  if (isPlaying) {
    pauseDemoSong();
    return;
  }
  await playDemoSong();
}

export function setDemoSongSpeedPct(nextPct: number): void {
  const clamped = Math.max(50, Math.min(125, Math.round(nextPct)));
  if (clamped === speedPct) return;

  if (isPlaying && ctx) {
    const now = ctx.currentTime;
    anchorSongSec = getDemoSongCurrentSec();
    anchorCtxTime = now;
    speedPct = clamped;
    const rate = clamped / 100;
    for (const src of activeSources) {
      src.playbackRate.setValueAtTime(rate, now);
    }
    const ratioParam = pitchNode?.parameters.get('pitchRatio');
    ratioParam?.setValueAtTime(1 / rate, now);
    scheduleEndTimer(playSessionId);
  } else {
    speedPct = clamped;
  }
  emitState();
}

export function setDemoSongMasterVolPct(nextPct: number): void {
  const clamped = Math.max(0, Math.min(100, Math.round(nextPct)));
  masterVolPct = clamped;
  if (masterGain && ctx) {
    masterGain.gain.setTargetAtTime(clamped / 100, ctx.currentTime, 0.015);
  }
  emitState();
}

export function setDemoSongStemVolPct(stemId: DemoStemId, nextPct: number): void {
  const clamped = Math.max(0, Math.min(150, Math.round(nextPct)));
  stemVols[stemId] = clamped;
  const gain = stemGains?.[stemId];
  if (gain && ctx) {
    gain.gain.setTargetAtTime(clamped / 100, ctx.currentTime, 0.015);
  }
  emitState();
}

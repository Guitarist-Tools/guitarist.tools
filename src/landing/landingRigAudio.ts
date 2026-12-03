import { TabPlaybackEngine } from '../audio/guitarSynth';
import { clonePedalboardConfig, RIG_PRESETS } from '../domain/pedalboard';

export type NamEngineStatus = {
  state: 'idle' | 'loading' | 'ready' | 'error';
  message?: string;
};

type StatusListener = (status: NamEngineStatus) => void;

let sharedEngine: TabPlaybackEngine | null = null;
let currentStatus: NamEngineStatus = { state: 'idle' };
const statusListeners = new Set<StatusListener>();

function emitStatus(next: NamEngineStatus): void {
  currentStatus = next;
  statusListeners.forEach((fn) => fn(next));
}

function ensureEngine(): TabPlaybackEngine {
  if (sharedEngine) return sharedEngine;
  const preset = RIG_PRESETS.find((p) => p.id === 'metal-5153') ?? RIG_PRESETS[0]!;
  const board = clonePedalboardConfig(preset.build());

  const engine = new TabPlaybackEngine();
  engine.onNamStatus = (status) => emitStatus(status);
  engine.configure({
    bars: [],
    baseBpm: 120,
    speedRatio: 1.0,
    pedalboard: board,
    volume: 0.85,
    loopEnabled: false,
    loopRange: null,
  });
  sharedEngine = engine;
  return engine;
}

export function subscribeRigAudioStatus(listener: StatusListener): () => void {
  statusListeners.add(listener);
  listener(currentStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

/** Lazily warms up the Modern Metal (EVH 5150 III + Mesa 4×12 + TS808) NAM engine. */
export function preloadDistortionRig(): void {
  ensureEngine();
}

/** Plays the high-gain distorted metal riff through the real EVH 5150 III NAM + Mesa 4×12 IR chain. */
export async function playDistortionRiff(): Promise<void> {
  const engine = ensureEngine();
  await engine.auditionMetalRiff();
}

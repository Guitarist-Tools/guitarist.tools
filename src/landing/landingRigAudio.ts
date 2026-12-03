import { TabPlaybackEngine } from '../audio/guitarSynth';
import { loadCabinetIrBytes, loadNamModelJson } from '../audio/namLibraryDb';
import { clonePedalboardConfig, RIG_PRESETS } from '../domain/pedalboard';
import type { TabBar } from '../domain/tabModel';

export type NamEngineStatus = {
  state: 'idle' | 'loading' | 'ready' | 'error';
  message?: string;
};

type StatusListener = (status: NamEngineStatus) => void;

let sharedEngine: TabPlaybackEngine | null = null;
let prefetchStarted = false;
let currentStatus: NamEngineStatus = { state: 'idle' };
const statusListeners = new Set<StatusListener>();

function emitStatus(next: NamEngineStatus): void {
  currentStatus = next;
  statusListeners.forEach((fn) => fn(next));
}

function getDistortionBoard() {
  const preset = RIG_PRESETS.find((p) => p.id === 'metal-5153') ?? RIG_PRESETS[0]!;
  return clonePedalboardConfig(preset.build());
}

function ensureEngine(): TabPlaybackEngine {
  if (sharedEngine) return sharedEngine;
  const engine = new TabPlaybackEngine();
  engine.onNamStatus = (status) => emitStatus(status);
  engine.configure({
    bars: [],
    baseBpm: 96,
    speedRatio: 1.0,
    pedalboard: getDistortionBoard(),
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

/** Lazily warms up the Modern Metal (EVH 5150 III + Mesa 4×12 + TS808) NAM engine & fetches its assets. */
export function preloadDistortionRig(): void {
  ensureEngine();
  if (prefetchStarted) return;
  prefetchStarted = true;
  const board = getDistortionBoard();
  if (board.nam.activeProfileId) {
    void loadNamModelJson(board.nam.activeProfileId).catch(() => undefined);
  }
  if (board.nam.activeIrId) {
    void loadCabinetIrBytes(board.nam.activeIrId).catch(() => undefined);
  }
}

/** Plays the high-gain distorted metal riff through the real EVH 5150 III NAM + Mesa 4×12 IR chain. */
export async function playDistortionRiff(): Promise<void> {
  const engine = ensureEngine();
  engine.stop();
  engine.onCursor = null;
  engine.onEnded = null;
  await engine.auditionMetalRiff();
}

/** Plays the visible demo tab phrase through the selected Modern Metal NAM rig without looping. */
export function playDemoTab(
  bars: readonly TabBar[],
  baseBpm: number,
  onCursor: (barIndex: number, stepInBar: number) => void,
  onEnded: () => void,
): void {
  const engine = ensureEngine();
  engine.stop();
  engine.onCursor = (barIndex, stepInBar) => onCursor(barIndex, stepInBar);
  engine.onEnded = () => onEnded();
  engine.configure({
    bars: [...bars],
    baseBpm,
    speedRatio: 1.0,
    pedalboard: getDistortionBoard(),
    volume: 0.85,
    loopEnabled: false,
    loopRange: null,
  });
  engine.start({ bar: 0, step: 0 }, { skipCountIn: true });
}

/** Immediately stops tab playback and silences the pedalboard output gate. */
export function stopDemoTab(): void {
  if (!sharedEngine) return;
  sharedEngine.onCursor = null;
  sharedEngine.onEnded = null;
  sharedEngine.stop();
}

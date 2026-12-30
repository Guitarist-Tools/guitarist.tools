import { useSyncExternalStore } from 'react';
import type { PedalboardConfig, SavedRigPreset } from '../domain/pedalboard';
import { DEFAULT_OUTPUT_VOLUME_PCT } from './liveMonitorMath';
import { getSharedNativeLiveRig, type NativeLiveRigSnapshot } from './nativeLiveRig';
import { isTauriRuntime } from './nativeRhythmBridge';

export type SelectRigOutcome = 'live' | 'awaiting-headphones' | 'error' | 'web' | 'bypassed';

export interface ActivateGlobalRigOptions {
  /** When false, skips re-calling `engine.start()` if the engine is already in `'error'` for the same rig. */
  readonly retryIfError?: boolean;
}

export interface LiveRigEngineAdapter {
  getSnapshot(): NativeLiveRigSnapshot;
  subscribe(listener: () => void): () => void;
  start(board: PedalboardConfig): Promise<void>;
  syncBoard(board: PedalboardConfig): Promise<void>;
  confirmHeadphones(options?: { readonly dontShowAgain?: boolean }): void;
  setOutputVolumePct?(pct: number): void;
  stop(): Promise<void>;
}

export interface SongLiveRigState {
  /** Selected saved rig ID, or `null` when Bypass (amp modeler / direct interface) is active. */
  readonly selectedRigId: string | null;
  readonly rigSnapshot: NativeLiveRigSnapshot;
}

/**
 * Shared singleton controller keeping live NAM play-through running seamlessly across
 * the Songs library and active Song Mixer (both Desktop and Mobile), with instant Bypass.
 */
export class SongLiveRigController {
  private readonly engine: LiveRigEngineAdapter;
  private readonly isNative: () => boolean;
  private selectedRigId: string | null = null;
  private pendingStart: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private externalStopListeners = new Set<() => void>();
  private state: SongLiveRigState;

  constructor(
    engine: LiveRigEngineAdapter = getSharedNativeLiveRig(),
    isNative: () => boolean = isTauriRuntime,
  ) {
    this.engine = engine;
    this.isNative = isNative;
    this.state = {
      selectedRigId: null,
      rigSnapshot: this.engine.getSnapshot(),
    };
    this.engine.subscribe(() => {
      this.publish();
    });
  }

  public getState = (): SongLiveRigState => this.state;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Stops NAM processing so the guitarist hears their amp modeler or audio interface directly. */
  public async selectBypass(): Promise<void> {
    const wasSelected = this.selectedRigId !== null;
    this.selectedRigId = null;
    this.pendingStart = null;
    this.publish();
    if (this.isNative() && (wasSelected || this.engine.getSnapshot().status !== 'idle')) {
      await this.engine.stop();
    }
  }

  /** Activates (or hot-swaps to) the chosen NAM rig preset without interrupting playback. */
  public async selectRig(preset: SavedRigPreset): Promise<SelectRigOutcome> {
    this.selectedRigId = preset.id;
    this.publish();
    return this.ensureStartedOrSynced(preset.board, true);
  }

  /** Activates or updates the app-wide global rig using the active rig ID and live pedalboard config. */
  public async activateGlobalRig(
    rigId: string,
    board: PedalboardConfig,
    options?: ActivateGlobalRigOptions,
  ): Promise<SelectRigOutcome> {
    const isNewSelection = this.selectedRigId !== rigId;
    this.selectedRigId = rigId;
    this.publish();
    const retryIfError = options?.retryIfError ?? isNewSelection;
    return this.ensureStartedOrSynced(board, retryIfError);
  }

  private async ensureStartedOrSynced(
    board: PedalboardConfig,
    retryIfError: boolean,
  ): Promise<SelectRigOutcome> {
    if (!this.isNative()) return 'web';

    const currentStatus = this.engine.getSnapshot().status;
    if (this.pendingStart || currentStatus === 'live' || currentStatus === 'connecting') {
      await this.engine.syncBoard(board);
      if (this.pendingStart) {
        await this.pendingStart;
      }
    } else if (currentStatus === 'error' && !retryIfError) {
      return 'error';
    } else {
      const startPromise = this.engine.start(board).finally(() => {
        if (this.pendingStart === startPromise) {
          this.pendingStart = null;
        }
      });
      this.pendingStart = startPromise;
      await startPromise;
    }

    const next = this.engine.getSnapshot();
    if (this.selectedRigId === null) return 'bypassed';
    if (next.status === 'error' || next.loadError) return 'error';
    if (next.status === 'idle') return 'bypassed';
    if (next.awaitingHeadphones) return 'awaiting-headphones';
    return 'live';
  }

  /** Confirms speaker-feedback safety on a non-interface input so output can safely unmute. */
  public confirmHeadphones(options?: { readonly dontShowAgain?: boolean }): void {
    this.engine.confirmHeadphones(options);
  }

  /** Adjusts the global live play-through output volume (`0..100%`) without altering amp gain. */
  public setOutputVolumePct(pct: number): void {
    this.engine.setOutputVolumePct?.(pct);
  }

  public subscribeExternalStop = (listener: () => void): (() => void) => {
    this.externalStopListeners.add(listener);
    return () => {
      this.externalStopListeners.delete(listener);
    };
  };

  /** Stops the song live rig (e.g. when another audio engine takes exclusive ownership). */
  public async stop(): Promise<void> {
    const wasSelected = this.selectedRigId !== null;
    if (!wasSelected && this.engine.getSnapshot().status === 'idle') {
      return;
    }
    this.selectedRigId = null;
    this.pendingStart = null;
    this.publish();
    if (wasSelected) {
      this.externalStopListeners.forEach((listener) => listener());
    }
    if (this.isNative()) {
      await this.engine.stop();
    }
  }

  private publish(): void {
    const nextSnap = this.engine.getSnapshot();
    const prev = this.state;
    const prevSnap = prev.rigSnapshot;
    const prevLatency =
      prev.selectedRigId !== null && prevSnap.status === 'live' && prevSnap.rig
        ? Math.round(prevSnap.rig.latencyMs * 10)
        : null;
    const nextLatency =
      this.selectedRigId !== null && nextSnap.status === 'live' && nextSnap.rig
        ? Math.round(nextSnap.rig.latencyMs * 10)
        : null;

    // Ignore high-frequency 8 Hz peak-meter ticks when no UI-exposed field changed.
    if (
      prev.selectedRigId === this.selectedRigId &&
      prevSnap.status === nextSnap.status &&
      prevSnap.awaitingHeadphones === nextSnap.awaitingHeadphones &&
      prevSnap.error === nextSnap.error &&
      prevSnap.loadError === nextSnap.loadError &&
      prevSnap.outputVolumePct === nextSnap.outputVolumePct &&
      prevLatency === nextLatency
    ) {
      return;
    }

    this.state = {
      selectedRigId: this.selectedRigId,
      rigSnapshot: nextSnap,
    };
    this.listeners.forEach((listener) => listener());
  }
}

const sharedSongLiveRig = new SongLiveRigController();

/** Stops any active Song Studio live NAM play-through (called before Rig Builder opens streams). */
export function stopSharedSongLiveRig(): Promise<void> {
  return sharedSongLiveRig.stop();
}

/** Activates or hot-swaps the app-wide global play-through rig from persisted PracticeData. */
export function activateGlobalLiveRig(
  rigId: string,
  board: PedalboardConfig,
  options?: ActivateGlobalRigOptions,
): Promise<SelectRigOutcome> {
  return sharedSongLiveRig.activateGlobalRig(rigId, board, options);
}

/** Switches the app-wide global play-through rig into Bypass (stopping live DSP). */
export function bypassGlobalLiveRig(): Promise<void> {
  return sharedSongLiveRig.selectBypass();
}

/** Subscribes to external stops (e.g., Tuner/Exercises taking exclusive native capture). */
export function subscribeExternalGlobalRigStop(listener: () => void): () => void {
  return sharedSongLiveRig.subscribeExternalStop(listener);
}

export interface UseLiveSongRigResult {
  readonly selectedRigId: string | null;
  readonly activeRig: SavedRigPreset | null;
  readonly isBypass: boolean;
  readonly isLive: boolean;
  readonly isConnecting: boolean;
  readonly awaitingHeadphones: boolean;
  readonly latencyMs: number | null;
  readonly outputVolumePct: number;
  readonly error: string | null;
  readonly loadError: string | null;
  readonly isNativeAvailable: boolean;
  readonly selectBypass: () => Promise<void>;
  readonly selectRig: (preset: SavedRigPreset) => Promise<SelectRigOutcome>;
  readonly confirmHeadphones: (options?: { readonly dontShowAgain?: boolean }) => void;
  readonly setOutputVolumePct: (pct: number) => void;
}

/** React hook binding Song Studio UI controls to the shared native live NAM rig engine. */
export function useLiveSongRig(savedRigs: readonly SavedRigPreset[]): UseLiveSongRigResult {
  const state = useSyncExternalStore(sharedSongLiveRig.subscribe, sharedSongLiveRig.getState);
  const activeRig = state.selectedRigId
    ? (savedRigs.find((rig) => rig.id === state.selectedRigId) ?? null)
    : null;
  const { rigSnapshot } = state;

  return {
    selectedRigId: state.selectedRigId,
    activeRig,
    isBypass: state.selectedRigId === null,
    isLive: state.selectedRigId !== null && rigSnapshot.status === 'live',
    isConnecting: state.selectedRigId !== null && rigSnapshot.status === 'connecting',
    awaitingHeadphones: state.selectedRigId !== null && rigSnapshot.awaitingHeadphones,
    latencyMs:
      state.selectedRigId !== null && rigSnapshot.status === 'live' && rigSnapshot.rig
        ? rigSnapshot.rig.latencyMs
        : null,
    outputVolumePct: rigSnapshot.outputVolumePct ?? DEFAULT_OUTPUT_VOLUME_PCT,
    error: state.selectedRigId !== null ? rigSnapshot.error : null,
    loadError: state.selectedRigId !== null ? rigSnapshot.loadError : null,
    isNativeAvailable: isTauriRuntime(),
    selectBypass: () => sharedSongLiveRig.selectBypass(),
    selectRig: (preset) => sharedSongLiveRig.selectRig(preset),
    confirmHeadphones: (options) => sharedSongLiveRig.confirmHeadphones(options),
    setOutputVolumePct: (pct) => sharedSongLiveRig.setOutputVolumePct(pct),
  };
}

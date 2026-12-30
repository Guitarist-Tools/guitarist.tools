import type { InstrumentFamily } from '../domain/modes/types';
import type { PedalboardConfig } from '../domain/pedalboard';
import {
  isIosAudioCatalog,
  reconcileInputDeviceSelection,
  reconcileOutputDeviceSelection,
  type NativeAudioRouteChangeEvent,
} from './audioRouteSync';
import {
  isLiveFeedbackWarningDismissed,
  setLiveFeedbackWarningDismissed,
} from './dismissedWarnings';
import {
  assessInputLevel,
  clampInputGateDb,
  clampOutputVolumePct,
  clampTrimDb,
  computeLoweredOsGainScalar,
  DEFAULT_INPUT_GATE_DB,
  DEFAULT_OUTPUT_VOLUME_PCT,
  normalizeInputHumFilter,
  outputVolumePctToGain,
  type InputHumFilterMode,
  type OsInputGainInfo,
} from './liveMonitorMath';
import { loadCabinetIrBytes, loadNamModelJson } from './namLibraryDb';
import {
  getDefaultNativeBufferFrames,
  IOS_DEFAULT_NATIVE_BUFFER_FRAMES,
  isIosPlatform,
  LIVE_BUFFER_OPTIONS,
} from './nativeBufferDefaults';
import {
  LIVE_RIG_INPUT_DEVICE_KEY,
  LIVE_RIG_OUTPUT_DEVICE_KEY,
  readStoredLiveRigDevices,
} from './nativeAudioDeviceSync';
import {
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  subscribeNativeAudioPrefs,
  type NativeAudioDeviceList,
} from './nativeRhythmBridge';

export { LIVE_BUFFER_OPTIONS };

/** Mirrors `LiveRigStatus` in `src-tauri/src/audio/rig/engine.rs`. */
export interface NativeRigStatus {
  running: boolean;
  driverId: string;
  inputDevice: string | null;
  outputDevice: string | null;
  inputIsInterface: boolean;
  sampleRate: number;
  bufferFrames: number;
  /** Total: interface round trip + cushion + resampling. */
  latencyMs: number;
  hardwareLatencyMs: number;
  inputHardwareLatencyMs?: number;
  outputHardwareLatencyMs?: number;
  outputStreamLatencyMs?: number;
  cushionMs: number;
  resampleMs: number;
  inputPeak: number;
  inputChannel: number;
  inputChannels: number;
  inputChannelNames: string[];
  outputPair: number;
  outputChannels: number;
  outputChannelNames: string[];
  outputOpen: boolean;
  /** True while the front-of-chain input noise gate is actively clamping noise. */
  inputGateClamping?: boolean;
  modelLoaded: boolean;
  modelSampleRate: number | null;
  underruns: number;
  dspCpuPercent?: number;
  dspCpuPeakPercent?: number;
  dspBlockCpuPercent?: number[];
  unsupportedPedals: string[];
  streamError?: string | null;
  /** Latest detected raw-DI pitch when tuner tracking is active. */
  pitch?: { midiNote: number; frequency: number; cents: number; clarity: number } | null;
  /** True while Silent Tune mute is silencing wet rig output with the tuner tap active. */
  tunerMuted?: boolean;
  osInputGain?: OsInputGainInfo | null;
}

/** Mirrors `PedalSpec` in `crates/rig-core/src/rig/pedals.rs`. */
export interface NativePedalSpec {
  type: string;
  position: string;
  params: Record<string, number>;
  voicing: InstrumentFamily;
}

/** Mirrors `RigParams` in `crates/rig-core/src/rig/chain.rs`. */
export interface NativeRigParams {
  trimDb: number;
  inputGateDb: number;
  inputHumFilter?: InputHumFilterMode;
  namEnabled: boolean;
  inputDb: number;
  outputDb: number;
  normalize: boolean;
  gateThresholdDb: number;
  eqEnabled: boolean;
  bass: number;
  mid: number;
  treble: number;
  cabEnabled: boolean;
  volume: number;
  voicing: InstrumentFamily;
}

export interface LiveRigDriverOption {
  id: string;
  label: string;
}

export interface NativeLiveRigSnapshot {
  status: 'idle' | 'connecting' | 'live' | 'error';
  error: string | null;
  rig: NativeRigStatus | null;
  /** Amp/IR load problems; the rig keeps running without them. */
  loadError: string | null;
  trimDb: number;
  inputGateDb: number;
  inputHumFilter: InputHumFilterMode;
  /** Master live play-through output volume (`0..100%`), post-amp & post-limiter. */
  outputVolumePct: number;
  osInputGain: OsInputGainInfo | null;
  inputChannel: number;
  outputPair: number;
  /** Selected driver id (`"asio:<DriverName>"` or `"wasapi"`), or `null` to auto-detect on start. */
  driver: string | null;
  /** Optional WASAPI/OS input & output device overrides (falls back to Settings → Audio Interface). */
  inputDevice: string | null;
  outputDevice: string | null;
  /** Requested buffer size; the interface may run another (see `rig.bufferFrames`). */
  bufferFrames: number;
  /** Loudest raw input peak over the last few seconds (0–1 of full scale), for the level hint. */
  heldPeak: number;
  /** Live but waiting for the user to confirm headphones on a non-interface input. */
  awaitingHeadphones: boolean;
  /** Toggles total and per-block real-time DSP load meters (Darkglass Anagram style). */
  dspMetersEnabled: boolean;
}

const LIVE_VOLUME = 0.85;
const IOS_LIVE_VOLUME = 1.0;

/** Default master live-rig volume (unity on iOS for full speaker/iRig headphone loudness). */
export function getDefaultLiveVolume(ios: boolean = isIosPlatform()): number {
  return ios ? IOS_LIVE_VOLUME : LIVE_VOLUME;
}
const POLL_MS = 125;
const STORAGE_TRIM_DB = 'gt_live_rig_trim_db';
const STORAGE_INPUT_GATE_DB = 'gt_live_rig_input_gate_db';
const STORAGE_INPUT_HUM_FILTER = 'gt_live_rig_input_hum_filter';
const STORAGE_OUTPUT_VOLUME_PCT = 'gt_live_rig_output_volume_pct';
const STORAGE_CHANNEL = 'gt_live_rig_input_channel';
const STORAGE_OUTPUT_PAIR = 'gt_live_rig_output_pair';
const STORAGE_BUFFER = 'gt_live_rig_buffer_frames';
const STORAGE_IOS_BUFFER_MIGRATED_V2 = 'gt_live_rig_ios_low_lat_v2';
const STORAGE_DRIVER = 'gt_live_rig_driver';
const STORAGE_INPUT_DEVICE = LIVE_RIG_INPUT_DEVICE_KEY;
const STORAGE_OUTPUT_DEVICE = LIVE_RIG_OUTPUT_DEVICE_KEY;
const STORAGE_DSP_METERS = 'gt_live_rig_dsp_meters';
const MAX_DSP_BLOCK_METERS = 32;
/** Polls the level hint looks back over (~4 s at POLL_MS). */
const PEAK_HOLD_POLLS = 32;

export const DEFAULT_LIVE_BUFFER = getDefaultNativeBufferFrames();

export function normalizeBufferFrames(value: number, fallback: number = DEFAULT_LIVE_BUFFER): number {
  return (LIVE_BUFFER_OPTIONS as readonly number[]).includes(value) ? value : fallback;
}

/**
 * Loads the persisted live-rig buffer size. On iOS, performs a one-time migration from legacy
 * `>= 128` frame defaults (or previously ratcheted 256/512-frame values) down to 32 frames
 * (`~0.67 ms/side` at 48 kHz) so full-duplex `RemoteIO` hits sub-10ms round-trip latency.
 */
function readInitialBufferFrames(): number {
  const stored = normalizeBufferFrames(readNumber(STORAGE_BUFFER, DEFAULT_LIVE_BUFFER));
  if (isIosPlatform()) {
    try {
      if (window.localStorage.getItem(STORAGE_IOS_BUFFER_MIGRATED_V2) !== '1') {
        window.localStorage.setItem(STORAGE_IOS_BUFFER_MIGRATED_V2, '1');
        if (stored >= 128) {
          writeNumber(STORAGE_BUFFER, IOS_DEFAULT_NATIVE_BUFFER_FRAMES);
          return IOS_DEFAULT_NATIVE_BUFFER_FRAMES;
        }
      }
    } catch {
      // Non-critical.
    }
  }
  return stored;
}

export function buildRigParams(
  board: PedalboardConfig,
  trimDb: number,
  inputGateDb: number = DEFAULT_INPUT_GATE_DB,
  inputHumFilter: InputHumFilterMode = 'off',
  outputVolumePct: number = DEFAULT_OUTPUT_VOLUME_PCT,
): NativeRigParams {
  const { nam } = board;
  return {
    trimDb: clampTrimDb(trimDb),
    inputGateDb: clampInputGateDb(inputGateDb),
    inputHumFilter: normalizeInputHumFilter(inputHumFilter),
    namEnabled: nam.enabled,
    inputDb: nam.inputDb,
    outputDb: nam.outputDb,
    normalize: nam.normalize,
    gateThresholdDb: nam.gateThresholdDb,
    eqEnabled: nam.eqEnabled,
    bass: nam.bass,
    mid: nam.mid,
    treble: nam.treble,
    cabEnabled: nam.cabEnabled,
    volume: outputVolumePctToGain(outputVolumePct, getDefaultLiveVolume()),
    voicing: board.voicing ?? 'guitar',
  };
}

/** Maps each enabled pedal ID to its fixed Rust DSP meter slot (`2..32`, matching `buildPedalSpecs`). */
export function computeDspMeterSlots(board: PedalboardConfig): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  let slot = 2;
  for (const p of board.pedals) {
    if (!p.enabled) continue;
    if (slot < MAX_DSP_BLOCK_METERS) {
      map.set(p.id, slot);
      slot += 1;
    }
  }
  return map;
}

/** Enabled pedals in signal-chain order, as the native rig takes them. */
export function buildPedalSpecs(
  board: PedalboardConfig,
  resolveNamSlotId?: (pedalId: string) => number,
): NativePedalSpec[] {
  const voicing: InstrumentFamily = board.voicing ?? 'guitar';
  const meterSlots = computeDspMeterSlots(board);
  const specs: NativePedalSpec[] = [];
  for (const p of board.pedals) {
    if (!p.enabled) continue;
    const meterSlot = meterSlots.get(p.id) ?? 0;
    if (p.type === 'nam') {
      if (!p.namProfileId) continue;
      const slotId = resolveNamSlotId?.(p.id) ?? 0;
      if (slotId <= 0) continue;
      specs.push({
        type: 'nam',
        position: p.position,
        params: {
          slotId,
          inputDb: p.params.inputDb ?? 0,
          outputDb: p.params.outputDb ?? 0,
          normalize: p.namNormalize !== false ? 1 : 0,
          ...(meterSlot >= 2 ? { meterSlot } : {}),
        },
        voicing,
      });
      continue;
    }
    specs.push({
      type: p.type,
      position: p.position,
      params: { ...p.params, ...(meterSlot >= 2 ? { meterSlot } : {}) },
      voicing,
    });
  }
  return specs;
}

/** Maps a linear peak to a 0–1 meter over -60…0 dBFS. */
export function peakToMeter(peak: number): number {
  if (!(peak > 0)) return 0;
  const db = 20 * Math.log10(peak);
  return Math.min(1, Math.max(0, (db + 60) / 60));
}

function readNumber(key: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : fallback;
  } catch {
    return fallback;
  }
}

function writeNumber(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Non-critical.
  }
}

function readOptionalString(key: string): string | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 && trimmed !== 'auto' ? trimmed : null;
  } catch {
    return null;
  }
}

function writeString(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Non-critical.
  }
}

function removeString(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Non-critical.
  }
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
  return tauriInvoke<T>(cmd, args);
}

/** Lists available live-rig drivers (ASIO drivers + WASAPI on Windows; native driver elsewhere). */
export async function listLiveRigDrivers(): Promise<LiveRigDriverOption[]> {
  return invoke<LiveRigDriverOption[]>('live_rig_list_drivers');
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

function stringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function osInputGainEqual(
  a: OsInputGainInfo | null | undefined,
  b: OsInputGainInfo | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.available === b.available &&
    a.scalar === b.scalar &&
    a.db === b.db &&
    a.minDb === b.minDb &&
    a.maxDb === b.maxDb
  );
}

function dspBlockArraysEqual(a?: readonly number[], b?: readonly number[]): boolean {
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) return false;
  for (let i = 0; i < lenA; i += 1) {
    if (Math.round((a![i] ?? 0) * 10) !== Math.round((b![i] ?? 0) * 10)) return false;
  }
  return true;
}

function haveNonPeakRigFieldsChanged(
  prev: NativeRigStatus | null,
  next: NativeRigStatus,
): boolean {
  if (!prev) return true;
  return (
    prev.running !== next.running ||
    prev.driverId !== next.driverId ||
    prev.inputDevice !== next.inputDevice ||
    prev.outputDevice !== next.outputDevice ||
    prev.inputIsInterface !== next.inputIsInterface ||
    prev.sampleRate !== next.sampleRate ||
    prev.bufferFrames !== next.bufferFrames ||
    prev.latencyMs !== next.latencyMs ||
    prev.hardwareLatencyMs !== next.hardwareLatencyMs ||
    prev.inputHardwareLatencyMs !== next.inputHardwareLatencyMs ||
    prev.outputHardwareLatencyMs !== next.outputHardwareLatencyMs ||
    prev.outputStreamLatencyMs !== next.outputStreamLatencyMs ||
    prev.cushionMs !== next.cushionMs ||
    prev.resampleMs !== next.resampleMs ||
    prev.inputChannel !== next.inputChannel ||
    prev.inputChannels !== next.inputChannels ||
    prev.outputPair !== next.outputPair ||
    prev.outputChannels !== next.outputChannels ||
    prev.outputOpen !== next.outputOpen ||
    prev.inputGateClamping !== next.inputGateClamping ||
    prev.modelLoaded !== next.modelLoaded ||
    prev.modelSampleRate !== next.modelSampleRate ||
    prev.underruns !== next.underruns ||
    Math.round(prev.dspCpuPercent ?? 0) !== Math.round(next.dspCpuPercent ?? 0) ||
    !dspBlockArraysEqual(prev.dspBlockCpuPercent, next.dspBlockCpuPercent) ||
    prev.streamError !== next.streamError ||
    !stringArraysEqual(prev.inputChannelNames, next.inputChannelNames) ||
    !stringArraysEqual(prev.outputChannelNames, next.outputChannelNames) ||
    !stringArraysEqual(prev.unsupportedPedals, next.unsupportedPedals) ||
    !osInputGainEqual(prev.osInputGain, next.osInputGain)
  );
}

function shouldPublishHeldPeak(
  prevHeldPeak: number,
  nextHeldPeak: number,
  trimDb: number,
): boolean {
  const prevAlert = assessInputLevel(prevHeldPeak, trimDb);
  const nextAlert = assessInputLevel(nextHeldPeak, trimDb);
  const isHotOrClip = nextAlert.status === 'hot' || nextAlert.status === 'clipping';
  const wasHotOrClip = prevAlert.status === 'hot' || prevAlert.status === 'clipping';
  if (!isHotOrClip && !wasHotOrClip) return false;
  return prevAlert.status !== nextAlert.status || prevAlert.adjustDb !== nextAlert.adjustDb;
}

/** Decodes an IR at the engine's rate (the browser resamples it) and returns channel 0. */
async function decodeIrAt(bytes: ArrayBuffer, sampleRate: number): Promise<number[]> {
  const ctx = new OfflineAudioContext(1, 1, sampleRate);
  const buf = await ctx.decodeAudioData(bytes.slice(0));
  return Array.from(buf.getChannelData(0));
}

/**
 * Desktop live rig controller: starts the native engine, keeps it in step with the pedalboard,
 * and polls its status for the meter. Audio never passes through the webview.
 */
export class NativeLiveRig {
  private snapshot: NativeLiveRigSnapshot = {
    status: 'idle',
    error: null,
    rig: null,
    loadError: null,
    trimDb: clampTrimDb(readNumber(STORAGE_TRIM_DB, 0)),
    inputGateDb: clampInputGateDb(readNumber(STORAGE_INPUT_GATE_DB, DEFAULT_INPUT_GATE_DB)),
    inputHumFilter: normalizeInputHumFilter(readOptionalString(STORAGE_INPUT_HUM_FILTER)),
    outputVolumePct: clampOutputVolumePct(
      readNumber(STORAGE_OUTPUT_VOLUME_PCT, DEFAULT_OUTPUT_VOLUME_PCT),
    ),
    osInputGain: null,
    inputChannel: Math.max(0, Math.round(readNumber(STORAGE_CHANNEL, 0))),
    outputPair: Math.max(0, Math.round(readNumber(STORAGE_OUTPUT_PAIR, 0))),
    driver: readOptionalString(STORAGE_DRIVER),
    inputDevice: readOptionalString(STORAGE_INPUT_DEVICE),
    outputDevice: readOptionalString(STORAGE_OUTPUT_DEVICE),
    bufferFrames: readInitialBufferFrames(),
    heldPeak: 0,
    awaitingHeadphones: false,
    dspMetersEnabled: readOptionalString(STORAGE_DSP_METERS) === '1',
  };
  private listeners = new Set<() => void>();
  private meterListeners = new Set<(peak: number) => void>();
  private board: PedalboardConfig | null = null;
  private loadedModelId: string | null | undefined = undefined;
  private loadedIrKey: string | null | undefined = undefined;
  private sentPedalsSig: string | undefined = undefined;
  private readonly namSlotIds = new Map<string, number>();
  private nextNamSlotId = 1;
  private readonly loadedNamSlots = new Map<number, string>();
  private readonly rustNamSlotIds = new Set<number>();
  private pollId: number | null = null;
  private pollVisibilityUnsub: (() => void) | null = null;
  private persistPrefsTimerId: number | null = null;
  private syncInFlight = false;
  private pendingSyncBoard: PedalboardConfig | null = null;
  private osGainWriteInFlight = false;
  private pendingOsGainWrite: { scalar: number; deviceName?: string | null } | null = null;
  private micOutputAllowed = false;
  private recentPeaks: number[] = [];
  private session = 0;
  private meterOnly = false;
  private meterPeak = 0;
  private liveInputPeak = 0;
  private syncingSharedPrefs = false;
  private opChain: Promise<void> = Promise.resolve();

  constructor() {
    subscribeNativeAudioPrefs(() => {
      if (this.syncingSharedPrefs) return;
      const stored = readStoredLiveRigDevices();
      const inputChanged = stored.inputDevice !== this.snapshot.inputDevice;
      const outputChanged = stored.outputDevice !== this.snapshot.outputDevice;
      if (!inputChanged && !outputChanged) return;
      this.update({
        ...(inputChanged ? { inputDevice: stored.inputDevice } : {}),
        ...(outputChanged ? { outputDevice: stored.outputDevice } : {}),
      });
      if (this.snapshot.status === 'live') {
        void this.reopenStreamsLive();
      }
    });
  }

  private syncSharedAudioPrefs(patch: {
    inputDevice?: string | null;
    outputDevice?: string | null;
  }): void {
    this.syncingSharedPrefs = true;
    try {
      saveNativeAudioPrefs(patch);
    } finally {
      this.syncingSharedPrefs = false;
    }
  }

  private enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opChain.then(fn, fn);
    this.opChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  public getSnapshot = (): NativeLiveRigSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Subscribes to high-frequency input peak updates without triggering full snapshot React re-renders. */
  public subscribeMeter = (listener: (peak: number) => void): (() => void) => {
    this.meterListeners.add(listener);
    return () => this.meterListeners.delete(listener);
  };

  private emitMeter(peak: number): void {
    this.meterListeners.forEach((listener) => listener(peak));
  }

  /** Returns the latest live guitar input peak (0–1), whether play-through or silent metering is active. */
  public getLiveInputPeak(): number {
    if (this.snapshot.status === 'live') {
      return this.liveInputPeak;
    }
    return this.meterOnly ? this.meterPeak : 0;
  }

  /**
   * Starts silent input-only metering (output stays closed, zero NAM DSP) so features like
   * Song Auto-Balance can read an external amp modeler's USB level while the rig is in Bypass.
   */
  public startMeterOnly(): Promise<void> {
    return this.enqueueOp(async () => {
      if (
        this.snapshot.status === 'live' ||
        this.snapshot.status === 'connecting' ||
        this.meterOnly
      ) {
        return;
      }
      const session = ++this.session;
      this.meterOnly = true;
      this.meterPeak = 0;
      try {
        const prefs = loadNativeAudioPrefs();
        await this.openStreams(
          this.snapshot.inputDevice ?? prefs.inputDevice,
          this.snapshot.outputDevice ?? prefs.outputDevice,
          true,
        );
        if (session !== this.session) {
          // A stop/start superseded this in-flight meter startup; avoid leaking a native stream.
          if (this.snapshot.status === 'idle' && !this.meterOnly) {
            await invoke('live_rig_stop').catch(() => {});
          }
          return;
        }
        await invoke('live_rig_set_output_open', { open: false });
        this.startVisibilityAwarePolling(
          () => {
            void invoke<NativeRigStatus>('live_rig_status')
              .then((rig) => {
                if (session !== this.session || !this.meterOnly) return;
                if (!rig.running) {
                  this.meterOnly = false;
                  this.meterPeak = 0;
                  this.emitMeter(0);
                  this.stopPolling();
                  return;
                }
                if (rig.inputPeak !== this.meterPeak) {
                  this.meterPeak = rig.inputPeak;
                  this.emitMeter(rig.inputPeak);
                }
              })
              .catch(() => {
                // Missed poll only delays peak update.
              });
          },
          () => session === this.session && this.meterOnly,
        );
      } catch {
        if (session === this.session) {
          this.meterOnly = false;
          this.meterPeak = 0;
        }
      }
    });
  }

  /** Stops silent input-only metering without disturbing an active play-through rig. */
  public stopMeterOnly(): Promise<void> {
    return this.enqueueOp(async () => {
      if (!this.meterOnly) return;
      this.session++;
      this.meterOnly = false;
      this.meterPeak = 0;
      this.emitMeter(0);
      this.stopPolling();
      try {
        await invoke('live_rig_stop');
      } catch {
        // Ignore cleanup errors when stopping silent meter.
      }
    });
  }

  public start(board: PedalboardConfig): Promise<void> {
    this.board = board;
    return this.enqueueOp(async () => {
      const session = ++this.session;
      this.stopPolling();
      this.meterOnly = false;
      this.meterPeak = 0;
      this.liveInputPeak = 0;
      this.loadedModelId = undefined;
      this.loadedIrKey = undefined;
      this.sentPedalsSig = undefined;
      this.loadedNamSlots.clear();
      this.recentPeaks = [];
      const activeBoard = this.board ?? board;
      this.update({
        status: 'connecting',
        error: null,
        loadError: null,
        awaitingHeadphones: false,
        heldPeak: 0,
      });
      try {
        const prefs = loadNativeAudioPrefs();
        const prefHeal: { inputDevice?: string | null; outputDevice?: string | null } = {};
        if (this.snapshot.inputDevice && this.snapshot.inputDevice !== prefs.inputDevice) {
          prefHeal.inputDevice = this.snapshot.inputDevice;
        }
        if (this.snapshot.outputDevice && this.snapshot.outputDevice !== prefs.outputDevice) {
          prefHeal.outputDevice = this.snapshot.outputDevice;
        }
        if (Object.keys(prefHeal).length > 0) {
          this.syncSharedAudioPrefs(prefHeal);
        }
        await invoke('live_rig_set_params', {
          params: this.buildSnapshotParams(activeBoard),
        });
        const rig = await this.openStreams(
          this.snapshot.inputDevice ?? prefs.inputDevice,
          this.snapshot.outputDevice ?? prefs.outputDevice,
          false,
        );
        if (session !== this.session) {
          if (this.snapshot.status === 'idle' && !this.meterOnly) {
            await invoke('live_rig_stop').catch(() => {});
          }
          return;
        }
        const safe =
          rig.inputIsInterface || this.micOutputAllowed || isLiveFeedbackWarningDismissed();
        if (safe) await invoke('live_rig_set_output_open', { open: true });
        if (this.snapshot.dspMetersEnabled) {
          await invoke('live_rig_set_dsp_block_meters', { enabled: true }).catch(() => {});
        }
        const activeDriver = rig.driverId || this.snapshot.driver;
        const iosSyncedOutput = this.syncIosActiveOutput(rig);
        this.liveInputPeak = rig.inputPeak;
        this.emitMeter(rig.inputPeak);
        this.update({
          status: 'live',
          rig,
          osInputGain: rig.osInputGain ?? this.snapshot.osInputGain,
          driver: activeDriver,
          outputDevice: iosSyncedOutput,
          awaitingHeadphones: !safe,
        });
        this.startPolling(session);
        await this.syncBoard(this.board ?? activeBoard);
      } catch (err) {
        if (session !== this.session) return;
        this.liveInputPeak = 0;
        this.emitMeter(0);
        this.update({ status: 'error', error: errorText(err), rig: null });
      }
    });
  }

  public stop(): Promise<void> {
    this.session++;
    this.meterOnly = false;
    this.meterPeak = 0;
    this.liveInputPeak = 0;
    this.micOutputAllowed = false;
    this.stopPolling();
    this.emitMeter(0);
    // Enqueue `live_rig_stop` BEFORE notifying subscribers so any subscriber that reacts to
    // `status: 'idle'` (e.g. Song Auto-Balance starting silent metering) always chains AFTER stop.
    const pendingStop = this.enqueueOp(async () => {
      try {
        await invoke('live_rig_stop');
      } catch (err) {
        this.update({ status: 'error', error: errorText(err) });
      }
    });
    this.update({ status: 'idle', rig: null, awaitingHeadphones: false, loadError: null });
    return pendingStop;
  }

  /**
   * Changes the driver (e.g. a specific ASIO driver or WASAPI). While live this reopens only
   * the streams and replays the rig state.
   */
  public async setDriver(driver: string): Promise<void> {
    const next = driver.trim() || null;
    if (next) writeString(STORAGE_DRIVER, next);
    this.update({ driver: next });
    if (this.snapshot.status !== 'live') return;
    await this.reopenStreamsLive();
  }

  /**
   * Changes the WASAPI/OS input device. While live this reopens only the streams.
   */
  public async setInputDevice(device: string | null): Promise<void> {
    const next = device?.trim() || null;
    if (next) writeString(STORAGE_INPUT_DEVICE, next);
    else removeString(STORAGE_INPUT_DEVICE);
    this.syncSharedAudioPrefs({ inputDevice: next });
    this.update({ inputDevice: next });
    if (this.snapshot.status !== 'live') return;
    await this.reopenStreamsLive();
  }

  /**
   * Changes the WASAPI/OS output device. While live this reopens only the streams.
   */
  public async setOutputDevice(device: string | null): Promise<void> {
    const next = device?.trim() || null;
    if (next) writeString(STORAGE_OUTPUT_DEVICE, next);
    else removeString(STORAGE_OUTPUT_DEVICE);
    this.syncSharedAudioPrefs({ outputDevice: next });
    this.update({ outputDevice: next });
    if (this.snapshot.status !== 'live') return;
    await this.reopenStreamsLive();
  }

  /**
   * Reconciles stored input/output selections with a fresh OS audio device catalog or native
   * route-change event (e.g., user changed output from iRig to iPhone Speakers in iOS Settings).
   */
  public reconcileAudioCatalog(
    catalog: NativeAudioDeviceList,
    routeEvent?: NativeAudioRouteChangeEvent | null,
  ): void {
    const nextOutput = reconcileOutputDeviceSelection(this.snapshot.outputDevice, catalog, routeEvent);
    const nextInput = reconcileInputDeviceSelection(this.snapshot.inputDevice, catalog, routeEvent);
    const outputChanged = nextOutput !== this.snapshot.outputDevice;
    const inputChanged = nextInput !== this.snapshot.inputDevice;

    const patch: Partial<NativeLiveRigSnapshot> = {};
    if (outputChanged) {
      if (nextOutput) writeString(STORAGE_OUTPUT_DEVICE, nextOutput);
      else removeString(STORAGE_OUTPUT_DEVICE);
      patch.outputDevice = nextOutput;
    }
    if (inputChanged) {
      if (nextInput) writeString(STORAGE_INPUT_DEVICE, nextInput);
      else removeString(STORAGE_INPUT_DEVICE);
      patch.inputDevice = nextInput;
    }
    if (this.snapshot.rig && (outputChanged || inputChanged)) {
      patch.rig = {
        ...this.snapshot.rig,
        ...(outputChanged ? { outputDevice: nextOutput } : {}),
        ...(inputChanged ? { inputDevice: nextInput } : {}),
      };
    }
    if (Object.keys(patch).length > 0) {
      this.update(patch);
    }

    const prefs = loadNativeAudioPrefs();
    const sharedPatch: { inputDevice?: string | null; outputDevice?: string | null } = {};
    if ((outputChanged || routeEvent || isIosAudioCatalog(catalog)) && prefs.outputDevice !== nextOutput) {
      if (outputChanged || prefs.outputDevice) {
        sharedPatch.outputDevice = nextOutput;
      }
    }
    if (inputChanged && prefs.inputDevice !== nextInput) {
      sharedPatch.inputDevice = nextInput;
    }
    if (Object.keys(sharedPatch).length > 0) {
      this.syncSharedAudioPrefs(sharedPatch);
    }
  }

  /**
   * Changes the buffer size. While live this reopens only the streams: the engine keeps the rig
   * (settings, model, IR, pedals) and the output reopens without asking again.
   * Persists to storage only after the streams open cleanly so an unstable buffer never traps startup.
   */
  public async setBufferFrames(frames: number): Promise<void> {
    const bufferFrames = normalizeBufferFrames(frames);
    if (this.snapshot.status !== 'live') {
      writeNumber(STORAGE_BUFFER, bufferFrames);
      this.update({ bufferFrames });
      return;
    }
    this.update({ bufferFrames });
    const reopened = await this.reopenStreamsLive();
    if (reopened) {
      // Persist the user's requested target rather than a transiently inflated OS buffer
      // (e.g., iOS AVAudioSession briefly stepping up during route negotiation).
      writeNumber(STORAGE_BUFFER, bufferFrames);
    }
  }

  private reopenStreamsLive(): Promise<boolean> {
    return this.enqueueOp(async () => {
      const session = this.session;
      try {
        const prefs = loadNativeAudioPrefs();
        const rig = await this.openStreams(
          this.snapshot.inputDevice ?? prefs.inputDevice,
          this.snapshot.outputDevice ?? prefs.outputDevice,
          false,
        );
        if (session !== this.session) {
          if (this.snapshot.status === 'idle' && !this.meterOnly) {
            await invoke('live_rig_stop').catch(() => {});
          }
          return false;
        }
        const safe =
          rig.inputIsInterface || this.micOutputAllowed || isLiveFeedbackWarningDismissed();
        await invoke('live_rig_set_output_open', { open: safe });
        const iosSyncedOutput = this.syncIosActiveOutput(rig);
        this.liveInputPeak = rig.inputPeak;
        this.emitMeter(rig.inputPeak);
        this.update({
          rig,
          osInputGain: rig.osInputGain ?? this.snapshot.osInputGain,
          driver: rig.driverId || this.snapshot.driver,
          outputDevice: iosSyncedOutput,
          awaitingHeadphones: !safe,
          error: null,
        });
        return true;
      } catch (err) {
        if (session !== this.session) return false;
        this.stopPolling();
        this.liveInputPeak = 0;
        this.emitMeter(0);
        this.update({ status: 'error', error: errorText(err), rig: null });
        return false;
      }
    });
  }

  private openStreams(
    inputDevice: string | null,
    outputDevice: string | null,
    meterOnly = false,
  ): Promise<NativeRigStatus> {
    return invoke<NativeRigStatus>('live_rig_start', {
      config: {
        inputDevice,
        outputDevice,
        bufferFrames: this.snapshot.bufferFrames,
        inputChannel: this.snapshot.inputChannel,
        outputPair: this.snapshot.outputPair,
        driver: this.snapshot.driver,
        meterOnly,
      },
    });
  }

  public confirmHeadphones(options?: { readonly dontShowAgain?: boolean }): void {
    if (options?.dontShowAgain === true) {
      setLiveFeedbackWarningDismissed(true);
    }
    this.micOutputAllowed = true;
    this.update({ awaitingHeadphones: false });
    void invoke('live_rig_set_output_open', { open: true });
  }

  private buildSnapshotParams(board: PedalboardConfig): NativeRigParams {
    return buildRigParams(
      board,
      this.snapshot.trimDb,
      this.snapshot.inputGateDb,
      this.snapshot.inputHumFilter,
      this.snapshot.outputVolumePct,
    );
  }

  private pushLiveParams(): void {
    if (this.board && this.snapshot.status === 'live') {
      void invoke('live_rig_set_params', {
        params: this.buildSnapshotParams(this.board),
      });
    }
  }

  private persistSlidersNow(): void {
    writeNumber(STORAGE_TRIM_DB, this.snapshot.trimDb);
    writeNumber(STORAGE_INPUT_GATE_DB, this.snapshot.inputGateDb);
    writeNumber(STORAGE_OUTPUT_VOLUME_PCT, this.snapshot.outputVolumePct);
  }

  private schedulePersistTrimGate(): void {
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      this.persistSlidersNow();
      return;
    }
    if (this.persistPrefsTimerId !== null) {
      window.clearTimeout(this.persistPrefsTimerId);
    }
    this.persistPrefsTimerId = window.setTimeout(() => {
      this.persistPrefsTimerId = null;
      this.persistSlidersNow();
    }, 180);
  }

  public setTrimDb(db: number): void {
    const trimDb = clampTrimDb(db);
    const heldPeak = this.recentPeaks.length > 0 ? Math.max(...this.recentPeaks) : this.snapshot.heldPeak;
    this.update({
      trimDb,
      ...(shouldPublishHeldPeak(this.snapshot.heldPeak, heldPeak, trimDb) ? { heldPeak } : {}),
    });
    this.schedulePersistTrimGate();
    this.pushLiveParams();
  }

  public setInputGateDb(db: number): void {
    const inputGateDb = clampInputGateDb(db);
    this.update({ inputGateDb });
    this.schedulePersistTrimGate();
    this.pushLiveParams();
  }

  public setOutputVolumePct(pct: number): void {
    const outputVolumePct = clampOutputVolumePct(pct);
    this.update({ outputVolumePct });
    this.schedulePersistTrimGate();
    this.pushLiveParams();
  }

  public setInputHumFilter(mode: InputHumFilterMode): void {
    const inputHumFilter = normalizeInputHumFilter(mode);
    writeString(STORAGE_INPUT_HUM_FILTER, inputHumFilter);
    this.update({ inputHumFilter });
    this.pushLiveParams();
  }

  public async refreshOsInputGain(deviceName?: string | null): Promise<OsInputGainInfo | null> {
    try {
      const target = deviceName?.trim() || this.snapshot.rig?.inputDevice || this.snapshot.inputDevice || null;
      const info = await invoke<OsInputGainInfo>('live_rig_get_os_input_gain', { deviceName: target });
      this.update({ osInputGain: info });
      return info;
    } catch {
      return null;
    }
  }

  public async setOsInputGain(scalar: number, deviceName?: string | null): Promise<OsInputGainInfo | null> {
    if (!Number.isFinite(scalar)) return null;
    const clamped = Math.min(1, Math.max(0, scalar));
    const current = this.snapshot.osInputGain ?? this.snapshot.rig?.osInputGain ?? null;
    if (current?.available) {
      const estimatedDb =
        current.minDb !== null && current.maxDb !== null && current.maxDb > current.minDb
          ? current.minDb + clamped * (current.maxDb - current.minDb)
          : current.db;
      this.recentPeaks = [];
      this.update({
        osInputGain: { ...current, scalar: clamped, db: estimatedDb },
        heldPeak: 0,
      });
    }
    if (this.osGainWriteInFlight) {
      this.pendingOsGainWrite = { scalar: clamped, deviceName };
      return this.snapshot.osInputGain;
    }
    this.osGainWriteInFlight = true;
    let lastInfo: OsInputGainInfo | null = null;
    let next: { scalar: number; deviceName?: string | null } | null = { scalar: clamped, deviceName };
    try {
      while (next) {
        this.pendingOsGainWrite = null;
        const target =
          next.deviceName?.trim() || this.snapshot.rig?.inputDevice || this.snapshot.inputDevice || null;
        try {
          lastInfo = await invoke<OsInputGainInfo>('live_rig_set_os_input_gain', {
            deviceName: target,
            scalar: next.scalar,
          });
        } catch {
          lastInfo = null;
        }
        next = this.pendingOsGainWrite;
      }
      if (lastInfo) {
        this.recentPeaks = [];
        this.update({ osInputGain: lastInfo, heldPeak: 0 });
      }
      return lastInfo;
    } finally {
      this.osGainWriteInFlight = false;
    }
  }

  public async lowerOsInputGain(reduceDb: number, deviceName?: string | null): Promise<OsInputGainInfo | null> {
    const current = this.snapshot.osInputGain ?? this.snapshot.rig?.osInputGain ?? null;
    if (!current?.available) return null;
    const nextScalar = computeLoweredOsGainScalar(current, reduceDb);
    return this.setOsInputGain(nextScalar, deviceName);
  }

  public setInputChannel(channel: number): void {
    const inputChannel = Math.max(0, Math.round(channel));
    writeNumber(STORAGE_CHANNEL, inputChannel);
    this.update({ inputChannel });
    if (this.snapshot.status === 'live') void invoke('live_rig_set_input_channel', { channel: inputChannel });
  }

  public setOutputPair(pair: number): void {
    const outputPair = Math.max(0, Math.round(pair));
    writeNumber(STORAGE_OUTPUT_PAIR, outputPair);
    this.update({ outputPair });
    if (this.snapshot.status === 'live') void invoke('live_rig_set_output_pair', { pair: outputPair });
  }

  public setDspMetersEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    try {
      window.localStorage.setItem(STORAGE_DSP_METERS, next ? '1' : '0');
    } catch {
      // Non-critical.
    }
    this.update({ dspMetersEnabled: next });
    if (this.snapshot.status === 'live') {
      void invoke('live_rig_set_dsp_block_meters', { enabled: next }).catch(() => {});
    }
  }

  /** Sends what changed: amp parameters always; pedals, model and IR only when they change (latest-wins coalesced). */
  public async syncBoard(board: PedalboardConfig): Promise<void> {
    this.board = board;
    if (this.snapshot.status !== 'live' || !this.snapshot.rig) return;
    if (this.syncInFlight) {
      this.pendingSyncBoard = board;
      return;
    }
    this.syncInFlight = true;
    try {
      let nextBoard: PedalboardConfig | null = board;
      while (nextBoard) {
        this.pendingSyncBoard = null;
        await this.flushBoardToNative(nextBoard);
        nextBoard = this.pendingSyncBoard;
      }
    } finally {
      this.syncInFlight = false;
    }
  }

  private getOrAssignNamSlotId(pedalId: string): number {
    const existing = this.namSlotIds.get(pedalId);
    if (existing !== undefined) return existing;
    const id = this.nextNamSlotId++;
    this.namSlotIds.set(pedalId, id);
    return id;
  }

  private async flushBoardToNative(board: PedalboardConfig): Promise<void> {
    if (this.snapshot.status !== 'live' || !this.snapshot.rig) return;
    const session = this.session;
    const sampleRate = this.snapshot.rig.sampleRate;
    try {
      await invoke('live_rig_set_params', {
        params: this.buildSnapshotParams(board),
      });

      // Sync mono NAM pedal slots before sending the pedal chain so newly added blocks have weights ready.
      const activeNamPedals = board.pedals.filter(
        (p) => p.type === 'nam' && p.enabled && Boolean(p.namProfileId),
      );
      const activeSlotIds = new Set<number>();
      for (const pedal of activeNamPedals) {
        const slotId = this.getOrAssignNamSlotId(pedal.id);
        activeSlotIds.add(slotId);
        const profileId = pedal.namProfileId!;
        const quality = pedal.namQualityTier ?? 'full';
        const slotKey = `${profileId}@${quality}`;
        if (this.loadedNamSlots.get(slotId) !== slotKey) {
          const loaded = await loadNamModelJson(profileId);
          if (!loaded) {
            throw new Error(
              `The selected NAM capture (${pedal.namProfileName ?? profileId}) could not be found.`,
            );
          }
          if (session !== this.session) return;
          await invoke('live_rig_load_nam_slot', { slotId, modelJson: loaded.json, quality });
          if (session !== this.session) return;
          this.loadedNamSlots.set(slotId, slotKey);
          this.rustNamSlotIds.add(slotId);
        }
      }
      for (const loadedSlotId of Array.from(this.rustNamSlotIds)) {
        if (!activeSlotIds.has(loadedSlotId)) {
          await invoke('live_rig_load_nam_slot', { slotId: loadedSlotId, modelJson: null });
          if (session !== this.session) return;
          this.loadedNamSlots.delete(loadedSlotId);
          this.rustNamSlotIds.delete(loadedSlotId);
        }
      }

      const pedals = buildPedalSpecs(board, (id) => this.getOrAssignNamSlotId(id));
      const pedalsSig = JSON.stringify(pedals);
      if (pedalsSig !== this.sentPedalsSig) {
        await invoke('live_rig_set_pedals', { pedals });
        if (session !== this.session) return;
        this.sentPedalsSig = pedalsSig;
      }
      const modelId = board.nam.enabled ? board.nam.activeProfileId : null;
      const modelQuality = board.nam.qualityTier ?? 'full';
      const modelKey = modelId ? `${modelId}@${modelQuality}` : null;
      if (modelKey !== this.loadedModelId) {
        const loaded = modelId ? await loadNamModelJson(modelId) : null;
        if (modelId && !loaded) throw new Error('The selected amp capture could not be found.');
        if (session !== this.session) return;
        await invoke('live_rig_load_model', { modelJson: loaded?.json ?? null, quality: modelQuality });
        if (session !== this.session) return;
        this.loadedModelId = modelKey;
      }
      const irId = board.nam.cabEnabled ? board.nam.activeIrId : null;
      const irKey = irId && sampleRate > 0 ? `${irId}@${sampleRate}` : null;
      if ((irId === null && this.loadedIrKey !== null) || (irKey !== null && irKey !== this.loadedIrKey)) {
        const bytes = irId ? await loadCabinetIrBytes(irId) : null;
        if (irId && !bytes) throw new Error('The selected cabinet IR could not be found.');
        const samples = bytes ? await decodeIrAt(bytes, sampleRate) : null;
        if (session !== this.session) return;
        await invoke('live_rig_set_ir', { samples, sampleRate: sampleRate > 0 ? sampleRate : 48_000 });
        if (session !== this.session) return;
        this.loadedIrKey = irKey;
      }
      if (this.snapshot.loadError) this.update({ loadError: null });
    } catch (err) {
      if (session === this.session) this.update({ loadError: errorText(err) });
    }
  }

  private startVisibilityAwarePolling(
    pollOnce: () => void,
    isActive: () => boolean,
  ): void {
    this.stopPolling();
    if (typeof window === 'undefined' || typeof window.setInterval !== 'function') return;

    const beginInterval = () => {
      if (this.pollId !== null || !isActive()) return;
      this.pollId = window.setInterval(pollOnce, POLL_MS);
    };

    if (!isDocumentHidden()) {
      beginInterval();
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const onVisibilityChange = () => {
        if (!isActive()) {
          this.stopPolling();
          return;
        }
        if (isDocumentHidden()) {
          if (this.pollId !== null) {
            window.clearInterval(this.pollId);
            this.pollId = null;
          }
          return;
        }
        if (this.pollId === null) {
          pollOnce();
          beginInterval();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      this.pollVisibilityUnsub = () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }
  }

  private handleLiveStatusPoll(session: number, rig: NativeRigStatus): void {
    if (session !== this.session) return;
    if (!rig.running) {
      this.stopPolling();
      this.liveInputPeak = 0;
      this.emitMeter(0);
      this.update({
        status: 'error',
        error: rig.streamError ?? 'Audio stream stopped unexpectedly. Try selecting a larger buffer size.',
        rig: null,
      });
      return;
    }

    if (rig.inputPeak !== this.liveInputPeak) {
      this.liveInputPeak = rig.inputPeak;
      this.emitMeter(rig.inputPeak);
    }

    const prevRig = this.snapshot.rig;
    const prevRate = prevRig?.sampleRate ?? 0;
    this.recentPeaks.push(rig.inputPeak);
    if (this.recentPeaks.length > PEAK_HOLD_POLLS) this.recentPeaks.shift();
    const nextHeldPeak = Math.max(...this.recentPeaks);
    // Do NOT ratchet `STORAGE_BUFFER` upward when the OS temporarily delivers a larger
    // slice (e.g. iOS screen-dim or WKWebView mixing): keep the user's low-latency target
    // intact while `rig.bufferFrames` reflects the live running frame count.
    const iosSyncedOutput = this.syncIosActiveOutput(rig);
    const dismissed = isLiveFeedbackWarningDismissed();
    if (!rig.outputOpen && dismissed) {
      void invoke('live_rig_set_output_open', { open: true });
    }
    const safe = rig.inputIsInterface || this.micOutputAllowed || dismissed || rig.outputOpen;

    const patch: Partial<NativeLiveRigSnapshot> = {};
    if (haveNonPeakRigFieldsChanged(prevRig, rig)) {
      patch.rig = rig;
    }
    if (
      rig.osInputGain &&
      !this.osGainWriteInFlight &&
      !osInputGainEqual(rig.osInputGain, this.snapshot.osInputGain)
    ) {
      patch.osInputGain = rig.osInputGain;
    }
    if (shouldPublishHeldPeak(this.snapshot.heldPeak, nextHeldPeak, this.snapshot.trimDb)) {
      patch.heldPeak = nextHeldPeak;
    }
    if (iosSyncedOutput !== this.snapshot.outputDevice) {
      patch.outputDevice = iosSyncedOutput;
    }
    if (!safe && !this.snapshot.awaitingHeadphones) {
      patch.awaitingHeadphones = true;
    }
    if (Object.keys(patch).length > 0) {
      this.update(patch);
    }
    if (rig.sampleRate > 0 && prevRate > 0 && rig.sampleRate !== prevRate && this.board) {
      void this.syncBoard(this.board);
    }
  }

  private startPolling(session: number): void {
    const pollOnce = () => {
      void invoke<NativeRigStatus>('live_rig_status')
        .then((rig) => this.handleLiveStatusPoll(session, rig))
        .catch(() => {
          // A missed poll only delays the meter.
        });
    };
    this.startVisibilityAwarePolling(pollOnce, () => session === this.session);
  }

  private stopPolling(): void {
    if (this.pollId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.pollId);
      this.pollId = null;
    }
    this.pollVisibilityUnsub?.();
    this.pollVisibilityUnsub = null;
  }

  private syncIosActiveOutput(rig: NativeRigStatus): string | null {
    const nextOutput =
      rig.driverId === 'ios-remoteio' && rig.outputDevice
        ? rig.outputDevice
        : this.snapshot.outputDevice;
    if (nextOutput !== this.snapshot.outputDevice) {
      if (nextOutput) writeString(STORAGE_OUTPUT_DEVICE, nextOutput);
      else removeString(STORAGE_OUTPUT_DEVICE);
      this.syncSharedAudioPrefs({ outputDevice: nextOutput });
    }
    return nextOutput;
  }

  private update(patch: Partial<NativeLiveRigSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }
}

let sharedNativeLiveRigInstance: NativeLiveRig | null = null;

/** Returns the single app-wide native live rig controller shared across Rig Builder, Songs, and AppShell. */
export function getSharedNativeLiveRig(): NativeLiveRig {
  if (!sharedNativeLiveRigInstance) {
    sharedNativeLiveRigInstance = new NativeLiveRig();
  }
  return sharedNativeLiveRigInstance;
}

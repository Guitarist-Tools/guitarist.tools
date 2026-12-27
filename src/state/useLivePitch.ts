import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSharedAudioContext } from '../audio/audioContext';
import { getWebChannelOptions, type WebInputChannelMode } from '../audio/channelSelection';
import {
  filterVisibleAudioDevices,
  formatAudioDeviceOptionLabel,
  getAudioDeviceDisplayName,
} from '../audio/audioDeviceFormatting';
import { getDefaultExerciseBufferFrames } from '../audio/nativeBufferDefaults';
import { resolveExerciseAudioDevices } from '../audio/nativeAudioDeviceSync';
import { deriveAudioInputConfig } from '../domain/dspConfig';
import { NOTES } from '../domain/music';
import { PracticeContext } from './practiceContext';

const LIVE_PITCH_UI_THROTTLE_MS = 50;
import {
  clampMonitorGain,
  configureLiveRigTuner,
  configureNativeAudioTuner,
  getLiveRigTunerSnapshot,
  hydrateNativeAudioPrefsFromDesktop,
  isTauriRuntime,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  setLiveRigTunerActive,
  setLiveRigTunerMute,
  startNativeAudioEngine,
  stopNativeAudioEngine,
  subscribeNativeAudioEvents,
  subscribeNativeAudioPrefs,
  updateNativeAudioParams,
} from '../audio/nativeRhythmBridge';
import type { PolyTunerEngineConfig, PolyTunerSnapshot } from '../audio/polyTunerTypes';
import { getSharedNativeLiveRig } from '../audio/nativeLiveRig';
import { tunerEngine } from '../audio/tunerEngine';

export interface LivePitchDeviceOption {
  readonly id: string;
  readonly label: string;
}

export interface LivePitchChannelOption {
  readonly value: string;
  readonly label: string;
}

export interface LivePitchReadout {
  readonly midiNote: number | null;
  readonly noteName: string | null;
  readonly frequency: number;
  readonly cents: number;
  readonly inputLevel: number;
}

export interface LivePitchState {
  isConnecting: boolean;
  isListening: boolean;
  midiNote: number | null;
  noteName: string | null;
  frequency: number;
  cents: number;
  inputLevel: number;
  driverLabel: string | null;
  inputLatencyMs: number;
  error: string | null;
  devices: readonly LivePitchDeviceOption[];
  selectedDeviceId: string;
  channelMode: string;
  channelOptions: readonly LivePitchChannelOption[];
  canMonitor: boolean;
  monitorEnabled: boolean;
  monitorGain: number;
  selectDevice: (deviceId: string) => void;
  setChannelMode: (mode: string) => void;
  setMonitorEnabled: (enabled: boolean) => void;
  setMonitorGain: (gain: number) => void;
  retry: () => void;
  getReadout: () => LivePitchReadout;
  subscribeReadout: (listener: (readout: LivePitchReadout) => void) => () => void;
  polySnapshot?: PolyTunerSnapshot | null;
  usingLiveRigTap?: boolean;
  silentTuneMuted?: boolean;
  setSilentTuneMuted?: (muted: boolean) => void;
  configurePolyTuner?: (cfg: PolyTunerEngineConfig) => void;
}

export interface LivePitchCallbacks {
  subscribeOnly?: boolean;
  /** Enables polyphonic Rust/WASM DSP + zero-drop LiveRigEngine pre-gate tap when available. */
  polyTuner?: boolean;
  onPitchSample?: (midiNote: number, compensatedAtMs: number, frequencyHz: number) => void;
  onPickOnset?: (compensatedAtMs: number, peak: number) => void;
  onAudioFrame?: (samples: Float32Array, sampleRate: number, compensatedAtMs: number) => void;
}

interface LivePitchDataState {
  isConnecting: boolean;
  isListening: boolean;
  midiNote: number | null;
  noteName: string | null;
  frequency: number;
  cents: number;
  inputLevel: number;
  driverLabel: string | null;
  inputLatencyMs: number;
  error: string | null;
  devices: readonly LivePitchDeviceOption[];
  selectedDeviceId: string;
  channelMode: string;
  channelOptions: readonly LivePitchChannelOption[];
  canMonitor: boolean;
  monitorEnabled: boolean;
  monitorGain: number;
}

const IDLE_READOUT: LivePitchReadout = {
  midiNote: null,
  noteName: null,
  frequency: 0,
  cents: 0,
  inputLevel: 0,
};

function areReadoutsEqual(a: LivePitchReadout, b: LivePitchReadout): boolean {
  return (
    a.midiNote === b.midiNote &&
    a.noteName === b.noteName &&
    a.frequency === b.frequency &&
    a.cents === b.cents &&
    a.inputLevel === b.inputLevel
  );
}

const IDLE_DATA: LivePitchDataState = {
  isConnecting: false,
  isListening: false,
  midiNote: null,
  noteName: null,
  frequency: 0,
  cents: 0,
  inputLevel: 0,
  driverLabel: null,
  inputLatencyMs: 0,
  error: null,
  devices: [],
  selectedDeviceId: '',
  channelMode: 'auto',
  channelOptions: [],
  canMonitor: false,
  monitorEnabled: false,
  monitorGain: 1,
};

const NATIVE_CHANNEL_OPTIONS: readonly LivePitchChannelOption[] = [
  { value: 'auto', label: 'Auto (Strongest)' },
  { value: 'ch1-2', label: 'Ch 1–2 (Main / Hi-Z)' },
  { value: 'ch3-4', label: 'Ch 3–4 (Dry DI)' },
  { value: 'ch1', label: 'Ch 1 Only' },
  { value: 'ch2', label: 'Ch 2 Only' },
  { value: 'ch3', label: 'Ch 3 Only' },
  { value: 'ch4', label: 'Ch 4 Only' },
];

function getNativeChannelOptions(channelCount: number): readonly LivePitchChannelOption[] {
  if (channelCount <= 1) return [];
  if (channelCount === 2) {
    return [
      { value: 'auto', label: 'Auto (Strongest)' },
      { value: 'ch1', label: 'Ch 1 Only' },
      { value: 'ch2', label: 'Ch 2 Only' },
      { value: 'ch1-2', label: 'Ch 1–2' },
    ];
  }
  if (channelCount >= 6) {
    return [
      ...NATIVE_CHANNEL_OPTIONS,
      { value: 'ch5-6', label: 'Ch 5–6' },
      ...(channelCount >= 8 ? [{ value: 'ch7-8', label: 'Ch 7–8' }] : []),
    ];
  }
  return NATIVE_CHANNEL_OPTIONS;
}

function formatWebDriverLabel(deviceLabel: string | null): string {
  if (!deviceLabel) return 'Web Audio Mic (getUserMedia)';
  const compact = deviceLabel.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*/gi, '').trim();
  return `Web Audio · ${compact.length > 26 ? `${compact.slice(0, 25)}…` : compact}`;
}

function memoizeOptionList<T>(
  next: readonly T[],
  keyOf: (item: T) => string,
  cache: { sig: string; list: readonly T[] },
): readonly T[] {
  if (next.length === 0 && cache.list.length === 0) return cache.list;
  const sig = next.map(keyOf).join('\n');
  if (sig === cache.sig) return cache.list;
  cache.sig = sig;
  cache.list = next;
  return next;
}

function arePitchStatesEqual(a: LivePitchDataState, b: LivePitchDataState): boolean {
  return (
    a.isConnecting === b.isConnecting &&
    a.isListening === b.isListening &&
    a.midiNote === b.midiNote &&
    a.noteName === b.noteName &&
    a.frequency === b.frequency &&
    a.cents === b.cents &&
    a.inputLevel === b.inputLevel &&
    a.driverLabel === b.driverLabel &&
    a.inputLatencyMs === b.inputLatencyMs &&
    a.error === b.error &&
    a.devices === b.devices &&
    a.selectedDeviceId === b.selectedDeviceId &&
    a.channelMode === b.channelMode &&
    a.channelOptions === b.channelOptions &&
    a.canMonitor === b.canMonitor &&
    a.monitorEnabled === b.monitorEnabled &&
    a.monitorGain === b.monitorGain
  );
}

function hasStructuralStateChange(a: LivePitchDataState, b: LivePitchDataState): boolean {
  return (
    a.isConnecting !== b.isConnecting ||
    a.isListening !== b.isListening ||
    a.driverLabel !== b.driverLabel ||
    a.inputLatencyMs !== b.inputLatencyMs ||
    a.error !== b.error ||
    a.devices !== b.devices ||
    a.selectedDeviceId !== b.selectedDeviceId ||
    a.channelMode !== b.channelMode ||
    a.channelOptions !== b.channelOptions ||
    a.canMonitor !== b.canMonitor ||
    a.monitorEnabled !== b.monitorEnabled ||
    a.monitorGain !== b.monitorGain
  );
}

/**
 * Call synchronously inside a click handler before enabling `useLivePitch` so Web Audio
 * unlocks inside the user gesture on Safari, WKWebView, and strict browser autoplay policies.
 */
export function primeLivePitchAudioContext(): void {
  try {
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore if Web Audio is unavailable in test environments.
  }
}

/**
 * Unified real-time guitar pitch & onset hook: connects directly via native Rust CoreAudio /
 * WASAPI / ALSA inside the desktop app (honoring saved audio interface & channel preferences),
 * and falls back seamlessly to browser `getUserMedia` (`tunerEngine`) on web.
 */
export function useLivePitch(enabled: boolean, callbacks?: LivePitchCallbacks): LivePitchState {
  const practiceCtx = useContext(PracticeContext);
  const instrument = practiceCtx?.data.workspaceMode?.instrument ?? 'guitar';
  const tuning = practiceCtx?.data.guitarTuning;
  const dspConfig = useMemo(
    () => deriveAudioInputConfig(instrument, tuning),
    [instrument, tuning],
  );
  const dspConfigRef = useRef(dspConfig);
  const [state, setState] = useState<LivePitchDataState>(IDLE_DATA);
  const [polySnapshot, setPolySnapshot] = useState<PolyTunerSnapshot | null>(null);
  const [silentTuneMuted, setSilentTuneMutedState] = useState(false);
  const [reconnectSeq, setReconnectSeq] = useState(0);
  const [liveRigLiveFlag, setLiveRigLiveFlag] = useState<boolean>(() =>
    isTauriRuntime() ? getSharedNativeLiveRig().getSnapshot().status === 'live' : false,
  );
  const polyConfigRef = useRef<PolyTunerEngineConfig | null>(null);
  const polyEnabled = Boolean(callbacks?.polyTuner);
  const useLiveRigTap =
    enabled &&
    polyEnabled &&
    isTauriRuntime() &&
    liveRigLiveFlag &&
    !callbacks?.onPickOnset &&
    !callbacks?.onAudioFrame;
  const cbRef = useRef<LivePitchCallbacks | undefined>(callbacks);
  const subscribeOnlyRef = useRef(Boolean(callbacks?.subscribeOnly));
  const enabledRef = useRef(enabled);
  const lastPolyWasSilentRef = useRef(false);
  const lastPolyViewRef = useRef<PolyTunerSnapshot['activeView'] | null>(null);
  const commitPolySnapshot = useCallback((snap: PolyTunerSnapshot | null) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!snap) {
      lastPolyWasSilentRef.current = false;
      lastPolyViewRef.current = null;
      setPolySnapshot(null);
      return;
    }
    const isSilent = snap.mono === null && snap.strings.every((s) => !s.active);
    if (isSilent && lastPolyWasSilentRef.current && lastPolyViewRef.current === snap.activeView) {
      return;
    }
    lastPolyWasSilentRef.current = isSilent;
    lastPolyViewRef.current = snap.activeView;
    setPolySnapshot(snap);
  }, []);
  const readoutRef = useRef<LivePitchReadout>(IDLE_READOUT);
  const readoutListenersRef = useRef<Set<(readout: LivePitchReadout) => void>>(new Set());
  const usingWebFallbackRef = useRef(!isTauriRuntime());
  const usingLiveRigTapRef = useRef(false);
  const devicesCacheRef = useRef<{ sig: string; list: readonly LivePitchDeviceOption[] }>({
    sig: '',
    list: IDLE_DATA.devices,
  });
  const channelOptsCacheRef = useRef<{ sig: string; list: readonly LivePitchChannelOption[] }>({
    sig: '',
    list: IDLE_DATA.channelOptions,
  });

  useEffect(() => {
    cbRef.current = callbacks;
    subscribeOnlyRef.current = Boolean(callbacks?.subscribeOnly);
    enabledRef.current = enabled;
  });

  const publishReadout = useCallback((next: LivePitchReadout) => {
    if (areReadoutsEqual(readoutRef.current, next)) return;
    readoutRef.current = next;
    readoutListenersRef.current.forEach((listener) => listener(next));
  }, []);

  const getReadout = useCallback(
    () => (enabledRef.current ? readoutRef.current : IDLE_READOUT),
    [],
  );

  const subscribeReadout = useCallback((listener: (readout: LivePitchReadout) => void) => {
    readoutListenersRef.current.add(listener);
    return () => {
      readoutListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!polyEnabled || !isTauriRuntime()) return;
    const rig = getSharedNativeLiveRig();
    const sync = () => {
      const nextLive = rig.getSnapshot().status === 'live';
      setLiveRigLiveFlag((prev) => (prev === nextLive ? prev : nextLive));
    };
    sync();
    return rig.subscribe(sync);
  }, [polyEnabled]);

  const setSilentTuneMuted = useCallback((muted: boolean) => {
    setSilentTuneMutedState(muted);
    if (isTauriRuntime() && usingLiveRigTapRef.current) {
      void setLiveRigTunerMute(muted).catch(() => {});
    }
  }, []);

  const configurePolyTuner = useCallback((cfg: PolyTunerEngineConfig) => {
    polyConfigRef.current = cfg;
    tunerEngine.configurePolyTuner(cfg);
    if (enabledRef.current && isTauriRuntime()) {
      if (usingLiveRigTapRef.current) {
        void configureLiveRigTuner(cfg).catch(() => {});
      } else if (!usingWebFallbackRef.current) {
        void configureNativeAudioTuner(true, cfg).catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    dspConfigRef.current = dspConfig;
    tunerEngine.setDspConfig(dspConfig);
    if (enabled && isTauriRuntime() && !usingWebFallbackRef.current && !usingLiveRigTapRef.current) {
      void updateNativeAudioParams({
        pitchWindowMs: dspConfig.pitchWindowMs,
        minPitchHz: dspConfig.minPitchHz,
        onsetProfile: dspConfig.onsetProfile,
      }).catch(() => {});
    }
  }, [dspConfig, enabled]);

  const selectDevice = useCallback((deviceId: string) => {
    if (isTauriRuntime() && !usingWebFallbackRef.current) {
      saveNativeAudioPrefs({ inputDevice: deviceId || null });
      setState((prev) => ({ ...prev, selectedDeviceId: deviceId }));
      setReconnectSeq((n) => n + 1);
      return;
    }
    tunerEngine.selectDevice(deviceId);
  }, []);

  const setChannelMode = useCallback((mode: string) => {
    if (isTauriRuntime() && !usingWebFallbackRef.current) {
      saveNativeAudioPrefs({ channelMode: mode });
      setState((prev) => ({ ...prev, channelMode: mode }));
      void updateNativeAudioParams({ channelMode: mode }).catch(() => {});
      return;
    }
    tunerEngine.setChannelMode(mode as WebInputChannelMode);
  }, []);

  const setMonitorEnabled = useCallback((nextEnabled: boolean) => {
    saveNativeAudioPrefs({ monitorEnabled: nextEnabled });
    setState((prev) => ({ ...prev, monitorEnabled: nextEnabled }));
    if (isTauriRuntime() && !usingWebFallbackRef.current) {
      void updateNativeAudioParams({ monitorEnabled: nextEnabled }).catch(() => {});
    }
  }, []);

  const setMonitorGain = useCallback((gain: number) => {
    const clamped = clampMonitorGain(gain);
    saveNativeAudioPrefs({ monitorGain: clamped });
    setState((prev) => ({ ...prev, monitorGain: clamped }));
    if (isTauriRuntime() && !usingWebFallbackRef.current) {
      void updateNativeAudioParams({ monitorGain: clamped }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return subscribeNativeAudioPrefs((prefs) => {
      setState((prev) =>
        prev.monitorEnabled === prefs.monitorEnabled && prev.monitorGain === prefs.monitorGain
          ? prev
          : { ...prev, monitorEnabled: prefs.monitorEnabled, monitorGain: prefs.monitorGain },
      );
      if (enabled && isTauriRuntime() && !usingWebFallbackRef.current) {
        void updateNativeAudioParams({
          monitorEnabled: prefs.monitorEnabled,
          monitorGain: prefs.monitorGain,
        }).catch(() => {});
      }
    });
  }, [enabled]);

  const retry = useCallback(() => {
    primeLivePitchAudioContext();
    if (isTauriRuntime() && !usingWebFallbackRef.current) {
      setReconnectSeq((n) => n + 1);
      return;
    }
    void tunerEngine.connect();
  }, []);

  useEffect(() => {
    if (!enabled) {
      usingLiveRigTapRef.current = false;
      publishReadout(IDLE_READOUT);
      return;
    }

    let cancelled = false;
    let releaseWebFallback: (() => void) | null = null;

    if (useLiveRigTap) {
      usingWebFallbackRef.current = false;
      usingLiveRigTapRef.current = true;

      void setLiveRigTunerActive(true).catch(() => {});
      if (polyConfigRef.current) {
        void configureLiveRigTuner(polyConfigRef.current).catch(() => {});
      }

      let pollInFlight = false;
      const pollTimer = window.setInterval(() => {
        if (cancelled || pollInFlight || (typeof document !== 'undefined' && document.hidden)) return;
        pollInFlight = true;
        void getLiveRigTunerSnapshot()
          .then((snap) => {
            if (cancelled || !snap) return;
            commitPolySnapshot(snap);
            const mono = snap.mono;
            const level = Math.min(1, Math.round((snap.peak / 0.15) * 100) / 100);
            if (mono) {
              const name = `${NOTES[((mono.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(mono.midiNote / 12) - 1}`;
              const roundedCents = Math.round(mono.cents * 10) / 10;
              const roundedFreq = Math.round(mono.frequency * 10) / 10;
              publishReadout({
                midiNote: mono.midiNote,
                noteName: name,
                frequency: roundedFreq,
                cents: roundedCents,
                inputLevel: level,
              });
              setState((prev) => ({
                ...prev,
                isConnecting: false,
                isListening: true,
                midiNote: mono.midiNote,
                noteName: name,
                frequency: roundedFreq,
                cents: roundedCents,
                inputLevel: level,
                error: null,
              }));
            } else {
              publishReadout({ ...IDLE_READOUT, inputLevel: level });
              setState((prev) =>
                prev.midiNote === null && Math.abs(prev.inputLevel - level) < 0.03
                  ? prev
                  : { ...prev, midiNote: null, noteName: null, frequency: 0, cents: 0, inputLevel: level },
              );
            }
          })
          .catch(() => {})
          .finally(() => {
            pollInFlight = false;
          });
      }, 33);

      return () => {
        cancelled = true;
        window.clearInterval(pollTimer);
        usingLiveRigTapRef.current = false;
        setSilentTuneMutedState(false);
        setPolySnapshot(null);
        void setLiveRigTunerMute(false).catch(() => {});
        void setLiveRigTunerActive(false).catch(() => {});
      };
    }

    usingLiveRigTapRef.current = false;

    const startWebAudioFallback = () => {
      if (cancelled || releaseWebFallback) return;
      usingWebFallbackRef.current = true;
      let lastUiEmitMs = -Infinity;
      let lastReadoutEmitMs = -Infinity;
      let lastUiSnapshot: LivePitchDataState | null = null;
      let lastPublishedReadout: LivePitchReadout | null = null;
      let pendingUiSnapshot: LivePitchDataState | null = null;
      let pendingReadoutSnapshot: LivePitchReadout | null = null;
      let uiThrottleTimer: number | null = null;
      let readoutThrottleTimer: number | null = null;

      const clearThrottleTimer = () => {
        if (uiThrottleTimer !== null) {
          window.clearTimeout(uiThrottleTimer);
          uiThrottleTimer = null;
        }
        if (readoutThrottleTimer !== null) {
          window.clearTimeout(readoutThrottleTimer);
          readoutThrottleTimer = null;
        }
      };

      const commitUiState = (next: LivePitchDataState) => {
        lastUiSnapshot = next;
        setState((prev) => (arePitchStatesEqual(prev, next) ? prev : next));
      };

      const syncFromTuner = () => {
        if (cancelled) return;
        const snap = tunerEngine.getSnapshot();
        const pitch = snap.pitch;
        if (pitch) {
          cbRef.current?.onPitchSample?.(pitch.midiNote, performance.now() - 28, pitch.frequency);
        }
        const subscribeOnly = subscribeOnlyRef.current;
        const fullName = pitch
          ? `${NOTES[((pitch.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(pitch.midiNote / 12) - 1}`
          : null;
        const fullFrequency = pitch ? Math.round(pitch.frequency * 10) / 10 : 0;
        const fullCents = pitch ? Math.round(pitch.cents * 10) / 10 : 0;
        const fullReadout: LivePitchReadout = {
          midiNote: pitch?.midiNote ?? null,
          noteName: fullName,
          frequency: fullFrequency,
          cents: fullCents,
          inputLevel: snap.inputLevel,
        };
        const name = !subscribeOnly ? fullName : null;
        const rawDevices: LivePitchDeviceOption[] = snap.devices.map((d, idx) => ({
          id: d.deviceId,
          label: d.label || `Audio Input ${idx + 1}`,
        }));
        const devices = memoizeOptionList(
          rawDevices,
          (d) => `${d.id}\0${d.label}`,
          devicesCacheRef.current,
        );
        const rawChannels: readonly LivePitchChannelOption[] =
          snap.detectedChannelCount >= 2 ? getWebChannelOptions(snap.detectedChannelCount) : [];
        const channelOptions = memoizeOptionList(
          rawChannels,
          (o) => `${o.value}\0${o.label}`,
          channelOptsCacheRef.current,
        );

        const nextState: LivePitchDataState = {
          isConnecting: snap.status === 'connecting',
          isListening: snap.status === 'connected',
          midiNote: subscribeOnly ? null : fullReadout.midiNote,
          noteName: name,
          frequency: !subscribeOnly ? fullFrequency : 0,
          cents: !subscribeOnly ? fullCents : 0,
          inputLevel: subscribeOnly ? 0 : snap.inputLevel,
          driverLabel: snap.status === 'connected' ? formatWebDriverLabel(snap.activeDeviceLabel) : null,
          inputLatencyMs: 22,
          error: snap.error,
          devices,
          selectedDeviceId: snap.selectedDeviceId,
          channelMode: snap.channelMode,
          channelOptions,
          canMonitor: false,
          monitorEnabled: false,
          monitorGain: 1,
        };

        const now = performance.now();
        if (!lastPublishedReadout || !areReadoutsEqual(lastPublishedReadout, fullReadout)) {
          const noteChanged = !lastPublishedReadout || lastPublishedReadout.midiNote !== fullReadout.midiNote;
          if (noteChanged || now - lastReadoutEmitMs >= LIVE_PITCH_UI_THROTTLE_MS) {
            if (readoutThrottleTimer !== null) {
              window.clearTimeout(readoutThrottleTimer);
              readoutThrottleTimer = null;
            }
            pendingReadoutSnapshot = null;
            lastReadoutEmitMs = now;
            lastPublishedReadout = fullReadout;
            publishReadout(fullReadout);
          } else {
            pendingReadoutSnapshot = fullReadout;
            if (readoutThrottleTimer === null) {
              const delayMs = Math.max(0, LIVE_PITCH_UI_THROTTLE_MS - (now - lastReadoutEmitMs));
              readoutThrottleTimer = window.setTimeout(() => {
                readoutThrottleTimer = null;
                if (cancelled || !pendingReadoutSnapshot) return;
                const flushed = pendingReadoutSnapshot;
                pendingReadoutSnapshot = null;
                lastReadoutEmitMs = performance.now();
                lastPublishedReadout = flushed;
                publishReadout(flushed);
              }, delayMs);
            }
          }
        }

        if (lastUiSnapshot && arePitchStatesEqual(lastUiSnapshot, nextState)) {
          return;
        }
        if (subscribeOnly) {
          if (uiThrottleTimer !== null) {
            window.clearTimeout(uiThrottleTimer);
            uiThrottleTimer = null;
          }
          pendingUiSnapshot = null;
          commitUiState(nextState);
          return;
        }

        const isStructural = !lastUiSnapshot || hasStructuralStateChange(lastUiSnapshot, nextState);
        if (isStructural || now - lastUiEmitMs >= LIVE_PITCH_UI_THROTTLE_MS) {
          if (uiThrottleTimer !== null) {
            window.clearTimeout(uiThrottleTimer);
            uiThrottleTimer = null;
          }
          pendingUiSnapshot = null;
          lastUiEmitMs = now;
          commitUiState(nextState);
          return;
        }

        pendingUiSnapshot = nextState;
        if (uiThrottleTimer === null) {
          const delayMs = Math.max(0, LIVE_PITCH_UI_THROTTLE_MS - (now - lastUiEmitMs));
          uiThrottleTimer = window.setTimeout(() => {
            uiThrottleTimer = null;
            if (cancelled || !pendingUiSnapshot) return;
            const flushed = pendingUiSnapshot;
            pendingUiSnapshot = null;
            lastUiEmitMs = performance.now();
            commitUiState(flushed);
          }, delayMs);
        }
      };

      const unsubPitch = tunerEngine.subscribe(syncFromTuner);
      const unsubPoly = polyEnabled
        ? tunerEngine.subscribePoly((snap) => {
            if (!cancelled) commitPolySnapshot(snap);
          })
        : null;
      const unsubOnset = tunerEngine.subscribeOnset((atMs, strength) => {
        if (!cancelled) cbRef.current?.onPickOnset?.(atMs, strength);
      });
      const unsubFrame = tunerEngine.subscribeAudioFrame((samples, sampleRate, atMs) => {
        if (!cancelled) cbRef.current?.onAudioFrame?.(samples, sampleRate, atMs);
      });
      const releaseLease = tunerEngine.acquire();
      syncFromTuner();

      releaseWebFallback = () => {
        clearThrottleTimer();
        unsubPitch();
        unsubPoly?.();
        unsubOnset();
        unsubFrame();
        releaseLease();
      };
    };

    if (isTauriRuntime()) {
      usingWebFallbackRef.current = false;
      let unsubEvents: (() => void) | null = null;
      let nativeStartRequested = false;
      let lastLevelEmitMs = 0;
      let clearNativePitchTimer: (() => void) | null = null;

      const bootNative = async () => {
        setState((prev) => ({ ...prev, isConnecting: true, error: null }));
        try {
          const [hydratedPrefs, list] = await Promise.all([
            hydrateNativeAudioPrefsFromDesktop().catch(() => loadNativeAudioPrefs()),
            listNativeAudioDevices(),
          ]);
          if (cancelled) return;

          const prefs = hydratedPrefs ?? loadNativeAudioPrefs();
          const resolvedDevices = resolveExerciseAudioDevices(prefs, list);
          if (resolvedDevices.healPatch) {
            saveNativeAudioPrefs(resolvedDevices.healPatch);
          }
          const recIn = resolvedDevices.inputDevice;
          const recOut = resolvedDevices.outputDevice;
          const inMeta = list.inputs.find((d) => d.name === recIn);
          const chMode =
            prefs.channelMode !== 'auto'
              ? prefs.channelMode
              : inMeta?.isFractal && inMeta.channels >= 3
                ? 'ch3-4'
                : 'auto';

          const visibleInputs = filterVisibleAudioDevices(list.inputs, false, recIn);
          const deviceOptions = memoizeOptionList(
            visibleInputs.map((d) => ({
              id: d.name,
              label: formatAudioDeviceOptionLabel(d),
            })),
            (d) => `${d.id}\0${d.label}`,
            devicesCacheRef.current,
          );
          const channelOptions = memoizeOptionList(
            getNativeChannelOptions(inMeta?.channels ?? 2),
            (o) => `${o.value}\0${o.label}`,
            channelOptsCacheRef.current,
          );

          let liveInputLatencyMs = 4.0;
          let livePitchCompMs = 20.0;
          let liveDriverLabel =
            (inMeta ? getAudioDeviceDisplayName(inMeta) : recIn) ??
            list.driverBackend ??
            'Native Audio';
          const defaultBufferFrames = getDefaultExerciseBufferFrames();
          let lastPitchUiEmitMs = -Infinity;
          let pendingNativePitch: { midiNote: number; frequency: number; cents: number } | null = null;
          let nativePitchTimer: number | null = null;

          const clearNativePitchThrottle = () => {
            if (nativePitchTimer !== null) {
              window.clearTimeout(nativePitchTimer);
              nativePitchTimer = null;
            }
            pendingNativePitch = null;
          };
          clearNativePitchTimer = clearNativePitchThrottle;

          const commitNativePitchUi = (
            pitch: { midiNote: number; frequency: number; cents: number },
            emitAtMs: number,
          ) => {
            lastPitchUiEmitMs = emitAtMs;
            const name = `${NOTES[((pitch.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(pitch.midiNote / 12) - 1}`;
            const roundedCents = Math.round(pitch.cents * 10) / 10;
            const roundedFreq = Math.round(pitch.frequency * 10) / 10;
            publishReadout({
              ...readoutRef.current,
              midiNote: pitch.midiNote,
              noteName: name,
              frequency: roundedFreq,
              cents: roundedCents,
            });
            if (subscribeOnlyRef.current) return;
            setState((prev) => {
              if (
                !prev.isConnecting &&
                prev.isListening &&
                prev.midiNote === pitch.midiNote &&
                prev.cents === roundedCents &&
                prev.frequency === roundedFreq &&
                prev.error === null
              ) {
                return prev;
              }
              return {
                ...prev,
                isConnecting: false,
                isListening: true,
                midiNote: pitch.midiNote,
                noteName: name,
                frequency: roundedFreq,
                cents: roundedCents,
                driverLabel: liveDriverLabel,
                inputLatencyMs: liveInputLatencyMs,
                error: null,
              };
            });
          };

          // Subscribe BEFORE starting streams so no initial pitch/frame events are missed
          const unsub = await subscribeNativeAudioEvents({
            onFrame: (frame) => {
              if (cancelled) return;
              const now = performance.now();
              if (now - lastLevelEmitMs < 80) return;
              const level = Math.min(1, Math.round((frame.peak / 0.15) * 100) / 100);
              if (Math.abs(readoutRef.current.inputLevel - level) < 0.03) return;
              lastLevelEmitMs = now;
              publishReadout({ ...readoutRef.current, inputLevel: level });
              if (subscribeOnlyRef.current) return;
              setState((prev) =>
                Math.abs(prev.inputLevel - level) < 0.03 ? prev : { ...prev, inputLevel: level },
              );
            },
            onAttack: (attack) => {
              if (cancelled) return;
              cbRef.current?.onPickOnset?.(performance.now() - liveInputLatencyMs, attack.strength);
            },
            onPitch: (pitch) => {
              if (cancelled) return;
              if (!pitch) {
                clearNativePitchThrottle();
                publishReadout({
                  ...readoutRef.current,
                  midiNote: null,
                  noteName: null,
                  frequency: 0,
                  cents: 0,
                });
                if (subscribeOnlyRef.current) return;
                setState((prev) =>
                  prev.midiNote === null
                    ? prev
                    : { ...prev, midiNote: null, noteName: null, frequency: 0, cents: 0 },
                );
                return;
              }
              const now = performance.now();
              cbRef.current?.onPitchSample?.(
                pitch.midiNote,
                now - livePitchCompMs,
                pitch.frequency,
              );
              if (now - lastPitchUiEmitMs >= LIVE_PITCH_UI_THROTTLE_MS) {
                clearNativePitchThrottle();
                commitNativePitchUi(pitch, now);
                return;
              }
              pendingNativePitch = pitch;
              if (nativePitchTimer === null) {
                const delayMs = Math.max(0, LIVE_PITCH_UI_THROTTLE_MS - (now - lastPitchUiEmitMs));
                nativePitchTimer = window.setTimeout(() => {
                  nativePitchTimer = null;
                  if (cancelled || !pendingNativePitch) return;
                  const flushed = pendingNativePitch;
                  pendingNativePitch = null;
                  commitNativePitchUi(flushed, performance.now());
                }, delayMs);
              }
            },
            onPolyTuner: polyEnabled
              ? (snap) => {
                  if (!cancelled) commitPolySnapshot(snap);
                }
              : undefined,
            onRecovered: (recovered) => {
              if (cancelled) return;
              liveInputLatencyMs = recovered.hal?.inputTotalMs ?? liveInputLatencyMs;
              livePitchCompMs = liveInputLatencyMs + 16;
              const rawRecoveredDev =
                recovered.hal?.inputDeviceName ?? recIn ?? (recovered.hal?.driverBackend ?? 'Native Audio');
              const shortRecoveredDev =
                rawRecoveredDev.length > 26 ? `${rawRecoveredDev.slice(0, 25)}…` : rawRecoveredDev;
              const recoveredBuf = recovered.hal?.bufferFrames ?? defaultBufferFrames;
              const chTag = chMode === 'auto' ? 'Auto' : chMode.toUpperCase();
              liveDriverLabel = `${shortRecoveredDev} (${chTag}) · ${recoveredBuf}f · ${liveInputLatencyMs.toFixed(1)}ms`;
              setState((prev) => ({
                ...prev,
                driverLabel: liveDriverLabel,
                inputLatencyMs: liveInputLatencyMs,
                error: null,
              }));
            },
            onError: (message) => {
              if (cancelled) return;
              setState((prev) => ({
                ...prev,
                isListening: false,
                error: message,
              }));
            },
          });
          if (cancelled) {
            unsub();
            return;
          }
          unsubEvents = unsub;

          const activeDsp = dspConfigRef.current;
          if (cancelled) return;
          nativeStartRequested = true;
          const status = await startNativeAudioEngine({
            inputDevice: recIn,
            outputDevice: recOut,
            bufferFrames: defaultBufferFrames,
            channelMode: chMode,
            bpm: 120,
            threshold: 0.014,
            soundType: 'woodblock',
            fineTrimMs: 0,
            pitchWindowMs: activeDsp.pitchWindowMs,
            minPitchHz: activeDsp.minPitchHz,
            onsetProfile: activeDsp.onsetProfile,
            monitorEnabled: prefs.monitorEnabled,
            monitorGain: prefs.monitorGain,
          });
          if (cancelled) return;
          if (polyEnabled && polyConfigRef.current) {
            void configureNativeAudioTuner(true, polyConfigRef.current).catch(() => {});
          }

          liveInputLatencyMs = status.hal?.inputTotalMs ?? 4.0;
          livePitchCompMs = liveInputLatencyMs + 16;
          const rawDev = status.hal?.inputDeviceName ?? recIn ?? (status.hal?.driverBackend ?? 'Native Audio');
          const shortDev = rawDev.length > 26 ? `${rawDev.slice(0, 25)}…` : rawDev;
          const bufFrames = status.hal?.bufferFrames ?? defaultBufferFrames;
          const chTag = chMode === 'auto' ? 'Auto' : chMode.toUpperCase();
          liveDriverLabel = `${shortDev} (${chTag}) · ${bufFrames}f · ${liveInputLatencyMs.toFixed(1)}ms`;

          setState((prev) => ({
            ...prev,
            isConnecting: false,
            isListening: true,
            driverLabel: liveDriverLabel,
            inputLatencyMs: liveInputLatencyMs,
            error: null,
            devices: deviceOptions,
            selectedDeviceId: recIn ?? '',
            channelMode: chMode,
            channelOptions,
            canMonitor: true,
            monitorEnabled: status.monitorEnabled ?? prefs.monitorEnabled,
            monitorGain: status.monitorGain ?? prefs.monitorGain,
          }));
        } catch (nativeErr) {
          if (cancelled) return;
          nativeStartRequested = false;
          clearNativePitchTimer?.();
          unsubEvents?.();
          unsubEvents = null;
          // Only fall back to Web Audio when getUserMedia actually exists; otherwise show the real native error
          if (typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)) {
            startWebAudioFallback();
            return;
          }
          const message = nativeErr instanceof Error ? nativeErr.message : String(nativeErr);
          setState((prev) => ({
            ...prev,
            isConnecting: false,
            isListening: false,
            error: `Could not connect native audio input: ${message}`,
          }));
        }
      };

      void bootNative();

      return () => {
        cancelled = true;
        clearNativePitchTimer?.();
        unsubEvents?.();
        if (nativeStartRequested) {
          if (polyEnabled) {
            void configureNativeAudioTuner(false, {
              targets: [],
              a4Hz: 440,
              mode: 'auto',
            }).catch(() => {});
          }
          void stopNativeAudioEngine().catch(() => {});
        }
        releaseWebFallback?.();
      };
    }

    startWebAudioFallback();

    return () => {
      cancelled = true;
      releaseWebFallback?.();
    };
  }, [enabled, useLiveRigTap, polyEnabled, publishReadout, commitPolySnapshot, reconnectSeq]);

  const liveRigSnap = useLiveRigTap ? getSharedNativeLiveRig().getSnapshot() : null;
  const active: LivePitchDataState = !enabled
    ? IDLE_DATA
    : useLiveRigTap
      ? {
          ...state,
          isConnecting: false,
          isListening: true,
          driverLabel: liveRigSnap?.rig?.inputDevice
            ? `Live Rig · ${liveRigSnap.rig.inputDevice}`
            : 'Live Rig DI Tap',
          inputLatencyMs: liveRigSnap?.rig?.latencyMs ?? 4.0,
          error: null,
          canMonitor: false,
          channelOptions: [],
          devices: [],
        }
      : state;
  return {
    ...active,
    selectDevice,
    setChannelMode,
    setMonitorEnabled,
    setMonitorGain,
    retry,
    getReadout,
    subscribeReadout,
    polySnapshot: enabled ? polySnapshot : null,
    usingLiveRigTap: useLiveRigTap,
    silentTuneMuted: useLiveRigTap ? silentTuneMuted : false,
    setSilentTuneMuted,
    configurePolyTuner,
  };
}

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSharedAudioContext } from '../audio/audioContext';
import { getWebChannelOptions, type WebInputChannelMode } from '../audio/channelSelection';
import {
  filterVisibleAudioDevices,
  formatAudioDeviceOptionLabel,
  getAudioDeviceDisplayName,
} from '../audio/audioDeviceFormatting';
import { getDefaultNativeBufferFrames } from '../audio/nativeBufferDefaults';
import { stopSharedSongLiveRig } from '../audio/liveSongRigController';
import { deriveAudioInputConfig } from '../domain/dspConfig';
import { NOTES } from '../domain/music';
import { PracticeContext } from './practiceContext';
import {
  clampMonitorGain,
  hydrateNativeAudioPrefsFromDesktop,
  isTauriRuntime,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  startNativeAudioEngine,
  stopNativeAudioEngine,
  subscribeNativeAudioEvents,
  subscribeNativeAudioPrefs,
  updateNativeAudioParams,
} from '../audio/nativeRhythmBridge';
import { tunerEngine } from '../audio/tunerEngine';

export interface LivePitchDeviceOption {
  readonly id: string;
  readonly label: string;
}

export interface LivePitchChannelOption {
  readonly value: string;
  readonly label: string;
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
}

export interface LivePitchCallbacks {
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
  const [reconnectSeq, setReconnectSeq] = useState(0);
  const cbRef = useRef<LivePitchCallbacks | undefined>(callbacks);
  const usingWebFallbackRef = useRef(!isTauriRuntime());

  useEffect(() => {
    cbRef.current = callbacks;
  });

  useEffect(() => {
    dspConfigRef.current = dspConfig;
    tunerEngine.setDspConfig(dspConfig);
    if (enabled && isTauriRuntime() && !usingWebFallbackRef.current) {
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
      return;
    }

    let cancelled = false;
    let releaseWebFallback: (() => void) | null = null;

    const startWebAudioFallback = () => {
      if (cancelled || releaseWebFallback) return;
      usingWebFallbackRef.current = true;

      const syncFromTuner = () => {
        if (cancelled) return;
        const snap = tunerEngine.getSnapshot();
        const pitch = snap.pitch;
        if (pitch) {
          cbRef.current?.onPitchSample?.(pitch.midiNote, performance.now() - 28, pitch.frequency);
        }
        const name = pitch
          ? `${NOTES[((pitch.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(pitch.midiNote / 12) - 1}`
          : null;
        const devices: LivePitchDeviceOption[] = snap.devices.map((d, idx) => ({
          id: d.deviceId,
          label: d.label || `Audio Input ${idx + 1}`,
        }));
        const channelOptions: readonly LivePitchChannelOption[] =
          snap.detectedChannelCount >= 2 ? getWebChannelOptions(snap.detectedChannelCount) : [];

        setState({
          isConnecting: snap.status === 'connecting',
          isListening: snap.status === 'connected',
          midiNote: pitch?.midiNote ?? null,
          noteName: name,
          frequency: pitch ? Math.round(pitch.frequency * 10) / 10 : 0,
          cents: pitch ? Math.round(pitch.cents * 10) / 10 : 0,
          inputLevel: snap.inputLevel,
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
        });
      };

      const unsubPitch = tunerEngine.subscribe(syncFromTuner);
      const unsubOnset = tunerEngine.subscribeOnset((atMs, strength) => {
        if (!cancelled) cbRef.current?.onPickOnset?.(atMs, strength);
      });
      const unsubFrame = tunerEngine.subscribeAudioFrame((samples, sampleRate, atMs) => {
        if (!cancelled) cbRef.current?.onAudioFrame?.(samples, sampleRate, atMs);
      });
      const releaseLease = tunerEngine.acquire();
      syncFromTuner();

      releaseWebFallback = () => {
        unsubPitch();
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

      const bootNative = async () => {
        setState((prev) => ({ ...prev, isConnecting: true, error: null }));
        try {
          const [hydratedPrefs, list] = await Promise.all([
            hydrateNativeAudioPrefsFromDesktop().catch(() => loadNativeAudioPrefs()),
            listNativeAudioDevices(),
          ]);
          if (cancelled) return;

          const prefs = hydratedPrefs ?? loadNativeAudioPrefs();
          const hasSavedIn = prefs.inputDevice && list.inputs.some((d) => d.name === prefs.inputDevice);
          const hasSavedOut = prefs.outputDevice && list.outputs.some((d) => d.name === prefs.outputDevice);
          const recIn = (hasSavedIn ? prefs.inputDevice : null) ?? list.recommendedInput ?? list.inputs[0]?.name ?? null;
          const recOut = (hasSavedOut ? prefs.outputDevice : null) ?? list.recommendedOutput ?? list.outputs[0]?.name ?? null;
          const inMeta = list.inputs.find((d) => d.name === recIn);
          const chMode =
            prefs.channelMode !== 'auto'
              ? prefs.channelMode
              : inMeta?.isFractal && inMeta.channels >= 3
                ? 'ch3-4'
                : 'auto';

          const visibleInputs = filterVisibleAudioDevices(list.inputs, false, recIn);
          const deviceOptions: LivePitchDeviceOption[] = visibleInputs.map((d) => ({
            id: d.name,
            label: formatAudioDeviceOptionLabel(d),
          }));
          const channelOptions = getNativeChannelOptions(inMeta?.channels ?? 2);

          let liveInputLatencyMs = 4.0;
          let livePitchCompMs = 20.0;
          let liveDriverLabel =
            (inMeta ? getAudioDeviceDisplayName(inMeta) : recIn) ??
            list.driverBackend ??
            'Native Audio';
          const defaultBufferFrames = getDefaultNativeBufferFrames();
          let lastPitchUiEmitMs = 0;
          let lastPitchUiMidi: number | null = null;

          // Subscribe BEFORE starting streams so no initial pitch/frame events are missed
          const unsub = await subscribeNativeAudioEvents({
            onFrame: (frame) => {
              if (cancelled) return;
              const now = performance.now();
              if (now - lastLevelEmitMs < 80) return;
              lastLevelEmitMs = now;
              const level = Math.min(1, Math.round((frame.peak / 0.15) * 100) / 100);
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
                lastPitchUiMidi = null;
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
              if (pitch.midiNote === lastPitchUiMidi && now - lastPitchUiEmitMs < 33) {
                return;
              }
              lastPitchUiEmitMs = now;
              lastPitchUiMidi = pitch.midiNote;
              const name = `${NOTES[((pitch.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(pitch.midiNote / 12) - 1}`;
              const roundedCents = Math.round(pitch.cents * 10) / 10;
              const roundedFreq = Math.round(pitch.frequency * 10) / 10;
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
            },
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
          await stopSharedSongLiveRig();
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
        unsubEvents?.();
        if (nativeStartRequested) {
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
  }, [enabled, reconnectSeq]);

  const active = enabled ? state : IDLE_DATA;
  return {
    ...active,
    selectDevice,
    setChannelMode,
    setMonitorEnabled,
    setMonitorGain,
    retry,
  };
}

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PedalboardConfig } from '../../domain/pedalboard';
import { resolveActiveRigId } from '../../domain/practiceNormalization';
import {
  getActiveOutputFromCatalog,
  isIosAudioCatalog,
  subscribeAudioRouteChanges,
  type NativeAudioRouteChangeEvent,
} from '../../audio/audioRouteSync';
import {
  assessInputLevel,
  classifyMonitorLatency,
  computeLearnedGateDb,
  EXPECTED_INPUT_METER_POS,
  gateThresholdToMeterPos,
  INPUT_GATE_MAX_DB,
  INPUT_GATE_MIN_DB,
  isInputGateEnabled,
  MONITOR_TRIM_MAX_DB,
  MONITOR_TRIM_MIN_DB,
  OUTPUT_VOLUME_MAX_PCT,
  OUTPUT_VOLUME_MIN_PCT,
} from '../../audio/liveMonitorMath';
import {
  getSharedNativeLiveRig,
  LIVE_BUFFER_OPTIONS,
  listLiveRigDrivers,
  peakToMeter,
  type LiveRigDriverOption,
  type NativeLiveRig,
  type NativeLiveRigSnapshot,
} from '../../audio/nativeLiveRig';
import { usePractice } from '../../state/store';
import {
  getAudioDeviceDisplayName,
  hasAdvancedAudioDevices,
  resolveMatchingDeviceValue,
} from '../../audio/audioDeviceFormatting';
import {
  isTauriRuntime,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  subscribeNativeAudioPrefs,
  type NativeAudioDeviceInfo,
  type NativeAudioDeviceList,
  type NativeAudioPreferences,
} from '../../audio/nativeRhythmBridge';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n, type TranslateFn } from '../../i18n/useI18n';
import { AudioDeviceSelectOptions } from '../audio/AudioDeviceSelectOptions';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import { ChromaticTuner } from '../tuner/ChromaticTuner';
import { LiveInputCleanupRow } from './LiveInputCleanupRow';
import styles from './LiveInputPanel.module.css';

function describeAlert(
  snap: NativeLiveRigSnapshot,
  t: TranslateFn,
  lowerLatencyInterfaceOut: NativeAudioDeviceInfo | null,
): { text: string; danger: boolean; lowerGainDb: number } | null {
  if (snap.status === 'error') {
    return { text: snap.error ?? t('rig.live.startFailed'), danger: true, lowerGainDb: 0 };
  }
  if (snap.status !== 'live' || !snap.rig) return null;

  const warnings: string[] = [];
  if (snap.loadError) warnings.push(snap.loadError);
  const unsupported = snap.rig.unsupportedPedals ?? [];
  if (unsupported.length > 0) warnings.push(t('rig.live.unsupportedPedals', { pedals: unsupported.join(', ') }));
  if (
    snap.rig.bufferFrames > 0 &&
    snap.rig.bufferFrames !== snap.bufferFrames &&
    !(snap.rig.driverId === 'ios-remoteio' && snap.rig.bufferFrames <= 64)
  ) {
    warnings.push(
      t('rig.live.samplesUnsupported', {
        actual: snap.rig.bufferFrames,
        requested: snap.bufferFrames,
      }),
    );
  }
  if (snap.rig.underruns > 0) {
    warnings.push(
      snap.rig.underruns === 1
        ? t('rig.live.dropoutOne')
        : t('rig.live.dropoutMany', { count: snap.rig.underruns }),
    );
  }
  if (
    (snap.rig.outputStreamLatencyMs ?? 0) >= 8 &&
    snap.rig.outputDevice &&
    lowerLatencyInterfaceOut &&
    lowerLatencyInterfaceOut.name !== snap.rig.outputDevice
  ) {
    warnings.push(
      t('rig.live.speakerDspHint', {
        device: snap.rig.outputDevice,
        ms: (snap.rig.outputStreamLatencyMs ?? 0).toFixed(1),
        interfaceName: lowerLatencyInterfaceOut.displayName || lowerLatencyInterfaceOut.name,
      }),
    );
  }

  const level = assessInputLevel(snap.heldPeak, snap.trimDb);
  let lowerGainDb = 0;
  if (level.status === 'clipping') {
    warnings.push(t('rig.live.levelClipping', { db: Math.abs(level.adjustDb) }));
    lowerGainDb = Math.abs(level.adjustDb);
  } else if (level.status === 'hot') {
    warnings.push(t('rig.live.levelHot', { db: Math.abs(level.adjustDb) }));
    lowerGainDb = Math.abs(level.adjustDb);
  }
  return warnings.length > 0
    ? { text: warnings.join(' '), danger: level.status === 'clipping', lowerGainDb }
    : null;
}

function describeLatencyTooltip(snap: NativeLiveRigSnapshot): string | undefined {
  if (snap.status !== 'live' || !snap.rig) return undefined;
  const {
    sampleRate,
    bufferFrames,
    hardwareLatencyMs,
    inputHardwareLatencyMs,
    outputHardwareLatencyMs,
    cushionMs,
    resampleMs,
  } = snap.rig;
  const hwLabel =
    typeof inputHardwareLatencyMs === 'number' &&
    typeof outputHardwareLatencyMs === 'number' &&
    (inputHardwareLatencyMs > 0 || outputHardwareLatencyMs > 0)
      ? `In ${inputHardwareLatencyMs.toFixed(1)} ms + Out ${outputHardwareLatencyMs.toFixed(1)} ms`
      : `HW ${hardwareLatencyMs.toFixed(1)} ms`;
  const parts = [`${(sampleRate / 1000).toFixed(1)} kHz`, `${bufferFrames} smp`, hwLabel];
  if (cushionMs > 0.05) parts.push(`FIFO +${cushionMs.toFixed(1)} ms`);
  if (resampleMs > 0.05) parts.push(`Resample +${resampleMs.toFixed(1)} ms`);
  return parts.join(' · ');
}

function pickDefaultAsioId(asioDrivers: LiveRigDriverOption[], preferredDevice: string | null): string {
  if (asioDrivers.length === 0) return '';
  if (preferredDevice) {
    const tokens = preferredDevice
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter((tok) => tok.length >= 3 && !['INPUT', 'OUTPUT', 'MONITOR', 'USB', 'AUDIO', 'DEVICE'].includes(tok));
    const match = asioDrivers.find((d) => tokens.some((tok) => d.label.toUpperCase().includes(tok)));
    if (match) return match.id;
  }
  const dedicated = asioDrivers.find(
    (d) => !d.label.toUpperCase().includes('ASIO4ALL') && !d.label.toUpperCase().includes('REALTEK'),
  );
  return dedicated?.id ?? asioDrivers[0]!.id;
}

function stripAsioSuffix(label: string): string {
  return label.replace(/\s*\(ASIO\)\s*$/i, '').trim();
}

interface AudioInventory {
  asioDrivers: LiveRigDriverOption[];
  hasWasapi: boolean;
  osDevices: NativeAudioDeviceList | null;
  defaultAsioId: string;
}

function useAudioInventory(rig: NativeLiveRig, audioOpen: boolean): AudioInventory {
  const [asioDrivers, setAsioDrivers] = useState<LiveRigDriverOption[]>([]);
  const [hasWasapi, setHasWasapi] = useState(false);
  const [osDevices, setOsDevices] = useState<NativeAudioDeviceList | null>(null);
  const mountedRef = useRef(true);
  const refreshInFlightRef = useRef(false);
  const refreshPendingRef = useRef(false);

  const refreshDevices = useCallback(async () => {
    if (refreshInFlightRef.current) {
      refreshPendingRef.current = true;
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const devices = await listNativeAudioDevices().catch(() => null);
      if (!mountedRef.current || !devices) return;
      setOsDevices(devices);
      rig.reconcileAudioCatalog(devices);
    } finally {
      refreshInFlightRef.current = false;
      if (refreshPendingRef.current && mountedRef.current) {
        refreshPendingRef.current = false;
        void refreshDevices();
      }
    }
  }, [rig]);

  useEffect(() => {
    mountedRef.current = true;
    void Promise.all([
      listLiveRigDrivers().catch(() => [] as LiveRigDriverOption[]),
      listNativeAudioDevices().catch(() => null),
    ]).then(([drivers, devices]) => {
      if (!mountedRef.current) return;
      setAsioDrivers(drivers.filter((d) => d.id.startsWith('asio:')));
      setHasWasapi(drivers.some((d) => d.id === 'wasapi'));
      if (devices) {
        setOsDevices(devices);
        rig.reconcileAudioCatalog(devices);
      }
    });

    const unsubscribe = subscribeAudioRouteChanges({
      onRouteEvent: (event: NativeAudioRouteChangeEvent) => {
        if (!mountedRef.current) return;
        if (event.catalog && (event.catalog.inputs.length > 0 || event.catalog.outputs.length > 0)) {
          setOsDevices(event.catalog);
          rig.reconcileAudioCatalog(event.catalog, event);
        } else {
          void refreshDevices();
        }
      },
      onDevicesChanged: (catalog: NativeAudioDeviceList) => {
        if (!mountedRef.current) return;
        if (catalog.inputs.length > 0 || catalog.outputs.length > 0) {
          setOsDevices(catalog);
          rig.reconcileAudioCatalog(catalog);
        } else {
          void refreshDevices();
        }
      },
      onDevicesMayHaveChanged: () => {
        void refreshDevices();
      },
    });

    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, [refreshDevices, rig]);

  const isIosDevices = isIosAudioCatalog(osDevices);

  useEffect(() => {
    if (audioOpen) {
      void refreshDevices();
    }
  }, [audioOpen, refreshDevices]);

  useEffect(() => {
    if (
      !audioOpen ||
      isIosDevices ||
      typeof window === 'undefined' ||
      typeof window.setInterval !== 'function'
    ) {
      return;
    }
    const timerId = window.setInterval(() => {
      void refreshDevices();
    }, 3000);
    return () => {
      window.clearInterval(timerId);
    };
  }, [audioOpen, isIosDevices, refreshDevices]);

  const preferredInput = loadNativeAudioPrefs().inputDevice ?? osDevices?.recommendedInput ?? null;
  return {
    asioDrivers,
    hasWasapi,
    osDevices,
    defaultAsioId: pickDefaultAsioId(asioDrivers, preferredInput),
  };
}

/** Desktop live play-through: guitar → native NAM amp + cab → interface outputs. */
export function LiveInputPanel({ board }: { board: PedalboardConfig }) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  if (!isTauriRuntime()) {
    if (isPhone) {
      return <p className={styles.webCompactNote}>{t('rig.live.desktopOnly')}</p>;
    }
    return (
      <Card>
        <p className={styles.alert}>{t('rig.live.desktopOnly')}</p>
      </Card>
    );
  }
  return <NativeLiveInputPanel board={board} />;
}

function NativeLiveInputPanel({ board }: { board: PedalboardConfig }) {
  const { t } = useI18n();
  const endpointsLabelId = useId();
  const audioDrawerId = useId();
  const trimId = useId();
  const gateId = useId();
  const volumeId = useId();
  const { data, setGlobalRigBypassed } = usePractice();
  const globalRigEnabled = data.globalRigEnabled === true;
  const globalRigEnabledRef = useRef(globalRigEnabled);
  useLayoutEffect(() => {
    globalRigEnabledRef.current = globalRigEnabled;
  }, [globalRigEnabled]);
  const [rig] = useState(() => getSharedNativeLiveRig());
  const meterFillRef = useRef<HTMLDivElement | null>(null);
  const [audioOpen, setAudioOpen] = useState(false);
  const [tunerOpen, setTunerOpen] = useState(false);
  const [showAdvancedEndpoints, setShowAdvancedEndpoints] = useState(false);
  const [isLearningGate, setIsLearningGate] = useState(false);
  const [dontShowFeedbackWarning, setDontShowFeedbackWarning] = useState(false);
  const learnTimerRef = useRef<number | null>(null);
  const [prefs, setPrefs] = useState<NativeAudioPreferences>(() => loadNativeAudioPrefs());
  const snap = useSyncExternalStore(rig.subscribe, rig.getSnapshot);
  const { asioDrivers, hasWasapi, osDevices, defaultAsioId } = useAudioInventory(rig, audioOpen);

  const applyMeterPeak = useCallback((peak: number) => {
    const el = meterFillRef.current;
    if (!el) return;
    el.style.transform = `scaleX(${peakToMeter(peak)})`;
    if (styles.meterClip) {
      el.classList.toggle(styles.meterClip, peak >= 0.98);
    }
  }, []);

  useEffect(() => {
    applyMeterPeak(rig.getLiveInputPeak());
    return rig.subscribeMeter(applyMeterPeak);
  }, [applyMeterPeak, rig]);

  useEffect(() => subscribeNativeAudioPrefs(setPrefs), []);

  // Only stop local Play Live on unmount when Global Rig is OFF; when Global Rig is ON,
  // keep playing seamlessly across all pages.
  useEffect(
    () => () => {
      if (learnTimerRef.current !== null) {
        window.clearInterval(learnTimerRef.current);
        learnTimerRef.current = null;
      }
      if (!globalRigEnabledRef.current) {
        void rig.stop();
      }
    },
    [rig],
  );
  useEffect(() => {
    void rig.syncBoard(board);
  }, [board, rig]);

  const isOn = snap.status === 'live' || snap.status === 'connecting';
  const activeRigId =
    resolveActiveRigId(
      data.activeRigId,
      data.savedRigs,
      undefined,
      data.workspaceMode?.instrument ?? 'guitar',
    ) ?? null;
  const toggle = () => {
    if (isOn) {
      if (globalRigEnabled) {
        setGlobalRigBypassed?.(true);
        void import('../../audio/liveSongRigController').then((m) => m.bypassGlobalLiveRig());
        return;
      }
      void rig.stop();
      return;
    }
    if (globalRigEnabled && activeRigId) {
      setGlobalRigBypassed?.(false);
      void import('../../audio/liveSongRigController').then((m) =>
        m.activateGlobalLiveRig(activeRigId, board, { retryIfError: true }),
      );
      return;
    }
    void rig.start(board);
  };
  const livePeak = rig.getLiveInputPeak();
  const meter = peakToMeter(livePeak);
  const clipping = livePeak >= 0.98;
  const trimReadout = t('rig.live.dbValue', {
    value: `${snap.trimDb > 0 ? '+' : ''}${snap.trimDb.toFixed(1)}`,
  });
  const gateEnabled = isInputGateEnabled(snap.inputGateDb);
  const gateReadout = gateEnabled
    ? t('rig.live.dbValue', { value: `${snap.inputGateDb}` })
    : t('rig.live.gateOff');
  const gateClamping = snap.status === 'live' && gateEnabled && Boolean(snap.rig?.inputGateClamping);
  const gateMeterPos = gateThresholdToMeterPos(snap.inputGateDb);
  const lowerLatencyInterfaceOut =
    osDevices?.outputs.find((d) => d.isAudioInterface) ?? null;
  const alert = describeAlert(snap, t, lowerLatencyInterfaceOut);
  const latencyTier = snap.status === 'live' && snap.rig ? classifyMonitorLatency(snap.rig.latencyMs) : null;
  const latencyTooltip = describeLatencyTooltip(snap);
  const dspCpuPct =
    snap.status === 'live' && snap.rig && typeof snap.rig.dspCpuPercent === 'number'
      ? Math.max(0, Math.min(999, Math.round(snap.rig.dspCpuPercent)))
      : null;
  const dspCpuPeakPct =
    snap.status === 'live' && snap.rig && typeof snap.rig.dspCpuPeakPercent === 'number'
      ? Math.max(0, Math.min(999, Math.round(snap.rig.dspCpuPeakPercent)))
      : dspCpuPct;
  const sampleRate = snap.rig?.sampleRate ?? 48_000;

  // Driver type on Windows: ASIO vs WASAPI.
  const canPickDriverType = asioDrivers.length > 0 && hasWasapi;
  const driverType: 'asio' | 'wasapi' =
    snap.driver === 'wasapi' || asioDrivers.length === 0 ? 'wasapi' : 'asio';
  const selectedAsioId =
    snap.driver && asioDrivers.some((d) => d.id === snap.driver) ? snap.driver : defaultAsioId;

  const activeIosOut =
    osDevices && isIosAudioCatalog(osDevices) ? getActiveOutputFromCatalog(osDevices) : null;
  const rawSelectedIn =
    snap.inputDevice ?? snap.rig?.inputDevice ?? prefs.inputDevice ?? osDevices?.recommendedInput ?? osDevices?.inputs[0]?.name ?? '';
  const rawSelectedOut =
    snap.outputDevice ??
    activeIosOut ??
    snap.rig?.outputDevice ??
    prefs.outputDevice ??
    osDevices?.recommendedOutput ??
    osDevices?.outputs[0]?.name ??
    '';
  const selectedInDevice =
    resolveMatchingDeviceValue(osDevices?.inputs, rawSelectedIn) ??
    osDevices?.recommendedInput ??
    osDevices?.inputs[0]?.name ??
    rawSelectedIn;
  const selectedOutDevice =
    resolveMatchingDeviceValue(osDevices?.outputs, rawSelectedOut) ??
    osDevices?.recommendedOutput ??
    osDevices?.outputs[0]?.name ??
    rawSelectedOut;

  const osInObj = osDevices?.inputs.find((d) => d.name === selectedInDevice);
  const osOutObj = osDevices?.outputs.find((d) => d.name === selectedOutDevice);
  const osInputGain = snap.osInputGain ?? snap.rig?.osInputGain ?? null;

  const inputDeviceCatalogKey = osDevices?.inputs.map((d) => d.name).join('\0') ?? '';

  useEffect(() => {
    if (!audioOpen || !selectedInDevice) return;
    void rig.refreshOsInputGain(selectedInDevice);
  }, [audioOpen, inputDeviceCatalogKey, rig, selectedInDevice]);

  const handleLearnGate = useCallback(() => {
    if (snap.status !== 'live' || isLearningGate) return;
    if (learnTimerRef.current !== null) {
      window.clearInterval(learnTimerRef.current);
      learnTimerRef.current = null;
    }
    setIsLearningGate(true);
    const samples: number[] = [];
    const initialPeak = rig.getLiveInputPeak();
    if (initialPeak > 0) samples.push(initialPeak);
    let ticks = 0;
    learnTimerRef.current = window.setInterval(() => {
      ticks += 1;
      samples.push(rig.getLiveInputPeak());
      if (ticks < 8) return;
      if (learnTimerRef.current !== null) {
        window.clearInterval(learnTimerRef.current);
        learnTimerRef.current = null;
      }
      setIsLearningGate(false);
      const learned = computeLearnedGateDb(samples);
      if (!learned) return;
      rig.setInputGateDb(learned.gateDb);
      showAppToast({
        tone: 'success',
        message: t('rig.live.learnGateDone', {
          gateDb: learned.gateDb,
          floorDb: learned.floorDb,
        }),
      });
    }, 80);
  }, [isLearningGate, rig, snap.status, t]);

  const handleLowerOsGain = useCallback(async () => {
    if (!alert || alert.lowerGainDb <= 0) return;
    const updated = await rig.lowerOsInputGain(alert.lowerGainDb, selectedInDevice || null);
    if (!updated) return;
    const pct = Math.round(updated.scalar * 100);
    showAppToast({
      tone: 'success',
      message: t('rig.live.osInputGainUpdated', { percent: pct }),
    });
  }, [alert, rig, selectedInDevice, t]);

  const canLowerOsGain = Boolean(
    alert && alert.lowerGainDb > 0 && osInputGain?.available && osInputGain.scalar > 0.02,
  );

  const inChannelCount = Math.max(1, snap.rig?.inputChannels ?? osInObj?.channels ?? 2);
  const inNames = snap.rig?.inputChannelNames ?? [];
  const outChannelCount = Math.max(1, snap.rig?.outputChannels ?? osOutObj?.channels ?? 2);
  const outNames = snap.rig?.outputChannelNames ?? [];
  const outPairCount = Math.max(1, Math.floor(outChannelCount / 2));

  const onDriverTypeChange = (nextType: 'asio' | 'wasapi') => {
    if (nextType === 'wasapi') {
      void rig.setDriver('wasapi');
    } else if (selectedAsioId) {
      void rig.setDriver(selectedAsioId);
    }
  };

  const isAsioView = driverType === 'asio' && asioDrivers.length > 0;
  const hasEndpointsToggle = !isAsioView && hasAdvancedAudioDevices(osDevices);
  const drawerGridClass = isAsioView
    ? canPickDriverType
      ? styles.drawerAsioWithDriver
      : styles.drawerAsioSolo
    : canPickDriverType
      ? styles.drawerWasapiWithDriver
      : hasEndpointsToggle
        ? styles.drawerLinuxEndpoints
        : styles.drawerFive;

  const dspToneClass = !snap.dspMetersEnabled
    ? styles.dspToggleOff
    : dspCpuPct === null
      ? styles.dspTogglePlayable
      : dspCpuPct < 55
        ? styles.dspToggleTight
        : dspCpuPct < 80
          ? styles.dspTogglePlayable
          : styles.dspToggleNoticeable;

  return (
    <Card>
      <div className={styles.panel}>
        {/* Tier 1: Transport power, live telemetry, and drawer utility actions */}
        <div className={styles.headerBar}>
          <div className={styles.transportGroup}>
            <Button
              variant={isOn ? 'primary' : 'secondary'}
              size="sm"
              icon={isOn ? 'graphic_eq' : 'cable'}
              className={styles.playLiveBtn}
              role="switch"
              aria-checked={isOn}
              onClick={toggle}
            >
              {t(isOn ? 'rig.live.enabled' : 'rig.live.disabled')}
            </Button>
            <span className={styles.headerDivider} aria-hidden="true" />
            <div className={styles.telemetryGroup}>
              <span
                className={`${styles.latencyBadge} ${
                  latencyTier === 'tight'
                    ? styles.latencyTight
                    : latencyTier === 'playable'
                      ? styles.latencyPlayable
                      : latencyTier === 'noticeable'
                        ? styles.latencyNoticeable
                        : styles.latencyIdle
                }`}
                title={latencyTooltip}
                aria-live="polite"
              >
                <span className={styles.latencyDot} aria-hidden="true" />
                <span className="sr-only">{t('rig.live.monitorLatencySr')}</span>
                {snap.status === 'live' && snap.rig ? `${snap.rig.latencyMs.toFixed(1)} ms` : '— ms'}
              </span>
              <button
                type="button"
                aria-pressed={snap.dspMetersEnabled}
                className={`${styles.dspToggle} ${dspToneClass}`}
                title={
                  snap.dspMetersEnabled
                    ? dspCpuPct !== null
                      ? `${t('rig.live.dspCpuTooltip', { avg: dspCpuPct, peak: dspCpuPeakPct ?? dspCpuPct })} — ${t('rig.live.dspToggleTooltipOn')}`
                      : t('rig.live.dspToggleTooltipOn')
                    : t('rig.live.dspToggleTooltipOff')
                }
                onClick={() => rig.setDspMetersEnabled(!snap.dspMetersEnabled)}
              >
                <span className={styles.dspDot} aria-hidden="true" />
                <span>
                  {!snap.dspMetersEnabled
                    ? t('rig.live.dspToggleOff')
                    : dspCpuPct !== null
                      ? t('rig.live.dspCpuLabel', { pct: dspCpuPct })
                      : t('rig.live.dspToggleOnIdle')}
                </span>
              </button>
            </div>
          </div>

          <div className={styles.utilityGroup}>
            <Button
              variant={tunerOpen ? 'primary' : 'secondary'}
              size="sm"
              icon="music_note"
              className={styles.tunerBtn}
              aria-expanded={tunerOpen}
              onClick={() => setTunerOpen((v) => !v)}
            >
              {t('tuner.navButton')}
            </Button>
            <Button
              variant={audioOpen ? 'primary' : 'secondary'}
              size="sm"
              icon="tune"
              className={styles.audioBtn}
              aria-expanded={audioOpen}
              aria-controls={audioOpen ? audioDrawerId : undefined}
              onClick={() => setAudioOpen((v) => !v)}
            >
              {t('rig.live.audio')}
            </Button>
          </div>
        </div>

        {/* Collapsible Audio Drawer - appears immediately below the Audio button for fast access and logical Tab order */}
        {audioOpen && (
          <div id={audioDrawerId} className={`${styles.drawer} ${drawerGridClass}`}>
            {canPickDriverType && (
              <label className={`${styles.field} ${styles.fieldWide}`}>
                <span>{t('rig.live.driver')}</span>
                <select
                  value={driverType}
                  disabled={snap.status === 'connecting'}
                  onChange={(e) => onDriverTypeChange(e.target.value as 'asio' | 'wasapi')}
                >
                  <option value="asio">ASIO</option>
                  <option value="wasapi">WASAPI</option>
                </select>
              </label>
            )}

            {driverType === 'asio' && asioDrivers.length > 0 ? (
              <label className={`${styles.field} ${styles.fieldWide}`}>
                <span>{t('rig.live.device')}</span>
                <select
                  value={selectedAsioId}
                  disabled={snap.status === 'connecting'}
                  onChange={(e) => void rig.setDriver(e.target.value)}
                >
                  {asioDrivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {stripAsioSuffix(d.label)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                {osDevices && osDevices.inputs.length > 0 && (
                  <label className={`${styles.field} ${styles.fieldWide}`}>
                    <span>{t('rig.live.inDevice')}</span>
                    <select
                      value={selectedInDevice}
                      disabled={snap.status === 'connecting'}
                      onChange={(e) => void rig.setInputDevice(e.target.value)}
                    >
                      <AudioDeviceSelectOptions
                        devices={osDevices.inputs}
                        selectedValue={selectedInDevice}
                        showAdvanced={showAdvancedEndpoints}
                        showChannels={false}
                      />
                    </select>
                  </label>
                )}
                {osDevices && osDevices.outputs.length > 0 && (
                  <label className={`${styles.field} ${styles.fieldWide}`}>
                    <span>{t('rig.live.outDevice')}</span>
                    <select
                      value={selectedOutDevice}
                      disabled={snap.status === 'connecting'}
                      onChange={(e) => void rig.setOutputDevice(e.target.value)}
                    >
                      <AudioDeviceSelectOptions
                        devices={osDevices.outputs}
                        selectedValue={selectedOutDevice}
                        showAdvanced={showAdvancedEndpoints}
                        showChannels={false}
                      />
                    </select>
                  </label>
                )}
                {hasAdvancedAudioDevices(osDevices) && (
                  <div className={`${styles.field} ${styles.fieldWide}`}>
                    <span id={endpointsLabelId}>{t('rig.live.endpointsLabel')}</span>
                    <Button
                      variant={showAdvancedEndpoints ? 'secondary' : 'ghost'}
                      size="sm"
                      aria-pressed={showAdvancedEndpoints}
                      aria-describedby={endpointsLabelId}
                      onClick={() => setShowAdvancedEndpoints((v) => !v)}
                    >
                      {t(showAdvancedEndpoints ? 'rig.live.allAlsa' : 'rig.live.cleanEndpoints')}
                    </Button>
                  </div>
                )}
              </>
            )}

            <label className={styles.field}>
              <span>{t('rig.live.input')}</span>
              <select value={snap.inputChannel} onChange={(e) => rig.setInputChannel(Number(e.target.value))}>
                {Array.from({ length: inChannelCount }, (_, i) => (
                  <option key={i} value={i}>
                    {inNames[i] ? `${i + 1} · ${inNames[i]}` : t('rig.live.channel', { n: i + 1 })}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.field}>
              <span>{t('rig.live.output')}</span>
              <select value={snap.outputPair} onChange={(e) => rig.setOutputPair(Number(e.target.value))}>
                {Array.from({ length: outPairCount }, (_, pair) => {
                  const l = pair * 2;
                  const r = l + 1;
                  const label =
                    outNames[l] && outNames[r]
                      ? `${l + 1}–${r + 1} · ${outNames[l]}`
                      : `${l + 1}–${r + 1}`;
                  return (
                    <option key={pair} value={pair}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span>{t('rig.live.buffer')}</span>
              <select
                value={snap.bufferFrames}
                disabled={snap.status === 'connecting'}
                onChange={(e) => void rig.setBufferFrames(Number(e.target.value))}
              >
                {LIVE_BUFFER_OPTIONS.map((frames) => (
                  <option key={frames} value={frames}>
                    {t('rig.live.bufferOption', { frames, ms: ((frames / sampleRate) * 1000).toFixed(1) })}
                  </option>
                ))}
              </select>
            </label>

            <LiveInputCleanupRow
              osInputGain={osInputGain}
              inputHumFilter={snap.inputHumFilter}
              isLive={snap.status === 'live'}
              isLearningGate={isLearningGate}
              onOsInputGainChange={(scalar) => void rig.setOsInputGain(scalar, selectedInDevice || null)}
              onHumFilterChange={(mode) => rig.setInputHumFilter(mode)}
              onLearnGate={handleLearnGate}
            />
          </div>
        )}

        {/* Tier 2: Left-to-right audio signal-flow staging grid (Input -> Trim -> Gate -> Volume) */}
        <div className={styles.stagingGrid}>
          <div className={`${styles.controlCell} ${styles.meterCell}`}>
            <div className={styles.cellHeader}>
              <span className={styles.cellLabel}>{t('rig.live.input')}</span>
              <span className={styles.meterTargetNote} aria-hidden="true">
                −12 dBFS
              </span>
            </div>
            <div className={styles.meterTrackWrap}>
              <div className={styles.meter} aria-hidden="true">
                <div
                  ref={meterFillRef}
                  className={`${styles.meterFill} ${clipping ? styles.meterClip : ''}`}
                  style={{ transform: `scaleX(${meter})` }}
                />
                {gateMeterPos !== null && (
                  <div className={styles.meterGate} style={{ insetInlineStart: `${gateMeterPos * 100}%` }} />
                )}
                <div
                  className={styles.meterTarget}
                  style={{ insetInlineStart: `${EXPECTED_INPUT_METER_POS * 100}%` }}
                />
              </div>
            </div>
          </div>

          <div className={`${styles.controlCell} ${styles.trim}`}>
            <div className={styles.cellHeader}>
              <label htmlFor={trimId} className={styles.cellLabel}>
                {t('rig.live.trim')}
              </label>
              <span className={styles.trimValue} aria-hidden="true">
                {trimReadout}
              </span>
            </div>
            <input
              id={trimId}
              type="range"
              className={styles.stageSlider}
              min={MONITOR_TRIM_MIN_DB}
              max={MONITOR_TRIM_MAX_DB}
              step={0.5}
              value={snap.trimDb}
              style={{
                ['--attr-min' as string]: MONITOR_TRIM_MIN_DB,
                ['--attr-max' as string]: MONITOR_TRIM_MAX_DB,
                ['--control-value' as string]: snap.trimDb,
              }}
              aria-valuetext={trimReadout}
              onChange={(e) => rig.setTrimDb(Number(e.target.value))}
            />
          </div>

          <div className={`${styles.controlCell} ${styles.gate}`} title={t('rig.live.gateHint')}>
            <div className={styles.cellHeader}>
              <label htmlFor={gateId} className={`${styles.cellLabel} ${styles.gateLabel}`}>
                <span
                  className={`${styles.gateLed} ${
                    !gateEnabled
                      ? styles.gateLedOff
                      : gateClamping
                        ? styles.gateLedClamping
                        : styles.gateLedOpen
                  }`}
                  aria-hidden="true"
                />
                <span>{t('rig.live.gate')}</span>
              </label>
              <span className={styles.gateValue} aria-hidden="true">
                {gateReadout}
              </span>
            </div>
            <input
              id={gateId}
              type="range"
              className={styles.stageSlider}
              min={INPUT_GATE_MIN_DB}
              max={INPUT_GATE_MAX_DB}
              step={1}
              value={snap.inputGateDb}
              style={{
                ['--attr-min' as string]: INPUT_GATE_MIN_DB,
                ['--attr-max' as string]: INPUT_GATE_MAX_DB,
                ['--control-value' as string]: snap.inputGateDb,
              }}
              aria-valuetext={gateReadout}
              onChange={(e) => rig.setInputGateDb(Number(e.target.value))}
            />
          </div>

          <div className={`${styles.controlCell} ${styles.volume}`} title={t('rig.live.volumeHint')}>
            <div className={styles.cellHeader}>
              <label htmlFor={volumeId} className={styles.cellLabel}>
                {t('rig.live.volume')}
              </label>
              <span className={styles.volumeValue} aria-hidden="true">
                {snap.outputVolumePct}%
              </span>
            </div>
            <input
              id={volumeId}
              type="range"
              className={styles.stageSlider}
              min={OUTPUT_VOLUME_MIN_PCT}
              max={OUTPUT_VOLUME_MAX_PCT}
              step={1}
              value={snap.outputVolumePct}
              style={{
                ['--attr-min' as string]: OUTPUT_VOLUME_MIN_PCT,
                ['--attr-max' as string]: OUTPUT_VOLUME_MAX_PCT,
                ['--control-value' as string]: snap.outputVolumePct,
              }}
              aria-label={t('rig.live.volumeAria')}
              aria-valuetext={`${snap.outputVolumePct}%`}
              onChange={(e) => rig.setOutputVolumePct(Number(e.target.value))}
            />
          </div>
        </div>

        {tunerOpen && (
          <div className={styles.tunerDrawer}>
            <ChromaticTuner variant="inline" autoStart />
          </div>
        )}

        {/* Permanently reserve a fixed-height status/alert slot so Play Live, speaker DSP hints,
            and clipping warnings never cause layout shift on the pedalboard below. */}
        <div className={styles.alertSlot} aria-live="polite">
          {alert ? (
            <>
              <p
                className={`${styles.alert} ${alert.danger ? styles.alertDanger : styles.alertWarn}`}
                title={alert.text}
              >
                {alert.text}
              </p>
              {canLowerOsGain && (
                <Button
                  variant="secondary"
                  size="sm"
                  className={styles.alertActionBtn}
                  onClick={() => void handleLowerOsGain()}
                >
                  {t('rig.live.lowerOsGainAction', { db: alert.lowerGainDb })}
                </Button>
              )}
            </>
          ) : (
            <p className={styles.alert}>
              {snap.status === 'connecting'
                ? t('rig.live.connecting')
                : !isOn
                  ? t('rig.live.off')
                  : ''}
            </p>
          )}
        </div>
      </div>

      <ModalDialog
        open={snap.awaitingHeadphones}
        title={t('rig.live.headphonesTitle')}
        onClose={() => {
          setDontShowFeedbackWarning(false);
          if (rig.getSnapshot().awaitingHeadphones) void rig.stop();
        }}
        footer={
          <>
            <Button
              variant="secondary"
              autoFocus
              onClick={() => {
                setDontShowFeedbackWarning(false);
                void rig.stop();
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const persist = dontShowFeedbackWarning;
                setDontShowFeedbackWarning(false);
                rig.confirmHeadphones({ dontShowAgain: persist });
              }}
            >
              {t('rig.live.headphonesConfirm')}
            </Button>
          </>
        }
      >
        <div className={styles.feedbackModalBody}>
          <p className={styles.alert}>
            {t('rig.live.headphonesBody', {
              device: osInObj
                ? getAudioDeviceDisplayName(osInObj)
                : snap.rig?.inputDevice ?? t('rig.live.headphonesUnknownDevice'),
            })}
          </p>
          <label className={styles.feedbackDismissRow}>
            <input
              type="checkbox"
              checked={dontShowFeedbackWarning}
              onChange={(e) => setDontShowFeedbackWarning(e.target.checked)}
            />
            <span>{t('rig.live.dontShowAgain')}</span>
          </label>
        </div>
      </ModalDialog>
    </Card>
  );
}

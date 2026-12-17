import { useCallback, useEffect, useRef, useState, type Ref } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  downloadLocalModel,
  isJamModelId,
  isModelOperationInProgressError,
  MAGENTA_MRT3_MODEL_ID,
  subscribeModelDownloadProgress,
  type ModelDownloadProgress,
} from '../audio/localModelsApi';
import {
  hydrateNativeAudioPrefsFromDesktop,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  type NativeAudioDeviceList,
  type NativeAudioPreferences,
} from '../audio/nativeRhythmBridge';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { JamControlsPanel } from '../components/jam/JamControlsPanel';
import { JamMeterStrip, type JamMetricsListener } from '../components/jam/JamMeterStrip';
import { JamModeWebGate } from '../components/jam/JamModeWebGate';
import { JamSetupCard } from '../components/jam/JamSetupCard';
import { showAppToast } from '../components/ui/AppToast';
import { Badge, Button, Card } from '../components/ui/Primitives';
import { useI18n } from '../i18n/useI18n';
import {
  getJamEngineStatus,
  loadJamSettings,
  resetJamContext,
  saveJamSettings,
  setupJamEngine,
  startJamSession,
  stopJamSession,
  subscribeJamMetrics,
  subscribeJamSetupLogs,
  updateJamParams,
} from '../jam/jamApi';
import {
  getJamModelOption,
  resolveSelectedJamModel,
  type JamEngineStatus,
  type JamMetricsEvent,
  type JamSessionSettings,
} from '../jam/types';
import { usePractice } from '../state/store';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './JamPage.module.css';

export default function JamPage() {
  const { data, setExperimentalAiJam } = usePractice();
  const { isTrackExtractionAvailable, isMobileNativeApp } = getRuntimeCapabilities();
  const pageRef = useRef<HTMLDivElement | null>(null);
  const focusAfterEnableRef = useRef(false);

  useEffect(() => {
    if (!focusAfterEnableRef.current || data.experimentalAiJam !== true) return;
    focusAfterEnableRef.current = false;
    const heading = pageRef.current?.querySelector<HTMLHeadingElement>('h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [data.experimentalAiJam]);

  if (isMobileNativeApp) {
    return <Navigate to="/" replace />;
  }
  if (data.experimentalAiJam !== true) {
    return (
      <JamExperimentalGate
        onEnable={() => {
          focusAfterEnableRef.current = true;
          setExperimentalAiJam(true);
        }}
      />
    );
  }
  if (!isTrackExtractionAvailable) {
    return <JamModeWebGate pageRef={pageRef} />;
  }
  return <DesktopJamStudio pageRef={pageRef} />;
}

function JamExperimentalGate({ onEnable }: { readonly onEnable: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <div className={styles.page}>
      <PageHeader
        title={t('jam.title')}
        subtitle={t('jam.subtitle')}
        badges={<Badge tone="info">{t('settings.experimental.badge')}</Badge>}
      />

      <Card className={styles.setupCard}>
        <h2 className={styles.panelTitle}>{t('jam.experimentalGateTitle')}</h2>
        <p className={styles.setupDesc}>{t('jam.experimentalGateDesc')}</p>
        <div className={styles.transportActions}>
          <Button variant="primary" icon="science" onClick={onEnable}>
            {t('jam.experimentalEnableBtn')}
          </Button>
          <Button variant="secondary" icon="settings" onClick={() => navigate('/settings')}>
            {t('nav.settings')}
          </Button>
        </div>
      </Card>
    </div>
  );
}

function DesktopJamStudio({ pageRef }: { readonly pageRef?: Ref<HTMLDivElement> }) {
  const { t } = useI18n();
  const { data, setExperimentalAiJamModel } = usePractice();
  const [status, setStatus] = useState<JamEngineStatus | null>(null);
  const [settings, setSettings] = useState<JamSessionSettings>(() => loadJamSettings());
  const [audioPrefs, setAudioPrefs] = useState<NativeAudioPreferences>(() => loadNativeAudioPrefs());
  const [devices, setDevices] = useState<NativeAudioDeviceList | null>(null);
  const [warmupMessage, setWarmupMessage] = useState<string | null>(null);
  const [busyStep, setBusyStep] = useState<'runtime' | 'model' | 'all' | null>(null);
  const [starting, setStarting] = useState(false);
  const [setupLog, setSetupLog] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<ModelDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const metricsRef = useRef<JamMetricsEvent | null>(null);
  const metricsListenersRef = useRef<Set<JamMetricsListener>>(new Set());
  const runningRef = useRef(false);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  const settingsRef = useRef(settings);
  const saveTimerRef = useRef<number | null>(null);

  const publishMetrics = useCallback((ev: JamMetricsEvent | null) => {
    metricsRef.current = ev;
    metricsListenersRef.current.forEach((listener) => listener(ev));
  }, []);

  const getMetrics = useCallback(() => metricsRef.current, []);

  const subscribeMetrics = useCallback((listener: JamMetricsListener) => {
    metricsListenersRef.current.add(listener);
    return () => {
      metricsListenersRef.current.delete(listener);
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const snap = await getJamEngineStatus();
      setStatus(snap);
      runningRef.current = snap?.running ?? false;
      if (snap?.error) setError(snap.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await listNativeAudioDevices();
      setDevices(list);
    } catch {
      // Non-fatal if OS audio subsystem is temporarily busy.
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getJamEngineStatus().catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
        return null;
      }),
      listNativeAudioDevices().catch(() => null),
      hydrateNativeAudioPrefsFromDesktop().catch(() => null),
    ]).then(([snap, devList, hydratedPrefs]) => {
      if (!active) return;
      if (snap) {
        setStatus(snap);
        runningRef.current = snap.running;
        if (snap.error) setError(snap.error);
      }
      if (devList) setDevices(devList);
      if (hydratedPrefs) setAudioPrefs(hydratedPrefs);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void subscribeJamMetrics((ev) => {
      if (disposed) return;
      publishMetrics(ev);
      if (startingRef.current) {
        const nextMsg = ev.message ?? null;
        setWarmupMessage((prev) => (prev === nextMsg ? prev : nextMsg));
      }
      if (ev.stage === 'error') {
        if (ev.message) setError(ev.message);
        runningRef.current = false;
        void refreshStatus();
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    }).catch(() => {});

    void subscribeJamSetupLogs((line) => {
      if (!disposed) setSetupLog(line);
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    }).catch(() => {});

    void subscribeModelDownloadProgress((ev) => {
      if (!disposed && isJamModelId(ev.id)) {
        setDownloadProgress(ev);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    }).catch(() => {});

    return () => {
      mountedRef.current = false;
      disposed = true;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        saveJamSettings(settingsRef.current);
      }
      for (const fn of unlisteners) fn();
      if (runningRef.current || startingRef.current) {
        void stopJamSession(false);
      }
    };
  }, [publishMetrics, refreshStatus]);

  const handleInstallRuntime = async () => {
    setBusyStep('runtime');
    setError(null);
    setSetupLog(t('jam.setupWorking'));
    try {
      const next = await setupJamEngine();
      setStatus(next);
      showAppToast({ tone: 'success', message: t('jam.runtimeInstalledToast') });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep(null);
      setSetupLog(null);
    }
  };

  const selectedModelId = resolveSelectedJamModel(data.experimentalAiJamModel, status);
  const isSelectedModelInstalled = Boolean(status?.installedModels.includes(selectedModelId));

  const formatModelError = (err: unknown): string => {
    if (isModelOperationInProgressError(err)) {
      return t('settings.models.operationInProgress');
    }
    return err instanceof Error ? err.message : String(err);
  };

  const handleDownloadModel = async () => {
    setBusyStep('model');
    setError(null);
    setDownloadProgress(null);
    try {
      await downloadLocalModel(selectedModelId);
      await refreshStatus();
      showAppToast({ tone: 'success', message: t('jam.modelDownloadedToast') });
    } catch (err) {
      setError(formatModelError(err));
    } finally {
      setBusyStep(null);
      setDownloadProgress(null);
    }
  };

  const handleInstallAll = async () => {
    if (!status) return;
    setBusyStep('all');
    setError(null);
    try {
      if (!status.pythonReady) {
        setSetupLog(t('jam.setupWorking'));
        const afterRuntime = await setupJamEngine();
        setStatus(afterRuntime);
      }
      if (!isSelectedModelInstalled) {
        setSetupLog(null);
        await downloadLocalModel(selectedModelId);
      }
      await refreshStatus();
      showAppToast({ tone: 'success', message: t('jam.readyToast') });
    } catch (err) {
      setError(formatModelError(err));
    } finally {
      setBusyStep(null);
      setSetupLog(null);
      setDownloadProgress(null);
    }
  };

  const handleToggleJam = async () => {
    if (status?.running) {
      await stopJamSession(false);
      runningRef.current = false;
      publishMetrics(null);
      setWarmupMessage(null);
      await refreshStatus();
      return;
    }

    setStarting(true);
    startingRef.current = true;
    setWarmupMessage(null);
    setError(null);
    try {
      const next = await startJamSession({
        modelId: selectedModelId,
        inputDevice: audioPrefs.inputDevice,
        outputDevice: audioPrefs.outputDevice,
        channelMode: audioPrefs.channelMode,
        inputGainDb: settings.inputGainDb,
        dryMonitorLevel: settings.dryMonitorLevel,
        accompanimentLevel: settings.accompanimentLevel,
        prompt: settings.prompt,
        role: settings.role,
        temperature: settings.temperature,
        topK: settings.topK,
        cfgMusiccoca: settings.cfgMusiccoca,
        cfgAudio: settings.cfgAudio,
        cfgRole: settings.cfgRole,
      });
      if (!mountedRef.current) {
        void stopJamSession(false);
        return;
      }
      setStatus(next);
      runningRef.current = next.running;
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
        await refreshStatus();
      }
    } finally {
      startingRef.current = false;
      if (mountedRef.current) {
        setStarting(false);
        setWarmupMessage(null);
      }
    }
  };

  const handleResetPhrase = async () => {
    await resetJamContext();
    showAppToast({ tone: 'info', message: t('jam.resetPhraseToast') });
  };

  const handleUnloadModel = useCallback(async () => {
    await stopJamSession(true);
    runningRef.current = false;
    publishMetrics(null);
    setWarmupMessage(null);
    await refreshStatus();
    showAppToast({ tone: 'info', message: t('jam.unloadedToast') });
  }, [publishMetrics, refreshStatus, t]);

  const handleUpdateSettings = useCallback((patch: Partial<JamSessionSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      saveJamSettings(settingsRef.current);
    }, 200);
    if (runningRef.current) {
      void updateJamParams(patch);
    }
  }, []);

  const handleUpdateAudioPrefs = useCallback((patch: Partial<NativeAudioPreferences>) => {
    setAudioPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveNativeAudioPrefs(next);
      return next;
    });
  }, []);

  const handleRefreshDevicesClick = useCallback(() => {
    void refreshDevices();
  }, [refreshDevices]);

  const handleUnloadModelClick = useCallback(() => {
    void handleUnloadModel();
  }, [handleUnloadModel]);

  const isReady = Boolean(status?.supported && status.pythonReady && isSelectedModelInstalled);
  const isRunning = Boolean(status?.running);
  const selectedModelMeta = getJamModelOption(selectedModelId);
  const isRealtimeForSelected = Boolean(
    selectedModelMeta.proTierRealtime
      ? status?.realtimeRecommendedQ4
      : status?.realtimeRecommended,
  );
  const canSwitchToRecommendedForRealtime = Boolean(
    status &&
      selectedModelId === MAGENTA_MRT3_MODEL_ID &&
      !status.realtimeRecommended &&
      status.realtimeRecommendedQ4 &&
      status.recommendedModelId !== selectedModelId,
  );

  return (
    <div ref={pageRef} className={styles.page}>
      <PageHeader
        title={t('jam.title')}
        subtitle={t('jam.subtitle')}
        badges={
          <>
            <Badge tone="info">{t('settings.experimental.badge')}</Badge>
            {status && (
              <Badge tone={isRunning ? 'success' : isReady ? 'accent' : 'neutral'}>
                {isRunning
                  ? t('jam.badgeLive')
                  : starting
                    ? t('jam.badgeLoading')
                    : isReady
                      ? t('jam.badgeReady')
                      : !status.supported
                        ? t('jam.desktopOnly')
                        : t('jam.badgeSetupNeeded')}
              </Badge>
            )}
          </>
        }
        actions={isReady && (
          <>
            <Button
              variant={isRunning ? 'danger' : 'primary'}
              icon={isRunning ? 'stop' : 'play_arrow'}
              disabled={starting}
              onClick={() => void handleToggleJam()}
            >
              {starting
                ? t('jam.startingBtn')
                : isRunning
                  ? t('jam.stopJamBtn')
                  : t('jam.startJamBtn')}
            </Button>
            {isRunning && (
              <Button
                variant="secondary"
                icon="restart_alt"
                onClick={() => void handleResetPhrase()}
              >
                {t('jam.resetPhraseBtn')}
              </Button>
            )}
          </>
        )}
      />

      {!status ? (
        <Card className={styles.setupCard}>
          {error ? (
            <>
              <div className={styles.errorBanner} role="alert">
                {error}
              </div>
              <div>
                <Button variant="secondary" icon="refresh" onClick={() => void refreshStatus()}>
                  {t('common.retry')}
                </Button>
              </div>
            </>
          ) : (
            <p className={styles.setupDesc}>{t('jam.checkingEnv')}</p>
          )}
        </Card>
      ) : !isReady ? (
        <JamSetupCard
          status={status}
          selectedModelId={selectedModelId}
          busyStep={busyStep}
          setupLog={setupLog}
          downloadProgress={downloadProgress}
          error={error}
          onSelectModel={setExperimentalAiJamModel}
          onInstallAll={() => void handleInstallAll()}
          onInstallRuntime={() => void handleInstallRuntime()}
          onDownloadModel={() => void handleDownloadModel()}
        />
      ) : (
        <>
          {starting && warmupMessage && (
            <div className={styles.statusBanner} role="status" aria-live="polite">
              <span className="material-symbols-outlined" aria-hidden="true">
                auto_awesome
              </span>
              <span>{warmupMessage}</span>
            </div>
          )}

          {error && (
            <div className={styles.errorBanner} role="alert">
              <span className="material-symbols-outlined" aria-hidden="true">
                error
              </span>
              <span>{error}</span>
            </div>
          )}

          {!isRealtimeForSelected && (
            <div className={styles.statusBanner} role="note">
              <span className="material-symbols-outlined" aria-hidden="true">
                speed
              </span>
              <span className={styles.bannerMessage}>
                {canSwitchToRecommendedForRealtime
                  ? t('jam.chipSwitchToRecommendedWarning', { chip: status.chipName ?? t('jam.thisMac') })
                  : t('jam.chipSlowWarning', { chip: status.chipName ?? t('jam.thisMac') })}
              </span>
              {canSwitchToRecommendedForRealtime && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="bolt"
                  disabled={isRunning || starting}
                  onClick={() => setExperimentalAiJamModel(status.recommendedModelId)}
                >
                  {t('jam.switchToRecommendedBtn')}
                </Button>
              )}
            </div>
          )}

          <JamControlsPanel
            settings={settings}
            running={isRunning || starting}
            workerWarm={status.workerWarm}
            chipName={status.chipName}
            selectedModelId={selectedModelId}
            recommendedModelId={status.recommendedModelId}
            installedModels={status.installedModels}
            devices={devices}
            audioPrefs={audioPrefs}
            onSelectModel={setExperimentalAiJamModel}
            onUpdateSettings={handleUpdateSettings}
            onUpdateAudioPrefs={handleUpdateAudioPrefs}
            onRefreshDevices={handleRefreshDevicesClick}
            onUnloadModel={handleUnloadModelClick}
            meterStrip={
              <JamMeterStrip
                running={isRunning}
                getMetrics={getMetrics}
                subscribeMetrics={subscribeMetrics}
              />
            }
          />

          <p className={styles.headphoneFooter} role="note">
            <span className="material-symbols-outlined" aria-hidden="true">
              headphones
            </span>
            <span>{t('jam.headphonesWarning')}</span>
          </p>
        </>
      )}
    </div>
  );
}

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  findRecommendedDeviceLabel,
  hasAdvancedAudioDevices,
  resolveMatchingDeviceValue,
} from '../../audio/audioDeviceFormatting';
import {
  isIosAudioCatalog,
  reconcileOutputDeviceSelection,
  subscribeAudioRouteChanges,
  type NativeAudioRouteChangeEvent,
} from '../../audio/audioRouteSync';
import {
  clampMonitorGain,
  hydrateNativeAudioPrefsFromDesktop,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  subscribeNativeAudioPrefs,
  updateNativeAudioParams,
  type NativeAudioDeviceList,
  type NativeAudioPreferences,
} from '../../audio/nativeRhythmBridge';
import { AudioDeviceSelectOptions } from '../audio/AudioDeviceSelectOptions';
import { Badge, Button, Card, Switch } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';

/**
 * Cross-platform Desktop Audio Interface & Channel Selector (CoreAudio / WASAPI / ALSA).
 * Works with any USB audio interface or guitar amp modeler (Fractal, Helix, Quad Cortex, Focusrite, etc.).
 */
export function AudioInterfaceSettingsCard() {
  const { t } = useI18n();
  const monitorTitleId = useId();
  const monitorSubId = useId();
  const [devices, setDevices] = useState<NativeAudioDeviceList | null>(null);
  const [prefs, setPrefs] = useState<NativeAudioPreferences>(() => loadNativeAudioPrefs());
  const [showAdvancedEndpoints, setShowAdvancedEndpoints] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const scanInFlightRef = useRef(false);

  const applyCatalogUpdate = useCallback(
    (list: NativeAudioDeviceList, routeEvent?: NativeAudioRouteChangeEvent | null) => {
      if (!mountedRef.current) return;
      setDevices(list);
      setError(null);
      if (routeEvent || isIosAudioCatalog(list)) {
        const current = loadNativeAudioPrefs();
        const reconciledOut = reconcileOutputDeviceSelection(current.outputDevice, list, routeEvent);
        if (current.outputDevice && current.outputDevice !== reconciledOut) {
          saveNativeAudioPrefs({ outputDevice: reconciledOut });
        }
      }
    },
    [],
  );

  const scanDevices = useCallback(async () => {
    if (scanInFlightRef.current || !mountedRef.current) return;
    scanInFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const list = await listNativeAudioDevices();
      if (!mountedRef.current) return;
      applyCatalogUpdate(list);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      scanInFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [applyCatalogUpdate]);

  useEffect(() => {
    mountedRef.current = true;
    void hydrateNativeAudioPrefsFromDesktop().then((hydrated) => {
      if (mountedRef.current) setPrefs(hydrated);
    });
    listNativeAudioDevices()
      .then((list) => {
        if (mountedRef.current) {
          applyCatalogUpdate(list);
        }
      })
      .catch((err) => {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setLoading(false);
        }
      });

    const unsubPrefs = subscribeNativeAudioPrefs(setPrefs);
    const unsubRoute = subscribeAudioRouteChanges({
      onRouteEvent: (event) => {
        if (!mountedRef.current) return;
        if (event.catalog && (event.catalog.inputs.length > 0 || event.catalog.outputs.length > 0)) {
          applyCatalogUpdate(event.catalog, event);
        } else {
          void scanDevices();
        }
      },
      onDevicesMayHaveChanged: () => {
        if (mountedRef.current) void scanDevices();
      },
    });

    return () => {
      mountedRef.current = false;
      unsubPrefs();
      unsubRoute();
    };
  }, [applyCatalogUpdate, scanDevices]);

  const updatePref = (patch: Partial<NativeAudioPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveNativeAudioPrefs(next);
      return next;
    });
    if (patch.monitorEnabled !== undefined || patch.monitorGain !== undefined) {
      void updateNativeAudioParams({
        ...(patch.monitorEnabled !== undefined ? { monitorEnabled: patch.monitorEnabled } : {}),
        ...(patch.monitorGain !== undefined ? { monitorGain: patch.monitorGain } : {}),
      }).catch(() => {});
    }
  };

  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <h3 className={styles.sectionTitle}>{t('settings.audio.title')}</h3>
          <p className={styles.sectionSub}>{t('settings.audio.sub')}</p>
        </div>
        <div className={styles.btnGroup}>
          {devices?.driverBackend && <Badge tone="success">{devices.driverBackend}</Badge>}
          <Button variant="secondary" size="sm" icon="refresh" disabled={loading} onClick={() => void scanDevices()}>
            {loading ? t('settings.audio.scanning') : t('jam.rescanDevices')}
          </Button>
        </div>
      </div>

      {error && (
        <div className={`${styles.banner} ${styles.banner_danger}`} role="alert">
          {error}
        </div>
      )}

      <div className={styles.audioGrid}>
        <label className={styles.audioField}>
          <span>{t('jam.inputDevice')}</span>
          <select
            value={resolveMatchingDeviceValue(devices?.inputs, prefs.inputDevice) ?? ''}
            onChange={(e) => updatePref({ inputDevice: e.target.value || null })}
          >
            <option value="">
              {t('settings.audio.auto')}
              {devices?.recommendedInput
                ? ` (${findRecommendedDeviceLabel(devices.inputs, devices.recommendedInput)})`
                : ''}
            </option>
            {devices && (
              <AudioDeviceSelectOptions
                devices={devices.inputs}
                selectedValue={resolveMatchingDeviceValue(devices.inputs, prefs.inputDevice)}
                showAdvanced={showAdvancedEndpoints}
              />
            )}
          </select>
        </label>

        <label className={styles.audioField}>
          <span>{t('jam.outputDevice')}</span>
          <select
            value={resolveMatchingDeviceValue(devices?.outputs, prefs.outputDevice) ?? ''}
            onChange={(e) => updatePref({ outputDevice: e.target.value || null })}
          >
            <option value="">
              {t('settings.audio.auto')}
              {devices?.recommendedOutput
                ? ` (${findRecommendedDeviceLabel(devices.outputs, devices.recommendedOutput)})`
                : ''}
            </option>
            {devices && (
              <AudioDeviceSelectOptions
                devices={devices.outputs}
                selectedValue={resolveMatchingDeviceValue(devices.outputs, prefs.outputDevice)}
                showAdvanced={showAdvancedEndpoints}
              />
            )}
          </select>
        </label>

        <label className={styles.audioField}>
          <span>{t('jam.inputChannel')}</span>
          <select
            value={prefs.channelMode}
            onChange={(e) => updatePref({ channelMode: e.target.value })}
          >
            <option value="auto">{t('settings.audio.strongest')}</option>
            <option value="ch1-2">1–2 · {t('settings.audio.main')} / Hi-Z</option>
            <option value="ch3-4">3–4 · DI / Aux</option>
            <option value="ch5-6">5–6 · {t('settings.audio.multi')}</option>
            <option value="ch7-8">7–8 · 8ch DI</option>
            <option value="ch1">{t('settings.audio.channel', { count: 1 })}</option>
            <option value="ch2">{t('settings.audio.channel', { count: 2 })}</option>
            <option value="ch3">{t('settings.audio.channel', { count: 3 })}</option>
            <option value="ch4">{t('settings.audio.channel', { count: 4 })}</option>
          </select>
        </label>
      </div>

      <div className={styles.monitorBox}>
        <div className={styles.rowBetween}>
          <div>
            <h4 id={monitorTitleId} className={styles.monitorTitle}>{t('settings.audio.monitor')}</h4>
            <p id={monitorSubId} className={styles.sectionSub}>{t('settings.audio.monitorSub')}</p>
          </div>
          <Switch
            checked={prefs.monitorEnabled}
            ariaLabelledBy={monitorTitleId}
            ariaDescribedBy={monitorSubId}
            onChange={(monitorEnabled) => updatePref({ monitorEnabled })}
          />
        </div>

        {prefs.monitorEnabled && (
          <label className={styles.monitorGainRow}>
            <span>{t('settings.audio.gain')}</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={prefs.monitorGain}
              aria-label={t('settings.audio.gain')}
              aria-valuetext={`${Math.round(prefs.monitorGain * 100)}%`}
              onChange={(e) => updatePref({ monitorGain: clampMonitorGain(Number(e.target.value)) })}
            />
            <span className="mono-tabular">{Math.round(prefs.monitorGain * 100)}%</span>
          </label>
        )}
      </div>

      {hasAdvancedAudioDevices(devices) && (
        <label className={styles.inlineCheck}>
          <input
            type="checkbox"
            checked={showAdvancedEndpoints}
            onChange={(e) => setShowAdvancedEndpoints(e.target.checked)}
          />
          <span>{t('settings.audio.showAll')}</span>
        </label>
      )}
    </Card>
  );
}

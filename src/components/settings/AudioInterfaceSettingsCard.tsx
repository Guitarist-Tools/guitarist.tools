import { useCallback, useEffect, useState } from 'react';
import {
  findRecommendedDeviceLabel,
  hasAdvancedAudioDevices,
  resolveMatchingDeviceValue,
} from '../../audio/audioDeviceFormatting';
import {
  clampMonitorGain,
  hydrateNativeAudioPrefsFromDesktop,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  saveNativeAudioPrefs,
  updateNativeAudioParams,
  type NativeAudioDeviceList,
  type NativeAudioPreferences,
} from '../../audio/nativeRhythmBridge';
import { AudioDeviceSelectOptions } from '../audio/AudioDeviceSelectOptions';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';

/**
 * Cross-platform Desktop Audio Interface & Channel Selector (CoreAudio / WASAPI / ALSA).
 * Works with any USB audio interface or guitar amp modeler (Fractal, Helix, Quad Cortex, Focusrite, etc.).
 */
export function AudioInterfaceSettingsCard() {
  const [devices, setDevices] = useState<NativeAudioDeviceList | null>(null);
  const [prefs, setPrefs] = useState<NativeAudioPreferences>(() => loadNativeAudioPrefs());
  const [showAdvancedEndpoints, setShowAdvancedEndpoints] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const scanDevices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listNativeAudioDevices();
      setDevices(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void hydrateNativeAudioPrefsFromDesktop().then((hydrated) => {
      if (!cancelled) setPrefs(hydrated);
    });
    listNativeAudioDevices()
      .then((list) => {
        if (!cancelled) {
          setDevices(list);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
          <h2 className={styles.sectionTitle}>Audio Interface &amp; Amp Modeler</h2>
          <p className={styles.sectionSub}>
            Choose your preferred guitar interface or amp modeler ({devices?.driverBackend ?? 'Native Rust'} driver) and
            input channel for Rhythm Sync, Bending, Legato, CAGED, and Tab Matching.
          </p>
        </div>
        <div className={styles.btnGroup}>
          {devices?.driverBackend && <Badge tone="success">{devices.driverBackend}</Badge>}
          <Button variant="secondary" size="sm" icon="refresh" disabled={loading} onClick={() => void scanDevices()}>
            {loading ? 'Scanning…' : 'Rescan Devices'}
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
          <span>Input Device</span>
          <select
            value={resolveMatchingDeviceValue(devices?.inputs, prefs.inputDevice) ?? ''}
            onChange={(e) => updatePref({ inputDevice: e.target.value || null })}
          >
            <option value="">
              Auto-Detect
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
          <span>Output Device</span>
          <select
            value={resolveMatchingDeviceValue(devices?.outputs, prefs.outputDevice) ?? ''}
            onChange={(e) => updatePref({ outputDevice: e.target.value || null })}
          >
            <option value="">
              Auto-Detect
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
          <span>Input Channel</span>
          <select
            value={prefs.channelMode}
            onChange={(e) => updatePref({ channelMode: e.target.value })}
          >
            <option value="auto">Auto (Strongest Active Channel)</option>
            <option value="ch1-2">Ch 1–2 (Main / Hi-Z)</option>
            <option value="ch3-4">Ch 3–4 (Dry DI / Aux)</option>
            <option value="ch5-6">Ch 5–6 (Multi-Ch DI)</option>
            <option value="ch7-8">Ch 7–8 (8ch Dry DI)</option>
            <option value="ch1">Ch 1 Only</option>
            <option value="ch2">Ch 2 Only</option>
            <option value="ch3">Ch 3 Only</option>
            <option value="ch4">Ch 4 Only</option>
          </select>
        </label>
      </div>

      <div className={styles.monitorBox}>
        <div className={styles.rowBetween}>
          <div>
            <h3 className={styles.monitorTitle}>Guitar Headphone Monitor (Exercises)</h3>
            <p className={styles.sectionSub}>
              Sends low-latency dry guitar audio to your headphones during exercises. Enable for USB
              interfaces without hardware headphone monitoring (e.g. iRig USB); leave off with amp
              modelers (Fractal, Helix) or speakers to prevent doubling or feedback.
            </p>
          </div>
          <label className={styles.toggleControl}>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.monitorEnabled}
              aria-label="Enable guitar headphone monitor during exercises"
              className={`${styles.switchBtn} ${prefs.monitorEnabled ? styles.switchBtnOn : ''}`}
              onClick={() => updatePref({ monitorEnabled: !prefs.monitorEnabled })}
            >
              <span className={styles.switchThumb} aria-hidden="true" />
            </button>
            <span>{prefs.monitorEnabled ? 'On' : 'Off'}</span>
          </label>
        </div>

        {prefs.monitorEnabled && (
          <label className={styles.monitorGainRow}>
            <span>Monitor Gain</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={prefs.monitorGain}
              aria-label="Guitar headphone monitor gain"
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
          <span>Show all audio endpoints &amp; ALSA PCM aliases (advanced)</span>
        </label>
      )}
    </Card>
  );
}

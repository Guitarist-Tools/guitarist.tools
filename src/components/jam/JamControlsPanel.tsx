import { memo, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  findRecommendedDeviceLabel,
  resolveMatchingDeviceValue,
} from '../../audio/audioDeviceFormatting';
import { isJamModelId, type JamModelId } from '../../audio/localModelsApi';
import type { NativeAudioDeviceList, NativeAudioPreferences } from '../../audio/nativeRhythmBridge';
import { useI18n } from '../../i18n/useI18n';
import {
  getJamModelOption,
  JAM_MODEL_OPTIONS,
  JAM_ROLE_OPTIONS,
  JAM_STYLE_PRESETS,
  type JamRole,
  type JamSessionSettings,
} from '../../jam/types';
import { AudioDeviceSelectOptions } from '../audio/AudioDeviceSelectOptions';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from '../../pages/JamPage.module.css';

interface JamControlsPanelProps {
  readonly settings: JamSessionSettings;
  readonly running: boolean;
  readonly workerWarm: boolean;
  readonly chipName: string | null;
  readonly selectedModelId: JamModelId;
  readonly recommendedModelId: JamModelId;
  readonly installedModels: readonly string[];
  readonly devices: NativeAudioDeviceList | null;
  readonly audioPrefs: NativeAudioPreferences;
  readonly onSelectModel: (modelId: JamModelId) => void;
  readonly onUpdateSettings: (patch: Partial<JamSessionSettings>) => void;
  readonly onUpdateAudioPrefs: (patch: Partial<NativeAudioPreferences>) => void;
  readonly onRefreshDevices: () => void;
  readonly onUnloadModel: () => void;
  readonly meterStrip?: ReactNode;
}

/**
 * Interactive Jam Mode controls ordered by live-playing priority:
 * 1. Top Jam Stage: Style prompt & presets, compact Band Role switcher, and live mix faders.
 * 2. Bottom Expanders: Audio Interface & Input Gain, and Advanced Config (all 5 AI models + steering).
 */
export const JamControlsPanel = memo(function JamControlsPanel({
  settings,
  running,
  workerWarm,
  chipName,
  selectedModelId,
  recommendedModelId,
  installedModels,
  devices,
  audioPrefs,
  onSelectModel,
  onUpdateSettings,
  onUpdateAudioPrefs,
  onRefreshDevices,
  onUnloadModel,
  meterStrip,
}: JamControlsPanelProps) {
  const { t } = useI18n();
  const [promptDraft, setPromptDraft] = useState(settings.prompt);
  const promptInputId = useId();
  const inputGainId = useId();
  const aiLevelId = useId();
  const dryLevelId = useId();
  const cfgStyleId = useId();
  const cfgAudioId = useId();
  const cfgRoleId = useId();
  const tempId = useId();
  const modelSelectId = useId();
  const modelDescId = useId();

  const applyPrompt = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = promptDraft.trim();
    if (!cleaned) return;
    onUpdateSettings({ prompt: cleaned });
  };

  const selectPreset = (prompt: string, suggestedRole: JamRole) => {
    setPromptDraft(prompt);
    onUpdateSettings({ prompt, role: suggestedRole });
  };

  const selectedModelMeta = getJamModelOption(selectedModelId);
  const activeInputSummary =
    resolveMatchingDeviceValue(devices?.inputs, audioPrefs.inputDevice) ??
    (devices?.recommendedInput
      ? findRecommendedDeviceLabel(devices.inputs, devices.recommendedInput)
      : t('jam.autoDetect'));
  const gainSummary =
    settings.inputGainDb >= 0 ? `+${settings.inputGainDb} dB` : `${settings.inputGainDb} dB`;

  const formatModelOptionLabel = (id: JamModelId): string => {
    const meta = getJamModelOption(id);
    const parts = [t(meta.labelKey)];
    if (id === recommendedModelId) parts.push(t('jam.modelRecommendedTag'));
    if (installedModels.includes(id)) parts.push(t('jam.statusReady'));
    return parts.join(' · ');
  };

  return (
    <div className={styles.controlsGrid}>
      {/* Primary Live Jam Stage: Style, Band Role, and Live Mix right at the top */}
      <Card className={styles.primaryStage}>
        <section className={styles.stageSection}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>{t('jam.styleTitle')}</h2>
          </div>

          <form className={styles.promptForm} onSubmit={applyPrompt}>
            <label htmlFor={promptInputId} className="sr-only">
              {t('jam.styleTitle')}
            </label>
            <input
              id={promptInputId}
              type="text"
              className={styles.promptInput}
              value={promptDraft}
              maxLength={240}
              placeholder={t('jam.promptPlaceholder')}
              onChange={(e) => setPromptDraft(e.target.value)}
            />
            <Button type="submit" variant="primary" size="sm" icon="auto_awesome">
              {t('jam.applyStyleBtn')}
            </Button>
          </form>

          <div className={styles.presetGrid}>
            {JAM_STYLE_PRESETS.map((preset) => {
              const isSelected = settings.prompt === preset.prompt;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={isSelected}
                  className={`${styles.presetChip} ${isSelected ? styles.presetChipActive : ''}`}
                  onClick={() => selectPreset(preset.prompt, preset.suggestedRole)}
                >
                  {t(preset.labelKey)}
                </button>
              );
            })}
          </div>
        </section>

        <div className={styles.stageDivider} aria-hidden="true" />

        <section className={styles.stageSection}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>{t('jam.roleTitle')}</h2>
            <span className={styles.panelMeta}>{t('jam.roleSub')}</span>
          </div>
          <div className={styles.rolePillGrid} role="radiogroup" aria-label={t('jam.roleTitle')}>
            {JAM_ROLE_OPTIONS.map((option, idx) => {
              const active = settings.role === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={t(option.descKey)}
                  tabIndex={active ? 0 : -1}
                  className={`${styles.rolePill} ${active ? styles.rolePillActive : ''}`}
                  onClick={() => onUpdateSettings({ role: option.id })}
                  onKeyDown={(e) => {
                    let nextIdx: number | null = null;
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      nextIdx = (idx + 1) % JAM_ROLE_OPTIONS.length;
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      nextIdx = (idx - 1 + JAM_ROLE_OPTIONS.length) % JAM_ROLE_OPTIONS.length;
                    } else if (e.key === 'Home') {
                      nextIdx = 0;
                    } else if (e.key === 'End') {
                      nextIdx = JAM_ROLE_OPTIONS.length - 1;
                    }
                    if (nextIdx === null) return;
                    e.preventDefault();
                    const nextOpt = JAM_ROLE_OPTIONS[nextIdx];
                    if (nextOpt) {
                      onUpdateSettings({ role: nextOpt.id });
                      const parent = e.currentTarget.parentElement;
                      const buttons = parent?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
                      buttons?.[nextIdx]?.focus();
                    }
                  }}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {option.icon}
                  </span>
                  <span className={styles.roleLabel}>{t(option.labelKey)}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div className={styles.stageDivider} aria-hidden="true" />

        <section className={styles.stageSection}>
          <div className={styles.sliderGrid}>
            <div className={styles.sliderField}>
              <div className={styles.sliderLabelRow}>
                <label htmlFor={aiLevelId}>{t('jam.aiLevel')}</label>
                <span className="mono-tabular">
                  {Math.round(settings.accompanimentLevel * 100)}%
                </span>
              </div>
              <input
                id={aiLevelId}
                type="range"
                className={styles.rangeSlider}
                min={0}
                max={1.5}
                step={0.05}
                value={settings.accompanimentLevel}
                aria-valuetext={t('songs.percentValue', {
                  pct: Math.round(settings.accompanimentLevel * 100),
                })}
                onChange={(e) => onUpdateSettings({ accompanimentLevel: Number(e.target.value) })}
              />
            </div>

            <div className={styles.sliderField}>
              <div className={styles.sliderLabelRow}>
                <label htmlFor={dryLevelId}>{t('jam.dryMonitor')}</label>
                <span className="mono-tabular">
                  {Math.round(settings.dryMonitorLevel * 100)}%
                </span>
              </div>
              <input
                id={dryLevelId}
                type="range"
                className={styles.rangeSlider}
                min={0}
                max={1}
                step={0.05}
                value={settings.dryMonitorLevel}
                aria-valuetext={t('songs.percentValue', {
                  pct: Math.round(settings.dryMonitorLevel * 100),
                })}
                onChange={(e) => onUpdateSettings({ dryMonitorLevel: Number(e.target.value) })}
              />
            </div>
          </div>
        </section>
      </Card>

      {meterStrip}

      {/* Secondary Expander 1: Audio Interface & Input Gain */}
      <details className={styles.expanderCard}>
        <summary className={styles.expanderSummary}>
          <span className={styles.expanderTitleGroup}>
            <span className="material-symbols-outlined" aria-hidden="true">
              settings_input_component
            </span>
            <span>{t('jam.audioRoutingExpanderTitle')}</span>
          </span>
          <span className={styles.expanderMetaGroup}>
            <span className={styles.expanderMeta}>
              {activeInputSummary} · {gainSummary}
            </span>
            <span
              className={`material-symbols-outlined ${styles.expanderChevron}`}
              aria-hidden="true"
            >
              expand_more
            </span>
          </span>
        </summary>

        <div className={styles.expanderBody}>
          <div className={styles.panelHeader}>
            <p className={styles.panelSub}>{t('jam.mixAudioSub')}</p>
            <Button
              variant="ghost"
              size="sm"
              icon="refresh"
              disabled={running}
              onClick={onRefreshDevices}
            >
              {t('jam.rescanDevices')}
            </Button>
          </div>

          <div className={styles.deviceRow}>
            <label className={styles.selectField}>
              <span>{t('jam.inputDevice')}</span>
              <select
                disabled={running}
                value={resolveMatchingDeviceValue(devices?.inputs, audioPrefs.inputDevice) ?? ''}
                onChange={(e) => onUpdateAudioPrefs({ inputDevice: e.target.value || null })}
              >
                <option value="">
                  {t('jam.autoDetect')}
                  {devices?.recommendedInput
                    ? ` (${findRecommendedDeviceLabel(devices.inputs, devices.recommendedInput)})`
                    : ''}
                </option>
                {devices && (
                  <AudioDeviceSelectOptions
                    devices={devices.inputs}
                    selectedValue={resolveMatchingDeviceValue(
                      devices.inputs,
                      audioPrefs.inputDevice,
                    )}
                    showAdvanced={false}
                  />
                )}
              </select>
            </label>

            <label className={styles.selectField}>
              <span>{t('jam.outputDevice')}</span>
              <select
                disabled={running}
                value={resolveMatchingDeviceValue(devices?.outputs, audioPrefs.outputDevice) ?? ''}
                onChange={(e) => onUpdateAudioPrefs({ outputDevice: e.target.value || null })}
              >
                <option value="">
                  {t('jam.autoDetect')}
                  {devices?.recommendedOutput
                    ? ` (${findRecommendedDeviceLabel(devices.outputs, devices.recommendedOutput)})`
                    : ''}
                </option>
                {devices && (
                  <AudioDeviceSelectOptions
                    devices={devices.outputs}
                    selectedValue={resolveMatchingDeviceValue(
                      devices.outputs,
                      audioPrefs.outputDevice,
                    )}
                    showAdvanced={false}
                  />
                )}
              </select>
            </label>

            <label className={styles.selectField}>
              <span>{t('jam.inputChannel')}</span>
              <select
                disabled={running}
                value={audioPrefs.channelMode}
                onChange={(e) => onUpdateAudioPrefs({ channelMode: e.target.value })}
              >
                <option value="auto">{t('jam.chan.auto')}</option>
                <option value="ch1-2">{t('jam.chan.ch12')}</option>
                <option value="ch3-4">{t('jam.chan.ch34')}</option>
                <option value="ch5-6">{t('jam.chan.ch56')}</option>
                <option value="ch7-8">{t('jam.chan.ch78')}</option>
                <option value="ch1">{t('jam.chan.ch1')}</option>
                <option value="ch2">{t('jam.chan.ch2')}</option>
                <option value="ch3">{t('jam.chan.ch3')}</option>
                <option value="ch4">{t('jam.chan.ch4')}</option>
              </select>
            </label>
          </div>

          <div className={styles.sliderField}>
            <div className={styles.sliderLabelRow}>
              <label htmlFor={inputGainId}>{t('jam.inputGain')}</label>
              <span className="mono-tabular">{gainSummary}</span>
            </div>
            <input
              id={inputGainId}
              type="range"
              className={styles.rangeSlider}
              min={-12}
              max={24}
              step={1}
              value={settings.inputGainDb}
              aria-valuetext={t('jam.dbValueText', { db: settings.inputGainDb })}
              onChange={(e) => onUpdateSettings({ inputGainDb: Number(e.target.value) })}
            />
          </div>
        </div>
      </details>

      {/* Secondary Expander 2: Advanced Config (All 5 AI Models + Steering & Memory) */}
      <details className={styles.expanderCard}>
        <summary className={styles.expanderSummary}>
          <span className={styles.expanderTitleGroup}>
            <span className="material-symbols-outlined" aria-hidden="true">
              tune
            </span>
            <span>{t('jam.advancedConfigTitle')}</span>
          </span>
          <span className={styles.expanderMetaGroup}>
            <span className={styles.expanderMeta}>{t(selectedModelMeta.labelKey)}</span>
            <span
              className={`material-symbols-outlined ${styles.expanderChevron}`}
              aria-hidden="true"
            >
              expand_more
            </span>
          </span>
        </summary>

        <div className={styles.expanderBody}>
          <div className={styles.advancedModelBlock}>
            <div className={styles.panelHeader}>
              <div className={styles.titleRow}>
                <label htmlFor={modelSelectId} className={styles.panelTitle}>
                  {t('jam.modelLabel')}
                </label>
                {chipName && <Badge tone="neutral">{chipName}</Badge>}
              </div>
              {!running && workerWarm && (
                <Button variant="ghost" size="sm" icon="memory" onClick={onUnloadModel}>
                  {t('jam.unloadModelBtn')}
                </Button>
              )}
            </div>

            <div className={styles.selectField}>
              <select
                id={modelSelectId}
                disabled={running}
                value={selectedModelId}
                aria-describedby={modelDescId}
                onChange={(e) => {
                  if (isJamModelId(e.target.value)) {
                    onSelectModel(e.target.value);
                  }
                }}
              >
                {JAM_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {formatModelOptionLabel(opt.id)}
                  </option>
                ))}
              </select>
            </div>
            <p id={modelDescId} className={styles.panelSub}>
              {t(selectedModelMeta.descKey)}
            </p>
          </div>

          <div className={styles.stageDivider} aria-hidden="true" />

          <div className={styles.sliderGrid}>
            <div className={styles.sliderField}>
              <div className={styles.sliderLabelRow}>
                <label htmlFor={cfgStyleId}>{t('jam.cfgStyle')}</label>
                <span className="mono-tabular">{settings.cfgMusiccoca.toFixed(1)}</span>
              </div>
              <input
                id={cfgStyleId}
                type="range"
                className={styles.rangeSlider}
                min={0}
                max={4}
                step={0.2}
                value={settings.cfgMusiccoca}
                onChange={(e) => onUpdateSettings({ cfgMusiccoca: Number(e.target.value) })}
              />
            </div>

            <div className={styles.sliderField}>
              <div className={styles.sliderLabelRow}>
                <label htmlFor={cfgAudioId}>{t('jam.cfgAudio')}</label>
                <span className="mono-tabular">{settings.cfgAudio.toFixed(1)}</span>
              </div>
              <input
                id={cfgAudioId}
                type="range"
                className={styles.rangeSlider}
                min={0}
                max={2}
                step={0.1}
                value={settings.cfgAudio}
                onChange={(e) => onUpdateSettings({ cfgAudio: Number(e.target.value) })}
              />
            </div>

            <div className={styles.sliderField}>
              <div className={styles.sliderLabelRow}>
                <label htmlFor={cfgRoleId}>{t('jam.cfgRole')}</label>
                <span className="mono-tabular">{settings.cfgRole.toFixed(1)}</span>
              </div>
              <input
                id={cfgRoleId}
                type="range"
                className={styles.rangeSlider}
                min={0}
                max={4}
                step={0.2}
                value={settings.cfgRole}
                onChange={(e) => onUpdateSettings({ cfgRole: Number(e.target.value) })}
              />
            </div>

            <div className={styles.sliderField}>
              <div className={styles.sliderLabelRow}>
                <label htmlFor={tempId}>{t('jam.temperature')}</label>
                <span className="mono-tabular">{settings.temperature.toFixed(2)}</span>
              </div>
              <input
                id={tempId}
                type="range"
                className={styles.rangeSlider}
                min={0.5}
                max={1.5}
                step={0.05}
                value={settings.temperature}
                onChange={(e) => onUpdateSettings({ temperature: Number(e.target.value) })}
              />
            </div>
          </div>
        </div>
      </details>
    </div>
  );
});

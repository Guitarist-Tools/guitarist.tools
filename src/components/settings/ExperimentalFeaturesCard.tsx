import { useEffect, useId, useState } from 'react';
import {
  isJamModelId,
  MAGENTA_MRT3_Q4_MODEL_ID,
  type JamModelId,
} from '../../audio/localModelsApi';
import { useI18n } from '../../i18n/useI18n';
import { getJamEngineStatus } from '../../jam/jamApi';
import {
  getJamModelOption,
  JAM_MODEL_OPTIONS,
  resolveSelectedJamModel,
  type JamEngineStatus,
} from '../../jam/types';
import { usePractice } from '../../state/store';
import { Badge, Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import switchStyles from './LeftHandedSettingsCard.module.css';

/**
 * Opt-in toggle and collapsible Advanced Model Configuration picker for experimental studio
 * capabilities (Magenta RealTime 3 across all 5 precision/codebook variants).
 */
export function ExperimentalFeaturesCard() {
  const { t } = useI18n();
  const { data, setExperimentalAiJam, setExperimentalAiJamModel } = usePractice();
  const switchId = useId();
  const titleId = useId();
  const subId = useId();
  const modelSelectId = useId();
  const modelDescId = useId();
  const enabled = data.experimentalAiJam === true;
  const [jamStatus, setJamStatus] = useState<JamEngineStatus | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void getJamEngineStatus()
      .then((snap) => {
        if (active) setJamStatus(snap);
      })
      .catch(() => {
        // Non-fatal on web or if desktop status lookup fails.
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  const selectedModelId = resolveSelectedJamModel(data.experimentalAiJamModel, jamStatus);
  const selectedModelMeta = getJamModelOption(selectedModelId);
  const recommendedModelId: JamModelId = jamStatus?.recommendedModelId ?? MAGENTA_MRT3_Q4_MODEL_ID;
  const isSelectedInstalled = Boolean(jamStatus?.installedModels.includes(selectedModelId));

  const formatOptionLabel = (id: JamModelId): string => {
    const meta = getJamModelOption(id);
    const parts = [t(meta.labelKey)];
    if (id === recommendedModelId) parts.push(t('jam.modelRecommendedTag'));
    if (jamStatus?.installedModels.includes(id)) parts.push(t('jam.statusReady'));
    return parts.join(' · ');
  };

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <div className={settingsStyles.inlineTitleRow}>
            <h3 id={titleId} className={settingsStyles.sectionTitle}>
              {t('settings.experimental.aiJamTitle')}
            </h3>
            <Badge tone="info">{t('settings.experimental.badge')}</Badge>
          </div>
          <p id={subId} className={settingsStyles.sectionSub}>
            {t('settings.experimental.aiJamSub')}
          </p>
        </div>

        <label htmlFor={switchId} className={switchStyles.switchLabel}>
          <input
            id={switchId}
            type="checkbox"
            role="switch"
            className={switchStyles.switchInput}
            checked={enabled}
            aria-labelledby={titleId}
            aria-describedby={subId}
            onChange={(e) => setExperimentalAiJam(e.target.checked)}
            {...({ switch: '' } as Record<string, string>)}
          />
          <span className={switchStyles.switchText} aria-hidden="true">
            {enabled ? t('settings.leftHanded.enabled') : t('settings.leftHanded.disabled')}
          </span>
        </label>
      </div>

      {enabled && (
        <details className={settingsStyles.advancedDetails}>
          <summary className={settingsStyles.advancedSummary}>
            <span>{t('jam.advancedConfigTitle')}</span>
            <span className={settingsStyles.advancedSummaryMeta}>
              {t(selectedModelMeta.labelKey)}
            </span>
          </summary>

          <div className={settingsStyles.subOptionRow}>
            <div className={settingsStyles.subOptionCopy}>
              <div className={settingsStyles.inlineTitleRow}>
                <label htmlFor={modelSelectId} className={settingsStyles.subOptionLabel}>
                  {t('settings.experimental.aiJamModelLabel')}
                </label>
                {jamStatus?.chipName && <Badge tone="neutral">{jamStatus.chipName}</Badge>}
                {jamStatus && (
                  <Badge tone={isSelectedInstalled ? 'success' : 'neutral'}>
                    {isSelectedInstalled ? t('jam.statusReady') : t('jam.statusNotInstalled')}
                  </Badge>
                )}
              </div>
              <p id={modelDescId} className={settingsStyles.sectionSub}>
                {t(selectedModelMeta.descKey)}
              </p>
            </div>

            <div className={settingsStyles.languageControl}>
              <span
                className={`material-symbols-outlined ${settingsStyles.languageIcon}`}
                aria-hidden="true"
              >
                tune
              </span>
              <select
                id={modelSelectId}
                className={settingsStyles.modelSelect}
                value={selectedModelId}
                aria-describedby={modelDescId}
                onChange={(e) => {
                  if (isJamModelId(e.target.value)) {
                    setExperimentalAiJamModel(e.target.value);
                  }
                }}
              >
                {JAM_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {formatOptionLabel(opt.id)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </details>
      )}
    </Card>
  );
}

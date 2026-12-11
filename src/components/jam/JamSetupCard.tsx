import { useId } from 'react';
import { Link } from 'react-router-dom';
import {
  isJamModelId,
  MAGENTA_MRT3_Q4_MODEL_ID,
  type JamModelId,
  type ModelDownloadProgress,
} from '../../audio/localModelsApi';
import { useI18n } from '../../i18n/useI18n';
import { JAM_MODEL_OPTIONS, type JamEngineStatus } from '../../jam/types';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from '../../pages/JamPage.module.css';

interface JamSetupCardProps {
  readonly status: JamEngineStatus;
  readonly selectedModelId: JamModelId;
  readonly busyStep: 'runtime' | 'model' | 'all' | null;
  readonly setupLog: string | null;
  readonly downloadProgress: ModelDownloadProgress | null;
  readonly error: string | null;
  readonly onSelectModel: (modelId: JamModelId) => void;
  readonly onInstallAll: () => void;
  readonly onInstallRuntime: () => void;
  readonly onDownloadModel: () => void;
}

function formatModelSize(modelId: JamModelId): string {
  return modelId === MAGENTA_MRT3_Q4_MODEL_ID ? '~2.2 GB' : '~3.4 GB';
}

/**
 * On-demand setup card for Magenta RealTime 3 (isolated MLX runtime + 4-bit Fast GPTQ or 8-bit Studio model).
 */
export function JamSetupCard({
  status,
  selectedModelId,
  busyStep,
  setupLog,
  downloadProgress,
  error,
  onSelectModel,
  onInstallAll,
  onInstallRuntime,
  onDownloadModel,
}: JamSetupCardProps) {
  const { t } = useI18n();
  const modelSelectId = useId();
  const isBusy = busyStep !== null || status.isSettingUp;
  const isSelectedModelInstalled = status.installedModels.includes(selectedModelId);

  const formatOptionLabel = (id: JamModelId): string => {
    const base =
      id === MAGENTA_MRT3_Q4_MODEL_ID ? t('jam.modelQ4Label') : t('jam.modelBaseLabel');
    return id === status.recommendedModelId ? `${base} · ${t('jam.modelRecommendedTag')}` : base;
  };

  if (!status.supported) {
    return (
      <Card className={styles.setupCard}>
        <div className={styles.setupHeader}>
          <span className={styles.setupIcon} aria-hidden="true">
            <span className="material-symbols-outlined">memory</span>
          </span>
          <div>
            <h2 className={styles.setupTitle}>{t('jam.unsupportedTitle')}</h2>
            <p className={styles.setupDesc}>
              {status.platformNote ?? t('jam.unsupportedDesc')}
            </p>
          </div>
        </div>
        <div className={styles.setupFooter}>
          <Link to="/settings" className={styles.settingsLink}>
            <span className="material-symbols-outlined" aria-hidden="true">
              settings
            </span>
            <span>{t('jam.manageInSettings')}</span>
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card className={styles.setupCard}>
      <div className={styles.setupHeader}>
        <span className={styles.setupIcon} aria-hidden="true">
          <span className="material-symbols-outlined">auto_awesome</span>
        </span>
        <div className={styles.setupHeaderCopy}>
          <div className={styles.titleRow}>
            <h2 className={styles.setupTitle}>{t('jam.setupTitle')}</h2>
            {status.chipName && <Badge tone="info">{status.chipName}</Badge>}
          </div>
          <p className={styles.setupDesc}>{t('jam.setupDesc')}</p>
        </div>
      </div>

      <div className={styles.checklist}>
        <div className={styles.checkRow}>
          <div className={styles.checkInfo}>
            <div className={styles.titleRow}>
              <strong className={styles.checkTitle}>{t('jam.stepRuntimeTitle')}</strong>
              <Badge tone={status.pythonReady ? 'success' : 'neutral'}>
                {status.pythonReady ? t('jam.statusReady') : t('jam.statusNotInstalled')}
              </Badge>
            </div>
            <span className={styles.checkDesc}>{t('jam.stepRuntimeDesc')}</span>
          </div>
          {!status.pythonReady && (
            <Button
              variant="secondary"
              size="sm"
              icon="download"
              disabled={isBusy}
              onClick={onInstallRuntime}
            >
              {busyStep === 'runtime' ? t('jam.installing') : t('jam.installRuntimeBtn')}
            </Button>
          )}
        </div>

        <div className={styles.checkRow}>
          <div className={styles.checkInfo}>
            <div className={styles.titleRow}>
              <strong className={styles.checkTitle}>{t('jam.stepModelTitle')}</strong>
              <Badge tone={isSelectedModelInstalled ? 'success' : 'neutral'}>
                {isSelectedModelInstalled
                  ? t('jam.statusReady')
                  : formatModelSize(selectedModelId)}
              </Badge>
            </div>
            <div className={styles.setupModelPicker}>
              <label htmlFor={modelSelectId} className="sr-only">
                {t('jam.modelLabel')}
              </label>
              <select
                id={modelSelectId}
                className={styles.setupModelSelect}
                disabled={isBusy}
                value={selectedModelId}
                onChange={(e) => {
                  if (isJamModelId(e.target.value)) {
                    onSelectModel(e.target.value);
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
            <span className={styles.checkDesc}>
              {selectedModelId === MAGENTA_MRT3_Q4_MODEL_ID
                ? t('jam.modelQ4Desc')
                : t('jam.modelBaseDesc')}
            </span>
          </div>
          {!isSelectedModelInstalled && (
            <Button
              variant="secondary"
              size="sm"
              icon="download"
              disabled={isBusy}
              onClick={onDownloadModel}
            >
              {busyStep === 'model' ? t('jam.downloading') : t('jam.downloadModelBtn')}
            </Button>
          )}
        </div>
      </div>

      {isBusy && (
        <div className={styles.progressBox} role="status" aria-live="polite">
          <div className={styles.progressHeader}>
            <span>
              {downloadProgress?.status ?? setupLog ?? t('jam.setupWorking')}
            </span>
            <span className="mono-tabular">
              {downloadProgress?.percent != null ? `${downloadProgress.percent}%` : '…'}
            </span>
          </div>
          <progress
            aria-label={t('jam.setupTitle')}
            className={styles.nativeProgress}
            max={100}
            value={downloadProgress?.percent ?? undefined}
          />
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

      <div className={styles.setupFooter}>
        <Button
          variant="primary"
          icon="download"
          disabled={isBusy}
          onClick={onInstallAll}
        >
          {isBusy ? t('jam.setupWorking') : t('jam.setupAllBtn')}
        </Button>
        <Link to="/settings" className={styles.settingsLink}>
          <span className="material-symbols-outlined" aria-hidden="true">
            settings
          </span>
          <span>{t('jam.manageInSettings')}</span>
        </Link>
      </div>
    </Card>
  );
}

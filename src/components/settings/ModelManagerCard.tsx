import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  deleteLocalModel,
  downloadLocalModel,
  listLocalModels,
  subscribeModelDownloadProgress,
  type LocalModelCategory,
  type LocalModelStatus,
  type ModelDownloadProgress,
  type StandaloneEnvironmentSummary,
} from '../../audio/localModelsApi';
import { getJamEngineStatus, setupJamEngine, subscribeJamSetupLogs } from '../../jam/jamApi';
import type { JamEngineStatus } from '../../jam/types';
import type { TranslationKey } from '../../i18n/locales/en';
import { usePractice } from '../../state/store';
import { getTracksEngineStatus, setupTracksEngine } from '../../tracks/tracksApi';
import type { TracksEngineStatus } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import styles from './ModelManagerCard.module.css';

const CATEGORY_ORDER: readonly { readonly id: LocalModelCategory; readonly title: TranslationKey }[] = [
  { id: 'core-separation', title: 'settings.models.separation' },
  { id: 'ultra-separation', title: 'settings.models.ultra' },
  { id: 'ai-jam', title: 'settings.models.jam' },
];

function formatBytesMb(bytes: number, fallbackMb: number): string {
  if (bytes > 0) {
    if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
    return `${Math.round(bytes / (1024 * 1024))} MB`;
  }
  if (fallbackMb >= 1000) return `~${(fallbackMb / 1000).toFixed(1)} GB`;
  return `~${fallbackMb} MB`;
}

function ModelRow({
  model,
  busyModelId,
  progress,
  onDownload,
  onDelete,
}: {
  readonly model: LocalModelStatus;
  readonly busyModelId: string | null;
  readonly progress: ModelDownloadProgress | null;
  readonly onDownload: (id: string) => void;
  readonly onDelete: (id: string) => void;
}) {
  const { t } = useI18n();
  const isDownloading = busyModelId === model.id;
  const activeProgress = isDownloading && progress?.id === model.id ? progress : null;
  const sizeText = formatBytesMb(model.installedBytes, model.approxSizeMb);

  return (
    <div className={styles.modelRow}>
      <div className={styles.modelInfo}>
        <div className={styles.modelTitleRow}>
          <span className={styles.modelName}>{model.name}</span>
          <Badge tone={model.installed ? 'success' : 'neutral'}>
            {model.installed ? t('settings.models.installed', { size: sizeText }) : sizeText}
          </Badge>
          {model.recommended && !model.installed && <Badge tone="accent">{t('jam.modelRecommendedTag')}</Badge>}
          {model.supported === false && (
            <Badge tone="info">
              {t(
                model.category === 'ai-jam'
                  ? 'settings.models.silicon'
                  : 'settings.models.unsupportedPlatform',
              )}
            </Badge>
          )}
        </div>
        <span className={styles.modelDesc}>
          {model.description}
          {model.platformNote ? ` ${model.platformNote}` : ''}
        </span>
      </div>

      <div className={styles.modelActions}>
        {model.installed ? (
          <Button
            variant="ghost"
            size="sm"
            icon="delete"
            disabled={busyModelId !== null}
            onClick={() => onDelete(model.id)}
          >
            {t('settings.models.remove')}
          </Button>
        ) : (
          <Button
            variant={model.recommended ? 'primary' : 'secondary'}
            size="sm"
            icon="download"
            disabled={busyModelId !== null || model.supported === false}
            title={model.supported === false ? (model.platformNote ?? undefined) : undefined}
            onClick={() => onDownload(model.id)}
          >
            {isDownloading ? t('jam.downloading') : t('sync.downloadSong')}
          </Button>
        )}
      </div>

      {isDownloading && (
        <div className={styles.progressWrap} role="status" aria-live="polite">
          <div className={styles.progressRow}>
            <span>{activeProgress?.status ?? t('settings.models.download', { name: model.name })}</span>
            <span className="mono-tabular">
              {activeProgress?.percent != null ? `${activeProgress.percent}%` : t('settings.models.connecting')}
            </span>
          </div>
          <progress
            aria-label={t('settings.models.download', { name: model.name })}
            className={styles.nativeProgress}
            max={100}
            value={activeProgress?.percent ?? undefined}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Standalone Runtime & Local Model Manager settings card.
 * Shows bundled sidecar readiness (FFmpeg, AI Separation Runtime, AI Jam Runtime) and lets users
 * download or remove offline stem-separation, beat-tracking, and Magenta MRT3 Jam models.
 */
export function ModelManagerCard() {
  const { t } = useI18n();
  const { data } = usePractice();
  const experimentalAiJam = data.experimentalAiJam === true;
  const [summary, setSummary] = useState<StandaloneEnvironmentSummary | null>(null);
  const [engineStatus, setEngineStatus] = useState<TracksEngineStatus | null>(null);
  const [jamStatus, setJamStatus] = useState<JamEngineStatus | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);
  const [jamSetupLog, setJamSetupLog] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [modelsSnap, engineSnap, jamSnap] = await Promise.all([
      listLocalModels(),
      getTracksEngineStatus(),
      getJamEngineStatus(),
    ]);
    setSummary(modelsSnap);
    setEngineStatus(engineSnap);
    setJamStatus(jamSnap);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([listLocalModels(), getTracksEngineStatus(), getJamEngineStatus()])
      .then(([m, e, j]) => {
        if (!active) return;
        setSummary(m);
        setEngineStatus(e);
        setJamStatus(j);
      })
      .catch(() => {
        // Non-fatal if settings unmounts before desktop status resolves.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    void subscribeModelDownloadProgress((ev) => {
      if (!disposed) setProgress(ev);
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    void subscribeJamSetupLogs((line) => {
      if (!disposed) setJamSetupLog(line);
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, []);

  const handleInstallRuntimePack = async () => {
    setBusyId('studio-runtime-pack');
    setProgress(null);
    try {
      const next = await setupTracksEngine();
      setEngineStatus(next);
      showAppToast({ tone: 'success', message: t('settings.models.ready') });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : t('settings.models.failed'),
      });
    } finally {
      setBusyId(null);
      setProgress(null);
    }
  };

  const handleInstallJamRuntime = async () => {
    setBusyId('jam-runtime');
    setJamSetupLog(t('settings.models.installingJam'));
    try {
      const next = await setupJamEngine();
      setJamStatus(next);
      showAppToast({ tone: 'success', message: t('jam.runtimeInstalledToast') });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : t('settings.models.jamFailed'),
      });
    } finally {
      setBusyId(null);
      setJamSetupLog(null);
    }
  };

  const handleDownloadModel = async (modelId: string) => {
    setBusyId(modelId);
    setProgress(null);
    try {
      const updated = await downloadLocalModel(modelId);
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              models: prev.models.map((m) => (m.id === updated.id ? updated : m)),
            }
          : prev,
      );
      await refresh();
      showAppToast({ tone: 'success', message: t('settings.models.downloaded', { name: updated.name }) });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : t('settings.models.downloadFailed'),
      });
    } finally {
      setBusyId(null);
      setProgress(null);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setBusyId(modelId);
    try {
      const updated = await deleteLocalModel(modelId);
      await refresh();
      showAppToast({ tone: 'info', message: t('settings.models.removed', { name: updated.name }) });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : t('settings.models.removeFailed'),
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!summary) return null;

  const isInstallingRuntime = busyId === 'studio-runtime-pack';
  const isInstallingJam = busyId === 'jam-runtime';
  const runtimeProgress = isInstallingRuntime && progress?.id === 'studio-runtime-pack' ? progress : null;
  const hasInstalledJamModel = summary.models.some((m) => m.category === 'ai-jam' && m.installed);
  const showJamSection = experimentalAiJam || hasInstalledJamModel;

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <h3 className={settingsStyles.sectionTitle}>{t('settings.models.title')}</h3>
          <p className={settingsStyles.sectionSub}>{t('settings.models.sub')}</p>
        </div>

        <div className={settingsStyles.btnGroup}>
          <Button
            variant={engineStatus?.pythonReady ? 'secondary' : 'primary'}
            size="sm"
            icon={engineStatus?.pythonReady ? 'refresh' : 'download'}
            disabled={busyId !== null}
            onClick={() => void handleInstallRuntimePack()}
          >
            {isInstallingRuntime
              ? t('jam.installing')
              : engineStatus?.pythonReady
                ? t('settings.models.reinstall')
                : t('settings.models.install')}
          </Button>
          {experimentalAiJam && jamStatus?.supported && (
            <Button
              variant="secondary"
              size="sm"
              icon={jamStatus.pythonReady ? 'refresh' : 'auto_awesome'}
              disabled={busyId !== null}
              onClick={() => void handleInstallJamRuntime()}
            >
              {isInstallingJam
                ? t('settings.models.installingJam')
                : jamStatus.pythonReady
                  ? t('settings.models.reinstallJam')
                  : t('settings.models.installJam')}
            </Button>
          )}
          <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refresh()}>
            {t('settings.refresh')}
          </Button>
        </div>
      </div>

      <div className={styles.badgeStrip}>
        <Badge tone={summary.ffmpegBundled || engineStatus?.ffmpegReady ? 'success' : 'neutral'}>
          FFmpeg · {summary.ffmpegBundled
            ? t('settings.models.bundled')
            : engineStatus?.ffmpegReady ? t('settings.models.system') : t('settings.models.notBundled')}
        </Badge>
        <Badge tone={engineStatus?.pythonReady ? 'success' : 'neutral'}>
          {t('settings.models.separation')} · {engineStatus?.pythonReady ? t('jam.statusReady') : t('jam.statusNotInstalled')}
        </Badge>
        {showJamSection && jamStatus && (
          <Badge tone={jamStatus.pythonReady ? 'success' : 'neutral'}>
            {t('jam.title')} · {!jamStatus.supported
              ? t('settings.models.silicon')
              : jamStatus.pythonReady ? t('jam.statusReady') : t('jam.statusNotInstalled')}
          </Badge>
        )}
        <Badge tone="neutral">
          {t('settings.storage.models')} · {formatBytesMb(summary.totalInstalledBytes, 0)}
        </Badge>
      </div>

      {isInstallingRuntime && (
        <div className={styles.progressWrap} role="status" aria-live="polite">
          <div className={styles.progressRow}>
            <span>{runtimeProgress?.status ?? t('jam.installing')}</span>
            <span className="mono-tabular">
              {runtimeProgress?.percent != null ? `${runtimeProgress.percent}%` : t('common.loading')}
            </span>
          </div>
          <progress
            aria-label={t('settings.models.install')}
            className={styles.nativeProgress}
            max={100}
            value={runtimeProgress?.percent ?? undefined}
          />
        </div>
      )}

      {isInstallingJam && (
        <div className={styles.progressWrap} role="status" aria-live="polite">
          <div className={styles.progressRow}>
            <span>{jamSetupLog ?? t('settings.models.installingJam')}</span>
            <span className="mono-tabular">{t('common.loading')}</span>
          </div>
          <progress
            aria-label={t('settings.models.installingJam')}
            className={styles.nativeProgress}
            max={100}
          />
        </div>
      )}

      {CATEGORY_ORDER.map((group) => {
        if (group.id === 'ai-jam' && !showJamSection) return null;
        const groupModels = summary.models.filter((m) => m.category === group.id);
        if (groupModels.length === 0) return null;
        return (
          <div key={group.id} className={styles.modelGroup}>
            <h4 className={styles.groupTitle}>{t(group.title)}</h4>
            <div className={styles.modelList}>
              {groupModels.map((model) => (
                <ModelRow
                  key={model.id}
                  model={model}
                  busyModelId={busyId}
                  progress={progress}
                  onDownload={(id) => void handleDownloadModel(id)}
                  onDelete={(id) => void handleDeleteModel(id)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </Card>
  );
}

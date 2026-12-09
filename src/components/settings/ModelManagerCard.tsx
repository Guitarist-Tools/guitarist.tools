import { useCallback, useEffect, useState } from 'react';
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
import { getTracksEngineStatus, setupTracksEngine } from '../../tracks/tracksApi';
import type { TracksEngineStatus } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import styles from './ModelManagerCard.module.css';

const CATEGORY_ORDER: readonly { readonly id: LocalModelCategory; readonly title: string }[] = [
  { id: 'core-separation', title: 'Core Stem Separation & Beat Tracking' },
  { id: 'ultra-separation', title: 'Ultra Precision (Optional)' },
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
  const isDownloading = busyModelId === model.id;
  const activeProgress = isDownloading && progress?.id === model.id ? progress : null;
  const sizeText = formatBytesMb(model.installedBytes, model.approxSizeMb);

  return (
    <div className={styles.modelRow}>
      <div className={styles.modelInfo}>
        <div className={styles.modelTitleRow}>
          <span className={styles.modelName}>{model.name}</span>
          <Badge tone={model.installed ? 'success' : 'neutral'}>
            {model.installed ? `Installed · ${sizeText}` : sizeText}
          </Badge>
          {model.recommended && !model.installed && <Badge tone="accent">Recommended</Badge>}
        </div>
        <span className={styles.modelDesc}>{model.description}</span>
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
            Remove
          </Button>
        ) : (
          <Button
            variant={model.recommended ? 'primary' : 'secondary'}
            size="sm"
            icon="download"
            disabled={busyModelId !== null}
            onClick={() => onDownload(model.id)}
          >
            {isDownloading ? 'Downloading…' : 'Download'}
          </Button>
        )}
      </div>

      {isDownloading && (
        <div className={styles.progressWrap} role="status" aria-live="polite">
          <div className={styles.progressRow}>
            <span>{activeProgress?.status ?? `Downloading ${model.name}…`}</span>
            <span className="mono-tabular">
              {activeProgress?.percent != null ? `${activeProgress.percent}%` : 'Connecting…'}
            </span>
          </div>
          <progress
            aria-label={`Downloading ${model.name}`}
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
 * Shows bundled sidecar readiness (FFmpeg, llama-server, Python AI Runtime Pack) and lets users
 * download or remove local stem-separation, beat-tracking, and LLM models with live progress.
 */
export function ModelManagerCard() {
  const [summary, setSummary] = useState<StandaloneEnvironmentSummary | null>(null);
  const [engineStatus, setEngineStatus] = useState<TracksEngineStatus | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);

  const refresh = useCallback(async () => {
    const [modelsSnap, engineSnap] = await Promise.all([
      listLocalModels(),
      getTracksEngineStatus(),
    ]);
    setSummary(modelsSnap);
    setEngineStatus(engineSnap);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([listLocalModels(), getTracksEngineStatus()])
      .then(([m, e]) => {
        if (!active) return;
        setSummary(m);
        setEngineStatus(e);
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
    let unlisten: (() => void) | null = null;
    void subscribeModelDownloadProgress((ev) => {
      if (!disposed) setProgress(ev);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Non-fatal if event listener registration fails during unmount.
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleInstallRuntimePack = async () => {
    setBusyId('studio-runtime-pack');
    setProgress(null);
    try {
      const next = await setupTracksEngine();
      setEngineStatus(next);
      showAppToast({ tone: 'success', message: 'Standalone AI runtime pack is installed and ready.' });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'Failed to install AI runtime pack.',
      });
    } finally {
      setBusyId(null);
      setProgress(null);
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
      showAppToast({ tone: 'success', message: `${updated.name} downloaded and ready offline.` });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'Model download failed.',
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
      showAppToast({ tone: 'info', message: `Removed ${updated.name} from local cache.` });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'Failed to remove model.',
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!summary) return null;

  const isInstallingRuntime = busyId === 'studio-runtime-pack';
  const runtimeProgress = isInstallingRuntime && progress?.id === 'studio-runtime-pack' ? progress : null;

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <h2 className={settingsStyles.sectionTitle}>Standalone Runtime &amp; Local Models</h2>
          <p className={settingsStyles.sectionSub}>
            Zero host prerequisites required. Manage bundled audio/AI binaries and download or remove
            offline models stored inside your Desktop data folder.
          </p>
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
              ? 'Installing Runtime…'
              : engineStatus?.pythonReady
                ? 'Reinstall Runtime'
                : 'Install Studio Runtime Pack'}
          </Button>
          <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
      </div>

      <div className={styles.badgeStrip}>
        <Badge tone={summary.ffmpegBundled || engineStatus?.ffmpegReady ? 'success' : 'neutral'}>
          FFmpeg: {summary.ffmpegBundled ? 'Bundled' : engineStatus?.ffmpegReady ? 'System' : 'Not Bundled'}
        </Badge>
        <Badge tone={engineStatus?.pythonReady ? 'success' : 'neutral'}>
          AI Separation Runtime: {engineStatus?.pythonReady ? 'Ready' : 'Not Installed'}
        </Badge>
        <Badge tone="neutral">
          Cached Models: {formatBytesMb(summary.totalInstalledBytes, 0)}
        </Badge>
      </div>

      {isInstallingRuntime && (
        <div className={styles.progressWrap} role="status" aria-live="polite">
          <div className={styles.progressRow}>
            <span>{runtimeProgress?.status ?? 'Installing verified Studio AI Runtime Pack…'}</span>
            <span className="mono-tabular">
              {runtimeProgress?.percent != null ? `${runtimeProgress.percent}%` : 'Working…'}
            </span>
          </div>
          <progress
            aria-label="Studio Runtime Pack download progress"
            className={styles.nativeProgress}
            max={100}
            value={runtimeProgress?.percent ?? undefined}
          />
        </div>
      )}

      {CATEGORY_ORDER.map((group) => {
        const groupModels = summary.models.filter((m) => m.category === group.id);
        if (groupModels.length === 0) return null;
        return (
          <div key={group.id} className={styles.modelGroup}>
            <span className={styles.groupTitle}>{group.title}</span>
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

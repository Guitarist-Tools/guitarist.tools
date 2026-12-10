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
import { getJamEngineStatus, setupJamEngine, subscribeJamSetupLogs } from '../../jam/jamApi';
import type { JamEngineStatus } from '../../jam/types';
import { usePractice } from '../../state/store';
import { getTracksEngineStatus, setupTracksEngine } from '../../tracks/tracksApi';
import type { TracksEngineStatus } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, Card } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';
import styles from './ModelManagerCard.module.css';

const CATEGORY_ORDER: readonly { readonly id: LocalModelCategory; readonly title: string }[] = [
  { id: 'core-separation', title: 'Core Stem Separation & Beat Tracking' },
  { id: 'ultra-separation', title: 'Ultra Precision (Optional)' },
  { id: 'ai-jam', title: 'Live AI Jam Accompaniment (Magenta MRT3)' },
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
          {model.supported === false && <Badge tone="info">Apple Silicon Only</Badge>}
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
            Remove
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
 * Shows bundled sidecar readiness (FFmpeg, AI Separation Runtime, AI Jam Runtime) and lets users
 * download or remove offline stem-separation, beat-tracking, and Magenta MRT3 Jam models.
 */
export function ModelManagerCard() {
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

  const handleInstallJamRuntime = async () => {
    setBusyId('jam-runtime');
    setJamSetupLog('Starting Magenta MRT3 runtime setup…');
    try {
      const next = await setupJamEngine();
      setJamStatus(next);
      showAppToast({ tone: 'success', message: 'AI Jam runtime (magenta-rt[mlx]) is installed and ready.' });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'Failed to install AI Jam runtime.',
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
  const isInstallingJam = busyId === 'jam-runtime';
  const runtimeProgress = isInstallingRuntime && progress?.id === 'studio-runtime-pack' ? progress : null;
  const hasInstalledJamModel = summary.models.some((m) => m.category === 'ai-jam' && m.installed);
  const showJamSection = experimentalAiJam || hasInstalledJamModel;

  return (
    <Card className={settingsStyles.section}>
      <div className={settingsStyles.rowBetween}>
        <div>
          <h2 className={settingsStyles.sectionTitle}>Standalone Runtime &amp; Local Models</h2>
          <p className={settingsStyles.sectionSub}>
            Zero host prerequisites required. Manage bundled audio/AI runtimes and download or remove
            offline stem-separation and Magenta MRT3 AI Jam models stored inside your Desktop data folder.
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
                ? 'Reinstall Separation Runtime'
                : 'Install Studio Runtime Pack'}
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
                ? 'Installing AI Jam…'
                : jamStatus.pythonReady
                  ? 'Reinstall AI Jam Runtime'
                  : 'Install AI Jam Runtime'}
            </Button>
          )}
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
        {showJamSection && jamStatus && (
          <Badge tone={jamStatus.pythonReady ? 'success' : 'neutral'}>
            AI Jam Runtime:{' '}
            {!jamStatus.supported
              ? 'Apple Silicon Only'
              : jamStatus.pythonReady
                ? 'Ready'
                : 'Not Installed'}
          </Badge>
        )}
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

      {isInstallingJam && (
        <div className={styles.progressWrap} role="status" aria-live="polite">
          <div className={styles.progressRow}>
            <span>{jamSetupLog ?? 'Provisioning isolated Magenta MRT3 (MLX) environment…'}</span>
            <span className="mono-tabular">Working…</span>
          </div>
          <progress
            aria-label="AI Jam Runtime setup progress"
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

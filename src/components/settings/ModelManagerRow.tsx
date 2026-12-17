import { useId } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { LocalModelStatus, ModelDownloadProgress } from '../../audio/localModelsApi';
import { Badge, Button } from '../ui/Primitives';
import { formatBytesMb, formatProgressMeta } from './modelManagerFormat';
import styles from './ModelManagerCard.module.css';

export interface ModelManagerRowProps {
  readonly model: LocalModelStatus;
  readonly busy: boolean;
  readonly isDownloading: boolean;
  readonly progress: ModelDownloadProgress | null;
  readonly onDownload: (id: string) => void;
  readonly onDelete: (id: string) => void;
}

/** Renders an individual offline model row with accessible actions and live download progress. */
export function ModelManagerRow({
  model,
  busy,
  isDownloading,
  progress,
  onDownload,
  onDelete,
}: ModelManagerRowProps) {
  const { t } = useI18n();
  const nameId = useId();
  const activeProgress = isDownloading && progress?.id === model.id ? progress : null;
  const sizeText = formatBytesMb(model.installedBytes, model.approxSizeMb);
  const statusBadgeText = model.installed
    ? t('settings.models.installed', { size: sizeText })
    : sizeText;
  const unsupportedText = t(
    model.category === 'ai-jam'
      ? 'settings.models.silicon'
      : 'settings.models.unsupportedPlatform',
  );

  return (
    <div className={styles.modelRow}>
      <div className={styles.modelInfo}>
        <div className={styles.modelTitleRow}>
          <span id={nameId} className={styles.modelName}>
            {model.name}
          </span>
          <Badge
            tone={model.installed ? 'success' : 'neutral'}
            className={styles.statusBadge}
            title={statusBadgeText}
          >
            {statusBadgeText}
          </Badge>
          {model.recommended && !model.installed && (
            <Badge tone="accent" title={t('jam.modelRecommendedTag')}>
              {t('jam.modelRecommendedTag')}
            </Badge>
          )}
          {model.supported === false && (
            <Badge tone="info" className={styles.statusBadge} title={unsupportedText}>
              {unsupportedText}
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
            disabled={busy}
            aria-describedby={nameId}
            onClick={() => onDelete(model.id)}
          >
            {t('settings.models.remove')}
          </Button>
        ) : (
          <Button
            variant={model.recommended ? 'primary' : 'secondary'}
            size="sm"
            icon="download"
            disabled={busy || model.supported === false}
            aria-describedby={nameId}
            title={model.supported === false ? (model.platformNote ?? undefined) : undefined}
            onClick={() => onDownload(model.id)}
          >
            {isDownloading ? t('jam.downloading') : t('sync.downloadSong')}
          </Button>
        )}
      </div>

      {isDownloading && (
        <div className={styles.progressWrap}>
          <div className={styles.progressRow}>
            <span>{activeProgress?.status ?? t('settings.models.download', { name: model.name })}</span>
            <span className="mono-tabular">
              {formatProgressMeta(activeProgress, t('settings.models.connecting'))}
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

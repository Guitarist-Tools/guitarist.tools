import { useI18n } from '../../i18n/useI18n';
import type { StandaloneEnvironmentSummary } from '../../audio/localModelsApi';
import type { JamEngineStatus } from '../../jam/types';
import type { TracksEngineStatus } from '../../tracks/types';
import { Badge } from '../ui/Primitives';
import { formatBytesMb } from './modelManagerFormat';
import styles from './ModelManagerCard.module.css';

type BadgeTone = 'neutral' | 'accent' | 'success' | 'danger' | 'info';

interface StatusBadgeDescriptor {
  readonly tone: BadgeTone;
  readonly text: string;
}

function resolveEngineState(
  status: TracksEngineStatus | JamEngineStatus | null | undefined,
  labels: { readonly checking: string; readonly error: string; readonly ready: string; readonly notInstalled: string },
): StatusBadgeDescriptor {
  if (status === undefined) return { tone: 'neutral', text: labels.checking };
  if (status === null) return { tone: 'danger', text: labels.error };
  return status.pythonReady
    ? { tone: 'success', text: labels.ready }
    : { tone: 'neutral', text: labels.notInstalled };
}

function resolveFfmpegBadge(
  summary: StandaloneEnvironmentSummary,
  engineStatus: TracksEngineStatus | null | undefined,
  labels: {
    readonly bundled: string;
    readonly system: string;
    readonly notBundled: string;
    readonly checking: string;
    readonly error: string;
  },
): StatusBadgeDescriptor {
  if (summary.ffmpegBundled) {
    return { tone: 'success', text: `FFmpeg · ${labels.bundled}` };
  }
  if (engineStatus === undefined) {
    return { tone: 'neutral', text: `FFmpeg · ${labels.checking}` };
  }
  if (engineStatus === null) {
    return { tone: 'danger', text: `FFmpeg · ${labels.error}` };
  }
  return engineStatus.ffmpegReady
    ? { tone: 'success', text: `FFmpeg · ${labels.system}` }
    : { tone: 'neutral', text: `FFmpeg · ${labels.notBundled}` };
}

interface EngineStatusBadgesProps {
  readonly summary: StandaloneEnvironmentSummary;
  readonly engineStatus: TracksEngineStatus | null | undefined;
  readonly jamStatus: JamEngineStatus | null | undefined;
  readonly showJamSection: boolean;
}

/** Renders the runtime readiness and cached model size badge strip with probe error states. */
export function EngineStatusBadges({
  summary,
  engineStatus,
  jamStatus,
  showJamSection,
}: EngineStatusBadgesProps) {
  const { t } = useI18n();
  const stateLabels = {
    checking: t('settings.updates.checking'),
    error: t('ui.error'),
    ready: t('jam.statusReady'),
    notInstalled: t('jam.statusNotInstalled'),
  };

  const ffmpeg = resolveFfmpegBadge(summary, engineStatus, {
    bundled: t('settings.models.bundled'),
    system: t('settings.models.system'),
    notBundled: t('settings.models.notBundled'),
    checking: stateLabels.checking,
    error: stateLabels.error,
  });

  const separationState = resolveEngineState(engineStatus, stateLabels);
  const separationText = `${t('settings.models.separation')} · ${separationState.text}`;

  const jamState: StatusBadgeDescriptor =
    jamStatus?.supported === false
      ? { tone: 'neutral', text: t('settings.models.silicon') }
      : resolveEngineState(jamStatus, stateLabels);
  const jamText = `${t('jam.title')} · ${jamState.text}`;

  const storageText = `${t('settings.storage.models')} · ${formatBytesMb(summary.totalInstalledBytes, 0)}`;

  return (
    <div className={styles.badgeStrip}>
      <Badge tone={ffmpeg.tone} className={styles.statusBadge} title={ffmpeg.text}>
        {ffmpeg.text}
      </Badge>
      <Badge tone={separationState.tone} className={styles.statusBadge} title={separationText}>
        {separationText}
      </Badge>
      {showJamSection && (
        <Badge tone={jamState.tone} className={styles.statusBadge} title={jamText}>
          {jamText}
        </Badge>
      )}
      <Badge tone="neutral" className={styles.statusBadge} title={storageText}>
        {storageText}
      </Badge>
    </div>
  );
}

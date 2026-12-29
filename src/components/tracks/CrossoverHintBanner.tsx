import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { usesDemucsInstruments } from '../../tracks/separationModes';
import type { CrossoverSegment, SeparationMode, SeparationDiagnostics } from '../../tracks/types';
import { Button } from '../ui/Primitives';
import styles from './CrossoverHintBanner.module.css';

interface CrossoverHintBannerProps {
  readonly mode: SeparationMode;
  readonly diagnostics?: SeparationDiagnostics | null;
  readonly dismissed: boolean;
  readonly upgradeTargetMode?: SeparationMode;
  readonly onSeekToTime: (seconds: number) => void;
  readonly onUpgradeToUltra?: () => void;
  readonly onDismiss: () => void;
}

function formatSegmentSpan(segment: CrossoverSegment): string {
  return `${formatTrackTime(segment.start_seconds)}–${formatTrackTime(segment.end_seconds)}`;
}

/** Subtle non-destructive hint shown when HT-Demucs 6s exhibits suspected bass/guitar crossover. */
export function CrossoverHintBanner({
  mode,
  diagnostics,
  dismissed,
  upgradeTargetMode = 'stem_fission',
  onSeekToTime,
  onUpgradeToUltra,
  onDismiss,
}: CrossoverHintBannerProps) {
  const { t } = useI18n();
  if (dismissed || !usesDemucsInstruments(mode) || !diagnostics?.bass_guitar_crossover_suspected) {
    return null;
  }

  const segments = diagnostics.crossover_segments;

  return (
    <div role="status" className={styles.banner}>
      <div className={styles.copy}>
        <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">
          warning
        </span>
        <p className={styles.text}>
          <strong>{t('songs.crossoverDetectedTitle')}</strong>{' '}
          {segments.length > 0 && (
            <span className={styles.timestamps}>
              {segments.map((segment) => (
                <button
                  key={`${segment.start_seconds}-${segment.end_seconds}`}
                  type="button"
                  className={`${styles.timeChip} mono-tabular`}
                  title={t('songs.crossoverJumpAria', { span: formatSegmentSpan(segment) })}
                  onClick={() => onSeekToTime(segment.start_seconds)}
                >
                  {formatSegmentSpan(segment)}
                </button>
              ))}
            </span>
          )}
          <span>{t('songs.crossoverDetectedDetail')}</span>
        </p>
      </div>

      <div className={styles.actions}>
        {onUpgradeToUltra && (
          <Button
            variant="primary"
            size="sm"
            icon="auto_awesome"
            onClick={onUpgradeToUltra}
          >
            {t(
              upgradeTargetMode === 'stem_fission'
                ? 'songs.reseparateStudioBtn'
                : 'songs.reseparateUltraBtn',
            )}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          {t('common.dismiss')}
        </Button>
      </div>
    </div>
  );
}

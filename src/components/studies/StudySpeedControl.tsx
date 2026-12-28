import { memo } from 'react';
import { useI18n } from '../../i18n/useI18n';
import mobilePrimitives from '../tabs/MobilePlaybackPrimitives.module.css';
import styles from './StudyToolbar.module.css';

const STUDY_TEMPO_PRESETS = [50, 75, 90, 100] as const;

export interface StudyTempoPresetConfig {
  readonly targetBpm: number;
  readonly referenceBpm: number;
  readonly speedPct: number;
  readonly disabled: boolean;
  readonly onSelectBpm: (bpm: number) => void;
}

/** Resolve the single scalar BPM for a percentage preset relative to the study's reference BPM. */
function tempoForPreset(referenceBpm: number, pct: number): number {
  return Math.max(20, Math.min(400, Math.round((referenceBpm * pct) / 100)));
}

/**
 * Compact percentage tempo presets (50% / 75% / 90% / 100%) that write directly
 * to the single canonical target BPM without an independent speed multiplier.
 */
export const StudyTempoPresetGroup = memo(function StudyTempoPresetGroup({
  targetBpm,
  referenceBpm,
  disabled,
  onSelectBpm,
}: StudyTempoPresetConfig) {
  const { t } = useI18n();

  return (
    <div className={styles.speedPresets} role="group" aria-label={t('transcription.speedPresets')}>
      {STUDY_TEMPO_PRESETS.map((pct) => {
        const presetBpm = tempoForPreset(referenceBpm, pct);
        const isReset = pct === 100;
        return (
          <button
            key={pct}
            type="button"
            className={styles.speedPill}
            aria-pressed={targetBpm === presetBpm}
            aria-label={isReset ? `100% - ${t('songs.clickResetSpeedTitle')}` : undefined}
            title={isReset ? t('songs.clickResetSpeedTitle') : `${presetBpm} BPM`}
            disabled={disabled}
            onClick={() => onSelectBpm(presetBpm)}
          >
            {pct}%
          </button>
        );
      })}
    </div>
  );
});

/**
 * Portrait-phone percentage preset card driving the same canonical target BPM.
 */
export const MobileStudyTempoPresets = memo(function MobileStudyTempoPresets({
  targetBpm,
  referenceBpm,
  speedPct,
  disabled,
  onSelectBpm,
}: StudyTempoPresetConfig) {
  const { t } = useI18n();
  const isModified = targetBpm !== referenceBpm;

  return (
    <div className={mobilePrimitives.subCard}>
      <div className={mobilePrimitives.panelRow}>
        <div className={mobilePrimitives.panelLabel}>
          <span>{t('common.speed')}</span>
          <button
            type="button"
            className={`${mobilePrimitives.valueChip} ${mobilePrimitives.valueChipInteractive} mono-tabular`}
            data-modified={isModified ? 'true' : undefined}
            disabled={disabled}
            aria-disabled={!isModified || disabled || undefined}
            aria-label={`${t('common.speed')} ${speedPct}%, ${t('songs.clickResetSpeedTitle')}`}
            title={t('songs.clickResetSpeedTitle')}
            onClick={() => {
              if (isModified && !disabled) onSelectBpm(referenceBpm);
            }}
          >
            {speedPct}%
          </button>
        </div>

        <div className={mobilePrimitives.speedPresetGrid} role="group" aria-label={t('transcription.speedPresets')}>
          {STUDY_TEMPO_PRESETS.map((pct) => {
            const presetBpm = tempoForPreset(referenceBpm, pct);
            return (
              <button
                key={pct}
                type="button"
                className={`${mobilePrimitives.tbBtn} ${mobilePrimitives.speedPill}`}
                aria-pressed={targetBpm === presetBpm}
                disabled={disabled}
                onClick={() => onSelectBpm(presetBpm)}
              >
                {pct}%
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});

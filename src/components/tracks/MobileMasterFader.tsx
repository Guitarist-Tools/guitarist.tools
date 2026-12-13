import { useI18n } from '../../i18n/useI18n';
import { memo, useRef, type ChangeEvent, type CSSProperties } from 'react';
import styles from './MobileVerticalFader.module.css';

interface MobileMasterFaderProps {
  readonly volume: number;
  readonly autoBalanceEnabled: boolean;
  readonly isAutoAdjusting: boolean;
  readonly onVolumeChange: (volume: number) => void;
  readonly onToggleMute: () => void;
  readonly onToggleAutoBalance: () => void;
}

const MAX_GAIN = 1.5;

/**
 * Console Master bus vertical fader rendered as the first channel in the Mobile Song Mixer rack.
 * Provides 1-tap mute and a compact Auto-Balance toggle aligned cleanly with the stem Solo row.
 */
export const MobileMasterFader = memo(function MobileMasterFader({
  volume,
  autoBalanceEnabled,
  isAutoAdjusting,
  onVolumeChange,
  onToggleMute,
  onToggleAutoBalance,
}: MobileMasterFaderProps) {
  const { t } = useI18n();
  const channelRef = useRef<HTMLDivElement | null>(null);
  const isMuted = volume <= 0.001;
  const pct = Math.round(volume * 100);
  const ratio = Math.max(0, Math.min(1, volume / MAX_GAIN));

  const stripStyle = {
    '--stem-accent': 'var(--accent-primary)',
    '--thumb-ratio': ratio.toFixed(4),
    '--fill-ratio': (isMuted ? 0 : ratio).toFixed(4),
  } as CSSProperties;

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const nextVolume = Number(e.target.value);
    const nextRatio = Math.max(0, Math.min(1, nextVolume / MAX_GAIN)).toFixed(4);
    if (channelRef.current) {
      channelRef.current.style.setProperty('--thumb-ratio', nextRatio);
      channelRef.current.style.setProperty('--fill-ratio', nextVolume <= 0.001 ? '0' : nextRatio);
    }
    onVolumeChange(nextVolume);
  };

  return (
    <div
      ref={channelRef}
      className={`${styles.channel} ${styles.masterChannel} ${
        isMuted ? styles.masterChannelMuted : ''
      }`}
      style={stripStyle}
    >
      <span
        className={`${styles.pctReadout} ${isMuted ? styles.masterPctMuted : styles.masterPct} mono-tabular`}
        aria-hidden="true"
      >
        {isMuted ? t('songs.muteBadge') : `${pct}%`}
      </span>

      <div className={styles.faderTrackWrap}>
        <div
          className={`${styles.faderRail} ${isMuted ? styles.faderRailMuted : ''}`}
          aria-hidden="true"
        >
          <div
            className={`${styles.faderFill} ${isMuted ? styles.faderFillEmpty : ''}`}
          />
          <span className={styles.unityMark} />
        </div>
        <div
          className={`${styles.faderThumb} ${isMuted ? styles.faderThumbMuted : ''}`}
          aria-hidden="true"
        >
          <span className={styles.faderThumbLine} />
        </div>
        <input
          type="range"
          min={0}
          max={MAX_GAIN}
          step={0.01}
          value={volume}
          aria-label={t('songs.masterVolume')}
          aria-orientation="vertical"
          aria-valuetext={
            isMuted ? t('songs.mutedState') : t('songs.percentValue', { pct })
          }
          className={styles.verticalRange}
          onChange={handleChange}
        />
      </div>

      <button
        type="button"
        className={`${styles.muteIconBtn} ${isMuted ? styles.muteIconBtnMuted : ''}`}
        aria-label={t('songs.muteMaster')}
        aria-pressed={isMuted}
        onClick={onToggleMute}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {isMuted ? 'volume_off' : volume < 0.5 ? 'volume_down' : 'volume_up'}
        </span>
      </button>

      <span
        className={`${styles.stemLabel} ${isMuted ? styles.masterLabelMuted : styles.masterLabel}`}
      >
        {t('songs.master')}
      </span>

      <button
        type="button"
        className={`${styles.soloBtn} ${styles.autoBtn} ${
          autoBalanceEnabled ? styles.autoBtnActive : ''
        } ${isAutoAdjusting ? styles.autoBtnPulse : ''}`}
        aria-label={t('songs.autoBalanceBtn')}
        aria-pressed={autoBalanceEnabled}
        title={t('songs.autoBalance')}
        onClick={onToggleAutoBalance}
      >
        {t('songs.autoBtn')}
      </button>
    </div>
  );
});

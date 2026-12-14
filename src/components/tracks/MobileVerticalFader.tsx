import { memo, useRef, type ChangeEvent, type CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { getStemVisualMeta } from '../../tracks/mobileMixPresets';
import type { StemMetadata, TrackMixState } from '../../tracks/types';
import styles from './MobileVerticalFader.module.css';

interface MobileVerticalFaderProps {
  readonly stem: StemMetadata;
  readonly state: TrackMixState;
  readonly isSilencedBySolo: boolean;
  readonly onVolumeChange: (stemId: string, volume: number) => void;
  readonly onToggleMute: (stemId: string) => void;
  readonly onToggleSolo: (stemId: string) => void;
}

const MAX_GAIN = 1.5;

/**
 * Moises-inspired vertical stem fader channel strip.
 * Keeps a native accessible `<input type="range">` as a full-strip invisible hit layer
 * while rendering a geometrically locked vertical fill bar and console fader cap (0px drift, 0ms lag).
 */
export const MobileVerticalFader = memo(function MobileVerticalFader({
  stem,
  state,
  isSilencedBySolo,
  onVolumeChange,
  onToggleMute,
  onToggleSolo,
}: MobileVerticalFaderProps) {
  const { t } = useI18n();
  const channelRef = useRef<HTMLDivElement | null>(null);
  const meta = getStemVisualMeta(stem);
  const stemLabel = meta.fullNameKey ? t(meta.fullNameKey) : stem.label;
  const stemShortLabel = meta.shortLabelKey ? t(meta.shortLabelKey) : meta.shortLabel;
  const isDimmed = state.isMuted || isSilencedBySolo;
  const effectiveVolume = isDimmed ? 0 : state.volume;
  const pct = Math.round(state.volume * 100);
  const thumbRatio = Math.max(0, Math.min(1, state.volume / MAX_GAIN));
  const fillRatio = Math.max(0, Math.min(1, effectiveVolume / MAX_GAIN));

  const stripStyle = {
    '--stem-accent': meta.accent,
    '--thumb-ratio': thumbRatio.toFixed(4),
    '--fill-ratio': fillRatio.toFixed(4),
  } as CSSProperties;

  const handleVolumeChange = (e: ChangeEvent<HTMLInputElement>) => {
    const nextVolume = Number(e.target.value);
    const nextRatio = Math.max(0, Math.min(1, nextVolume / MAX_GAIN)).toFixed(4);
    if (channelRef.current) {
      channelRef.current.style.setProperty('--thumb-ratio', nextRatio);
      if (!isDimmed) {
        channelRef.current.style.setProperty('--fill-ratio', nextRatio);
      }
    }
    onVolumeChange(stem.id, nextVolume);
  };

  return (
    <div
      ref={channelRef}
      className={`${styles.channel} ${isDimmed ? styles.channelDimmed : ''} ${
        state.isSolo ? styles.channelSolo : ''
      }`}
      style={stripStyle}
    >
      <span className={`${styles.pctReadout} mono-tabular`} aria-hidden="true">
        {state.isMuted ? t('songs.muteBadge') : `${pct}%`}
      </span>

      <div className={styles.faderTrackWrap}>
        <div className={styles.faderRail} aria-hidden="true">
          <div className={`${styles.faderFill} ${isDimmed || effectiveVolume <= 0.001 ? styles.faderFillEmpty : ''}`} />
          <span className={styles.unityMark} />
        </div>
        <div
          className={`${styles.faderThumb} ${isDimmed ? styles.faderThumbMuted : ''}`}
          aria-hidden="true"
        >
          <span className={styles.faderThumbLine} />
        </div>
        <input
          type="range"
          min={0}
          max={MAX_GAIN}
          step={0.01}
          value={state.volume}
          aria-label={t('songs.stemVolume', { stem: stemLabel })}
          aria-orientation="vertical"
          aria-valuetext={
            state.isMuted ? t('songs.mutedState') : t('songs.percentValue', { pct })
          }
          className={styles.verticalRange}
          onChange={handleVolumeChange}
        />
      </div>

      <button
        type="button"
        className={`${styles.muteIconBtn} ${state.isMuted ? styles.muteIconBtnMuted : ''}`}
        aria-label={
          state.isMuted
            ? t('songs.unmuteStem', { stem: stemLabel })
            : t('songs.muteStem', { stem: stemLabel })
        }
        aria-pressed={state.isMuted}
        onClick={() => onToggleMute(stem.id)}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {state.isMuted ? 'volume_off' : meta.icon}
        </span>
      </button>

      <span className={styles.stemLabel}>{stemShortLabel}</span>

      <button
        type="button"
        className={`${styles.soloBtn} ${state.isSolo ? styles.soloBtnActive : ''}`}
        aria-label={
          state.isSolo
            ? t('songs.unsoloStem', { stem: stemLabel })
            : t('songs.soloStem', { stem: stemLabel })
        }
        aria-pressed={state.isSolo}
        onClick={() => onToggleSolo(stem.id)}
      >
        S
      </button>
    </div>
  );
});

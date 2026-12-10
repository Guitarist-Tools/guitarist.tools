import type { CSSProperties } from 'react';
import { getStemVisualMeta } from '../../tracks/mobileMixPresets';
import type { StemMetadata, TrackMixState } from '../../tracks/types';
import styles from './MobileVerticalFader.module.css';

interface MobileVerticalFaderProps {
  readonly stem: StemMetadata;
  readonly state: TrackMixState;
  readonly isSilencedBySolo: boolean;
  readonly onVolumeChange: (volume: number) => void;
  readonly onToggleMute: () => void;
  readonly onToggleSolo: () => void;
}

const MAX_GAIN = 1.5;

/**
 * Moises-inspired vertical stem fader channel strip.
 * Built on a native accessible `<input type="range">` with vertical touch drag,
 * one-tap icon mute, and compact solo toggle.
 */
export function MobileVerticalFader({
  stem,
  state,
  isSilencedBySolo,
  onVolumeChange,
  onToggleMute,
  onToggleSolo,
}: MobileVerticalFaderProps) {
  const meta = getStemVisualMeta(stem);
  const isDimmed = state.isMuted || isSilencedBySolo;
  const effectiveVolume = isDimmed ? 0 : state.volume;
  const pct = Math.round(state.volume * 100);
  const fillPct = Math.max(0, Math.min(100, (effectiveVolume / MAX_GAIN) * 100));

  const stripStyle = {
    '--stem-accent': meta.accent,
    '--fader-fill': `${fillPct.toFixed(1)}%`,
  } as CSSProperties;

  return (
    <div
      className={`${styles.channel} ${isDimmed ? styles.channelDimmed : ''} ${
        state.isSolo ? styles.channelSolo : ''
      }`}
      style={stripStyle}
    >
      <span className={`${styles.pctReadout} mono-tabular`} aria-hidden="true">
        {state.isMuted ? 'MUTE' : `${pct}%`}
      </span>

      <div className={styles.faderTrackWrap}>
        <div className={styles.faderRail} aria-hidden="true">
          <div className={styles.faderFill} />
          <span className={styles.unityMark} />
        </div>
        <input
          type="range"
          min={0}
          max={MAX_GAIN}
          step={0.01}
          value={state.volume}
          aria-label={`${stem.label} volume`}
          aria-valuetext={state.isMuted ? 'Muted' : `${pct} percent`}
          className={styles.verticalRange}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
        />
      </div>

      <button
        type="button"
        className={`${styles.muteIconBtn} ${state.isMuted ? styles.muteIconBtnMuted : ''}`}
        aria-label={state.isMuted ? `Unmute ${stem.label}` : `Mute ${stem.label}`}
        aria-pressed={state.isMuted}
        onClick={onToggleMute}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {state.isMuted ? 'volume_off' : meta.icon}
        </span>
      </button>

      <span className={styles.stemLabel}>{meta.shortLabel}</span>

      <button
        type="button"
        className={`${styles.soloBtn} ${state.isSolo ? styles.soloBtnActive : ''}`}
        aria-label={state.isSolo ? `Unsolo ${stem.label}` : `Solo ${stem.label}`}
        aria-pressed={state.isSolo}
        onClick={onToggleSolo}
      >
        S
      </button>
    </div>
  );
}

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabPlayer.module.css';

export interface MobileTabPlayerBarProps {
  readonly isPlaying: boolean;
  readonly canPlay: boolean;
  readonly canStop: boolean;
  readonly loopEnabled: boolean;
  readonly speedRatio: number;
  readonly effectiveBpm: number;
  readonly matchStatusSlot?: ReactNode;
  readonly onTogglePlay: () => void;
  readonly onStop: () => void;
  readonly onToggleLoop: () => void;
  readonly children: ReactNode;
}

/**
 * Compact sticky phone transport bar for TabPlayer: keeps Play, Stop, Loop, Speed, and an
 * on-demand Controls drawer anchored below the top safe area on both portrait and landscape phones.
 */
export function MobileTabPlayerBar({
  isPlaying,
  canPlay,
  canStop,
  loopEnabled,
  speedRatio,
  effectiveBpm,
  matchStatusSlot,
  onTogglePlay,
  onStop,
  onToggleLoop,
  children,
}: MobileTabPlayerBarProps) {
  const { t } = useI18n();
  const [controlsOpen, setControlsOpen] = useState(false);
  const drawerId = useId();
  const speedBtnRef = useRef<HTMLButtonElement | null>(null);
  const controlsBtnRef = useRef<HTMLButtonElement | null>(null);
  const openedFromSpeedRef = useRef(false);

  const speedPct = Math.round(speedRatio * 100);
  const isSpeedModified = Math.abs(speedRatio - 1) > 0.005;

  const handleToggleFromSpeed = () => {
    openedFromSpeedRef.current = true;
    setControlsOpen((prev) => !prev);
  };

  const handleToggleFromControls = () => {
    openedFromSpeedRef.current = false;
    setControlsOpen((prev) => !prev);
  };

  const handleDrawerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    setControlsOpen(false);
    const restoreBtn = openedFromSpeedRef.current ? speedBtnRef.current : controlsBtnRef.current;
    restoreBtn?.focus({ preventScroll: true });
  };

  return (
    <>
      <div
        role="toolbar"
        aria-label="Tab player controls"
        className={styles.mobileEssentialRow}
      >
        <button
          type="button"
          className={`${styles.toolBtn} ${styles.toolBtnPrimary} ${styles.mobilePlayBtn}`}
          onClick={onTogglePlay}
          disabled={!canPlay}
          title={isPlaying ? 'Pause playback (Space)' : 'Play tab (Space)'}
        >
          <span className={`material-symbols-outlined ${styles.mobileIconFill}`} aria-hidden="true">
            {isPlaying ? 'pause' : 'play_arrow'}
          </span>
          <span>{isPlaying ? t('common.pause') : t('common.play')}</span>
        </button>

        <button
          type="button"
          className={`${styles.toolBtn} ${styles.mobileIconBtn}`}
          onClick={onStop}
          disabled={!canStop}
          aria-label={t('common.stop')}
          title="Stop playback and return to start"
        >
          <span className={`material-symbols-outlined ${styles.mobileIconFill}`} aria-hidden="true">
            stop
          </span>
        </button>

        <button
          type="button"
          className={`${styles.toolBtn} ${styles.mobileIconBtn} ${loopEnabled ? styles.toolBtnActive : ''}`}
          aria-pressed={loopEnabled}
          aria-label={t('common.loop')}
          title={loopEnabled ? 'Loop On' : 'Loop'}
          onClick={onToggleLoop}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            repeat
          </span>
        </button>

        <button
          ref={speedBtnRef}
          type="button"
          className={`${styles.toolBtn} ${styles.mobileSpeedPill} mono-tabular ${controlsOpen || isSpeedModified ? styles.toolBtnActive : ''}`}
          aria-expanded={controlsOpen}
          aria-controls={drawerId}
          aria-label={`${t('common.speed')} ${speedPct}% · ${effectiveBpm} BPM`}
          onClick={handleToggleFromSpeed}
        >
          <span>{speedPct}%</span>
        </button>

        <button
          ref={controlsBtnRef}
          type="button"
          className={`${styles.toolBtn} ${styles.mobileExpandBtn} ${controlsOpen ? styles.toolBtnActive : ''}`}
          aria-expanded={controlsOpen}
          aria-controls={drawerId}
          onClick={handleToggleFromControls}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {controlsOpen ? 'expand_less' : 'tune'}
          </span>
          <span>{controlsOpen ? t('tabStrip.hideBtn') : t('tabStrip.controlsBtn')}</span>
        </button>
      </div>

      {matchStatusSlot}

      {controlsOpen && (
        <div
          id={drawerId}
          className={styles.mobileControlsDrawer}
          onKeyDown={handleDrawerKeyDown}
        >
          {children}
        </div>
      )}
    </>
  );
}

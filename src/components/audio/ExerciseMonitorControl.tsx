import { useI18n } from '../../i18n/useI18n';
import styles from './ExerciseMonitorControl.module.css';

export interface ExerciseMonitorControlProps {
  readonly enabled: boolean;
  readonly gain?: number;
  readonly onToggle: (nextEnabled: boolean) => void;
  readonly onChangeGain?: (nextGain: number) => void;
  readonly showGainSlider?: boolean;
  readonly className?: string;
}

/**
 * Compact 1-tap guitar headphone monitor toggle (with optional gain slider) for USB audio
 * interfaces without hardware direct monitoring (e.g. IK Multimedia iRig USB).
 */
export function ExerciseMonitorControl({
  enabled,
  gain = 1,
  onToggle,
  onChangeGain,
  showGainSlider = true,
  className,
}: ExerciseMonitorControlProps) {
  const { t } = useI18n();
  const hasGainControl = showGainSlider && Boolean(onChangeGain);
  const gainPct = Math.round(gain * 100);

  return (
    <div className={className ? `${styles.wrap} ${className}` : styles.wrap}>
      <button
        type="button"
        className={`${styles.toggleBtn} ${enabled ? styles.toggleBtnOn : ''}`}
        aria-pressed={enabled}
        title={t('monitor.title')}
        onClick={() => onToggle(!enabled)}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          headphones
        </span>
        <span>{t(enabled ? 'monitor.on' : 'monitor.off')}</span>
        <span className="sr-only">
          {enabled && hasGainControl
            ? t('monitor.activeSr', { pct: gainPct })
            : t('monitor.inactiveSr')}
        </span>
      </button>

      {enabled && hasGainControl && onChangeGain && (
        <label className={styles.gainWrap}>
          <span className="sr-only">{t('monitor.levelSr')}</span>
          <input
            type="range"
            className={styles.gainSlider}
            min={0}
            max={2}
            step={0.05}
            value={gain}
            aria-label={t('monitor.gainAria')}
            aria-valuetext={`${gainPct}%`}
            onChange={(e) => onChangeGain(Number(e.target.value))}
          />
          <span className={`${styles.gainValue} mono-tabular`}>{gainPct}%</span>
        </label>
      )}
    </div>
  );
}

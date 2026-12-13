import { useI18n } from '../../i18n/useI18n';
import styles from './ExerciseMonitorControl.module.css';

export interface ExerciseMonitorControlProps {
  readonly enabled: boolean;
  readonly gain: number;
  readonly onToggle: (nextEnabled: boolean) => void;
  readonly onChangeGain: (nextGain: number) => void;
}

/**
 * Compact 1-tap guitar headphone monitor toggle + gain slider for USB audio interfaces
 * without hardware direct monitoring (e.g. IK Multimedia iRig USB).
 */
export function ExerciseMonitorControl({
  enabled,
  gain,
  onToggle,
  onChangeGain,
}: ExerciseMonitorControlProps) {
  const { t } = useI18n();
  const gainPct = Math.round(gain * 100);

  return (
    <div className={styles.wrap}>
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
          {enabled ? t('monitor.activeSr', { pct: gainPct }) : t('monitor.inactiveSr')}
        </span>
      </button>

      {enabled && (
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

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
  const gainPct = Math.round(gain * 100);

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={`${styles.toggleBtn} ${enabled ? styles.toggleBtnOn : ''}`}
        aria-pressed={enabled}
        aria-label={
          enabled
            ? `Guitar headphone monitor on (${gainPct}%)`
            : 'Enable guitar headphone monitor'
        }
        title="Direct low-latency guitar passthrough to headphones (for interfaces like iRig USB without hardware monitoring)"
        onClick={() => onToggle(!enabled)}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          headphones
        </span>
        <span>{enabled ? 'Monitor On' : 'Monitor'}</span>
      </button>

      {enabled && (
        <label className={styles.gainWrap}>
          <span className="sr-only">Guitar headphone monitor level</span>
          <input
            type="range"
            className={styles.gainSlider}
            min={0}
            max={2}
            step={0.05}
            value={gain}
            aria-label="Guitar headphone monitor gain"
            aria-valuetext={`${gainPct}%`}
            onChange={(e) => onChangeGain(Number(e.target.value))}
          />
          <span className={`${styles.gainValue} mono-tabular`}>{gainPct}%</span>
        </label>
      )}
    </div>
  );
}

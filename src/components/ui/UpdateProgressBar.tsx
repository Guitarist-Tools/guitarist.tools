import styles from './UpdateProgressBar.module.css';

interface UpdateProgressBarProps {
  readonly value: number | undefined;
  readonly ariaLabel: string;
}

/**
 * Accessible native `<progress>` bar for desktop update downloads with determinate,
 * indeterminate, reduced-motion, and Windows High Contrast (`forced-colors`) support.
 */
export function UpdateProgressBar({ value, ariaLabel }: UpdateProgressBarProps) {
  return (
    <div className={styles.trackWrap}>
      <progress
        className={styles.progressBar}
        max={100}
        value={value}
        aria-label={ariaLabel}
      />
    </div>
  );
}

import { memo } from 'react';
import { RHYTHM_PATTERNS, type RhythmPatternId } from '../../domain/rhythm';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { useI18n } from '../../i18n/useI18n';
import styles from './RhythmSyncMonitor.module.css';

interface RhythmPatternSelectorProps {
  readonly value: RhythmPatternId;
  readonly onChange: (patternId: RhythmPatternId) => void;
}

const COMPACT_LABELS: Readonly<Record<RhythmPatternId, string>> = {
  gallop: 'Gallop',
  'reverse-gallop': 'Reverse',
  downpicking: '8ths',
  sixteenths: '16ths',
  'speed-bursts': 'Speed Bursts',
  'stop-start': 'Stop-Start',
  triplets: 'Triplets',
};

/** Single-row horizontally scrollable radio rail for selecting rhythm patterns cleanly on desktop and mobile. */
export const RhythmPatternSelector = memo(function RhythmPatternSelector({
  value,
  onChange,
}: RhythmPatternSelectorProps) {
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const hasChecked = RHYTHM_PATTERNS.some((p) => p.id === value);

  return (
    <div
      className={styles.patternRail}
      role="radiogroup"
      aria-label={t('rhythm.pattern')}
      onKeyDown={radioNav.onKeyDown}
    >
      {RHYTHM_PATTERNS.map((pattern, idx) => {
        const checked = pattern.id === value;
        const label = COMPACT_LABELS[pattern.id] ?? pattern.title;
        return (
          <button
            key={pattern.id}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={radioNav.getTabIndex(checked, idx, hasChecked)}
            title={pattern.shortLabel}
            className={`${styles.patternChip} ${checked ? styles.patternChipActive : ''}`}
            onClick={() => onChange(pattern.id)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
});

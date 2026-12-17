import { useId } from 'react';
import type { InputHumFilterMode, OsInputGainInfo } from '../../audio/liveMonitorMath';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import styles from './LiveInputPanel.module.css';

interface LiveInputCleanupRowProps {
  osInputGain: OsInputGainInfo | null;
  inputHumFilter: InputHumFilterMode;
  isLive: boolean;
  isLearningGate: boolean;
  onOsInputGainChange: (scalar: number) => void;
  onHumFilterChange: (mode: InputHumFilterMode) => void;
  onLearnGate: () => void;
}

function formatGainReadout(info: OsInputGainInfo): string {
  const pct = Math.round(Math.min(1, Math.max(0, info.scalar)) * 100);
  if (info.db !== null && Number.isFinite(info.db)) {
    return `${pct}% (${info.db.toFixed(1)} dB)`;
  }
  return `${pct}%`;
}

/**
 * Secondary row in the Live Rig audio drawer for USB cable / noisy input conditioning:
 * OS-level hardware input gain (when exposed by the driver), 50/60 Hz mains hum filter,
 * and one-click noise-floor gate learning.
 */
export function LiveInputCleanupRow({
  osInputGain,
  inputHumFilter,
  isLive,
  isLearningGate,
  onOsInputGainChange,
  onHumFilterChange,
  onLearnGate,
}: LiveInputCleanupRowProps) {
  const { t } = useI18n();
  const gainId = useId();
  const humId = useId();
  const learnLabelId = useId();

  const hasOsGain = Boolean(osInputGain?.available);
  const gainPercent = osInputGain ? Math.round(Math.min(1, Math.max(0, osInputGain.scalar)) * 100) : 100;
  const gainReadout = osInputGain ? formatGainReadout(osInputGain) : '100%';

  return (
    <div className={`${styles.cleanupRow} ${hasOsGain ? styles.cleanupRowThree : styles.cleanupRowTwo}`}>
      {hasOsGain && (
        <div className={`${styles.field} ${styles.fieldWide}`}>
          <div className={styles.cleanupLabelRow}>
            <label htmlFor={gainId}>{t('rig.live.osInputGain')}</label>
            <span className={styles.cleanupReadout} aria-hidden="true">
              {gainReadout}
            </span>
          </div>
          <input
            id={gainId}
            type="range"
            className={styles.cleanupSlider}
            min={0}
            max={100}
            step={1}
            value={gainPercent}
            aria-valuetext={gainReadout}
            onChange={(e) => onOsInputGainChange(Number(e.target.value) / 100)}
          />
        </div>
      )}

      <div className={styles.field}>
        <label htmlFor={humId}>{t('rig.live.humFilter')}</label>
        <select
          id={humId}
          value={inputHumFilter}
          onChange={(e) => onHumFilterChange(e.target.value as InputHumFilterMode)}
        >
          <option value="off">{t('rig.live.humFilterOff')}</option>
          <option value="60hz">{t('rig.live.humFilter60')}</option>
          <option value="50hz">{t('rig.live.humFilter50')}</option>
        </select>
      </div>

      <div className={styles.field}>
        <span id={learnLabelId}>{t('rig.live.learnGateLabel')}</span>
        <Button
          variant="secondary"
          size="sm"
          icon={isLearningGate ? 'graphic_eq' : 'auto_fix_high'}
          disabled={!isLive || isLearningGate}
          aria-busy={isLearningGate}
          aria-describedby={learnLabelId}
          onClick={onLearnGate}
        >
          {t(isLearningGate ? 'rig.live.learnGateListening' : 'rig.live.learnGateAction')}
        </Button>
      </div>
    </div>
  );
}

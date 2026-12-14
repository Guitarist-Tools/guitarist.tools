import { memo, useCallback, useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { JamMetricsEvent } from '../../jam/types';
import { Badge } from '../ui/Primitives';
import styles from '../../pages/JamPage.module.css';

const NOOP_SUBSCRIBE = () => () => {};

export type JamMetricsListener = (metrics: JamMetricsEvent | null) => void;

interface JamMeterStripProps {
  readonly running: boolean;
  readonly metrics?: JamMetricsEvent | null;
  readonly getMetrics?: () => JamMetricsEvent | null;
  readonly subscribeMetrics?: (listener: JamMetricsListener) => () => void;
}

function dbToRatio(db: number): number {
  if (!Number.isFinite(db)) return 0;
  // Map -60 dBFS..0 dBFS onto 0..1
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

function formatDb(db: number | undefined): string {
  if (db === undefined || !Number.isFinite(db) || db <= -90) return '-∞ dB';
  return `${db.toFixed(1)} dB`;
}

/**
 * Live input/output level meters and real-time inference budget indicator (40 ms/frame target).
 * Subscribes directly to `subscribeMetrics` so 25 Hz telemetry frames only re-render this strip,
 * and animates fills via GPU-composited `scaleX`.
 */
export const JamMeterStrip = memo(function JamMeterStrip({
  running,
  metrics: staticMetrics = null,
  getMetrics,
  subscribeMetrics,
}: JamMeterStripProps) {
  const { t } = useI18n();
  const subscribe = running && subscribeMetrics ? subscribeMetrics : NOOP_SUBSCRIBE;
  const getSnapshot = useCallback(
    () => (getMetrics ? getMetrics() : staticMetrics),
    [getMetrics, staticMetrics],
  );
  const metrics = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const inputScale = running && metrics ? dbToRatio(metrics.inputRmsDb) : 0;
  const outputScale = running && metrics ? dbToRatio(metrics.outputRmsDb) : 0;
  const stepMs = metrics?.stepMs ?? 0;
  const rtf = metrics?.rtf ?? 0;
  const speedTone =
    !running || stepMs <= 0
      ? 'neutral'
      : rtf <= 0.9
        ? 'success'
        : rtf <= 1.05
          ? 'accent'
          : 'danger';

  return (
    <div className={styles.meterStrip} role="region" aria-label={t('jam.telemetryRegion')}>
      <div className={styles.meterBox}>
        <div className={styles.meterLabelRow}>
          <span>{t('jam.inputLevel')}</span>
          <span className="mono-tabular">{running ? formatDb(metrics?.inputRmsDb) : '-∞ dB'}</span>
        </div>
        <div className={styles.meterTrack} aria-hidden="true">
          <div
            className={styles.meterFillInput}
            style={{ transform: `scaleX(${inputScale.toFixed(4)})` }}
          />
          <div className={styles.meterSweetSpot} title={t('jam.sweetSpotTitle')} />
        </div>
      </div>

      <div className={styles.meterBox}>
        <div className={styles.meterLabelRow}>
          <span>{t('jam.aiOutputLevel')}</span>
          <span className="mono-tabular">{running ? formatDb(metrics?.outputRmsDb) : '-∞ dB'}</span>
        </div>
        <div className={styles.meterTrack} aria-hidden="true">
          <div
            className={styles.meterFillOutput}
            style={{ transform: `scaleX(${outputScale.toFixed(4)})` }}
          />
        </div>
      </div>

      <div className={styles.telemetryBadges}>
        <Badge tone={speedTone}>
          {running && stepMs > 0
            ? `${stepMs.toFixed(1)} ms / 40 ms (${rtf.toFixed(2)}x)`
            : t('jam.frameBudgetIdle')}
        </Badge>
        {running && metrics && metrics.underruns > 0 && (
          <Badge tone="danger">
            {t('jam.underruns', { count: metrics.underruns })}
          </Badge>
        )}
      </div>
    </div>
  );
});

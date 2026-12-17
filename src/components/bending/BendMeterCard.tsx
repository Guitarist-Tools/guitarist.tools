import { memo } from 'react';
import type { BendEvaluationSnapshot, BendPrompt } from '../../domain/bending';
import { useI18n } from '../../i18n/useI18n';
import styles from './BendingDrill.module.css';

interface BendMeterCardProps {
  prompt: BendPrompt;
  evalSnap: BendEvaluationSnapshot;
  trace: readonly number[];
  traceMaxPoints: number;
  toleranceCents: number;
  statusText: string;
  announcement: string;
}

/**
 * Real-time vertical bend pitch ladder, rolling trajectory curve SVG,
 * hold-to-lock progress bar, and milestone screen-reader status region.
 */
export const BendMeterCard = memo(function BendMeterCard({
  prompt,
  evalSnap,
  trace,
  traceMaxPoints,
  toleranceCents,
  statusText,
  announcement,
}: BendMeterCardProps) {
  const { t } = useI18n();
  const gaugeMinCents = -35;
  const gaugeMaxCents = prompt.targetCents + 75;
  const gaugeSpan = gaugeMaxCents - gaugeMinCents;
  const toGaugePct = (cents: number) =>
    Math.max(0, Math.min(100, ((cents - gaugeMinCents) / gaugeSpan) * 100));

  const targetBandLowPct = toGaugePct(prompt.targetCents - toleranceCents);
  const targetBandHighPct = toGaugePct(prompt.targetCents + toleranceCents);
  const baseLinePct = toGaugePct(0);
  const targetCenterPct = toGaugePct(prompt.targetCents);
  const liveMarkerPct = evalSnap.centsAboveBase !== null ? toGaugePct(evalSnap.centsAboveBase) : null;

  return (
    <>
      <div className={styles.meterHeader}>
        <span
          className={[
            styles.statusPill,
            evalSnap.zone === 'locked' || evalSnap.zone === 'in-tune'
              ? styles.statusHit
              : evalSnap.zone === 'sharp'
                ? styles.statusSharp
                : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {statusText}
        </span>
        <span className={`${styles.centsBig} mono-tabular`}>
          {evalSnap.centsAboveBase !== null
            ? `${evalSnap.centsAboveBase >= 0 ? '+' : ''}${Math.round(evalSnap.centsAboveBase)}¢`
            : '—'}
        </span>
      </div>

      <div className={styles.gaugeLayout}>
        <div className={styles.verticalGauge} aria-hidden="true">
          <div
            className={styles.targetZoneBand}
            style={{
              bottom: `${targetBandLowPct}%`,
              height: `${Math.max(4, targetBandHighPct - targetBandLowPct)}%`,
            }}
          >
            <span className={`${styles.tickTag} mono-tabular`}>+{prompt.targetCents}¢</span>
          </div>
          <div className={styles.targetCenterLine} style={{ bottom: `${targetCenterPct}%` }} />
          <div className={styles.baseZeroLine} style={{ bottom: `${baseLinePct}%` }}>
            <span className={`${styles.tickTagMuted} mono-tabular`}>0¢</span>
          </div>

          {liveMarkerPct !== null && (
            <div
              className={[
                styles.liveNeedle,
                evalSnap.zone === 'in-tune' || evalSnap.zone === 'locked'
                  ? styles.liveNeedleHit
                  : evalSnap.zone === 'sharp'
                    ? styles.liveNeedleSharp
                    : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ bottom: `${liveMarkerPct}%` }}
            />
          )}
        </div>

        <div className={styles.traceBox}>
          <svg
            role="img"
            aria-label={t('bend.meterSvgAria')}
            className={styles.traceSvg}
            viewBox="0 0 280 150"
            preserveAspectRatio="none"
          >
            <title>{t('bend.meterSvgTitle')}</title>
            <rect
              x={0}
              y={150 - (targetBandHighPct / 100) * 150}
              width={280}
              height={Math.max(4, ((targetBandHighPct - targetBandLowPct) / 100) * 150)}
              className={styles.traceTargetBand}
            />
            <line
              x1={0}
              y1={150 - (targetCenterPct / 100) * 150}
              x2={280}
              y2={150 - (targetCenterPct / 100) * 150}
              className={styles.traceTargetLine}
            />
            <line
              x1={0}
              y1={150 - (baseLinePct / 100) * 150}
              x2={280}
              y2={150 - (baseLinePct / 100) * 150}
              className={styles.traceBaseLine}
            />

            {trace.length >= 2 && (
              <polyline
                fill="none"
                strokeWidth={2.4}
                strokeLinejoin="round"
                strokeLinecap="round"
                className={
                  evalSnap.zone === 'locked' || evalSnap.zone === 'in-tune'
                    ? styles.traceLineHit
                    : evalSnap.zone === 'sharp'
                      ? styles.traceLineSharp
                      : styles.traceLine
                }
                points={trace
                  .map((c, idx) => {
                    const x = (idx / Math.max(1, traceMaxPoints - 1)) * 280;
                    const y = 150 - (toGaugePct(c) / 100) * 150;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
              />
            )}
          </svg>

          <div className={styles.holdTrack}>
            <div
              className={`${styles.holdFill} ${evalSnap.zone === 'locked' ? styles.holdFillLocked : ''}`}
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, evalSnap.holdProgress)).toFixed(3)})` }}
            />
          </div>
          <div className={styles.holdMeta}>
            <span>{t('bend.holdSteady')}</span>
            <span className="mono-tabular">±{toleranceCents}¢</span>
          </div>
        </div>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </>
  );
});

import type { RhythmProgressionSummary } from '../../domain/exerciseDiagnostics';
import { Badge } from '../ui/Primitives';
import styles from './PracticeItemDrilldown.module.css';

export interface RhythmProgressionLabels {
  readonly title: string;
  readonly subdivisionTitle: string;
  readonly onGrid: string;
  readonly noteAccuracy: string;
  readonly tightHits: string;
  readonly strayHits: string;
  readonly activePlay: string;
  readonly restLabel: (slot: string) => string;
  readonly restClean: (pct: number) => string;
  readonly straysUnit: (count: number) => string;
  readonly tighterBy: (ms: string) => string;
  readonly looserBy: (ms: string) => string;
  readonly weakestStroke: (slot: string) => string;
  readonly tightShort: string;
  readonly driftEarly: string;
  readonly driftLate: string;
  readonly staminaDrift?: (accDelta: string, offsetDrift: string | null) => string;
}

interface RhythmProgressionCardProps {
  readonly progression: RhythmProgressionSummary;
  readonly labels: RhythmProgressionLabels;
}

function formatSignedPct(val: number): string {
  const rounded = Math.round(val);
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

/** Maps a signed timing drift (-25ms..+25ms) onto a centered 6%..94% track position. */
function driftMarkerPct(offsetMs: number): number {
  const clamped = Math.max(-25, Math.min(25, offsetMs));
  return 50 + (clamped / 25) * 44;
}

export function RhythmProgressionCard({ progression, labels }: RhythmProgressionCardProps) {
  const hasVisibleDeltas =
    (progression.accuracyDeltaPct !== null && Math.abs(progression.accuracyDeltaPct) >= 1) ||
    (progression.tightHitDeltaPct !== null && Math.abs(progression.tightHitDeltaPct) >= 1) ||
    (progression.stdDevImprovementMs !== null && Math.abs(progression.stdDevImprovementMs) >= 1) ||
    (progression.bpmDelta !== null && Math.abs(progression.bpmDelta) >= 1) ||
    progression.avgFatigueAccuracyDeltaPct !== null;
  const hasBreakdown =
    progression.noteAccuracyPct !== null ||
    progression.avgTightHitPct !== null ||
    progression.strayHits > 0 ||
    progression.avgActivePlayPct !== null;
  const hasSubdivisions =
    progression.subdivisions.length > 0 || progression.restSubdivisions.length > 0;

  if (!hasVisibleDeltas && !hasSubdivisions && !hasBreakdown) return null;

  return (
    <section className={styles.rhythmCard} aria-label={labels.title}>
      <div className={styles.rhythmHeader}>
        <h3 className={styles.subHeading}>{labels.title}</h3>
        {progression.weakestSubdivision && (
          <Badge tone="accent">
            {labels.weakestStroke(progression.weakestSubdivision.key)}
          </Badge>
        )}
      </div>

      {hasBreakdown && (
        <div className={styles.rhythmBreakdownGrid}>
          {progression.noteAccuracyPct !== null && (
            <div className={styles.rhythmStatCell}>
              <span className={styles.kpiLabel}>{labels.noteAccuracy}</span>
              <span className={`${styles.rhythmStatVal} mono-tabular`}>
                {progression.noteAccuracyPct}%
              </span>
            </div>
          )}
          {progression.avgTightHitPct !== null && (
            <div className={styles.rhythmStatCell}>
              <span className={styles.kpiLabel}>{labels.tightHits}</span>
              <span className={`${styles.rhythmStatVal} mono-tabular`}>
                {progression.avgTightHitPct}%
              </span>
            </div>
          )}
          {progression.strayHits > 0 && (
            <div className={styles.rhythmStatCell}>
              <span className={styles.kpiLabel}>{labels.strayHits}</span>
              <span className={`${styles.rhythmStatVal} mono-tabular`}>
                {progression.strayHits}
                {progression.strayRatePct !== null ? ` (${progression.strayRatePct}%)` : ''}
              </span>
            </div>
          )}
          {progression.avgActivePlayPct !== null && (
            <div className={styles.rhythmStatCell}>
              <span className={styles.kpiLabel}>{labels.activePlay}</span>
              <span className={`${styles.rhythmStatVal} mono-tabular`}>
                {progression.avgActivePlayPct}%
              </span>
            </div>
          )}
        </div>
      )}

      {hasVisibleDeltas && (
        <div className={styles.deltaStrip}>
          {progression.accuracyDeltaPct !== null && Math.abs(progression.accuracyDeltaPct) >= 1 && (
            <Badge
              tone={
                progression.accuracyDeltaPct >= 2
                  ? 'success'
                  : progression.accuracyDeltaPct <= -3
                    ? 'danger'
                    : 'neutral'
              }
            >
              {labels.onGrid} {formatSignedPct(progression.accuracyDeltaPct)}
            </Badge>
          )}
          {progression.tightHitDeltaPct !== null && Math.abs(progression.tightHitDeltaPct) >= 1 && (
            <Badge
              tone={
                progression.tightHitDeltaPct >= 2
                  ? 'success'
                  : progression.tightHitDeltaPct <= -3
                    ? 'danger'
                    : 'neutral'
              }
            >
              {labels.tightHits} {formatSignedPct(progression.tightHitDeltaPct)}
            </Badge>
          )}
          {progression.stdDevImprovementMs !== null && Math.abs(progression.stdDevImprovementMs) >= 1 && (
            <Badge
              tone={
                progression.stdDevImprovementMs >= 1.5
                  ? 'success'
                  : progression.stdDevImprovementMs <= -2
                    ? 'danger'
                    : 'neutral'
              }
            >
              {progression.stdDevImprovementMs >= 0
                ? labels.tighterBy(progression.stdDevImprovementMs.toFixed(1))
                : labels.looserBy(Math.abs(progression.stdDevImprovementMs).toFixed(1))}
            </Badge>
          )}
          {progression.bpmDelta !== null && Math.abs(progression.bpmDelta) >= 1 && (
            <Badge tone={progression.bpmDelta > 0 ? 'accent' : 'neutral'}>
              {progression.bpmDelta > 0 ? '+' : ''}
              {Math.round(progression.bpmDelta)} BPM
            </Badge>
          )}
          {progression.avgFatigueAccuracyDeltaPct !== null && (
            <Badge
              tone={
                progression.avgFatigueAccuracyDeltaPct <= -5
                  ? 'warning'
                  : progression.avgFatigueAccuracyDeltaPct >= 2
                    ? 'success'
                    : 'neutral'
              }
            >
              {labels.staminaDrift
                ? labels.staminaDrift(
                    formatSignedPct(progression.avgFatigueAccuracyDeltaPct),
                    progression.avgFatigueOffsetDriftMs !== null
                      ? `${progression.avgFatigueOffsetDriftMs >= 0 ? '+' : ''}${progression.avgFatigueOffsetDriftMs.toFixed(1)} ms`
                      : null,
                  )
                : `2nd half ${formatSignedPct(progression.avgFatigueAccuracyDeltaPct)}${
                    progression.avgFatigueOffsetDriftMs !== null
                      ? ` · ${progression.avgFatigueOffsetDriftMs >= 0 ? '+' : ''}${progression.avgFatigueOffsetDriftMs.toFixed(1)} ms`
                      : ''
                  }`}
            </Badge>
          )}
        </div>
      )}

      {hasSubdivisions && (
        <div className={styles.subdivWrap}>
          <div className={styles.subdivLabel}>{labels.subdivisionTitle}</div>
          <div className={styles.subdivGrid}>
            {progression.subdivisions.map((sub) => {
              const isWeakest = progression.weakestSubdivision?.key === sub.key;
              const markerLeft = sub.avgOffsetMs !== null ? driftMarkerPct(sub.avgOffsetMs) : null;
              const isDriftCentered = sub.avgOffsetMs !== null && Math.abs(sub.avgOffsetMs) <= 6;
              return (
                <div
                  key={sub.key}
                  className={`${styles.subdivTile} ${isWeakest ? styles.subdivTileWeak : ''}`}
                >
                  <div className={styles.subdivTop}>
                    <span className={`${styles.subdivKey} mono-tabular`}>{sub.key}</span>
                    <span className={`${styles.subdivPct} mono-tabular`}>{sub.accuracyPct}%</span>
                  </div>
                  <div className={styles.subdivTrack} aria-hidden="true">
                    <div
                      className={`${styles.subdivFill} ${
                        sub.accuracyPct >= 85
                          ? styles.subdivGood
                          : sub.accuracyPct >= 65
                            ? styles.subdivMid
                            : styles.subdivLow
                      }`}
                      style={{ inlineSize: `${Math.max(4, sub.accuracyPct)}%` }}
                    />
                  </div>
                  {markerLeft !== null && (
                    <div className={styles.driftTrack} aria-hidden="true">
                      <span className={styles.driftCenterTick} />
                      <span
                        className={`${styles.driftMarker} ${
                          isDriftCentered ? styles.driftGood : styles.driftOff
                        }`}
                        style={{ insetInlineStart: `${markerLeft}%` }}
                      />
                    </div>
                  )}
                  <div className={`${styles.subdivMeta} mono-tabular`}>
                    <span>
                      {sub.tightHitPct}% {labels.tightShort}
                    </span>
                    {sub.avgOffsetMs !== null && (
                      <span>
                        {sub.avgOffsetMs >= 0 ? '+' : ''}
                        {sub.avgOffsetMs.toFixed(0)}ms
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {progression.restSubdivisions.map((rest) => (
              <div key={`rest-${rest.key}`} className={`${styles.subdivTile} ${styles.subdivTileRest}`}>
                <div className={styles.subdivTop}>
                  <span className={`${styles.subdivKey} mono-tabular`}>
                    {labels.restLabel(rest.key)}
                  </span>
                  <span className={`${styles.subdivPct} mono-tabular`}>
                    {labels.restClean(rest.cleanPct)}
                  </span>
                </div>
                <div className={styles.subdivTrack} aria-hidden="true">
                  <div
                    className={`${styles.subdivFill} ${
                      rest.cleanPct >= 85
                        ? styles.subdivGood
                        : rest.cleanPct >= 65
                          ? styles.subdivMid
                          : styles.subdivLow
                    }`}
                    style={{ inlineSize: `${Math.max(4, rest.cleanPct)}%` }}
                  />
                </div>
                <div className={`${styles.subdivMeta} mono-tabular`}>
                  <span>{labels.straysUnit(rest.strayCount)}</span>
                </div>
              </div>
            ))}
          </div>
          {progression.subdivisions.some((s) => s.avgOffsetMs !== null) && (
            <div className={styles.driftScaleLegend} aria-hidden="true">
              <span>← {labels.driftEarly} (-25ms)</span>
              <span>0ms</span>
              <span>(+25ms) {labels.driftLate} →</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

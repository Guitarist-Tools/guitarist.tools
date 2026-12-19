import type { RhythmProgressionSummary } from '../../domain/exerciseDiagnostics';
import { Badge } from '../ui/Primitives';
import styles from './PracticeItemDrilldown.module.css';

export interface RhythmProgressionLabels {
  readonly title: string;
  readonly subdivisionTitle: string;
  readonly onGrid: string;
  readonly tightHits: string;
  readonly tighterBy: (ms: string) => string;
  readonly looserBy: (ms: string) => string;
  readonly weakestStroke: (slot: string) => string;
  readonly tightShort: string;
}

interface RhythmProgressionCardProps {
  readonly progression: RhythmProgressionSummary;
  readonly labels: RhythmProgressionLabels;
}

function formatSignedPct(val: number): string {
  const rounded = Math.round(val);
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

export function RhythmProgressionCard({ progression, labels }: RhythmProgressionCardProps) {
  const hasVisibleDeltas =
    (progression.accuracyDeltaPct !== null && Math.abs(progression.accuracyDeltaPct) >= 1) ||
    (progression.tightHitDeltaPct !== null && Math.abs(progression.tightHitDeltaPct) >= 1) ||
    (progression.stdDevImprovementMs !== null && Math.abs(progression.stdDevImprovementMs) >= 1) ||
    (progression.bpmDelta !== null && Math.abs(progression.bpmDelta) >= 1);
  const hasSubdivisions = progression.subdivisions.length > 0;

  if (!hasVisibleDeltas && !hasSubdivisions) return null;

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
        </div>
      )}

      {hasSubdivisions && (
        <div className={styles.subdivWrap}>
          <div className={styles.subdivLabel}>{labels.subdivisionTitle}</div>
          <div className={styles.subdivGrid}>
            {progression.subdivisions.map((sub) => {
              const isWeakest = progression.weakestSubdivision?.key === sub.key;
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
          </div>
        </div>
      )}
    </section>
  );
}

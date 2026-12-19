import type { ExerciseTabId } from '../../domain/exercisesCatalog';
import type {
  ExercisePatternInsight,
  TimingPitchDiagnostics,
  WeakSpotHotspot,
} from '../../domain/exerciseDiagnostics';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './TimingPitchDiagnostics.module.css';

export interface DiagnosticsPanelLabels {
  readonly diagnosticsTitle: string;
  readonly diagnosticsSub: string;
  readonly timingHeading: string;
  readonly timingEarly: string;
  readonly timingCentered: string;
  readonly timingLate: string;
  readonly timingSpread: string;
  readonly timingTightHits: string;
  readonly timingTrackAria: (ms: string) => string;
  readonly improvedBy: (delta: string) => string;
  readonly pitchHeading: string;
  readonly pitchFlat: string;
  readonly pitchCentered: string;
  readonly pitchSharp: string;
  readonly pitchAbsError: string;
  readonly pitchTrackAria: (cents: string) => string;
  readonly legatoHeading: string;
  readonly legatoPurity: string;
  readonly legatoPeakSpeed: string;
  readonly noDiagnosticsHint: string;
  readonly hotspotsTitle: string;
  readonly hotspotsSub: string;
  readonly noHotspotsHint: string;
  readonly coachingTitle: string;
  readonly coachingSub: string;
  readonly noCoachingHint: string;
  readonly practiceAction: string;
  readonly missesUnit: string;
  readonly exerciseLabels: Record<ExerciseTabId, string>;
}

interface TimingPitchDiagnosticsProps {
  readonly diagnostics: TimingPitchDiagnostics;
  readonly hotspots: readonly WeakSpotHotspot[];
  readonly insights: readonly ExercisePatternInsight[];
  readonly labels: DiagnosticsPanelLabels;
  readonly renderPatternInsight: (insight: ExercisePatternInsight) => string;
  readonly onNavigateRoute: (route: string) => void;
}

function clampPct(val: number): number {
  return Math.max(4, Math.min(96, val));
}

export function TimingPitchDiagnosticsPanel({
  diagnostics,
  hotspots,
  insights,
  labels,
  renderPatternInsight,
  onNavigateRoute,
}: TimingPitchDiagnosticsProps) {
  const { timing, pitch, legato } = diagnostics;
  const hasAnyDiag = Boolean(timing || pitch || legato);

  // Map [-40ms..+40ms] onto [4%..96%]
  const timingMarkerPct = timing ? clampPct(50 + (timing.avgOffsetMs / 40) * 46) : 50;
  const timingSpreadHalfPct =
    timing && timing.avgStdDevMs !== null
      ? Math.min(42, (timing.avgStdDevMs / 40) * 46)
      : 0;

  // Map [-30¢..+30¢] onto [4%..96%]
  const pitchMarkerPct =
    pitch && pitch.avgSignedCents !== null ? clampPct(50 + (pitch.avgSignedCents / 30) * 46) : 50;

  return (
    <div className={styles.grid}>
      {/* Left column: Timing, Bend Intonation & Legato Micro-Diagnostics */}
      <Card className={styles.card}>
        <div>
          <h2 className={styles.title}>{labels.diagnosticsTitle}</h2>
          <p className={styles.subtitle}>{labels.diagnosticsSub}</p>
        </div>

        {!hasAnyDiag ? (
          <p className={styles.emptyHint}>{labels.noDiagnosticsHint}</p>
        ) : (
          <div className={styles.diagStack}>
            {timing && (
              <div className={styles.gaugeBlock}>
                <div className={styles.gaugeTop}>
                  <span className={styles.gaugeTitle}>{labels.timingHeading}</span>
                  <div className={styles.gaugeBadges}>
                    <Badge tone={timing.direction === 'centered' ? 'success' : 'info'}>
                      {timing.avgOffsetMs >= 0 ? '+' : ''}
                      {timing.avgOffsetMs.toFixed(1)} ms
                    </Badge>
                    {timing.improvementMs !== null && timing.improvementMs >= 2 && (
                      <Badge tone="success">
                        {labels.improvedBy(`${timing.improvementMs.toFixed(1)} ms`)}
                      </Badge>
                    )}
                    {timing.stdDevImprovementMs !== null && timing.stdDevImprovementMs >= 2 && (
                      <Badge tone="success">
                        {labels.improvedBy(`±${timing.stdDevImprovementMs.toFixed(1)} ms`)}
                      </Badge>
                    )}
                    {timing.tightHitDeltaPct !== null && timing.tightHitDeltaPct >= 4 && (
                      <Badge tone="success">
                        +{Math.round(timing.tightHitDeltaPct)}% {labels.timingTightHits}
                      </Badge>
                    )}
                  </div>
                </div>

                <div
                  className={styles.biTrack}
                  role="img"
                  aria-label={labels.timingTrackAria(timing.avgOffsetMs.toFixed(1))}
                >
                  <div className={styles.centerZone} />
                  <div className={styles.centerTick} />
                  {timingSpreadHalfPct > 0 && (
                    <div
                      className={styles.spreadBar}
                      style={{
                        insetInlineStart: `${Math.max(2, timingMarkerPct - timingSpreadHalfPct)}%`,
                        inlineSize: `${Math.min(96, timingSpreadHalfPct * 2)}%`,
                      }}
                    />
                  )}
                  <div
                    className={`${styles.marker} ${
                      timing.direction === 'centered' ? styles.markerGood : styles.markerWarn
                    }`}
                    style={{ insetInlineStart: `${timingMarkerPct}%` }}
                  />
                </div>

                <div className={styles.axisScale}>
                  <span>{labels.timingEarly}</span>
                  <span>{labels.timingCentered}</span>
                  <span>{labels.timingLate}</span>
                </div>

                <div className={`${styles.microStats} mono-tabular`}>
                  {timing.avgStdDevMs !== null && (
                    <span>
                      {labels.timingSpread}: ±{timing.avgStdDevMs.toFixed(1)} ms
                    </span>
                  )}
                  {timing.avgTightHitPct !== null && (
                    <span>
                      {labels.timingTightHits}: {Math.round(timing.avgTightHitPct)}%
                    </span>
                  )}
                  {timing.subdivisions.length > 0 && (
                    <span>
                      {timing.subdivisions
                        .map((s) => `${s.key}: ${s.accuracyPct}%`)
                        .join(' · ')}
                    </span>
                  )}
                </div>
              </div>
            )}

            {pitch && (
              <div className={styles.gaugeBlock}>
                <div className={styles.gaugeTop}>
                  <span className={styles.gaugeTitle}>{labels.pitchHeading}</span>
                  <div className={styles.gaugeBadges}>
                    <Badge tone={pitch.tendency === 'centered' ? 'success' : 'info'}>
                      {labels.pitchAbsError}: ±{pitch.avgAbsCents.toFixed(1)}¢
                    </Badge>
                    {pitch.improvementCents !== null && pitch.improvementCents >= 2 && (
                      <Badge tone="success">
                        {labels.improvedBy(`${pitch.improvementCents.toFixed(1)}¢`)}
                      </Badge>
                    )}
                  </div>
                </div>

                <div
                  className={styles.biTrack}
                  role="img"
                  aria-label={labels.pitchTrackAria(pitch.avgAbsCents.toFixed(1))}
                >
                  <div className={styles.centerZone} />
                  <div className={styles.centerTick} />
                  <div
                    className={`${styles.marker} ${
                      pitch.tendency === 'centered' ? styles.markerGood : styles.markerWarn
                    }`}
                    style={{ insetInlineStart: `${pitchMarkerPct}%` }}
                  />
                </div>

                <div className={styles.axisScale}>
                  <span>{labels.pitchFlat}</span>
                  <span>{labels.pitchCentered}</span>
                  <span>{labels.pitchSharp}</span>
                </div>
              </div>
            )}

            {legato && (
              <div className={styles.gaugeBlock}>
                <div className={styles.gaugeTop}>
                  <span className={styles.gaugeTitle}>{labels.legatoHeading}</span>
                  {legato.peakNotesPerSec !== null && (
                    <Badge tone="accent">
                      {legato.peakNotesPerSec.toFixed(1)} n/s
                      {legato.peakEquivBpm !== null ? ` (~${legato.peakEquivBpm} BPM)` : ''}
                    </Badge>
                  )}
                </div>

                {legato.avgPurityPct !== null && (
                  <>
                    <div className={styles.purityTrack} aria-hidden="true">
                      <div
                        className={styles.purityFill}
                        style={{ inlineSize: `${Math.max(4, legato.avgPurityPct)}%` }}
                      />
                    </div>
                    <div className={`${styles.microStats} mono-tabular`}>
                      <span>
                        {labels.legatoPurity}: {Math.round(legato.avgPurityPct)}%
                      </span>
                      {legato.peakNotesPerSec !== null && (
                        <span>
                          {labels.legatoPeakSpeed}: {legato.peakNotesPerSec.toFixed(1)} n/s
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Middle/Right: Weak-Spot Hotspots + Pattern Coaching */}
      <Card className={styles.card}>
        <div>
          <h2 className={styles.title}>{labels.hotspotsTitle}</h2>
          <p className={styles.subtitle}>{labels.hotspotsSub}</p>
        </div>

        {hotspots.length === 0 ? (
          <p className={styles.emptyHint}>{labels.noHotspotsHint}</p>
        ) : (
          <ul className={styles.hotspotList}>
            {hotspots.map((spot, idx) => (
              <li key={`${spot.exerciseId ?? spot.exerciseLabel}-${spot.target}-${idx}`}>
                <button
                  type="button"
                  className={styles.hotspotBtn}
                  onClick={() => onNavigateRoute(spot.route)}
                >
                  <div className={styles.hotspotMeta}>
                    <span className={styles.hotspotTarget}>{spot.target}</span>
                    <span className={`${styles.hotspotCount} mono-tabular`}>
                      {spot.count} {labels.missesUnit} ({spot.sharePct}%)
                    </span>
                  </div>
                  <div className={styles.hotspotBarRow}>
                    <div className={styles.hotspotTrack} aria-hidden="true">
                      <div
                        className={styles.hotspotFill}
                        style={{ inlineSize: `${Math.max(8, spot.sharePct)}%` }}
                      />
                    </div>
                    <span className={styles.hotspotExercise}>
                      {spot.exerciseId ? labels.exerciseLabels[spot.exerciseId] : spot.exerciseLabel}
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className={styles.divider} />

        <div>
          <h3 className={styles.subTitle}>{labels.coachingTitle}</h3>
          <p className={styles.subtitle}>{labels.coachingSub}</p>
        </div>

        {insights.length === 0 ? (
          <p className={styles.emptyHint}>{labels.noCoachingHint}</p>
        ) : (
          <ul className={styles.insightList}>
            {insights.map((ins) => (
              <li key={ins.id} className={`${styles.insightItem} ${styles[`tone_${ins.tone}`] ?? ''}`}>
                <p className={styles.insightCopy}>{renderPatternInsight(ins)}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="arrow_forward"
                  onClick={() => onNavigateRoute(ins.actionRoute)}
                >
                  {labels.practiceAction}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

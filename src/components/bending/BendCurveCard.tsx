import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { BendPrompt } from '../../domain/bending';
import {
  BEND_CURVE_SHAPES,
  CURVE_PASS_ACCURACY_PCT,
  getBendCurveShapeSpec,
  getCorridorToleranceCents,
  sampleBendCurveProfile,
  type BendCurveShapeId,
  type BendCurveSnapshot,
} from '../../domain/bendCurve';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import styles from './BendCurveCard.module.css';

const CURVE_SHAPE_LABEL_KEYS: Readonly<Record<BendCurveShapeId, TranslationKey>> = {
  'bend-hold': 'bend.curve.hold',
  'bend-release': 'bend.curve.bendRel',
  'pre-bend-release': 'bend.curve.preBend',
  vibrato: 'bend.curve.vibrato',
};

interface BendCurveCardProps {
  readonly prompt: BendPrompt;
  readonly shapeId: BendCurveShapeId;
  readonly durationMs: number;
  readonly toleranceCents: number;
  readonly snapshot: BendCurveSnapshot;
  readonly subscribePlayhead?: (listener: (progress: number) => void) => () => void;
  readonly isListening: boolean;
  readonly announcement: string;
  readonly onShapeChange: (shapeId: BendCurveShapeId) => void;
  readonly onDurationChange: (durationMs: number) => void;
  readonly onArmOrReset: () => void;
}

const SVG_W = 360;
const SVG_H = 172;
const PAD_L = 34;
const PAD_R = 12;
const PAD_T = 14;
const PAD_B = 18;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;

const DURATION_OPTIONS: readonly { label: string; ms: number }[] = [
  { label: '2.2s', ms: 2200 },
  { label: '3.0s', ms: 3000 },
  { label: '4.0s', ms: 4000 },
];

/**
 * Interactive continuous bend-curve tracker plotting a target intonation corridor
 * (bend-hold, bend-release, pre-bend-release, or vibrato), sweeping playhead,
 * color-coded live guitar pitch trace, and continuous curve accuracy score.
 */
export function BendCurveCard({
  prompt,
  shapeId,
  durationMs,
  toleranceCents,
  snapshot,
  subscribePlayhead,
  isListening,
  announcement,
  onShapeChange,
  onDurationChange,
  onArmOrReset,
}: BendCurveCardProps) {
  const { t } = useI18n();
  const playheadLineRef = useRef<SVGLineElement | null>(null);
  const shapeSpec = getBendCurveShapeSpec(shapeId);
  const minCents = -45;
  const maxCents = prompt.targetCents + 85;
  const centsSpan = maxCents - minCents;

  const toX = (t: number) => PAD_L + Math.max(0, Math.min(1, t)) * PLOT_W;
  const toY = (cents: number) => {
    const norm = Math.max(0, Math.min(1, (cents - minCents) / centsSpan));
    return PAD_T + (1 - norm) * PLOT_H;
  };

  useLayoutEffect(() => {
    if (snapshot.status === 'ready') return;
    if (subscribePlayhead && snapshot.status === 'tracking') return;
    const line = playheadLineRef.current;
    if (!line) return;
    const x = (PAD_L + Math.max(0, Math.min(1, snapshot.progress)) * PLOT_W).toFixed(2);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
  }, [snapshot.progress, snapshot.status, subscribePlayhead]);

  useEffect(() => {
    if (!subscribePlayhead || snapshot.status !== 'tracking') return;
    return subscribePlayhead((progress) => {
      const line = playheadLineRef.current;
      if (!line) return;
      const x = (PAD_L + Math.max(0, Math.min(1, progress)) * PLOT_W).toFixed(2);
      line.setAttribute('x1', x);
      line.setAttribute('x2', x);
    });
  }, [subscribePlayhead, snapshot.status]);

  const { corridorPath, centerLinePoints } = useMemo(() => {
    const pts = sampleBendCurveProfile(shapeId, prompt.targetCents, 96);
    const upper: string[] = [];
    const lower: string[] = [];
    const center: string[] = [];

    for (const p of pts) {
      const tol = getCorridorToleranceCents(toleranceCents, p.slopeFactor);
      const x = toX(p.t).toFixed(1);
      upper.push(`${x},${toY(p.targetCents + tol).toFixed(1)}`);
      lower.unshift(`${x},${toY(p.targetCents - tol).toFixed(1)}`);
      center.push(`${x},${toY(p.targetCents).toFixed(1)}`);
    }

    return {
      corridorPath: `M ${upper.join(' L ')} L ${lower.join(' L ')} Z`,
      centerLinePoints: center.join(' '),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt.targetCents, shapeId, toleranceCents]);

  const baseY = toY(0);
  const targetY = toY(prompt.targetCents);
  const playheadX = toX(snapshot.progress);

  const statusToneClass =
    snapshot.status === 'complete'
      ? snapshot.passed
        ? styles.pillHit
        : styles.pillWarn
      : snapshot.status === 'tracking'
        ? snapshot.inCorridor
          ? styles.pillHit
          : styles.pillWarn
        : '';

  const statusText = !isListening
    ? t('bend.curve.clickStart')
    : snapshot.status === 'complete'
      ? snapshot.passed
        ? t('bend.curve.passed', { accuracy: snapshot.accuracyPct })
        : t('bend.curve.belowThreshold', {
            accuracy: snapshot.accuracyPct,
            required: CURVE_PASS_ACCURACY_PCT,
          })
      : snapshot.status === 'tracking'
        ? snapshot.inCorridor
          ? t('bend.curve.onTarget', { accuracy: snapshot.accuracyPct })
          : (snapshot.errorCents ?? 0) > 0
            ? `Sharp +${Math.round(snapshot.errorCents ?? 0)}¢ — ease back`
            : `Flat ${Math.round(snapshot.errorCents ?? 0)}¢ — push higher`
        : shapeId === 'pre-bend-release'
          ? `Pre-bend ${prompt.bendStringLabel}-${prompt.bendFret} to ${prompt.targetNoteName} to start`
          : `Strike ${prompt.bendStringLabel}-${prompt.bendFret} (${prompt.baseNoteName}) to start sweep`;

  const lastSample = snapshot.samples[snapshot.samples.length - 1] ?? null;

  return (
    <div className={styles.curveWrap}>
      <div className={styles.curveHeader}>
        <span className={`${styles.statusPill} ${statusToneClass}`}>{statusText}</span>
        <div className={styles.metricsCluster}>
          <span className={`${styles.metricChip} mono-tabular`} title="Percentage of pitch frames inside the target curve corridor">
            {snapshot.samples.length > 0 ? `${snapshot.accuracyPct}%` : '—'}
          </span>
          <span className={`${styles.metricSub} mono-tabular`} title="RMS cents error across the sweep">
            {snapshot.rmsErrorCents !== null ? `RMS ±${snapshot.rmsErrorCents.toFixed(1)}¢` : `±${toleranceCents}¢`}
          </span>
        </div>
      </div>

      <div className={styles.shapeBar}>
        <div className={styles.shapeChips} role="group" aria-label="Bend curve contour">
          {BEND_CURVE_SHAPES.map((spec) => (
            <button
              key={spec.id}
              type="button"
              className={`${styles.shapeBtn} ${shapeId === spec.id ? styles.shapeBtnActive : ''}`}
              aria-pressed={shapeId === spec.id}
              title={spec.description}
              onClick={() => onShapeChange(spec.id)}
            >
              {t(CURVE_SHAPE_LABEL_KEYS[spec.id])}
            </button>
          ))}
        </div>

        <div className={styles.durationGroup} role="group" aria-label="Curve sweep duration">
          {DURATION_OPTIONS.map((opt) => (
            <button
              key={opt.ms}
              type="button"
              className={`${styles.durBtn} mono-tabular ${durationMs === opt.ms ? styles.durBtnActive : ''}`}
              aria-pressed={durationMs === opt.ms}
              onClick={() => onDurationChange(opt.ms)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.canvasBox}>
        <svg
          role="img"
          aria-label={`Continuous bend curve contour (${shapeSpec.label}) with live pitch tracking`}
          className={styles.curveSvg}
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          preserveAspectRatio="none"
        >
          <title>{shapeSpec.label} target curve and live pitch trace</title>

          {/* Horizontal reference grid */}
          <line x1={PAD_L} y1={targetY} x2={SVG_W - PAD_R} y2={targetY} className={styles.refTargetLine} />
          <line x1={PAD_L} y1={baseY} x2={SVG_W - PAD_R} y2={baseY} className={styles.refBaseLine} />

          <text x={PAD_L - 4} y={targetY + 3} textAnchor="end" className={styles.axisLabelAccent}>
            +{prompt.targetCents}¢
          </text>
          <text x={PAD_L - 4} y={baseY + 3} textAnchor="end" className={styles.axisLabel}>
            0¢
          </text>

          {/* Target tolerance corridor */}
          <path d={corridorPath} className={styles.corridorFill} />
          <polyline fill="none" points={centerLinePoints} className={styles.centerCurve} />

          {/* Sweeping playhead */}
          {snapshot.status !== 'ready' && (
            <line
              ref={playheadLineRef}
              {...(!subscribePlayhead || snapshot.status !== 'tracking'
                ? { x1: playheadX, x2: playheadX }
                : undefined)}
              y1={PAD_T}
              y2={SVG_H - PAD_B}
              className={styles.playheadLine}
            />
          )}

          {/* Color-coded live guitar pitch trace segments */}
          {snapshot.samples.map((sample, idx) => {
            if (idx === 0) return null;
            const prev = snapshot.samples[idx - 1]!;
            // Avoid drawing straight bridges across long muted dropouts
            if (sample.t - prev.t > 0.14) return null;
            const segmentClass = sample.inCorridor
              ? styles.traceSegmentHit
              : Math.abs(sample.errorCents) <= toleranceCents * 2.2
                ? styles.traceSegmentClose
                : styles.traceSegmentOff;
            return (
              <line
                key={idx}
                x1={toX(prev.t)}
                y1={toY(prev.centsAboveBase)}
                x2={toX(sample.t)}
                y2={toY(sample.centsAboveBase)}
                className={segmentClass}
              />
            );
          })}

          {/* Live pitch dot */}
          {lastSample && (
            <circle
              cx={toX(lastSample.t)}
              cy={toY(lastSample.centsAboveBase)}
              r={4}
              className={lastSample.inCorridor ? styles.liveDotHit : styles.liveDotOff}
            />
          )}
        </svg>

        <div className={styles.canvasFooter}>
          <span className={styles.curveHint}>{shapeSpec.description}</span>
          <button type="button" className={styles.armBtn} onClick={onArmOrReset}>
            {snapshot.status === 'complete' ? t('bend.curve.tryAgain') : t('bend.curve.resetSweep')}
          </button>
        </div>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
}

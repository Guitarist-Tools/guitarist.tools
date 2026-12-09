import { useState } from 'react';
import type { ExerciseCategoryId } from '../../domain/exercisesCatalog';
import type { SkillPillarScore } from '../../domain/exerciseAnalytics';
import { formatLoggedDuration } from '../../domain/routineStats';
import { Card } from '../ui/Primitives';
import styles from './SkillRadarCard.module.css';

export interface SkillRadarLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly practicedOf: (practiced: number, total: number) => string;
  readonly practiceNext: string;
  readonly emptyHint: string;
  readonly categoryLabels: Record<ExerciseCategoryId, string>;
}

interface SkillRadarCardProps {
  readonly pillars: readonly SkillPillarScore[];
  readonly labels: SkillRadarLabels;
  readonly onSelectPillar?: (category: ExerciseCategoryId, recommendedRoute: string) => void;
}

const SVG_W = 410;
const SVG_H = 244;
const CX = SVG_W / 2;
const CY = SVG_H / 2;
const RADIUS = 68;
const RINGS = [0.25, 0.5, 0.75, 1] as const;

function buildAxisAngles(count: number): readonly number[] {
  const safeCount = Math.max(3, count);
  return Array.from({ length: safeCount }, (_, i) => -Math.PI / 2 + (2 * Math.PI * i) / safeCount);
}

function polarPoint(angleRad: number, ratio: number): { x: number; y: number } {
  return {
    x: CX + Math.cos(angleRad) * RADIUS * ratio,
    y: CY + Math.sin(angleRad) * RADIUS * ratio,
  };
}

export function SkillRadarCard({ pillars, labels, onSelectPillar }: SkillRadarCardProps) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const ordered = pillars.slice(0, Math.max(3, pillars.length));
  const anglesRad = buildAxisAngles(ordered.length);
  const totalRuns = ordered.reduce((sum, p) => sum + p.runCount, 0);

  const polygonPoints = ordered
    .map((pillar, i) => {
      const ratio = Math.max(0.06, Math.min(1, pillar.score / 100));
      const pt = polarPoint(anglesRad[i] ?? 0, ratio);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  const activePillar = activeIdx !== null ? ordered[activeIdx] ?? null : null;

  return (
    <Card className={styles.card}>
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>{labels.title}</h2>
          <p className={styles.subtitle}>{labels.subtitle}</p>
        </div>
        {activePillar && (
          <div className={`${styles.liveReadout} mono-tabular`} aria-live="polite">
            {labels.categoryLabels[activePillar.category]} · {activePillar.score}/100
          </div>
        )}
      </div>

      <div className={styles.body}>
        <figure className={styles.figure}>
          <svg
            className={styles.svg}
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            role="group"
            aria-label={`${labels.title}: ${ordered
              .map((p) => `${labels.categoryLabels[p.category]} ${p.score} of 100`)
              .join(', ')}`}
          >
            {RINGS.map((ring) => {
              const pts = anglesRad
                .map((a) => {
                  const pt = polarPoint(a, ring);
                  return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                })
                .join(' ');
              return <polygon key={ring} points={pts} className={styles.gridRing} />;
            })}

            {anglesRad.map((angle, i) => {
              const end = polarPoint(angle, 1);
              return (
                <line
                  key={i}
                  x1={CX}
                  y1={CY}
                  x2={end.x}
                  y2={end.y}
                  className={styles.axisLine}
                />
              );
            })}

            {totalRuns > 0 && ordered.length >= 3 && (
              <polygon points={polygonPoints} className={styles.radarArea} />
            )}

            {ordered.map((pillar, i) => {
              const angle = anglesRad[i] ?? 0;
              const cos = Math.cos(angle);
              const sin = Math.sin(angle);
              const ratio = totalRuns > 0 ? Math.max(0.06, Math.min(1, pillar.score / 100)) : 0;
              const pt = polarPoint(angle, ratio);
              const labelPt = polarPoint(angle, Math.abs(cos) > 0.6 ? 1.18 : 1.24);
              const isFocused = activeIdx === i;
              const anchor = cos > 0.25 ? 'start' : cos < -0.25 ? 'end' : 'middle';
              const dy = sin < -0.5 ? -4 : sin > 0.5 ? 12 : sin > 0.25 ? 8 : 4;
              return (
                <g key={pillar.category}>
                  <text
                    x={labelPt.x}
                    y={labelPt.y + dy}
                    textAnchor={anchor}
                    className={styles.axisLabel}
                  >
                    {labels.categoryLabels[pillar.category]}
                  </text>
                  {totalRuns > 0 && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isFocused ? 5.5 : 4}
                      className={isFocused ? styles.vertexActive : styles.vertex}
                      tabIndex={0}
                      role="button"
                      aria-label={`${labels.categoryLabels[pillar.category]}: ${pillar.score}/100`}
                      onMouseEnter={() => setActiveIdx(i)}
                      onMouseLeave={() => setActiveIdx(null)}
                      onFocus={() => setActiveIdx(i)}
                      onBlur={() => setActiveIdx(null)}
                      onClick={() => onSelectPillar?.(pillar.category, pillar.recommendedRoute)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectPillar?.(pillar.category, pillar.recommendedRoute);
                        }
                      }}
                    />
                  )}
                </g>
              );
            })}
          </svg>
          {totalRuns === 0 && <figcaption className={styles.emptyCaption}>{labels.emptyHint}</figcaption>}
        </figure>

        <div className={styles.pillarList}>
          {ordered.map((pillar, i) => (
            <button
              key={pillar.category}
              type="button"
              className={`${styles.pillarRow} ${activeIdx === i ? styles.pillarRowActive : ''}`}
              onMouseEnter={() => setActiveIdx(i)}
              onMouseLeave={() => setActiveIdx(null)}
              onFocus={() => setActiveIdx(i)}
              onBlur={() => setActiveIdx(null)}
              onClick={() => onSelectPillar?.(pillar.category, pillar.recommendedRoute)}
            >
              <div className={styles.pillarTop}>
                <span className={styles.pillarName}>
                  <span className={`material-symbols-outlined ${styles.pillarIcon}`} aria-hidden="true">
                    {pillar.icon}
                  </span>
                  <span>{labels.categoryLabels[pillar.category]}</span>
                </span>
                <span className={`${styles.pillarScore} mono-tabular`}>{pillar.score}/100</span>
              </div>

              <div className={styles.track} aria-hidden="true">
                <div
                  className={`${styles.fill} ${styles[`pillar_${pillar.category}`] ?? ''}`}
                  style={{ inlineSize: `${Math.max(pillar.score > 0 ? 6 : 0, pillar.score)}%` }}
                />
              </div>

              <div className={`${styles.pillarMeta} mono-tabular`}>
                <span>{labels.practicedOf(pillar.practicedExercises, pillar.totalExercises)}</span>
                <span>
                  {pillar.totalDurationSec > 0
                    ? `${formatLoggedDuration(pillar.totalDurationSec)}${
                        pillar.avgAccuracyPct !== null ? ` · ${Math.round(pillar.avgAccuracyPct)}%` : ''
                      }`
                    : labels.practiceNext}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}

import { memo } from 'react';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { BendLiveZone, BendPrompt } from '../../domain/bending';
import { useI18n } from '../../i18n/useI18n';
import { useFretMarkers } from '../../state/useTheme';
import { FretMarker } from '../fretboard/FretMarker';
import styles from './BendingDrill.module.css';

interface BendFretboardSvgProps {
  prompt: BendPrompt;
  zone: BendLiveZone;
  tuning?: GuitarTuningConfig;
  /** Mirror the diagram horizontally (frets run right-to-left) for left-handed players. */
  leftHanded?: boolean;
}

/**
 * Crisp 6-, 7-, or 8-string fretboard window showing the exact starting fret, bend arrow,
 * and (in Unison mode) stationary anchor fret for the current bend prompt.
 */
export const BendFretboardSvg = memo(function BendFretboardSvg({
  prompt,
  zone,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  leftHanded = false,
}: BendFretboardSvgProps) {
  const { t } = useI18n();
  const fretMarkers = useFretMarkers();
  const stringLabels = getTuningStringLabels(tuning);
  const stringCount = stringLabels.length;
  const minRelevantFret = Math.min(prompt.bendFret, prompt.anchorFret ?? prompt.bendFret);
  const maxRelevantFret = Math.max(prompt.bendFret, prompt.anchorFret ?? prompt.bendFret);
  const startFret = Math.max(1, minRelevantFret - 2);
  const endFret = Math.max(startFret + 5, maxRelevantFret + 2);
  const fretCount = endFret - startFret + 1;

  const padLabel = 34; // string-name gutter (left in standard mode, right when mirrored)
  const padEdge = 18;
  const padLeft = leftHanded ? padEdge : padLabel;
  const padRight = leftHanded ? padLabel : padEdge;
  const padTop = fretMarkers === 'sideDots' ? 36 : 26;
  const padBottom = 26;
  const cellW = 54;
  const rowH = 22;
  const boardW = fretCount * cellW;
  const boardH = (stringCount - 1) * rowH;
  const viewW = padLeft + boardW + padRight;
  const viewH = padTop + boardH + padBottom;

  // Left-handed mode mirrors the diagram horizontally: frets run right→left (nut on the right).
  // String order stays standard (high e at top, low E at bottom) — verified against left-handed guitar references.
  const fretCenterX = (fret: number) => {
    const withinBoard = (fret - startFret + 0.5) * cellW;
    return padLeft + (leftHanded ? boardW - withinBoard : withinBoard);
  };
  const stringY = (sIdx: number) => padTop + sIdx * rowH;

  const bendX = fretCenterX(prompt.bendFret);
  const bendY = stringY(prompt.bendStringIndex);
  // Push toward center of neck: high strings bend UP (toward lower Y / thicker strings -> actually visually down toward string 6 or up toward center)
  // On standard tab/fretboard (e at top, E at bottom), bending high e/B/G pushes string toward the middle (downward on diagram if e=top, or upward arrow for pitch rise)
  const arrowTipY = Math.max(10, bendY - 26);

  const isSuccess = zone === 'in-tune' || zone === 'locked';
  const isSharp = zone === 'sharp';

  const diagramTitle =
    prompt.mode === 'unison'
      ? t('bend.svg.unisonTitle', {
          anchorString: prompt.anchorStringLabel ?? '',
          anchorFret: prompt.anchorFret ?? 0,
          bendString: prompt.bendStringLabel,
          bendFret: prompt.bendFret,
          interval: prompt.interval.label,
          target: prompt.targetNoteName,
        })
      : t('bend.svg.regularTitle', {
          bendString: prompt.bendStringLabel,
          bendFret: prompt.bendFret,
          base: prompt.baseNoteName,
          interval: prompt.interval.label,
          target: prompt.targetNoteName,
        });

  return (
    <svg
      role="img"
      aria-label={diagramTitle}
      className={styles.fretboardSvg}
      viewBox={`0 0 ${viewW} ${viewH}`}
    >
      <title>{diagramTitle}</title>

      {/* Fretboard wood backdrop */}
      <rect
        x={padLeft}
        y={padTop - 8}
        width={boardW}
        height={boardH + 16}
        rx={6}
        className={styles.fretboardWood}
      />

      {/* Fret wires & fret numbers */}
      {Array.from({ length: fretCount + 1 }, (_, i) => {
        const x = padLeft + (leftHanded ? boardW - i * cellW : i * cellW);
        const fretNum = startFret + i;
        const cellCenterX = leftHanded ? x - cellW / 2 : x + cellW / 2;
        return (
          <g key={i}>
            <line
              x1={x}
              y1={padTop - 8}
              x2={x}
              y2={padTop + boardH + 8}
              className={styles.fretWire}
            />
            {i < fretCount && (
              <>
                <FretMarker
                  fret={fretNum}
                  variant={fretMarkers}
                  leftHanded={leftHanded}
                  x={cellCenterX - cellW / 2}
                  y={padTop - 8}
                  width={cellW}
                  height={boardH + 16}
                  sideY={-21}
                />
                <text
                  x={cellCenterX}
                  y={padTop + boardH + 22}
                  textAnchor="middle"
                  className={styles.fretNumLabel}
                >
                  {fretNum}
                </text>
              </>
            )}
          </g>
        );
      })}

      {/* Horizontal strings (high 1st string at top -> lowest bass string at bottom) */}
      {stringLabels.map((name, sIdx) => {
        const y = stringY(sIdx);
        return (
          <g key={`${sIdx}-${name}`}>
            <text
              x={leftHanded ? padLeft + boardW + 14 : padLeft - 14}
              y={y + 4}
              textAnchor="middle"
              className={styles.stringLabel}
            >
              {name}
            </text>
            <line
              x1={padLeft}
              y1={y}
              x2={padLeft + boardW}
              y2={y}
              strokeWidth={1 + sIdx * 0.25}
              className={styles.stringLine}
            />
          </g>
        );
      })}

      {/* Unison stationary anchor fret */}
      {prompt.mode === 'unison' &&
        prompt.anchorStringIndex !== undefined &&
        prompt.anchorFret !== undefined && (
          <g>
            <circle
              cx={fretCenterX(prompt.anchorFret)}
              cy={stringY(prompt.anchorStringIndex)}
              r={10.5}
              className={styles.anchorDot}
            />
            <text
              x={fretCenterX(prompt.anchorFret)}
              y={stringY(prompt.anchorStringIndex) + 3.5}
              textAnchor="middle"
              className={styles.dotFretText}
            >
              {prompt.anchorFret}
            </text>
            <text
              x={fretCenterX(prompt.anchorFret)}
              y={stringY(prompt.anchorStringIndex) - 14}
              textAnchor="middle"
              className={styles.anchorCaption}
            >
              {t('bend.svg.holdCap')}
            </text>
          </g>
        )}

      {/* Bent note dot + curved pitch-rise arrow (mirrored around the dot when left-handed) */}
      <g>
        <path
          d={
            leftHanded
              ? `M ${bendX - 12} ${bendY - 2} Q ${bendX - 26} ${bendY - 4} ${bendX - 26} ${arrowTipY + 4}`
              : `M ${bendX + 12} ${bendY - 2} Q ${bendX + 26} ${bendY - 4} ${bendX + 26} ${arrowTipY + 4}`
          }
          fill="none"
          strokeWidth={2}
          className={
            isSuccess ? styles.bendArrowHit : isSharp ? styles.bendArrowSharp : styles.bendArrow
          }
        />
        <path
          d={
            leftHanded
              ? `M ${bendX - 22} ${arrowTipY + 9} L ${bendX - 26} ${arrowTipY + 2} L ${bendX - 30} ${arrowTipY + 9}`
              : `M ${bendX + 22} ${arrowTipY + 9} L ${bendX + 26} ${arrowTipY + 2} L ${bendX + 30} ${arrowTipY + 9}`
          }
          fill="none"
          strokeWidth={2}
          className={
            isSuccess ? styles.bendArrowHit : isSharp ? styles.bendArrowSharp : styles.bendArrow
          }
        />
        <text
          x={leftHanded ? bendX - 26 : bendX + 26}
          y={arrowTipY - 2}
          textAnchor="middle"
          className={styles.bendBadgeText}
        >
          {prompt.interval.shortLabel}
        </text>

        <circle
          cx={bendX}
          cy={bendY}
          r={11}
          className={
            isSuccess ? styles.bendDotHit : isSharp ? styles.bendDotSharp : styles.bendDot
          }
        />
        <text x={bendX} y={bendY + 3.5} textAnchor="middle" className={styles.dotFretText}>
          {prompt.bendFret}
        </text>
      </g>
    </svg>
  );
});

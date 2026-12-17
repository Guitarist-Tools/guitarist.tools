import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './RotaryKnob.module.css';

export interface RotaryKnobProps {
  /** Visible short label beneath/above the knob (e.g. "Drive", "Input", "Bass"). */
  label: string;
  /** Current numeric value. */
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Value restored on double-click (defaults to midpoint or 0 for bipolar ranges). */
  defaultValue?: number;
  /** Formatted display value (e.g. "+4 dB", "Off", "65%"). Defaults to `${value}${unit}`. */
  displayValue?: string;
  /** Optional unit suffix appended when `displayValue` is omitted. */
  unit?: string;
  /** Accent color for the active value arc & indicator (CSS color/var or theme-calibrated pair). */
  accentColor?: string | { readonly light: string; readonly dark: string };
  /** Optional explicit high-contrast color for the pointer indicator on the dark knob cap. */
  indicatorColor?: string;
  /** Draws the active arc from center (`0`) instead of from `min` (great for -20..+20 dB). */
  bipolar?: boolean;
  /** Optional size variant (`sm` for compact multi-knob banks, `md` default). */
  size?: 'sm' | 'md';
  disabled?: boolean;
  onChange: (nextValue: number) => void;
}

const MIN_ANGLE = -135;
const MAX_ANGLE = 135;
const ARC_RADIUS = 24;
const ARC_CIRCUMFERENCE = 2 * Math.PI * ARC_RADIUS;
/** 270 degrees = 75% of full circle circumference. */
const ARC_SPAN = ARC_CIRCUMFERENCE * 0.75;

function clampAndStep(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.max(min, Math.min(max, raw));
  if (step <= 0) return clamped;
  const snapped = min + Math.round((clamped - min) / step) * step;
  const decimals = step.toString().split('.')[1]?.length ?? 0;
  return Number(Math.max(min, Math.min(max, snapped)).toFixed(decimals));
}

/**
 * Tactile Studio Precision rotary knob with vertical drag, Shift fine-control, mouse wheel,
 * double-click reset, and full WCAG 2.1 AA `role="slider"` keyboard accessibility.
 */
export function RotaryKnob({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  displayValue,
  unit = '',
  accentColor = 'var(--accent-primary)',
  indicatorColor,
  bipolar = false,
  size = 'md',
  disabled = false,
  onChange,
}: RotaryKnobProps) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startY: number; startVal: number } | null>(null);

  const range = Math.max(1e-6, max - min);
  const clampedVal = Math.max(min, Math.min(max, value));
  const norm = (clampedVal - min) / range;
  const angleDeg = MIN_ANGLE + norm * (MAX_ANGLE - MIN_ANGLE);
  const formatted = displayValue ?? `${clampedVal}${unit}`;
  const resetTarget =
    defaultValue !== undefined
      ? defaultValue
      : bipolar && min < 0 && max > 0
        ? 0
        : clampAndStep(min + range / 2, min, max, step);

  const commit = useCallback(
    (next: number) => {
      if (disabled) return;
      const clean = clampAndStep(next, min, max, step);
      if (clean !== clampedVal) {
        onChange(clean);
      }
    },
    [clampedVal, disabled, max, min, onChange, step],
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startVal: clampedVal };
    setDragging(true);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || disabled) return;
    const dy = dragRef.current.startY - e.clientY;
    const sensitivity = e.shiftKey ? 380 : 145;
    const delta = (dy / sensitivity) * range;
    commit(dragRef.current.startVal + delta);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (document.activeElement !== e.currentTarget && !dragging) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const mult = e.shiftKey ? 1 : Math.max(1, Math.round(range / (step * 25)));
    commit(clampedVal + dir * step * mult);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const coarseStep = Math.max(step, clampAndStep(min + range * 0.1, min, max, step) - min);
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        e.preventDefault();
        commit(clampedVal + (e.shiftKey ? coarseStep : step));
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        e.preventDefault();
        commit(clampedVal - (e.shiftKey ? coarseStep : step));
        break;
      case 'PageUp':
        e.preventDefault();
        commit(clampedVal + coarseStep);
        break;
      case 'PageDown':
        e.preventDefault();
        commit(clampedVal - coarseStep);
        break;
      case 'Home':
        e.preventDefault();
        commit(min);
        break;
      case 'End':
        e.preventDefault();
        commit(max);
        break;
      default:
        break;
    }
  };

  // Compute SVG arc dasharray/offset for standard or center-zero bipolar arc
  const centerNorm = bipolar && min < 0 && max > 0 ? (0 - min) / range : 0;
  const arcStartNorm = bipolar ? Math.min(centerNorm, norm) : 0;
  const arcEndNorm = bipolar ? Math.max(centerNorm, norm) : norm;
  const activeLength = Math.max(0, (arcEndNorm - arcStartNorm) * ARC_SPAN);
  const startRotationDeg = 135 + arcStartNorm * 270;

  const accentVars: Record<string, string> =
    typeof accentColor === 'string'
      ? {
          '--knob-accent': accentColor,
          ...(indicatorColor ? { '--knob-indicator': indicatorColor } : {}),
        }
      : {
          '--knob-accent-light': accentColor.light,
          '--knob-accent-dark': accentColor.dark,
          '--knob-indicator': indicatorColor ?? accentColor.dark,
        };

  return (
    <div
      className={`${styles.knobCard} ${size === 'sm' ? styles.knobCardSm : ''} ${
        dragging ? styles.knobCardDragging : ''
      } ${disabled ? styles.knobCardDisabled : ''}`}
      style={accentVars as CSSProperties}
    >
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedVal}
        aria-valuetext={formatted}
        aria-disabled={disabled || undefined}
        title={`${label} ${formatted}. ${t('ui.knobHint')}`}
        className={`${styles.dial} ${size === 'sm' ? styles.dialSm : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => commit(resetTarget)}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
      >
        <svg className={styles.ringSvg} viewBox="0 0 60 60" aria-hidden="true">
          {/* Background 270° track */}
          <circle
            cx="30"
            cy="30"
            r={ARC_RADIUS}
            fill="none"
            className={styles.trackArc}
            strokeDasharray={`${ARC_SPAN} ${ARC_CIRCUMFERENCE}`}
            transform="rotate(135 30 30)"
          />
          {/* Active value arc */}
          {activeLength > 0.25 && (
            <circle
              cx="30"
              cy="30"
              r={ARC_RADIUS}
              fill="none"
              className={styles.valueArc}
              strokeDasharray={`${activeLength} ${ARC_CIRCUMFERENCE}`}
              transform={`rotate(${startRotationDeg} 30 30)`}
            />
          )}
        </svg>

        <span
          className={styles.cap}
          style={{ '--knob-deg': `${angleDeg}deg` } as CSSProperties}
          aria-hidden="true"
        >
          <span className={styles.indicator} />
        </span>
      </div>

      <div className={styles.meta}>
        <span className={styles.label}>{label}</span>
        <span className={`${styles.value} mono-tabular`}>{formatted}</span>
      </div>
    </div>
  );
}

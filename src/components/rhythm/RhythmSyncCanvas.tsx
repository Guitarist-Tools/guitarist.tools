import { memo, useEffect, useRef } from 'react';
import {
  getPatternSlotLabel,
  getPatternSlotsPerBar,
  isTargetSlot,
  TIGHT_WINDOW_MS,
  type HitJudgment,
  type RhythmPattern,
} from '../../domain/rhythm';
import { useI18n } from '../../i18n/useI18n';
import { resolveCanvasTokens } from '../../utils/canvasColors';
import styles from './RhythmSyncMonitor.module.css';

export interface WaveSample {
  barFraction: number; // 0..1 across current 4/4 bar
  rms: number;
  barIndex: number;
}

export interface CanvasHitMarker {
  barFraction: number;
  barIndex: number;
  grade: HitJudgment['grade'];
  deltaMs: number | null;
}

export interface RhythmCanvasStateRef {
  isPlaying: boolean;
  isRestBar?: boolean;
  bpm: number;
  barIndex: number;
  barStartAudioTime: number;
  barDurationSec: number;
  threshold: number;
  samples: WaveSample[];
  markers: CanvasHitMarker[];
  getCurrentAudioTime: () => number;
}

interface RhythmSyncCanvasProps {
  pattern: RhythmPattern;
  stateRef: React.RefObject<RhythmCanvasStateRef>;
  /** When false, draws static grid once on mount/pattern/resize/theme change instead of running a 60fps loop. */
  isActive?: boolean;
}

const MIN_CANVAS_HEIGHT = 84;

/** Maps a bar fraction (0..1) so each slot lands at the horizontal center of its step cell below. */
function barFractionToX(barFraction: number, width: number, slotsPerBar: number): number {
  const shifted = (((barFraction + 0.5 / slotsPerBar) % 1) + 1) % 1;
  return shifted * width;
}

interface CanvasPalette {
  bg: string;
  border: string;
  textPrimary: string;
  muted: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
}

function readCanvasPalette(el: HTMLElement): CanvasPalette {
  return resolveCanvasTokens(el, {
    bg: ['--surface-sunken', '#0a0b0e'],
    border: ['--border-subtle', '#232733'],
    textPrimary: ['--text-primary', '#ededf0'],
    muted: ['--text-secondary', '#a1a1aa'],
    accent: ['--accent-primary', '#aeb6ff'],
    success: ['--status-success', '#34d399'],
    warning: ['--status-warning', '#fcd34d'],
    danger: ['--status-danger', '#f87171'],
    info: ['--status-info', '#38bdf8'],
  });
}

/** High-DPI 60fps oscilloscope showing live guitar audio envelope overlaid on the metronome beat grid. */
export const RhythmSyncCanvas = memo(function RhythmSyncCanvas({ pattern, stateRef, isActive = true }: RhythmSyncCanvasProps) {
  const { t } = useI18n();
  const restBarBanner = t('rhythm.restBarCanvasBanner');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    let rafId: number | null = null;
    let isVisible = true;
    let palette = readCanvasPalette(wrap);
    let cachedW = Math.max(280, Math.round(canvas.clientWidth || wrap.clientWidth || 640));
    let cachedH = Math.max(MIN_CANVAS_HEIGHT, Math.round(canvas.clientHeight || 200));

    const drawFrame = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = cachedW;
      const height = cachedH;

      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const { bg, border, textPrimary, muted, accent, success, warning, danger, info } = palette;

      const isCompactCanvas = height < 160;
      const padTop = isCompactCanvas ? 20 : 26;
      const padBottom = isCompactCanvas ? 22 : 28;
      const plotTop = padTop;
      const plotBottom = height - padBottom;
      const plotHeight = plotBottom - plotTop;
      const midY = plotTop + plotHeight * 0.52;

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const state = stateRef.current;
      const barDur = Math.max(0.4, state.barDurationSec);
      const tightBandWidthPx = Math.max(4, ((TIGHT_WINDOW_MS / 1000) / barDur) * width);

      const slotsPerBar = getPatternSlotsPerBar(pattern);
      const slotsPerBeat = slotsPerBar / 4;
      const subNames = slotsPerBar === 12 ? ['', 'trip', 'let'] : ['', 'e', '&', 'a'];

      // Draw gridlines and target pocket zones aligned to the center of each step cell below
      const isRest = Boolean(state.isPlaying && state.isRestBar);
      for (let slot = 0; slot < slotsPerBar; slot++) {
        const x = barFractionToX(slot / slotsPerBar, width, slotsPerBar);
        const isBeat = slot % slotsPerBeat === 0;
        const isTarget = isTargetSlot(pattern, slot);

        if (isTarget && !isRest) {
          ctx.save();
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.12;
          ctx.fillRect(x - tightBandWidthPx, plotTop, tightBandWidthPx * 2, plotHeight);
          ctx.restore();
        }

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x + 0.5, plotTop);
        ctx.lineTo(x + 0.5, plotBottom);
        if (isBeat) {
          ctx.strokeStyle = isRest ? muted : accent;
        } else if (isTarget && !isRest) {
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.85;
        } else {
          ctx.strokeStyle = border;
        }
        ctx.lineWidth = isBeat ? 1.5 : 1;
        ctx.stroke();
        ctx.restore();

        // Top beat numbers & bottom pick labels centered directly over each step box
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        const labelX = Math.min(width - 10, Math.max(10, x));

        if (isBeat) {
          ctx.fillStyle = isRest ? muted : accent;
          ctx.fillText(String(slot / slotsPerBeat + 1), labelX, 16);
        } else if (isTarget) {
          ctx.fillStyle = muted;
          ctx.fillText(subNames[slot % slotsPerBeat] ?? '', labelX, 16);
        }

        const pickLabel = isRest ? '·' : getPatternSlotLabel(pattern, slot);
        ctx.fillStyle = isTarget && !isRest ? accent : muted;
        ctx.fillText(pickLabel, labelX, height - 9);
      }

      if (isRest) {
        ctx.fillStyle = info;
        ctx.globalAlpha = 0.08;
        ctx.fillRect(0, plotTop, width, plotHeight);
        ctx.globalAlpha = 1;
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = info;
        ctx.fillText(restBarBanner, width / 2, plotTop + 20);
      }

      // Centerline & Gate Threshold guide lines
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();

      const gateOffset = Math.min(plotHeight * 0.44, (state.threshold / 0.15) * (plotHeight * 0.44));
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = info;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(0, midY - gateOffset);
      ctx.lineTo(width, midY - gateOffset);
      ctx.moveTo(0, midY + gateOffset);
      ctx.lineTo(width, midY + gateOffset);
      ctx.stroke();
      ctx.restore();

      // Draw live guitar sound amplitude envelope across the bar
      for (const sample of state.samples) {
        const ageBars = state.barIndex - sample.barIndex;
        if (ageBars < 0 || ageBars > 1) continue;
        const alpha = ageBars === 0 ? 0.92 : 0.22;
        const x = barFractionToX(sample.barFraction, width, slotsPerBar);
        const amp = Math.min(plotHeight * 0.46, (sample.rms / 0.15) * (plotHeight * 0.46));
        if (amp < 1.2) continue;

        ctx.fillStyle = sample.rms >= state.threshold ? info : muted;
        ctx.globalAlpha = alpha;
        ctx.fillRect(x - 1.25, midY - amp, 2.5, amp * 2);
      }
      ctx.globalAlpha = 1;

      // Stamp graded pick-attack markers directly onto the timeline with exact signed ms delta
      let lastLabelX = -100;
      let labelRow = 0;
      for (const marker of state.markers) {
        const ageBars = state.barIndex - marker.barIndex;
        if (ageBars < -1 || ageBars > 1) continue;
        const x = barFractionToX(marker.barFraction, width, slotsPerBar);
        const color = marker.grade === 'tight' ? success : marker.grade === 'close' ? warning : danger;
        ctx.globalAlpha = ageBars <= 0 ? 1 : 0.35;

        ctx.beginPath();
        ctx.moveTo(x, plotTop + 4);
        ctx.lineTo(x, plotBottom - 4);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();

        // Match the legend shapes so grading remains clear with any accent.
        ctx.fillStyle = color;
        if (marker.grade === 'tight') {
          ctx.beginPath();
          ctx.arc(x, midY, 5.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (marker.grade === 'close') {
          ctx.save();
          ctx.translate(x, midY);
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-4.5, -4.5, 9, 9);
          ctx.restore();
        } else {
          ctx.fillRect(x - 5, midY - 5, 10, 10);
        }

        if (ageBars <= 0 && marker.deltaMs !== null) {
          if (Math.abs(x - lastLabelX) < 38) {
            labelRow = (labelRow + 1) % 2;
          } else {
            labelRow = 0;
          }
          lastLabelX = x;
          const sign = marker.deltaMs > 0 ? '+' : '';
          const txt = `${sign}${marker.deltaMs}ms`;
          const textX = Math.min(width - 20, Math.max(20, x));
          const textY = plotTop + 13 + labelRow * 12;
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.strokeStyle = bg;
          ctx.lineWidth = 3;
          ctx.strokeText(txt, textX, textY);
          ctx.fillText(txt, textX, textY);
        }
      }
      ctx.globalAlpha = 1;

      // Sweeping playhead synced directly to AudioContext.currentTime
      if (state.isPlaying && state.barDurationSec > 0) {
        const now = state.getCurrentAudioTime();
        const rawFrac = (now - state.barStartAudioTime) / state.barDurationSec;
        const playheadX = barFractionToX(rawFrac, width, slotsPerBar);

        ctx.beginPath();
        ctx.moveTo(playheadX, plotTop);
        ctx.lineTo(playheadX, plotBottom);
        ctx.strokeStyle = bg;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = textPrimary;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.restore();
    };

    const tick = () => {
      if (!isVisible || !isDocVisible || !isActive) {
        rafId = null;
        return;
      }
      rafId = window.requestAnimationFrame(tick);
      drawFrame();
    };

    let isDocVisible = typeof document === 'undefined' || !document.hidden;

    const startLoop = () => {
      if (!isVisible || !isDocVisible) return;
      if (!isActive) {
        drawFrame();
        return;
      }
      if (rafId === null) {
        tick();
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    startLoop();

    const onDocumentVisibility = () => {
      isDocVisible = !document.hidden;
      if (isDocVisible && isVisible) startLoop();
      else stopLoop();
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onDocumentVisibility);
    }

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            const nextW = Math.max(280, Math.round(entry.contentRect.width));
            const nextH = Math.max(MIN_CANVAS_HEIGHT, Math.round(entry.contentRect.height));
            if (nextW !== cachedW || nextH !== cachedH) {
              cachedW = nextW;
              cachedH = nextH;
              if (!isActive && isVisible) drawFrame();
            }
          })
        : null;
    resizeObserver?.observe(canvas);

    const refreshPalette = () => {
      palette = readCanvasPalette(wrap);
      if (!isActive && isVisible) drawFrame();
    };

    window.addEventListener('gt:theme-changed', refreshPalette);

    const onVisibilityState = (event: Event) => {
      const skipped = (event as Event & { skipped?: boolean }).skipped === true;
      isVisible = !skipped;
      if (isVisible) startLoop();
      else stopLoop();
    };

    wrap.addEventListener('contentvisibilityautostatechange', onVisibilityState);

    let observer: IntersectionObserver | null = null;
    if (!('contentVisibility' in document.documentElement.style)) {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          isVisible = entry.isIntersecting;
          if (isVisible) startLoop();
          else stopLoop();
        },
        { rootMargin: '120px' },
      );
      observer.observe(wrap);
    }

    return () => {
      stopLoop();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onDocumentVisibility);
      }
      resizeObserver?.disconnect();
      window.removeEventListener('gt:theme-changed', refreshPalette);
      wrap.removeEventListener('contentvisibilityautostatechange', onVisibilityState);
      observer?.disconnect();
    };
  }, [isActive, pattern, restBarBanner, stateRef]);

  return (
    <div ref={wrapRef} className={styles.canvasWrap}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        role="img"
        aria-label={t('rhythm.canvasAria', { title: t(`builder.rhythm.${pattern.id}`) })}
      />
    </div>
  );
});

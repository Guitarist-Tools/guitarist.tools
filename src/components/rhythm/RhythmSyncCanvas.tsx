import { useEffect, useRef } from 'react';
import { isTargetSlot, TIGHT_WINDOW_MS, type HitJudgment, type RhythmPattern } from '../../domain/rhythm';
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

const SLOTS_PER_BAR = 16;

interface CanvasPalette {
  bg: string;
  border: string;
  textPrimary: string;
  muted: string;
  accent: string;
  success: string;
  danger: string;
  info: string;
}

/** Maps a bar fraction (0..1) so each 16th-note slot lands at the horizontal center of its step cell below. */
function barFractionToX(barFraction: number, width: number): number {
  const shifted = (((barFraction + 0.5 / SLOTS_PER_BAR) % 1) + 1) % 1;
  return shifted * width;
}

/** Resolves CSS tokens (including `light-dark()` / `color-mix()`) into Canvas-2D-compatible `rgb(...)` strings. */
function resolveCanvasTokens<K extends string>(
  el: HTMLElement,
  spec: Record<K, readonly [string, string]>,
): Record<K, string> {
  const probe = document.createElement('span');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  el.appendChild(probe);
  const out = {} as Record<K, string>;
  try {
    for (const key of Object.keys(spec) as K[]) {
      const [varName, fallback] = spec[key];
      probe.style.color = '';
      probe.style.color = `var(${varName})`;
      const computed = getComputedStyle(probe).color;
      out[key] = computed && !computed.includes('light-dark(') ? computed : fallback;
    }
  } finally {
    probe.remove();
  }
  return out;
}

function readCanvasPalette(el: HTMLElement): CanvasPalette {
  return resolveCanvasTokens(el, {
    bg: ['--surface-sunken', '#0a0b0e'],
    border: ['--border-subtle', '#232733'],
    textPrimary: ['--text-primary', '#ededf0'],
    muted: ['--text-muted', '#747b8c'],
    accent: ['--accent-primary', '#6b77f8'],
    success: ['--status-success', '#34d399'],
    danger: ['--status-danger', '#f87171'],
    info: ['--status-info', '#38bdf8'],
  });
}

/** High-DPI 60fps oscilloscope showing live guitar audio envelope overlaid on the metronome beat grid. */
export function RhythmSyncCanvas({ pattern, stateRef, isActive = true }: RhythmSyncCanvasProps) {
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
    let cachedH = Math.max(180, Math.round(canvas.clientHeight || 200));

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

      const { bg, border, textPrimary, muted, accent, success, danger, info } = palette;

      const padTop = 26;
      const padBottom = 28;
      const plotTop = padTop;
      const plotBottom = height - padBottom;
      const plotHeight = plotBottom - plotTop;
      const midY = plotTop + plotHeight * 0.52;

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const state = stateRef.current;
      const barDur = Math.max(0.4, state.barDurationSec);
      const tightBandWidthPx = Math.max(4, ((TIGHT_WINDOW_MS / 1000) / barDur) * width);

      // Draw 16th-note gridlines and target pocket zones aligned to the center of each step cell below
      const isRest = Boolean(state.isPlaying && state.isRestBar);
      for (let slot = 0; slot < SLOTS_PER_BAR; slot++) {
        const x = barFractionToX(slot / SLOTS_PER_BAR, width);
        const isBeat = slot % 4 === 0;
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
          ctx.globalAlpha = 0.45;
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
          ctx.fillText(String(slot / 4 + 1), labelX, 16);
        } else if (isTarget) {
          const subNames = ['', 'e', '&', 'a'];
          ctx.fillStyle = muted;
          ctx.fillText(subNames[slot % 4] ?? '', labelX, 16);
        }

        const pickLabel = isRest ? '·' : (pattern.slotLabels[slot % 4] ?? '·');
        ctx.fillStyle = isTarget && !isRest ? accent : muted;
        ctx.fillText(pickLabel, labelX, height - 9);
      }

      if (isRest) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
        ctx.fillRect(0, plotTop, width, plotHeight);
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = info;
        ctx.fillText('REST BAR — RELAX WRIST · ACCURACY PAUSED', width / 2, plotTop + 20);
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
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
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
        const x = barFractionToX(sample.barFraction, width);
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
        const x = barFractionToX(marker.barFraction, width);
        const color = marker.grade === 'tight' ? success : marker.grade === 'close' ? accent : danger;
        ctx.globalAlpha = ageBars <= 0 ? 1 : 0.35;

        ctx.beginPath();
        ctx.moveTo(x, plotTop + 4);
        ctx.lineTo(x, plotBottom - 4);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x, midY, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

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
          ctx.fillStyle = color;
          ctx.fillText(txt, textX, textY);
        }
      }
      ctx.globalAlpha = 1;

      // Sweeping playhead synced directly to AudioContext.currentTime
      if (state.isPlaying && state.barDurationSec > 0) {
        const now = state.getCurrentAudioTime();
        const rawFrac = (now - state.barStartAudioTime) / state.barDurationSec;
        const playheadX = barFractionToX(rawFrac, width);

        ctx.beginPath();
        ctx.moveTo(playheadX, plotTop);
        ctx.lineTo(playheadX, plotBottom);
        ctx.strokeStyle = textPrimary;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.restore();
    };

    const tick = () => {
      if (!isVisible || !isActive) {
        rafId = null;
        return;
      }
      rafId = window.requestAnimationFrame(tick);
      drawFrame();
    };

    const startLoop = () => {
      if (!isVisible) return;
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

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            const nextW = Math.max(280, Math.round(entry.contentRect.width));
            const nextH = Math.max(180, Math.round(entry.contentRect.height));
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

    const metaScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const themeObserver =
      typeof MutationObserver !== 'undefined' && metaScheme
        ? new MutationObserver(refreshPalette)
        : null;
    if (themeObserver && metaScheme) {
      themeObserver.observe(metaScheme, {
        attributes: true,
        attributeFilter: ['content'],
      });
    }
    const schemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
    schemeQuery?.addEventListener('change', refreshPalette);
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
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      schemeQuery?.removeEventListener('change', refreshPalette);
      window.removeEventListener('gt:theme-changed', refreshPalette);
      wrap.removeEventListener('contentvisibilityautostatechange', onVisibilityState);
      observer?.disconnect();
    };
  }, [isActive, pattern, stateRef]);

  return (
    <div ref={wrapRef} className={styles.canvasWrap}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        role="img"
        aria-label={`${pattern.title} real-time guitar waveform and metronome synchronization display`}
      />
    </div>
  );
}

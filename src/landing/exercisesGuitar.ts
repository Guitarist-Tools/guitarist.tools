import type { LandingTranslationKey } from '../i18n/landing/en';
import { playBendPreview, playChordStrum, playPluck, playPulseClick } from './exercisesAudio';
import { GUITAR_TUNING, renderPlayableNeck, type FretDot } from './exercisesFretboard';
import { formatLandingTemplate, type LandingTextResolver } from './landingChrome';

interface CagedShapeSpec {
  readonly box: readonly [number, number];
  readonly dots: readonly FretDot[];
  readonly midis: readonly number[];
}

const CAGED_SHAPES: Readonly<Record<string, CagedShapeSpec>> = {
  C: {
    box: [1, 4],
    dots: [
      { s: 4, f: 3, label: '1', kind: 'root' },
      { s: 3, f: 2, label: '3', kind: 'guide' },
      { s: 1, f: 1, label: '1', kind: 'root' },
    ],
    midis: [48, 52, 55, 60, 64],
  },
  A: {
    box: [5, 8],
    dots: [
      { s: 5, f: 5, label: '1', kind: 'root' },
      { s: 3, f: 7, label: '1', kind: 'root' },
      { s: 2, f: 6, label: '3', kind: 'guide' },
      { s: 1, f: 5, label: '5', kind: 'guide' },
      { s: 0, f: 5, label: '1', kind: 'root' },
    ],
    midis: [45, 52, 57, 61, 64, 69],
  },
  G: {
    box: [2, 5],
    dots: [
      { s: 5, f: 3, label: '1', kind: 'root' },
      { s: 4, f: 2, label: '3', kind: 'guide' },
      { s: 0, f: 3, label: '1', kind: 'root' },
    ],
    midis: [43, 47, 50, 55, 59, 67],
  },
  E: {
    box: [7, 10],
    dots: [
      { s: 5, f: 7, label: '1', kind: 'root' },
      { s: 4, f: 9, label: '5', kind: 'note' },
      { s: 3, f: 9, label: '1', kind: 'root' },
      { s: 2, f: 8, label: '3', kind: 'guide' },
      { s: 0, f: 7, label: '1', kind: 'root' },
    ],
    midis: [47, 54, 59, 63, 66, 71],
  },
  D: {
    box: [9, 12],
    dots: [
      { s: 3, f: 12, label: '1', kind: 'root' },
      { s: 2, f: 11, label: '3', kind: 'guide' },
      { s: 1, f: 10, label: '5', kind: 'note' },
      { s: 0, f: 10, label: '1', kind: 'root' },
    ],
    midis: [62, 66, 69, 74],
  },
};

function formatGallopPocket(delta: number, resolveText: LandingTextResolver): string {
  const sign = delta >= 0 ? '+' : '';
  const labelKey: LandingTranslationKey =
    Math.abs(delta) <= 12
      ? 'guitar.gallop.tight'
      : delta < 0
        ? 'guitar.gallop.early'
        : 'guitar.gallop.late';
  const fallback = Math.abs(delta) <= 12 ? 'TIGHT POCKET' : delta < 0 ? 'EARLY' : 'LATE';
  return `${sign}${delta} ms · ${resolveText(labelKey, fallback)}`;
}

/** Wires the interactive /guitar/ exercise showcase controls and returns a locale-refresh callback. */
export function initGuitarPage(resolveText: LandingTextResolver): () => void {
  const neckHost = document.getElementById('guitar-hero-neck');
  const noteReadout = document.getElementById('guitar-neck-readout');
  let activeShape = 'A';
  let lastPlucked: { str: string; fret: number; note: string } | null = null;
  let lastGallopDelta: number | null = null;
  let currentBendCents = 200;

  const updatePluckReadout = (): void => {
    if (!noteReadout || !lastPlucked) return;
    noteReadout.dataset.i18nDynamic = 'true';
    noteReadout.textContent = formatLandingTemplate(
      resolveText('ex.neckPluck', '{str} string · Fret {fret} ({note})'),
      lastPlucked,
    );
  };

  const drawHeroNeck = (): void => {
    if (!neckHost) return;
    const shape = CAGED_SHAPES[activeShape] ?? CAGED_SHAPES.A!;
    renderPlayableNeck(neckHost, {
      tuning: GUITAR_TUNING,
      frets: 12,
      isBass: false,
      boxFrets: shape.box,
      highlightDots: shape.dots,
      regionLabel: formatLandingTemplate(
        resolveText('ex.guitarNeckAria', 'Guitar interactive playable fretboard ({tuning})'),
        { tuning: GUITAR_TUNING.tuningBadge },
      ),
      formatCellAria: (label, str, fret, note) =>
        formatLandingTemplate(
          resolveText('ex.pluckAria', '{label} — Pluck {str} string fret {fret} ({note})'),
          { label, str, fret, note },
        ),
      onPluck: (midi, note, str, fret) => {
        playPluck(midi, false);
        lastPlucked = { str, fret, note };
        updatePluckReadout();
      },
    });
  };
  drawHeroNeck();

  const cagedBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-caged-shape]'));
  for (const btn of cagedBtns) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.cagedShape;
      if (!next || !(next in CAGED_SHAPES)) return;
      activeShape = next;
      for (const c of cagedBtns) {
        const active = c === btn;
        c.setAttribute('aria-pressed', String(active));
        c.classList.toggle('is-active', active);
      }
      drawHeroNeck();
      playChordStrum(CAGED_SHAPES[next]!.midis);
    });
  }

  const gallopBtn = document.getElementById('gallop-tap-btn');
  const gallopOut = document.getElementById('gallop-tap-result');
  let lastTapMs = 0;
  let tapCount = 0;
  gallopBtn?.addEventListener('click', () => {
    const now = performance.now();
    playPulseClick(tapCount % 3 === 0);
    if (lastTapMs > 0 && gallopOut) {
      const targetInterval = tapCount % 3 === 1 ? 250 : 125;
      const delta = Math.round(now - lastTapMs - targetInterval);
      lastGallopDelta = Math.max(-45, Math.min(45, delta));
      gallopOut.dataset.i18nDynamic = 'true';
      gallopOut.textContent = formatGallopPocket(lastGallopDelta, resolveText);
    }
    lastTapMs = now;
    tapCount += 1;
  });

  document.getElementById('strum-open-btn')?.addEventListener('click', () => {
    playChordStrum([43, 47, 50, 55, 59, 67]);
  });
  document.getElementById('strum-barre-btn')?.addEventListener('click', () => {
    playChordStrum([41, 48, 53, 57, 60, 65]);
  });

  const bendSlider = document.getElementById('bend-cents-slider') as HTMLInputElement | null;
  const bendReadout = document.getElementById('bend-cents-readout');
  const bendButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bend-target]'));

  const syncBend = (cents: number, audiblyPlay: boolean): void => {
    currentBendCents = cents;
    if (bendSlider) {
      bendSlider.value = String(cents);
      bendSlider.setAttribute(
        'aria-valuetext',
        formatLandingTemplate(resolveText('guitar.bend.ariaVal', '+{cents} cents'), { cents }),
      );
    }
    if (bendReadout) {
      const locked = Math.abs(cents - 200) <= 6 || Math.abs(cents - 100) <= 6;
      const lockedText = resolveText('guitar.bend.locked', 'TARGET LOCKED');
      bendReadout.textContent = locked ? `+${cents}¢ · ${lockedText}` : `+${cents}¢`;
      bendReadout.classList.toggle('is-locked', locked);
    }
    if (audiblyPlay) playBendPreview(57, cents);
  };

  bendSlider?.addEventListener('input', () => syncBend(Number(bendSlider.value), false));
  bendSlider?.addEventListener('change', () => syncBend(Number(bendSlider.value), true));
  for (const btn of bendButtons) {
    btn.addEventListener('click', () => {
      const cents = Number(btn.dataset.bendTarget ?? 200);
      for (const c of bendButtons) {
        const active = c === btn;
        c.setAttribute('aria-pressed', String(active));
        c.classList.toggle('is-active', active);
      }
      syncBend(cents, true);
    });
  }

  return () => {
    drawHeroNeck();
    updatePluckReadout();
    if (gallopOut && lastGallopDelta !== null) {
      gallopOut.textContent = formatGallopPocket(lastGallopDelta, resolveText);
    }
    syncBend(currentBendCents, false);
  };
}

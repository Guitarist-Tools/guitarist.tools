/**
 * Shared interactive entrypoint for dedicated /guitar/ and /bass/ exercise pages.
 * Runs in an isolated MPA bundle (0 kB added to main landing index.html).
 */
import {
  DEFAULT_LOCALE,
  normalizeLocale,
  readStoredLocale,
  writeStoredLocale,
  type LocaleCode,
} from '../i18n/catalog';
import { loadLandingDictionary } from '../i18n/landing/loader';
import type { LandingTranslationKey } from '../i18n/landing/en';
import { playBendPreview, playChordStrum, playPluck, playPulseClick } from './exercisesAudio';
import {
  BASS_TUNINGS,
  GUITAR_TUNING,
  buildDiagramSvg,
  renderPlayableNeck,
  type BassStringCount,
  type FretDot,
} from './exercisesFretboard';

const THEME_KEY = 'color-scheme';

function getResolvedTheme(): 'light' | 'dark' {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta?.content === 'light' || meta?.content === 'dark') return meta.content;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function syncThemeUi(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;
  const icon = document.getElementById('theme-toggle-icon');
  const label = document.getElementById('theme-toggle-label');
  if (icon) icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  if (label) label.textContent = theme === 'dark' ? 'Light' : 'Dark';
}

function initThemeAndLocale(): void {
  syncThemeUi(getResolvedTheme());
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const next: 'light' | 'dark' = getResolvedTheme() === 'dark' ? 'light' : 'dark';
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore restricted storage
    }
    syncThemeUi(next);
  });

  const select = document.getElementById('lang-select') as HTMLSelectElement | null;
  const applySharedLocale = async (locale: LocaleCode): Promise<void> => {
    document.documentElement.lang = locale;
    if (select && select.value !== locale) select.value = locale;
    if (locale === 'en') return;
    try {
      const dict = await loadLandingDictionary(locale);
      if (readStoredLocale() !== locale) return;
      document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
        const key = el.dataset.i18n as LandingTranslationKey | undefined;
        if (key && key in dict) el.textContent = dict[key];
      });
    } catch {
      // Keep English fallback
    }
  };

  const initial = readStoredLocale();
  if (select) {
    select.value = initial;
    select.addEventListener('change', () => {
      const next = normalizeLocale(select.value);
      writeStoredLocale(next);
      void applySharedLocale(next);
    });
  }
  if (initial !== DEFAULT_LOCALE) void applySharedLocale(initial);
}

/* ============================================================================
 * GUITAR PAGE INTERACTIVE MICRO-DRILLS
 * ========================================================================== */
const CAGED_SHAPES: Readonly<Record<string, { readonly box: readonly [number, number]; readonly dots: readonly FretDot[]; readonly midis: readonly number[] }>> = {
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

function initGuitarPage(): void {
  const neckHost = document.getElementById('guitar-hero-neck');
  const noteReadout = document.getElementById('guitar-neck-readout');
  let activeShape = 'A';

  const drawHeroNeck = (): void => {
    if (!neckHost) return;
    const shape = CAGED_SHAPES[activeShape] ?? CAGED_SHAPES.A!;
    renderPlayableNeck(neckHost, {
      tuning: GUITAR_TUNING,
      frets: 12,
      isBass: false,
      boxFrets: shape.box,
      highlightDots: shape.dots,
      onPluck: (midi, note, str, fret) => {
        playPluck(midi, false);
        if (noteReadout) noteReadout.textContent = `${str} string · Fret ${fret} (${note})`;
      },
    });
  };
  drawHeroNeck();

  // CAGED switcher buttons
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

  // Gallop tap pad (click + Spacebar-friendly, >=56px touch target)
  const gallopBtn = document.getElementById('gallop-tap-btn');
  const gallopOut = document.getElementById('gallop-tap-result');
  let lastTapMs = 0;
  let tapCount = 0;
  gallopBtn?.addEventListener('click', () => {
    const now = performance.now();
    playPulseClick(tapCount % 3 === 0);
    if (lastTapMs > 0 && gallopOut) {
      const targetInterval = tapCount % 3 === 1 ? 250 : 125; // 120 BPM gallop: 8th + two 16ths
      const delta = Math.round(now - lastTapMs - targetInterval);
      const clamped = Math.max(-45, Math.min(45, delta));
      const sign = clamped >= 0 ? '+' : '';
      const label = Math.abs(clamped) <= 12 ? 'TIGHT POCKET' : clamped < 0 ? 'EARLY' : 'LATE';
      gallopOut.textContent = `${sign}${clamped} ms · ${label}`;
    }
    lastTapMs = now;
    tapCount += 1;
  });

  // Chord strum previews
  document.getElementById('strum-open-btn')?.addEventListener('click', () => {
    playChordStrum([43, 47, 50, 55, 59, 67]); // G Major open
  });
  document.getElementById('strum-barre-btn')?.addEventListener('click', () => {
    playChordStrum([41, 48, 53, 57, 60, 65]); // F Major barre
  });

  // Touch-safe Bend Intonation horizontal slider + discrete target buttons
  const bendSlider = document.getElementById('bend-cents-slider') as HTMLInputElement | null;
  const bendReadout = document.getElementById('bend-cents-readout');
  const bendButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bend-target]'));

  const syncBend = (cents: number, audiblyPlay: boolean): void => {
    if (bendSlider) {
      bendSlider.value = String(cents);
      bendSlider.setAttribute('aria-valuetext', `+${cents} cents`);
    }
    if (bendReadout) {
      const locked = Math.abs(cents - 200) <= 6 || Math.abs(cents - 100) <= 6;
      bendReadout.textContent = locked ? `+${cents}¢ · TARGET LOCKED` : `+${cents}¢`;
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
}

/* ============================================================================
 * BASS PAGE INTERACTIVE MICRO-DRILLS (Global 4/5/6-Str + Berklee Teleprompter)
 * ========================================================================== */
interface BerkleeCue {
  readonly interval: string;
  readonly finger: string;
  readonly note: string;
  readonly stringIdxFromBottom: number; // 0 = E on 4-str or B on 5/6-str
  readonly fret: number;
}

const BERKLEE_CUES: readonly BerkleeCue[] = [
  { interval: 'b7', finger: 'F1', note: 'D', stringIdxFromBottom: 0, fret: 3 },
  { interval: '1', finger: 'F3', note: 'E', stringIdxFromBottom: 0, fret: 5 },
  { interval: 'b3', finger: 'F1', note: 'G', stringIdxFromBottom: 1, fret: 3 },
  { interval: '4', finger: 'F3', note: 'A', stringIdxFromBottom: 1, fret: 5 },
  { interval: '5', finger: 'F3', note: 'B', stringIdxFromBottom: 2, fret: 5 },
];

function initBassPage(): void {
  let stringCount: BassStringCount = 5;
  let showFingering = true;
  let activeCueIdx = 1;

  const neckHost = document.getElementById('bass-hero-neck');
  const tuningReadout = document.getElementById('bass-tuning-readout');
  const noteReadout = document.getElementById('bass-neck-readout');
  const berkleeDiagram = document.getElementById('bass-berklee-diagram');
  const teleprompterHost = document.getElementById('bass-teleprompter');
  const threeNpsDiagram = document.getElementById('bass-3nps-diagram');
  const horizDiagram = document.getElementById('bass-horiz-diagram');

  const getBerkleeDots = (count: BassStringCount): FretDot[] => {
    const bottomIdx = count - 1;
    return BERKLEE_CUES.map((cue, idx) => ({
      s: Math.max(0, bottomIdx - cue.stringIdxFromBottom),
      f: cue.fret,
      label: showFingering ? cue.finger : cue.interval,
      kind: idx === activeCueIdx ? 'root' : idx < activeCueIdx ? 'done' : 'guide',
    }));
  };

  const renderAllBassVisuals = (): void => {
    const tuning = BASS_TUNINGS[stringCount];
    const bottomIdx = stringCount - 1;
    const berkleeDots = getBerkleeDots(stringCount);

    if (tuningReadout) tuningReadout.textContent = tuning.tuningBadge;

    if (neckHost) {
      renderPlayableNeck(neckHost, {
        tuning,
        frets: 12,
        isBass: true,
        boxFrets: [3, 6],
        highlightDots: berkleeDots,
        onPluck: (midi, note, str, fret) => {
          playPluck(midi, true);
          if (noteReadout) noteReadout.textContent = `${str} string · Fret ${fret} (${note})`;
        },
      });
    }

    if (berkleeDiagram) {
      berkleeDiagram.innerHTML = buildDiagramSvg({
        tuning,
        frets: 9,
        boxFrets: [3, 6],
        dots: berkleeDots,
        accentVar: 'var(--status-success)',
        ariaLabel: `${stringCount}-string bass Berklee 4-fret position box`,
      });
    }

    if (teleprompterHost) {
      teleprompterHost.replaceChildren();
      BERKLEE_CUES.forEach((cue, idx) => {
        const strRow = Math.max(0, bottomIdx - cue.stringIdxFromBottom);
        const strName = tuning.labels[strRow] ?? 'E';
        const openMidi = tuning.openMidis[strRow] ?? 28;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ex-cue-pill${idx === activeCueIdx ? ' is-active' : idx < activeCueIdx ? ' is-done' : ''}`;
        btn.setAttribute('aria-pressed', String(idx === activeCueIdx));
        btn.innerHTML = `<strong>${showFingering ? cue.finger : cue.interval} · ${cue.note}</strong><span>${strName}-${cue.fret}</span>`;
        btn.addEventListener('click', () => {
          activeCueIdx = idx;
          playPluck(openMidi + cue.fret, true);
          renderAllBassVisuals();
        });
        teleprompterHost.appendChild(btn);
      });
    }

    if (threeNpsDiagram) {
      const dots3nps: FretDot[] = [
        { s: bottomIdx, f: 3, label: '1', kind: 'root' },
        { s: bottomIdx, f: 5, label: '2', kind: 'note' },
        { s: bottomIdx, f: 7, label: '3', kind: 'guide' },
        { s: bottomIdx - 1, f: 3, label: '4', kind: 'note' },
        { s: bottomIdx - 1, f: 5, label: '5', kind: 'guide' },
        { s: bottomIdx - 1, f: 7, label: '6', kind: 'note' },
        { s: Math.max(0, bottomIdx - 2), f: 5, label: '1', kind: 'root' },
        { s: Math.max(0, bottomIdx - 2), f: 7, label: '2', kind: 'note' },
        { s: Math.max(0, bottomIdx - 2), f: 9, label: '3', kind: 'guide' },
      ];
      threeNpsDiagram.innerHTML = buildDiagramSvg({
        tuning,
        frets: 10,
        dots: dots3nps,
        accentVar: 'var(--status-info)',
        ariaLabel: `${stringCount}-string bass 3 notes per string octave pattern`,
      });
    }

    if (horizDiagram) {
      const row = Math.max(0, bottomIdx - 1);
      const dotsHoriz: FretDot[] = [1, 3, 5, 6, 8, 10, 12].map((f, i) => ({
        s: row,
        f,
        label: String(i === 6 ? 1 : i + 1),
        kind: i === 0 || i === 6 ? 'root' : i === 2 || i === 4 ? 'guide' : 'note',
      }));
      horizDiagram.innerHTML = buildDiagramSvg({
        tuning,
        frets: 12,
        dots: dotsHoriz,
        accentVar: 'var(--status-success)',
        ariaLabel: `${stringCount}-string bass horizontal single-string neck run`,
      });
    }
  };

  renderAllBassVisuals();

  // Global 4 | 5 | 6-String switcher
  const strBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bass-strings]'));
  for (const btn of strBtns) {
    btn.addEventListener('click', () => {
      const next = Number(btn.dataset.bassStrings) as BassStringCount;
      if (next !== 4 && next !== 5 && next !== 6) return;
      stringCount = next;
      for (const c of strBtns) {
        const active = c === btn;
        c.setAttribute('aria-pressed', String(active));
        c.classList.toggle('is-active', active);
      }
      renderAllBassVisuals();
      const lowestMidi = BASS_TUNINGS[next].openMidis[next - 1] ?? 28;
      playPluck(lowestMidi, true);
    });
  }

  // Intervals / F1-F4 toggle
  const modeBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-berklee-mode]'));
  for (const btn of modeBtns) {
    btn.addEventListener('click', () => {
      showFingering = btn.dataset.berkleeMode === 'fingering';
      for (const c of modeBtns) {
        const active = c === btn;
        c.setAttribute('aria-pressed', String(active));
        c.classList.toggle('is-active', active);
      }
      renderAllBassVisuals();
    });
  }

  // Next Cue stepper button
  document.getElementById('bass-next-cue-btn')?.addEventListener('click', () => {
    activeCueIdx = (activeCueIdx + 1) % BERKLEE_CUES.length;
    const cue = BERKLEE_CUES[activeCueIdx]!;
    const tuning = BASS_TUNINGS[stringCount];
    const row = Math.max(0, stringCount - 1 - cue.stringIdxFromBottom);
    playPluck((tuning.openMidis[row] ?? 28) + cue.fret, true);
    renderAllBassVisuals();
  });
}

initThemeAndLocale();
if (document.body.dataset.exercisePage === 'guitar') {
  initGuitarPage();
} else if (document.body.dataset.exercisePage === 'bass') {
  initBassPage();
}

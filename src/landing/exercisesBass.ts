import type { LandingTranslationKey } from '../i18n/landing/en';
import { playPluck } from './exercisesAudio';
import {
  BASS_TUNINGS,
  buildDiagramSvg,
  renderPlayableNeck,
  type BassStringCount,
  type FretDot,
} from './exercisesFretboard';
import { formatLandingTemplate, type LandingTextResolver } from './landingChrome';

interface BerkleeCue {
  readonly interval: string;
  readonly finger: string;
  readonly note: string;
  readonly stringIdxFromBottom: number;
  readonly fret: number;
}

const BERKLEE_CUES: readonly BerkleeCue[] = [
  { interval: 'b7', finger: 'F1', note: 'D', stringIdxFromBottom: 0, fret: 3 },
  { interval: '1', finger: 'F3', note: 'E', stringIdxFromBottom: 0, fret: 5 },
  { interval: 'b3', finger: 'F1', note: 'G', stringIdxFromBottom: 1, fret: 3 },
  { interval: '4', finger: 'F3', note: 'A', stringIdxFromBottom: 1, fret: 5 },
  { interval: '5', finger: 'F3', note: 'B', stringIdxFromBottom: 2, fret: 5 },
];

const BASS_TUNING_KEYS: Readonly<Record<BassStringCount, LandingTranslationKey>> = {
  4: 'bass.tuningBadge4',
  5: 'bass.tuningBadge5',
  6: 'bass.tuningBadge6',
};

function getBerkleeDots(count: BassStringCount, showFingering: boolean): FretDot[] {
  const bottomIdx = count - 1;
  return BERKLEE_CUES.map((cue, idx) => ({
    s: Math.max(0, bottomIdx - cue.stringIdxFromBottom),
    f: cue.fret,
    label: showFingering ? cue.finger : cue.interval,
    kind: idx === 0 ? 'root' : 'guide',
  }));
}

function buildActiveBerkleeDots(
  count: BassStringCount,
  showFingering: boolean,
  activeCueIdx: number,
): FretDot[] {
  const bottomIdx = count - 1;
  return BERKLEE_CUES.map((cue, idx) => ({
    s: Math.max(0, bottomIdx - cue.stringIdxFromBottom),
    f: cue.fret,
    label: showFingering ? cue.finger : cue.interval,
    kind: idx === activeCueIdx ? 'root' : idx < activeCueIdx ? 'done' : 'guide',
  }));
}

function renderStaticBassDiagrams(
  stringCount: BassStringCount,
  berkleeDots: readonly FretDot[],
  resolveText: LandingTextResolver,
): void {
  const tuning = BASS_TUNINGS[stringCount];
  const bottomIdx = stringCount - 1;
  const berkleeDiagram = document.getElementById('bass-berklee-diagram');
  const threeNpsDiagram = document.getElementById('bass-3nps-diagram');
  const horizDiagram = document.getElementById('bass-horiz-diagram');

  if (berkleeDiagram) {
    berkleeDiagram.innerHTML = buildDiagramSvg({
      tuning,
      frets: 9,
      boxFrets: [3, 6],
      dots: berkleeDots,
      accentVar: 'var(--status-success)',
      ariaLabel: formatLandingTemplate(
        resolveText('bass.berklee.diagramAria', '{count}-string bass Berklee 4-fret position box'),
        { count: stringCount },
      ),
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
      ariaLabel: formatLandingTemplate(
        resolveText('bass.3nps.diagramAria', '{count}-string bass 3 notes per string octave pattern'),
        { count: stringCount },
      ),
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
      ariaLabel: formatLandingTemplate(
        resolveText('bass.horiz.diagramAria', '{count}-string bass horizontal single-string neck run'),
        { count: stringCount },
      ),
    });
  }
}

function syncBerkleeTeleprompter(
  teleprompterHost: HTMLElement,
  stringCount: BassStringCount,
  showFingering: boolean,
  activeCueIdx: number,
  onSelectCue: (idx: number) => void,
): void {
  const tuning = BASS_TUNINGS[stringCount];
  const bottomIdx = stringCount - 1;
  const existingButtons = Array.from(
    teleprompterHost.querySelectorAll<HTMLButtonElement>('button.ex-cue-pill'),
  );
  const canUpdateInPlace = existingButtons.length === BERKLEE_CUES.length;
  const hadFocus = !canUpdateInPlace && teleprompterHost.contains(document.activeElement);

  if (!canUpdateInPlace) {
    teleprompterHost.replaceChildren();
  }

  const renderedButtons: HTMLButtonElement[] = [];
  BERKLEE_CUES.forEach((cue, idx) => {
    const strRow = Math.max(0, bottomIdx - cue.stringIdxFromBottom);
    const strName = tuning.labels[strRow] ?? 'E';
    const isActive = idx === activeCueIdx;
    const isDone = idx < activeCueIdx;

    const btn = canUpdateInPlace ? existingButtons[idx]! : document.createElement('button');
    if (!canUpdateInPlace) {
      btn.type = 'button';
      btn.addEventListener('click', () => onSelectCue(idx));
      teleprompterHost.appendChild(btn);
    }

    btn.className = `ex-cue-pill${isActive ? ' is-active' : isDone ? ' is-done' : ''}`;
    btn.setAttribute('aria-pressed', String(isActive));

    let strongEl = btn.querySelector('strong');
    let spanEl = btn.querySelector('span');
    if (!strongEl || !spanEl) {
      strongEl = document.createElement('strong');
      spanEl = document.createElement('span');
      btn.replaceChildren(strongEl, spanEl);
    }
    strongEl.textContent = `${showFingering ? cue.finger : cue.interval} · ${cue.note}`;
    spanEl.textContent = `${strName}-${cue.fret}`;
    renderedButtons.push(btn);
  });

  if (hadFocus) {
    renderedButtons[activeCueIdx]?.focus();
  }
}

/** Wires the interactive /bass/ exercise showcase controls and returns a locale-refresh callback. */
export function initBassPage(resolveText: LandingTextResolver): () => void {
  let stringCount: BassStringCount = 5;
  let showFingering = true;
  let activeCueIdx = 1;
  let lastPlucked: { str: string; fret: number; note: string } | null = null;

  const neckHost = document.getElementById('bass-hero-neck');
  const tuningReadout = document.getElementById('bass-tuning-readout');
  const noteReadout = document.getElementById('bass-neck-readout');
  const teleprompterHost = document.getElementById('bass-teleprompter');

  const updatePluckReadout = (): void => {
    if (!noteReadout || !lastPlucked) return;
    noteReadout.dataset.i18nDynamic = 'true';
    noteReadout.textContent = formatLandingTemplate(
      resolveText('ex.neckPluck', '{str} string · Fret {fret} ({note})'),
      lastPlucked,
    );
  };

  const handleSelectCue = (idx: number): void => {
    activeCueIdx = idx;
    const cue = BERKLEE_CUES[idx];
    if (cue) {
      const currentTuning = BASS_TUNINGS[stringCount];
      const strRow = Math.max(0, stringCount - 1 - cue.stringIdxFromBottom);
      playPluck((currentTuning.openMidis[strRow] ?? 28) + cue.fret, true);
    }
    renderAllBassVisuals();
  };

  const renderAllBassVisuals = (): void => {
    const tuning = BASS_TUNINGS[stringCount];
    const berkleeDots =
      activeCueIdx === 0 && !showFingering
        ? getBerkleeDots(stringCount, false)
        : buildActiveBerkleeDots(stringCount, showFingering, activeCueIdx);
    const tuningBadgeText = resolveText(BASS_TUNING_KEYS[stringCount], tuning.tuningBadge);

    if (tuningReadout) tuningReadout.textContent = tuningBadgeText;

    if (neckHost) {
      renderPlayableNeck(neckHost, {
        tuning,
        frets: 12,
        isBass: true,
        boxFrets: [3, 6],
        highlightDots: berkleeDots,
        regionLabel: formatLandingTemplate(
          resolveText('ex.bassNeckAria', 'Bass interactive playable fretboard ({tuning})'),
          { tuning: tuningBadgeText },
        ),
        formatCellAria: (label, str, fret, note) =>
          formatLandingTemplate(
            resolveText('ex.pluckAria', '{label} — Pluck {str} string fret {fret} ({note})'),
            { label, str, fret, note },
          ),
        onPluck: (midi, note, str, fret) => {
          playPluck(midi, true);
          lastPlucked = { str, fret, note };
          updatePluckReadout();
        },
      });
    }

    renderStaticBassDiagrams(stringCount, berkleeDots, resolveText);

    if (teleprompterHost) {
      syncBerkleeTeleprompter(
        teleprompterHost,
        stringCount,
        showFingering,
        activeCueIdx,
        handleSelectCue,
      );
    }
  };

  renderAllBassVisuals();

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
      playPluck(BASS_TUNINGS[next].openMidis[next - 1] ?? 28, true);
    });
  }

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

  document.getElementById('bass-next-cue-btn')?.addEventListener('click', () => {
    activeCueIdx = (activeCueIdx + 1) % BERKLEE_CUES.length;
    const cue = BERKLEE_CUES[activeCueIdx]!;
    const tuning = BASS_TUNINGS[stringCount];
    const row = Math.max(0, stringCount - 1 - cue.stringIdxFromBottom);
    playPluck((tuning.openMidis[row] ?? 28) + cue.fret, true);
    renderAllBassVisuals();
  });

  return () => {
    renderAllBassVisuals();
    updatePluckReadout();
  };
}

import {
  attachProportionalStage,
  renderAppSidebarHtml,
  type LandingInstrument,
} from './landingMockShell';

interface ScalePreset {
  readonly id: 'ionian' | 'dorian' | 'harmMin' | 'pentMin';
  readonly name: string;
  readonly shortName: string;
  readonly root: number;
  readonly intervals: readonly number[];
  readonly formula: string;
  readonly noteNames: readonly string[];
}

const SHARP_NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;
const FLAT_NOTES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

const SCALE_PRESETS: readonly ScalePreset[] = [
  {
    id: 'ionian',
    name: 'C Ionian (Major)',
    shortName: 'Ionian',
    root: 0,
    intervals: [0, 2, 4, 5, 7, 9, 11],
    formula: '1 2 3 4 5 6 7',
    noteNames: SHARP_NOTES,
  },
  {
    id: 'dorian',
    name: 'D Dorian',
    shortName: 'Dorian',
    root: 2,
    intervals: [0, 2, 3, 5, 7, 9, 10],
    formula: '1 2 ♭3 4 5 6 ♭7',
    noteNames: FLAT_NOTES,
  },
  {
    id: 'harmMin',
    name: 'E Harmonic Minor',
    shortName: 'Harm. Minor',
    root: 4,
    intervals: [0, 2, 3, 5, 7, 8, 11],
    formula: '1 2 ♭3 4 5 ♭6 7',
    noteNames: SHARP_NOTES,
  },
  {
    id: 'pentMin',
    name: 'E Minor Pentatonic',
    shortName: 'Pentatonic',
    root: 4,
    intervals: [0, 3, 5, 7, 10],
    formula: '1 ♭3 4 5 ♭7',
    noteNames: SHARP_NOTES,
  },
];

const TUNINGS: Record<
  LandingInstrument,
  { readonly label: string; readonly strings: readonly number[] }
> = {
  guitar: {
    label: 'Standard E (E A D G B E)',
    strings: [4, 11, 7, 2, 9, 4], // high e -> low E
  },
  bass: {
    label: '4-String Bass Standard E (E A D G)',
    strings: [7, 2, 9, 4], // G -> E
  },
};

const CHORD_TONE_PILLS = [
  { label: '1', semi: 0 },
  { label: '♭3', semi: 3 },
  { label: '3', semi: 4 },
  { label: '5', semi: 7 },
  { label: '♭7', semi: 10 },
  { label: '7', semi: 11 },
] as const;

type PositionMode = 'full' | 'basscell' | '3nps' | 'berklee';

export interface ScaleExplorerMockController {
  readonly setInstrument: (inst: LandingInstrument) => void;
}

interface ScaleExplorerOptions {
  readonly compact?: boolean;
  readonly initialInstrument?: LandingInstrument;
}

/**
 * Interactive 24-fret (full) or 12-fret (compact spotlight) Scale Explorer mock.
 * Mounts its static chrome, buttons, and `[data-i18n]` nodes ONCE so interactive updates
 * preserve keyboard focus and never revert translated labels in non-English locales.
 */
export function mountScaleExplorerMock(
  host: HTMLElement,
  options: ScaleExplorerOptions = {},
): ScaleExplorerMockController {
  const compact = Boolean(options.compact);
  let instrument: LandingInstrument = options.initialInstrument ?? (compact ? 'bass' : 'guitar');
  let scaleId: ScalePreset['id'] = 'ionian';
  let position: PositionMode = 'full';
  let leftHanded = false;
  const chordTones = new Set<number>([0, 4, 7, 11]);
  const maxFretCount = compact ? 12 : 24;

  const scaleBtnsHtml = SCALE_PRESETS.map(
    (s) =>
      `<button type="button" class="gmsc-pill" data-sc-scale="${s.id}" aria-pressed="false">${s.shortName}</button>`,
  ).join('');

  const posBtnsHtml = (
    [
      { id: 'full', label: 'Full Neck' },
      { id: 'basscell', label: 'Bass Cell' },
      { id: '3nps', label: '3NPS' },
      { id: 'berklee', label: 'Berklee' },
    ] as const
  )
    .map(
      (p) =>
        `<button type="button" class="gmsc-pos-btn" data-sc-pos="${p.id}" aria-pressed="false">${p.label}</button>`,
    )
    .join('');

  const ctBtnsHtml = CHORD_TONE_PILLS.map(
    (ct) =>
      `<button type="button" class="gmsc-ct-btn" data-sc-ct="${ct.semi}" aria-pressed="false">${ct.label}</button>`,
  ).join('');

  const cardHtml = `
    <div class="gmsc-card${compact ? ' gmsc-card-compact' : ''}">
      <div class="gmsc-head">
        <div>
          <div class="gmsc-title" data-sc-title></div>
          <div class="gmsc-meta" data-sc-meta></div>
        </div>
        <div class="gmsc-head-right">
          ${
            compact
              ? `
            <div class="gmsc-seg" role="group" aria-label="Scale Explorer instrument">
              <button type="button" class="gmsc-seg-btn" data-sc-inst="guitar" aria-pressed="false" data-i18n="showcase.instGuitar">Guitar</button>
              <button type="button" class="gmsc-seg-btn" data-sc-inst="bass" aria-pressed="false" data-i18n="showcase.instBass">Bass</button>
            </div>
          `
              : ''
          }
          <div class="gmsc-seg" role="group" aria-label="Scale preset">${scaleBtnsHtml}</div>
        </div>
      </div>

      <div class="gmsc-toolbar">
        <div class="gmsc-pos-group" role="group" aria-label="Fretboard position">
          ${posBtnsHtml}
          <button type="button" class="gmsc-lefty-btn" data-sc-lefty aria-pressed="false">
            <span class="material-symbols-outlined" aria-hidden="true">flip</span>
            <span data-i18n="mock.scales.leftHanded">Left-Handed</span>
          </button>
        </div>

        <div class="gmsc-ct-group" role="group" aria-label="Chord tones and extensions">
          <span class="gmsc-ct-lbl" data-i18n="mock.scales.chordTones">Chord Tones</span>
          ${ctBtnsHtml}
        </div>
      </div>

      <div
        class="gmsc-board${compact ? ' gmsc-board-compact' : ''}"
        tabindex="0"
        role="region"
        aria-label="Interactive scale fretboard"
        data-sc-board
      ></div>

      <div class="gmsc-legend" aria-hidden="true">
        <span class="gmsc-legend-item"><span class="gmsc-dot gmsc-dot-root"></span><span data-i18n="mock.scales.root">Root (1)</span></span>
        <span class="gmsc-legend-item"><span class="gmsc-dot gmsc-dot-chord"></span><span data-i18n="mock.scales.chordTones">Chord Tones</span></span>
        <span class="gmsc-legend-item"><span class="gmsc-dot gmsc-dot-scale"></span><span data-i18n="mock.scales.scaleNote">Scale Tone</span></span>
      </div>
    </div>
  `;

  if (compact) {
    host.innerHTML = cardHtml;
  } else {
    host.innerHTML = `
      <div class="gm-stage" data-scales-stage>
        <div class="gm-shell">
          ${renderAppSidebarHtml('tools')}
          <div class="gm-workspace gmsc-workspace">
            <header class="gmsc-page-head">
              <div>
                <span class="gmr-kicker gm-desktop-only" data-i18n="mock.scales.kicker">Studio Tools · Classic CAGED &amp; Advanced Modal Theory</span>
                <div class="gmr-title" data-i18n="mock.scales.title">Scale Explorer</div>
              </div>
              <div class="gms-seg-group gm-desktop-only" aria-hidden="true">
                <span class="gms-seg-btn gms-seg-static is-active" data-i18n="mock.scales.title">Scale Explorer</span>
                <span class="gms-seg-btn gms-seg-static" data-i18n="mock.tabs.metronome">Metronome</span>
                <span class="gms-seg-btn gms-seg-static" data-i18n="mock.scales.tuner">Tuner</span>
              </div>
            </header>
            ${cardHtml}
          </div>
        </div>
      </div>
    `;
    const stage = host.querySelector<HTMLElement>('[data-scales-stage]');
    if (stage) {
      attachProportionalStage(host, stage, 1140);
    }
  }

  const titleEl = host.querySelector<HTMLElement>('[data-sc-title]')!;
  const metaEl = host.querySelector<HTMLElement>('[data-sc-meta]')!;
  const boardEl = host.querySelector<HTMLElement>('[data-sc-board]')!;
  const scaleBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-sc-scale]'));
  const posBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-sc-pos]'));
  const instBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-sc-inst]'));
  const ctBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-sc-ct]'));
  const leftyBtn = host.querySelector<HTMLButtonElement>('[data-sc-lefty]');
  const bassCellBtn = host.querySelector<HTMLButtonElement>('[data-sc-pos="basscell"]');

  const syncInPlace = (): void => {
    const scale = SCALE_PRESETS.find((s) => s.id === scaleId) ?? SCALE_PRESETS[0]!;
    const tuning = TUNINGS[instrument];
    const scaleSet = new Set(scale.intervals.map((iv) => (scale.root + iv) % 12));
    const fretOrder = Array.from({ length: maxFretCount + 1 }, (_, i) =>
      leftHanded ? maxFretCount - i : i,
    );

    let minFret = 0;
    let maxFret = maxFretCount;
    if (position === '3nps') {
      minFret = 5;
      maxFret = Math.min(maxFretCount, 12);
    } else if (position === 'berklee') {
      minFret = 2;
      maxFret = Math.min(maxFretCount, 7);
    } else if (position === 'basscell') {
      minFret = 3;
      maxFret = Math.min(maxFretCount, 8);
    }

    titleEl.textContent = scale.name;
    metaEl.textContent = `${scale.formula} · ${tuning.label} · ${maxFretCount} Frets${leftHanded ? ' · Left-Handed' : ''}`;

    if (bassCellBtn) {
      bassCellBtn.hidden = instrument !== 'bass';
    }

    scaleBtns.forEach((btn) => {
      const active = btn.dataset.scScale === scaleId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    posBtns.forEach((btn) => {
      const active = btn.dataset.scPos === position;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    instBtns.forEach((btn) => {
      const active = btn.dataset.scInst === instrument;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    ctBtns.forEach((btn) => {
      const active = chordTones.has(Number(btn.dataset.scCt));
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    if (leftyBtn) {
      leftyBtn.classList.toggle('is-active', leftHanded);
      leftyBtn.setAttribute('aria-pressed', String(leftHanded));
    }

    const inlayFrets = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
    const rowsHtml = tuning.strings
      .map((openPitch, sIdx) => {
        const midRow = sIdx === Math.floor((tuning.strings.length - 1) / 2);
        const cells = fretOrder
          .map((fret) => {
            const pitch = (openPitch + fret) % 12;
            const rel = (pitch - scale.root + 12) % 12;
            const inScale = scaleSet.has(pitch) && fret >= minFret && fret <= maxFret;
            const isRoot = inScale && rel === 0;
            const isCt = inScale && chordTones.has(rel);
            const isNut = fret === 0;
            const showDot = midRow && inlayFrets.has(fret) && !inScale;

            let noteHtml = '';
            if (inScale) {
              const cls = isRoot
                ? 'gmsc-note gmsc-note-root'
                : isCt
                  ? 'gmsc-note gmsc-note-chord'
                  : 'gmsc-note gmsc-note-scale';
              noteHtml = `<span class="${cls}">${scale.noteNames[pitch]}</span>`;
            }

            return `
              <div class="gmsc-cell${isNut ? ' is-nut' : ''}">
                <span class="gmsc-string" aria-hidden="true"></span>
                ${showDot ? '<span class="gmsc-inlay" aria-hidden="true"></span>' : ''}
                ${noteHtml}
              </div>
            `;
          })
          .join('');
        return `<div class="gmsc-row" style="grid-template-columns:repeat(${maxFretCount + 1},minmax(0,1fr))">${cells}</div>`;
      })
      .join('');

    const numsHtml = fretOrder.map((f) => `<span>${f}</span>`).join('');
    boardEl.classList.toggle('is-left-handed', leftHanded);
    boardEl.innerHTML = `
      <div class="gmsc-neck${compact ? ' gmsc-neck-compact' : ''}">
        ${rowsHtml}
        <div class="gmsc-fret-nums" style="grid-template-columns:repeat(${maxFretCount + 1},minmax(0,1fr))">${numsHtml}</div>
      </div>
    `;
  };

  host.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!target) return;

    if (target.dataset.scScale) {
      scaleId = target.dataset.scScale as ScalePreset['id'];
      syncInPlace();
      return;
    }
    if (target.dataset.scPos) {
      position = target.dataset.scPos as PositionMode;
      syncInPlace();
      return;
    }
    if (target.dataset.scInst) {
      instrument = target.dataset.scInst as LandingInstrument;
      if (instrument === 'guitar' && position === 'basscell') position = 'full';
      syncInPlace();
      return;
    }
    if (target.dataset.scCt !== undefined) {
      const semi = Number(target.dataset.scCt);
      if (chordTones.has(semi)) chordTones.delete(semi);
      else chordTones.add(semi);
      syncInPlace();
      return;
    }
    if ('scLefty' in target.dataset) {
      leftHanded = !leftHanded;
      syncInPlace();
    }
  });

  syncInPlace();

  return {
    setInstrument(next: LandingInstrument) {
      if (instrument === next) return;
      instrument = next;
      if (instrument === 'guitar' && position === 'basscell') position = 'full';
      syncInPlace();
    },
  };
}

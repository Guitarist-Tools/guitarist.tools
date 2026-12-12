import { computeBarArticulationGeometry } from '../domain/tabArticulationGeometry';
import { computeBarRhythmGeometry } from '../domain/tabRhythmGeometry';
import { computeBarColumnGeometry } from '../domain/tabSheetLayout';
import type { TabBar } from '../domain/tabModel';
import {
  attachProportionalStage,
  renderAppSidebarHtml,
  resolveMockText,
  subscribeMockLocale,
  type LandingInstrument,
} from './landingMockShell';

const GUITAR_OPEN_MIDI = [64, 59, 55, 50, 45, 40] as const;
const BASS_OPEN_MIDI = [43, 38, 33, 28] as const;

function makeNote(
  stringIndex: number,
  fret: number,
  extra?: Partial<TabBar['columns'][number]['notes'][number]>,
  openMidi: readonly number[] = GUITAR_OPEN_MIDI,
): TabBar['columns'][number]['notes'][number] {
  return {
    stringIndex,
    fret,
    midiNote: (openMidi[stringIndex] ?? 55) + fret,
    durationSteps: 1,
    ...extra,
  };
}

export const DEMO_TAB_BPM = 96;

/**
 * 2-bar "E Minor Pentatonic Bend & Legato Phrase" rendered using the app's own
 * `computeBarColumnGeometry`, `computeBarArticulationGeometry`, and `computeBarRhythmGeometry`
 * engines, and playable directly through `TabPlaybackEngine` + the Modern Metal NAM rig.
 */
export const DEMO_TAB_BARS: readonly TabBar[] = [
  {
    index: 0,
    stepsPerBar: 8,
    beats: 4,
    beatType: 4,
    section: 'E Minor Blues',
    columns: [
      { id: 'b0-0', barIndex: 0, stepInBar: 0, notes: [makeNote(2, 12)] },
      { id: 'b0-1', barIndex: 0, stepInBar: 1, notes: [makeNote(2, 14)] },
      {
        id: 'b0-2',
        barIndex: 0,
        stepInBar: 2,
        notes: [makeNote(2, 14, { technique: 'b', bendSemitones: 2 })],
      },
      { id: 'b0-3', barIndex: 0, stepInBar: 3, notes: [makeNote(1, 12)] },
      { id: 'b0-4', barIndex: 0, stepInBar: 4, notes: [makeNote(0, 12)] },
      { id: 'b0-5', barIndex: 0, stepInBar: 5, notes: [makeNote(1, 15)] },
      { id: 'b0-6', barIndex: 0, stepInBar: 6, notes: [makeNote(1, 12, { technique: 'p' })] },
      { id: 'b0-7', barIndex: 0, stepInBar: 7, notes: [makeNote(1, 12, { technique: 'v' })] },
    ],
  },
  {
    index: 1,
    stepsPerBar: 8,
    beats: 4,
    beatType: 4,
    columns: [
      { id: 'b1-0', barIndex: 1, stepInBar: 0, notes: [makeNote(2, 14)] },
      { id: 'b1-1', barIndex: 1, stepInBar: 1, notes: [makeNote(2, 12, { technique: 'p' })] },
      { id: 'b1-2', barIndex: 1, stepInBar: 2, notes: [makeNote(3, 14, { durationSteps: 2 })] },
      { id: 'b1-3', barIndex: 1, stepInBar: 3, notes: [] },
      { id: 'b1-4', barIndex: 1, stepInBar: 4, notes: [makeNote(2, 12)] },
      { id: 'b1-5', barIndex: 1, stepInBar: 5, notes: [makeNote(2, 14, { technique: 'h' })] },
      {
        id: 'b1-6',
        barIndex: 1,
        stepInBar: 6,
        notes: [makeNote(3, 14, { durationSteps: 2, technique: 'v' })],
      },
      { id: 'b1-7', barIndex: 1, stepInBar: 7, notes: [] },
    ],
  },
];

/**
 * 2-bar 4-string "E Minor Pocket Bass Groove" rendered through the exact same
 * domain geometry engines (`stringCount = 4`) when Hero Instrument is set to Bass.
 */
export const DEMO_BASS_TAB_BARS: readonly TabBar[] = [
  {
    index: 0,
    stepsPerBar: 8,
    beats: 4,
    beatType: 4,
    section: 'E Minor Groove',
    columns: [
      { id: 'bb0-0', barIndex: 0, stepInBar: 0, notes: [makeNote(3, 0, undefined, BASS_OPEN_MIDI)] },
      { id: 'bb0-1', barIndex: 0, stepInBar: 1, notes: [makeNote(3, 0, undefined, BASS_OPEN_MIDI)] },
      { id: 'bb0-2', barIndex: 0, stepInBar: 2, notes: [makeNote(2, 5, undefined, BASS_OPEN_MIDI)] },
      {
        id: 'bb0-3',
        barIndex: 0,
        stepInBar: 3,
        notes: [makeNote(2, 7, { technique: 'h' }, BASS_OPEN_MIDI)],
      },
      { id: 'bb0-4', barIndex: 0, stepInBar: 4, notes: [makeNote(1, 5, undefined, BASS_OPEN_MIDI)] },
      { id: 'bb0-5', barIndex: 0, stepInBar: 5, notes: [makeNote(1, 7, undefined, BASS_OPEN_MIDI)] },
      {
        id: 'bb0-6',
        barIndex: 0,
        stepInBar: 6,
        notes: [makeNote(0, 7, { technique: 's' }, BASS_OPEN_MIDI)],
      },
      { id: 'bb0-7', barIndex: 0, stepInBar: 7, notes: [makeNote(0, 9, undefined, BASS_OPEN_MIDI)] },
    ],
  },
  {
    index: 1,
    stepsPerBar: 8,
    beats: 4,
    beatType: 4,
    columns: [
      {
        id: 'bb1-0',
        barIndex: 1,
        stepInBar: 0,
        notes: [makeNote(1, 9, { durationSteps: 2 }, BASS_OPEN_MIDI)],
      },
      { id: 'bb1-1', barIndex: 1, stepInBar: 1, notes: [] },
      { id: 'bb1-2', barIndex: 1, stepInBar: 2, notes: [makeNote(1, 7, undefined, BASS_OPEN_MIDI)] },
      {
        id: 'bb1-3',
        barIndex: 1,
        stepInBar: 3,
        notes: [makeNote(1, 5, { technique: 'p' }, BASS_OPEN_MIDI)],
      },
      { id: 'bb1-4', barIndex: 1, stepInBar: 4, notes: [makeNote(2, 7, undefined, BASS_OPEN_MIDI)] },
      { id: 'bb1-5', barIndex: 1, stepInBar: 5, notes: [makeNote(2, 5, undefined, BASS_OPEN_MIDI)] },
      {
        id: 'bb1-6',
        barIndex: 1,
        stepInBar: 6,
        notes: [makeNote(3, 0, { durationSteps: 2, technique: 'v' }, BASS_OPEN_MIDI)],
      },
      { id: 'bb1-7', barIndex: 1, stepInBar: 7, notes: [] },
    ],
  },
];

const BAR_WIDTH_PX = 250;
const BAR_PAD_X = 10;
const ROW_H = 14;
const ZOOM = 1.1;

function buildArticulationSvg(
  bar: TabBar,
  stringCount: number,
  nextBarFirstCol?: TabBar['columns'][number],
): string {
  const staffInnerW = BAR_WIDTH_PX - BAR_PAD_X * 2;
  const staffH = stringCount * ROW_H;
  const geom = computeBarArticulationGeometry(bar, staffInnerW, ROW_H, ZOOM, nextBarFirstCol);
  const strokeW = 1.45 * ZOOM;
  const vibStrokeW = 1.75 * ZOOM;
  const labelFontSize = 9.5 * ZOOM;

  const parts: string[] = [];

  for (const bend of geom.bends) {
    for (const d of bend.curves) {
      parts.push(
        `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${strokeW}" stroke-linecap="round"/>`,
      );
    }
    parts.push(`<path d="${bend.arrowPath}" fill="currentColor"/>`);
    parts.push(
      `<text x="${bend.tipX}" y="${bend.labelY}" text-anchor="middle" font-size="${labelFontSize}" font-weight="700" fill="currentColor">${bend.label}</text>`,
    );
  }

  for (const leg of geom.legatos) {
    parts.push(
      `<path d="${leg.slurPath}" fill="none" stroke="currentColor" stroke-width="${1.35 * ZOOM}" stroke-linecap="round"/>`,
    );
    parts.push(
      `<text x="${leg.labelX}" y="${leg.labelY}" text-anchor="middle" font-size="${9 * ZOOM}" font-weight="700" fill="currentColor">${leg.label}</text>`,
    );
  }

  for (const vib of geom.vibratos) {
    parts.push(
      `<path d="${vib.wavePath}" fill="none" stroke="currentColor" stroke-width="${vibStrokeW}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  for (const slide of geom.slides) {
    parts.push(
      `<line x1="${slide.x1}" y1="${slide.y1}" x2="${slide.x2}" y2="${slide.y2}" stroke="currentColor" stroke-width="${strokeW}" stroke-linecap="round"/>`,
    );
  }

  return `<svg class="gmt-art-svg" viewBox="0 0 ${staffInnerW} ${staffH}" overflow="visible" aria-hidden="true">${parts.join('')}</svg>`;
}

function buildRhythmSvg(bar: TabBar): string {
  const staffInnerW = BAR_WIDTH_PX - BAR_PAD_X * 2;
  const viewH = 22 * ZOOM;
  const geom = computeBarRhythmGeometry(bar.columns, bar.stepsPerBar, bar.beats ?? 4, staffInnerW, ZOOM);
  const stemW = 1.3 * ZOOM;

  const parts: string[] = [];
  for (const stem of geom.stems) {
    parts.push(
      `<line x1="${stem.x}" y1="${stem.yTop}" x2="${stem.x}" y2="${stem.yBottom}" stroke="currentColor" stroke-width="${stemW}" stroke-linecap="round"/>`,
    );
    if (stem.isDotted) {
      parts.push(`<circle cx="${stem.x + 4 * ZOOM}" cy="${14.5 * ZOOM}" r="${1.35 * ZOOM}" fill="currentColor"/>`);
    }
  }
  for (const beam of geom.beams) {
    parts.push(
      `<line x1="${beam.x1}" y1="${beam.y}" x2="${beam.x2}" y2="${beam.y}" stroke="currentColor" stroke-width="${beam.thickness}" stroke-linecap="butt"/>`,
    );
  }
  for (const flag of geom.flags) {
    parts.push(`<path d="${flag.path}" fill="none" stroke="currentColor" stroke-width="${1.4 * ZOOM}" stroke-linecap="round"/>`);
  }

  return `<svg class="gmt-rhythm-svg" viewBox="0 0 ${staffInnerW} ${viewH}" aria-hidden="true">${parts.join('')}</svg>`;
}

function renderMeasureHtml(
  bar: TabBar,
  barIdx: number,
  stringCount: number,
  nextBar?: TabBar,
): string {
  const staffInnerW = BAR_WIDTH_PX - BAR_PAD_X * 2;
  const colGeom = computeBarColumnGeometry(bar.columns, staffInnerW);

  const linesHtml = Array.from({ length: stringCount }, (_, s) => {
    const topPx = s * ROW_H + ROW_H / 2;
    return `<span class="gmt-string-line" style="top:${topPx}px" aria-hidden="true"></span>`;
  }).join('');

  const notesHtml = bar.columns
    .map((col, colIdx) => {
      if (col.notes.length === 0) return '';
      const leftPx =
        colGeom.centers[colIdx] ?? ((colIdx + 0.5) / Math.max(1, bar.columns.length)) * staffInnerW;
      const fretNodes = col.notes
        .map((n) => {
          const topPx = n.stringIndex * ROW_H + ROW_H / 2;
          return `<span class="gmt-fret" style="top:${topPx}px">${n.fret}</span>`;
        })
        .join('');

      const fretText = col.notes.map((n) => n.fret).join(' ');
      const isFirstCell = barIdx === 0 && col.stepInBar === 0;
      return `
        <button
          type="button"
          class="gmt-col-static gmt-col-interactive${isFirstCell ? ' is-selected-cell' : ''}"
          style="left:${leftPx.toFixed(1)}px"
          data-tab-cell="${barIdx}:${col.stepInBar}"
          aria-label="${fretText} — bar ${barIdx + 1}, step ${col.stepInBar + 1}"
        >
          ${fretNodes}
        </button>
      `;
    })
    .join('');

  const artSvg = buildArticulationSvg(bar, stringCount, nextBar?.columns[0]);
  const rhythmSvg = buildRhythmSvg(bar);

  return `
    <div class="gmt-measure" style="width:${BAR_WIDTH_PX}px">
      <div class="gmt-measure-head">
        <span class="gmt-bar-num">${barIdx + 1}</span>
        ${bar.section ? `<span class="gmt-section-tag">${bar.section}</span>` : ''}
      </div>
      <div class="gmt-staff-box" style="height:${stringCount * ROW_H}px;padding-inline:${BAR_PAD_X}px">
        ${linesHtml}
        ${artSvg}
        <div class="gmt-notes-layer">${notesHtml}</div>
      </div>
      <div class="gmt-rhythm-box" style="padding-inline:${BAR_PAD_X}px">
        ${rhythmSvg}
      </div>
    </div>
  `;
}

export interface TabsMockController {
  readonly setCursor: (barIndex: number, stepInBar: number) => void;
  readonly resetCursor: () => void;
  readonly setInstrument: (inst: LandingInstrument) => void;
}

/**
 * Renders the Tabs Library & Editor UI with ONLY Play and Stop active (playing all visible notes
 * through the lazily-loaded Modern Metal NAM rig) and Loop + all editing controls disabled/static.
 */
export function mountTabsEditorMock(
  host: HTMLElement,
  handlers: {
    readonly onPlay: () => void;
    readonly onStop: () => void;
  },
): TabsMockController {
  let instrument: LandingInstrument = 'guitar';
  let cells: HTMLElement[] = [];

  const syncDynamicLabels = () => {
    const isBass = instrument === 'bass';
    const titleEl = host.querySelector<HTMLElement>('[data-tabs-doc-title]');
    const rigEl = host.querySelector<HTMLElement>('[data-tabs-rig-name]');
    if (titleEl) {
      titleEl.textContent = isBass
        ? 'E Minor Pocket Bass Groove'
        : resolveMockText('mock.tabs.docTitle', 'E Minor Pentatonic Bend & Legato Phrase');
    }
    if (rigEl) {
      rigEl.textContent = isBass
        ? 'Classic P-Bass Clean (JC-120 NAM)'
        : resolveMockText('mock.rig.preset', 'Modern Metal (5150 III + Mesa)');
    }
  };

  const renderStaffAndMeta = () => {
    const isBass = instrument === 'bass';
    const bars = isBass ? DEMO_BASS_TAB_BARS : DEMO_TAB_BARS;
    const stringCount = isBass ? 4 : 6;
    const measuresHtml = bars
      .map((bar, idx) => renderMeasureHtml(bar, idx, stringCount, bars[idx + 1]))
      .join('');

    const strEl = host.querySelector<HTMLElement>('[data-tabs-strings]');
    const tuningEl = host.querySelector<HTMLElement>('[data-tabs-tuning]');
    const trackEl = host.querySelector<HTMLElement>('[data-tabs-track-name]');
    const sectionEl = host.querySelector<HTMLElement>('[data-tabs-section-name]');
    const clefStaff = host.querySelector<HTMLElement>('[data-tabs-clef-staff]');
    const measuresRow = host.querySelector<HTMLElement>('[data-tabs-measures-row]');

    if (strEl) strEl.innerHTML = `${isBass ? '4-Str' : '6-Str'} <span class="gmt-caret">▾</span>`;
    if (tuningEl) {
      tuningEl.innerHTML = `${isBass ? '4-String Bass Standard E (E A D G)' : 'Standard E (E A D G B E)'} <span class="gmt-caret">▾</span>`;
    }
    if (trackEl) trackEl.textContent = isBass ? 'Bass 1' : 'Guitar 1';
    if (sectionEl) {
      sectionEl.textContent = isBass ? 'E Minor Groove (Bar 1) ▾' : 'E Minor Blues (Bar 1) ▾';
    }
    if (clefStaff) clefStaff.style.height = `${stringCount * ROW_H}px`;
    if (measuresRow) measuresRow.innerHTML = measuresHtml;

    syncDynamicLabels();

    cells = Array.from(host.querySelectorAll<HTMLElement>('[data-tab-cell]'));
    cells.forEach((cell) => {
      cell.addEventListener('click', () => {
        const key = cell.dataset.tabCell;
        if (!key) return;
        cells.forEach((c) => c.classList.toggle('is-selected-cell', c.dataset.tabCell === key));
      });
    });
  };

  const initialMeasuresHtml = DEMO_TAB_BARS.map((bar, idx) =>
    renderMeasureHtml(bar, idx, 6, DEMO_TAB_BARS[idx + 1]),
  ).join('');

  host.innerHTML = `
    <div class="gm-stage" data-tabs-stage>
      <div class="gm-shell">
        ${renderAppSidebarHtml('tabs')}
        <div class="gm-workspace gmt-workspace">
          <!-- Top Document Header Card -->
          <div class="gm-panel gmt-header-card">
            <div class="gmt-header-row">
              <div class="gmt-header-left">
                <span class="gm-ui-btn gm-ui-btn-static gm-desktop-only">
                  <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
                  <span data-i18n="mock.tabs.myTabs">My Tabs</span>
                </span>
                <span class="gmt-title-input" data-tabs-doc-title data-i18n="mock.tabs.docTitle" data-i18n-dynamic="true">E Minor Pentatonic Bend &amp; Legato Phrase</span>
                <span class="gmt-artist-input gm-desktop-only">Practice Studio</span>
                <span class="gmt-star material-symbols-outlined gm-desktop-only" aria-hidden="true">star_border</span>
              </div>
              <div class="gmt-header-right gm-desktop-only">
                <span class="gm-ui-btn gm-ui-btn-static">
                  <span class="material-symbols-outlined" aria-hidden="true">ios_share</span>
                  <span data-i18n="mock.tabs.export">Export</span>
                </span>
                <span class="gm-badge gm-badge-success" data-i18n="mock.tabs.saved">Saved</span>
              </div>
            </div>

            <div class="gmt-header-row gm-desktop-only">
              <div class="gmt-header-left">
                <span class="gmt-select-box gmt-select-static" data-tabs-strings>6-Str <span class="gmt-caret">▾</span></span>
                <span class="gmt-select-box gmt-select-static" data-tabs-tuning>Standard E (E A D G B E) <span class="gmt-caret">▾</span></span>
                <span class="gm-ui-btn gm-ui-btn-icon gm-ui-btn-static">
                  <span class="material-symbols-outlined" aria-hidden="true">tune</span>
                </span>
              </div>
              <div class="gmt-header-right">
                <span class="gmt-folder-lbl" data-i18n="mock.tabs.folder">Folder</span>
                <span class="gmt-select-box gmt-select-static gmt-select-wide">My Tabs / Blues &amp; Leads <span class="gmt-caret">▾</span></span>
              </div>
            </div>
          </div>

          <!-- Tracks Bar -->
          <div class="gm-panel gmt-tracks-bar gm-desktop-only">
            <span class="gmt-band-kicker" data-i18n="mock.tabs.tracks">TRACKS</span>
            <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-accent gm-ui-btn-static" data-tabs-track-name>Guitar 1</span>
            <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-dashed gm-ui-btn-static">
              + <span data-i18n="mock.tabs.addTrack">Add Track</span>
            </span>
          </div>

          <!-- 4-Band Studio Toolbar Card (Only Play and Stop are active; Loop is disabled) -->
          <div class="gm-panel gmt-toolbar-card">
            <div class="gmt-tool-row">
              <button type="button" class="gm-ui-btn gm-ui-btn-primary" data-tabs-play>
                <span class="material-symbols-outlined" aria-hidden="true">play_arrow</span>
                <span data-i18n="mock.common.play">Play</span>
              </button>
              <button type="button" class="gm-ui-btn" data-tabs-stop>
                <span class="material-symbols-outlined" aria-hidden="true">stop</span>
                <span data-i18n="mock.common.stop">Stop</span>
              </button>
              <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">repeat</span>
                <span data-i18n="mock.common.loop">Loop</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">timer</span>
                <span data-i18n="mock.tabs.metronome">Metronome</span>
              </span>
              <span class="gmt-select-box gmt-select-static gm-mono gm-desktop-only">4 beats <span class="gm-badge gm-badge-indigo">+4</span> ▾</span>
              <span class="gmt-meta-pair">
                <span class="gmt-band-kicker">BPM</span>
                <span class="gmt-num-pill gm-mono">${DEMO_TAB_BPM}</span>
              </span>
              <span class="gmt-select-box gmt-select-static gm-mono gm-desktop-only">100% ▾</span>
              <span class="gmt-meta-pair gm-desktop-only">
                <span class="gmt-band-kicker">Time</span>
                <span class="gmt-select-box gmt-select-static gm-mono">4/4 ▾</span>
              </span>
              <span class="gmt-select-box gmt-select-static gm-desktop-only" data-tabs-section-name>E Minor Blues (Bar 1) ▾</span>
            </div>

            <div class="gmt-tool-row gmt-tool-row-sep gmt-rig-row">
              <div class="gmt-vol-box gm-desktop-only" aria-hidden="true">
                <span class="material-symbols-outlined" aria-hidden="true">volume_up</span>
                <span class="gmt-static-slider"><span class="gmt-static-slider-fill"></span><span class="gmt-static-slider-thumb"></span></span>
              </div>
              <span class="gmt-select-box gmt-select-static gmt-select-rig" data-tabs-rig-name data-i18n="mock.rig.preset" data-i18n-dynamic="true">Modern Metal (5150 III + Mesa)</span>
              <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">equalizer</span>
                <span data-i18n="mock.tabs.rig">Rig</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">mic</span>
                <span data-i18n="mock.tabs.matchGuitar">Match Guitar</span>
              </span>
            </div>

            <div class="gmt-tool-row gmt-tool-row-sep gm-desktop-only">
              <div class="gmt-band-group">
                <span class="gmt-band-kicker" data-i18n="mock.tabs.rhythm">RHYTHM</span>
                <span class="gmt-key-pill">1/16</span>
                <span class="gmt-key-pill is-active">1/8</span>
                <span class="gmt-key-pill">1/4</span>
                <span class="gmt-key-pill">1/2</span>
                <span class="gmt-key-pill">1/1</span>
                <span class="gmt-key-pill">·</span>
                <span class="gmt-key-pill">3</span>
                <span class="gmt-key-pill">⌒ Tie</span>
              </div>

              <div class="gmt-band-group">
                <span class="gmt-band-kicker" data-i18n="mock.tabs.technique">TECHNIQUE</span>
                <span class="gmt-key-pill">H</span>
                <span class="gmt-key-pill">P</span>
                <span class="gmt-key-pill" data-i18n="mock.tabs.bend">Bend</span>
                <span class="gmt-key-pill" data-i18n="mock.tabs.slide">Slide</span>
                <span class="gmt-key-pill" data-i18n="mock.tabs.vib">Vib</span>
                <span class="gmt-key-pill">P.M.</span>
              </div>

              <div class="gmt-band-group">
                <span class="gmt-band-kicker" data-i18n="mock.tabs.dynamics">DYNAMICS</span>
                <span class="gmt-key-pill">X</span>
                <span class="gmt-key-pill">(n)</span>
                <span class="gmt-key-pill">L.R.</span>
                <span class="gmt-key-pill">&gt;</span>
                <span class="gmt-key-pill">N.H.</span>
                <span class="gmt-key-pill">P.H.</span>
              </div>
            </div>

            <div class="gmt-tool-row gm-desktop-only">
              <div class="gmt-band-group">
                <span class="gmt-band-kicker" data-i18n="mock.tabs.edit">EDIT</span>
                <span class="gmt-key-pill">Auto →</span>
                <span class="gmt-key-pill">
                  <span class="material-symbols-outlined" aria-hidden="true">mic</span>
                  <span data-i18n="mock.tabs.guitarIn">Guitar In</span>
                </span>
                <span class="gmt-key-pill"><span class="material-symbols-outlined" aria-hidden="true">backspace</span></span>
                <span class="gmt-key-pill"><span class="material-symbols-outlined" aria-hidden="true">undo</span></span>
                <span class="gmt-key-pill"><span class="material-symbols-outlined" aria-hidden="true">redo</span></span>
                <span class="gmt-key-pill"><span class="material-symbols-outlined" aria-hidden="true">keyboard</span></span>
              </div>
            </div>
          </div>

          <!-- Tablature Canvas -->
          <div class="gm-panel gmt-sheet-card" tabindex="0" role="region" aria-label="Guitar and bass tablature">
            <div class="gmt-system">
              <div class="gmt-clef-col" aria-hidden="true">
                <div class="gmt-clef-spacer"></div>
                <div class="gmt-clef-staff" data-tabs-clef-staff style="height:${6 * ROW_H}px">
                  <div class="gmt-tab-letters"><span>T</span><span>A</span><span>B</span></div>
                  <div class="gmt-time-sig"><span>4</span><span>4</span></div>
                </div>
              </div>
              <div class="gmt-measures-row" data-tabs-measures-row>
                ${initialMeasuresHtml}
              </div>
            </div>
          </div>

          <!-- Bottom Shortcuts Legend -->
          <div class="gmt-shortcuts-bar gm-desktop-only" aria-hidden="true">
            <span class="gmt-kbd">Right-Click Bar</span><span>Insert / Repeats / Voltas / Tempo</span>
            <span class="gmt-kbd">⌘C</span><span class="gmt-kbd">⌘X</span><span class="gmt-kbd">⌘V</span><span>Copy/Cut/Paste</span>
            <span class="gmt-kbd">⌥↑↓</span><span>Transpose</span>
            <span class="gmt-kbd">L</span><span>Tie</span>
            <span class="gmt-kbd">G</span><span>Ghost</span>
            <span class="gmt-kbd">A</span><span>Accent</span>
            <span class="gmt-kbd">X</span><span>Dead</span>
          </div>
        </div>
      </div>
    </div>
  `;

  const stage = host.querySelector<HTMLElement>('[data-tabs-stage]')!;
  attachProportionalStage(host, stage, 1140);

  const playBtn = host.querySelector<HTMLButtonElement>('[data-tabs-play]');
  const stopBtn = host.querySelector<HTMLButtonElement>('[data-tabs-stop]');

  playBtn?.addEventListener('click', () => handlers.onPlay());
  stopBtn?.addEventListener('click', () => handlers.onStop());

  renderStaffAndMeta();
  subscribeMockLocale(() => syncDynamicLabels());

  const setCursor = (barIndex: number, stepInBar: number) => {
    const key = `${barIndex}:${stepInBar}`;
    // Only move highlight if this step has a rendered note cell (keep previous note lit across sustain rests)
    const hasMatch = cells.some((c) => c.dataset.tabCell === key);
    if (!hasMatch) return;
    cells.forEach((cell) => {
      cell.classList.toggle('is-selected-cell', cell.dataset.tabCell === key);
    });
  };

  return {
    setCursor,
    resetCursor: () => setCursor(0, 0),
    setInstrument(next: LandingInstrument) {
      if (instrument === next) return;
      instrument = next;
      renderStaffAndMeta();
    },
  };
}

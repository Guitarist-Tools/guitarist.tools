import { computeBarArticulationGeometry } from '../domain/tabArticulationGeometry';
import { computeBarRhythmGeometry } from '../domain/tabRhythmGeometry';
import { computeBarColumnGeometry } from '../domain/tabSheetLayout';
import type { TabBar } from '../domain/tabModel';
import type { LandingTranslationKey } from '../i18n/landing/en';
import {
  attachProportionalStage,
  renderAppSidebarHtml,
  resolveMockText,
  subscribeMockLocale,
} from './landingMockShell';

const OPEN_STRING_MIDI = [64, 59, 55, 50, 45, 40] as const;

function makeNote(
  stringIndex: number,
  fret: number,
  extra?: Partial<TabBar['columns'][number]['notes'][number]>,
): TabBar['columns'][number]['notes'][number] {
  return {
    stringIndex,
    fret,
    midiNote: (OPEN_STRING_MIDI[stringIndex] ?? 55) + fret,
    durationSteps: 1,
    ...extra,
  };
}

/**
 * Exact 2-bar "E Minor Pentatonic Bend & Legato Phrase" rendered in the real app (`tabs-dark.webp`).
 * Passed directly through the app's own `computeBarArticulationGeometry` and `computeBarRhythmGeometry`
 * engines so bends, legato slurs (`H`/`P`), sawtooth vibrato waves, and rhythm beams match 100%.
 */
const DEMO_TAB_BARS: readonly TabBar[] = [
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
      { id: 'b1-4', barIndex: 1, stepInBar: 4, notes: [makeNote(2, 12)] },
      { id: 'b1-5', barIndex: 1, stepInBar: 5, notes: [makeNote(2, 14, { technique: 'h' })] },
      {
        id: 'b1-6',
        barIndex: 1,
        stepInBar: 6,
        notes: [makeNote(3, 14, { durationSteps: 2, technique: 'v' })],
      },
    ],
  },
];

const BAR_WIDTH_PX = 240;
const BAR_PAD_X = 8;
const ROW_H = 14;
const STRING_COUNT = 6;
const ZOOM = 1.15;

interface StepCursorInfo {
  readonly barIdx: number;
  readonly step: number;
  readonly tech: string | null;
}

function buildArticulationSvg(bar: TabBar, nextBarFirstCol?: TabBar['columns'][number]): string {
  const staffInnerW = BAR_WIDTH_PX - BAR_PAD_X * 2;
  const staffH = STRING_COUNT * ROW_H;
  const geom = computeBarArticulationGeometry(bar, staffInnerW, ROW_H, ZOOM, nextBarFirstCol);
  const strokeW = 1.5 * ZOOM;
  const vibStrokeW = 1.8 * ZOOM;
  const labelFontSize = 10 * ZOOM;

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
      `<text x="${leg.labelX}" y="${leg.labelY}" text-anchor="middle" font-size="${9.5 * ZOOM}" font-weight="700" fill="currentColor">${leg.label}</text>`,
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

function renderMeasureHtml(bar: TabBar, barIdx: number, nextBar?: TabBar): string {
  const staffInnerW = BAR_WIDTH_PX - BAR_PAD_X * 2;
  const colGeom = computeBarColumnGeometry(bar.columns, staffInnerW);

  const linesHtml = Array.from({ length: STRING_COUNT }, (_, s) => {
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

      return `
        <button
          type="button"
          class="gmt-col-btn"
          style="left:${leftPx.toFixed(1)}px"
          data-tab-pos="${barIdx}:${col.stepInBar}"
          aria-label="Bar ${barIdx + 1} step ${col.stepInBar + 1}"
        >
          ${fretNodes}
        </button>
      `;
    })
    .join('');

  const artSvg = buildArticulationSvg(bar, nextBar?.columns[0]);
  const rhythmSvg = buildRhythmSvg(bar);

  return `
    <div class="gmt-measure" style="width:${BAR_WIDTH_PX}px">
      <div class="gmt-measure-head">
        <span class="gmt-bar-num">${barIdx + 1}</span>
        ${bar.section ? `<span class="gmt-section-tag">${bar.section}</span>` : ''}
      </div>
      <div class="gmt-staff-box" style="height:${STRING_COUNT * ROW_H}px;padding-inline:${BAR_PAD_X}px">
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

const PLAYABLE_STEPS: readonly StepCursorInfo[] = DEMO_TAB_BARS.flatMap((bar, barIdx) =>
  bar.columns
    .filter((c) => c.notes.length > 0)
    .map((c) => {
      const n = c.notes[0]!;
      const tech =
        n.technique === 'b'
          ? 'bend'
          : n.technique === 'h'
            ? 'h'
            : n.technique === 'p'
              ? 'p'
              : n.technique === 'v'
                ? 'vib'
                : n.technique === 's'
                  ? 'slide'
                  : n.technique === 'pm'
                    ? 'pm'
                    : null;
      return { barIdx, step: c.stepInBar, tech };
    }),
);

export function mountTabsEditorMock(host: HTMLElement): (dtMs?: number) => void {
  const measuresHtml = DEMO_TAB_BARS.map((bar, idx) =>
    renderMeasureHtml(bar, idx, DEMO_TAB_BARS[idx + 1]),
  ).join('');

  host.innerHTML = `
    <div class="gm-stage" data-tabs-stage>
      <div class="gm-shell">
        ${renderAppSidebarHtml('tabs')}
        <div class="gm-workspace gmt-workspace">
          <!-- Top Document Header Card (matches tabs-dark.webp) -->
          <div class="gm-panel gmt-header-card">
            <div class="gmt-header-row">
              <div class="gmt-header-left">
                <span class="gm-ui-btn gm-ui-btn-static">
                  <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
                  <span data-i18n="mock.tabs.myTabs">My Tabs</span>
                </span>
                <span class="gmt-title-input" data-i18n="mock.tabs.docTitle">E Minor Pentatonic Bend &amp; Legato Phrase</span>
                <span class="gmt-artist-input">Practice Studio</span>
                <span class="gmt-star material-symbols-outlined" aria-hidden="true">star_border</span>
              </div>
              <div class="gmt-header-right">
                <span class="gm-ui-btn gm-ui-btn-static">
                  <span class="material-symbols-outlined" aria-hidden="true">ios_share</span>
                  <span data-i18n="mock.tabs.export">Export</span>
                </span>
                <span class="gm-badge gm-badge-success" data-i18n="mock.tabs.saved">Saved</span>
              </div>
            </div>

            <div class="gmt-header-row">
              <div class="gmt-header-left">
                <span class="gmt-select-box">6-Str <span class="gmt-caret">▾</span></span>
                <span class="gmt-select-box">Standard E (E A D G B E) <span class="gmt-caret">▾</span></span>
                <span class="gm-ui-btn gm-ui-btn-icon gm-ui-btn-static">
                  <span class="material-symbols-outlined" aria-hidden="true">tune</span>
                </span>
              </div>
              <div class="gmt-header-right">
                <span class="gmt-folder-lbl" data-i18n="mock.tabs.folder">Folder</span>
                <span class="gmt-select-box gmt-select-wide">My Tabs / Blues &amp; Leads <span class="gmt-caret">▾</span></span>
              </div>
            </div>
          </div>

          <!-- Tracks Bar -->
          <div class="gm-panel gmt-tracks-bar">
            <span class="gmt-band-kicker" data-i18n="mock.tabs.tracks">TRACKS</span>
            <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-accent gm-ui-btn-static">Guitar 1</span>
            <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-dashed gm-ui-btn-static">
              + <span data-i18n="mock.tabs.addTrack">Add Track</span>
            </span>
          </div>

          <!-- 4-Band Studio Toolbar Card -->
          <div class="gm-panel gmt-toolbar-card">
            <!-- Row 1: Transport & Tempo -->
            <div class="gmt-tool-row">
              <button type="button" class="gm-ui-btn gm-ui-btn-primary" data-tabs-play aria-pressed="true">
                <span class="material-symbols-outlined" data-tabs-play-icon aria-hidden="true">pause</span>
                <span data-i18n="mock.common.pause" data-i18n-dynamic="true" data-tabs-play-label>Pause</span>
              </button>
              <button type="button" class="gm-ui-btn" data-tabs-stop>
                <span class="material-symbols-outlined" aria-hidden="true">stop</span>
                <span data-i18n="mock.common.stop">Stop</span>
              </button>
              <button type="button" class="gm-ui-btn gm-ui-btn-accent" data-tabs-loop aria-pressed="true">
                <span class="material-symbols-outlined" aria-hidden="true">repeat</span>
                <span data-i18n="mock.common.loop">Loop</span>
              </button>
              <span class="gm-ui-btn gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">timer</span>
                <span data-i18n="mock.tabs.metronome">Metronome</span>
              </span>
              <span class="gmt-select-box gm-mono">4 beats <span class="gm-badge gm-badge-indigo">+4</span> ▾</span>
              <span class="gmt-meta-pair">
                <span class="gmt-band-kicker">BPM</span>
                <span class="gmt-num-pill gm-mono" data-tabs-bpm>96</span>
              </span>
              <button type="button" class="gmt-select-box gm-mono" data-tabs-speed>100% ▾</button>
              <span class="gmt-meta-pair">
                <span class="gmt-band-kicker">Time</span>
                <span class="gmt-select-box gm-mono">4/4 ▾</span>
              </span>
              <span class="gmt-select-box">E Minor Blues (Bar 1) ▾</span>
            </div>

            <!-- Row 2: Rig & Audio -->
            <div class="gmt-tool-row gmt-tool-row-sep">
              <div class="gmt-vol-box">
                <span class="material-symbols-outlined" aria-hidden="true">volume_up</span>
                <input type="range" min="0" max="100" value="85" class="gms-slider" style="--slider-color:#e4e4e7;--slider-pct:85%" aria-label="Playback volume" />
              </div>
              <span class="gmt-select-box gmt-select-rig">Modern Metal (5150 III + M… ▾</span>
              <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">equalizer</span>
                <span data-i18n="mock.tabs.rig">Rig</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">mic</span>
                <span data-i18n="mock.tabs.matchGuitar">Match Guitar</span>
              </span>
            </div>

            <!-- Row 3: Rhythm, Technique, Dynamics -->
            <div class="gmt-tool-row gmt-tool-row-sep">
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
                <span class="gmt-key-pill" data-tech-pill="h">H</span>
                <span class="gmt-key-pill" data-tech-pill="p">P</span>
                <span class="gmt-key-pill" data-tech-pill="bend" data-i18n="mock.tabs.bend">Bend</span>
                <span class="gmt-key-pill" data-tech-pill="slide" data-i18n="mock.tabs.slide">Slide</span>
                <span class="gmt-key-pill" data-tech-pill="vib" data-i18n="mock.tabs.vib">Vib</span>
                <span class="gmt-key-pill" data-tech-pill="pm">P.M.</span>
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

            <!-- Row 4: Edit Tools -->
            <div class="gmt-tool-row">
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

          <!-- Real Tablature Canvas (matches tabs-dark.webp) -->
          <div class="gm-panel gmt-sheet-card">
            <div class="gmt-system">
              <div class="gmt-clef-col" aria-hidden="true">
                <div class="gmt-clef-spacer"></div>
                <div class="gmt-clef-staff" style="height:${STRING_COUNT * ROW_H}px">
                  <div class="gmt-tab-letters"><span>T</span><span>A</span><span>B</span></div>
                  <div class="gmt-time-sig"><span>4</span><span>4</span></div>
                </div>
              </div>
              <div class="gmt-measures-row">
                ${measuresHtml}
              </div>
            </div>
          </div>

          <!-- Bottom Shortcuts Legend (matches tabs-dark.webp) -->
          <div class="gmt-shortcuts-bar" aria-hidden="true">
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

  const playBtn = host.querySelector<HTMLButtonElement>('[data-tabs-play]')!;
  const playIcon = host.querySelector<HTMLElement>('[data-tabs-play-icon]')!;
  const playLabel = host.querySelector<HTMLElement>('[data-tabs-play-label]')!;
  const stopBtn = host.querySelector<HTMLButtonElement>('[data-tabs-stop]')!;
  const loopBtn = host.querySelector<HTMLButtonElement>('[data-tabs-loop]')!;
  const speedBtn = host.querySelector<HTMLButtonElement>('[data-tabs-speed]')!;
  const bpmEl = host.querySelector<HTMLElement>('[data-tabs-bpm]')!;
  const colBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-tab-pos]'));
  const techPills = Array.from(host.querySelectorAll<HTMLElement>('[data-tech-pill]'));

  const SPEEDS = [100, 75, 85] as const;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let isPlaying = !reducedMotion;
  let loopEnabled = true;
  let speedIdx = 0;
  let cursorIdx = 0;
  let stepAcc = 0;

  const syncPlayButton = () => {
    const key: LandingTranslationKey = isPlaying ? 'mock.common.pause' : 'mock.common.play';
    const fallback = isPlaying ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(isPlaying));
    playIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    playLabel.dataset.i18n = key;
    playLabel.textContent = resolveMockText(key, fallback);
  };

  subscribeMockLocale(() => syncPlayButton());

  const selectCursor = (idx: number) => {
    cursorIdx = ((idx % PLAYABLE_STEPS.length) + PLAYABLE_STEPS.length) % PLAYABLE_STEPS.length;
    const active = PLAYABLE_STEPS[cursorIdx]!;
    const activeKey = `${active.barIdx}:${active.step}`;

    colBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.tabPos === activeKey);
    });
    techPills.forEach((pill) => {
      const lit = pill.dataset.techPill === active.tech;
      pill.classList.toggle('is-active', lit);
      pill.dataset.active = String(lit);
    });
  };

  playBtn.addEventListener('click', () => {
    isPlaying = !isPlaying;
    syncPlayButton();
  });

  stopBtn.addEventListener('click', () => {
    isPlaying = false;
    stepAcc = 0;
    selectCursor(0);
    syncPlayButton();
  });

  loopBtn.addEventListener('click', () => {
    loopEnabled = !loopEnabled;
    loopBtn.classList.toggle('gm-ui-btn-accent', loopEnabled);
    loopBtn.setAttribute('aria-pressed', String(loopEnabled));
  });

  speedBtn.addEventListener('click', () => {
    speedIdx = (speedIdx + 1) % SPEEDS.length;
    const pct = SPEEDS[speedIdx]!;
    speedBtn.textContent = `${pct}% ▾`;
    bpmEl.textContent = String(Math.round((96 * pct) / 100));
  });

  colBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPos = btn.dataset.tabPos;
      const found = PLAYABLE_STEPS.findIndex((s) => `${s.barIdx}:${s.step}` === targetPos);
      if (found >= 0) {
        stepAcc = 0;
        selectCursor(found);
      }
    });
  });

  syncPlayButton();
  selectCursor(0);

  return (dtMs?: number) => {
    if (!isPlaying || !dtMs) return;
    const speedFactor = SPEEDS[speedIdx]! / 100;
    const stepMs = (60_000 / 96 / 2) / speedFactor;
    stepAcc += dtMs;
    if (stepAcc >= stepMs) {
      stepAcc %= stepMs;
      const next = cursorIdx + 1;
      if (next >= PLAYABLE_STEPS.length) {
        if (loopEnabled) {
          selectCursor(0);
        } else {
          isPlaying = false;
          syncPlayButton();
        }
      } else {
        selectCursor(next);
      }
    }
  };
}

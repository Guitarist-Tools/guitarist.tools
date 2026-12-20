import {
  buildMasterWaveformLayers,
  buildMinimapStaticLayer,
  compositeMasterWaveformFrame,
  compositeMinimapFrame,
  readTimelinePalette,
  stemWaveformColor,
  type MasterWaveformCache,
  type MinimapCache,
} from '../components/tracks/timelineCanvasRenderer';
import type { TimelineViewportWindow } from '../tracks/timelineViewportMath';
import type { LandingTranslationKey } from '../i18n/landing/en';
import {
  attachProportionalStage,
  metronomeIconHtml,
  renderAppSidebarHtml,
  resolveMockText,
  subscribeMockLocale,
  type LandingInstrument,
} from './landingMockShell';
import {
  DEMO_SONG_BEATS,
  DEMO_SONG_DOWNBEAT_RATIOS,
  DEMO_SONG_MASTER_PEAKS,
  DEMO_SONG_META,
  DEMO_SONG_STEM_PEAKS,
  type DemoStemId,
} from './landingSongData';

const FULL_VIEW_WINDOW: TimelineViewportWindow = { startRatio: 0, endRatio: 1, spanRatio: 1 };

interface StemDef {
  readonly id: DemoStemId;
  readonly key: LandingTranslationKey;
  readonly fallback: string;
  readonly color: string;
  readonly stage2?: boolean;
  readonly defaultVol: number;
}

const STEM_DEFS: readonly StemDef[] = [
  { id: 'vocals', key: 'mock.songs.stemVocals', fallback: 'Vocals', color: '#f472b6', defaultVol: 100 },
  { id: 'drums', key: 'mock.songs.stemDrums', fallback: 'Drums', color: '#fbbf24', defaultVol: 100 },
  { id: 'bass', key: 'mock.songs.stemBass', fallback: 'Bass', color: '#a78bfa', defaultVol: 100 },
  {
    id: 'lead_guitar',
    key: 'mock.songs.stemLead',
    fallback: 'Lead Guitar',
    color: '#2dd4bf',
    stage2: true,
    defaultVol: 100,
  },
  {
    id: 'rhythm_guitar',
    key: 'mock.songs.stemRhythm',
    fallback: 'Rhythm Guitar',
    color: '#38bdf8',
    stage2: true,
    defaultVol: 100,
  },
];

export interface SongsMockViewState {
  readonly isPlaying: boolean;
  readonly isLoading: boolean;
  readonly currentSec: number;
  readonly durationSec: number;
  readonly speedPct: number;
  readonly masterVolPct: number;
  readonly stemVols: Readonly<Record<DemoStemId, number>>;
}

export interface SongsMockHandlers {
  readonly onTogglePlay: () => void;
  readonly onStop: () => void;
  readonly onSpeedChange: (speedPct: number) => void;
  readonly onMasterVolChange: (volPct: number) => void;
  readonly onStemVolChange: (stemId: DemoStemId, volPct: number) => void;
}

export interface SongsMockController {
  readonly syncState: (state: SongsMockViewState) => void;
  readonly renderPlayhead: (currentSec: number, durationSec: number) => void;
  readonly setInstrument: (inst: LandingInstrument) => void;
}

function paintStemCanvas(
  canvas: HTMLCanvasElement,
  peaks: Float32Array,
  downbeatRatios: readonly number[],
  color: string,
): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pxW = Math.max(1, Math.round(width * dpr));
  const pxH = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = '#9ca3af';
  ctx.globalAlpha = 0.16;
  for (const ratio of downbeatRatios) {
    ctx.fillRect(ratio * width, 0, 1, height);
  }

  const totalLen = peaks.length;
  const barPitchPx = 3;
  const drawBars = Math.max(36, Math.floor(width / barPitchPx));
  const barSlot = width / drawBars;
  const barWidth = Math.max(1.25, barSlot - 1.2);
  const midY = height / 2;

  ctx.fillStyle = color;
  ctx.globalAlpha = 1;

  for (let i = 0; i < drawBars; i++) {
    const idx0 = Math.max(0, Math.min(totalLen - 1, Math.floor((i / drawBars) * totalLen)));
    const idx1 = Math.max(idx0 + 1, Math.min(totalLen, Math.ceil(((i + 1) / drawBars) * totalLen)));

    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const v = peaks[k] ?? 0;
      if (v > peak) peak = v;
    }

    const x = i * barSlot;
    const barHeight = Math.max(2, peak * (height - 4));
    ctx.fillRect(x, midY - barHeight / 2, barWidth, barHeight);
  }
  ctx.globalAlpha = 1;
}

function formatClock(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function mountSongsStudioMock(
  host: HTMLElement,
  handlers: SongsMockHandlers,
  initialState: SongsMockViewState,
): SongsMockController {
  const stemsHtml = STEM_DEFS.map(
    (stem) => `
      <li class="gms-stem-row" data-stem-row="${stem.id}">
        <div class="gms-stem-id">
          <span class="gms-stem-bar" style="background:${stem.color}" aria-hidden="true"></span>
          <div class="gms-stem-titles">
            <div class="gms-stem-name-line">
              <span class="gms-stem-name" data-i18n="${stem.key}">${stem.fallback}</span>
              ${stem.stage2 ? '<span class="gms-stage-badge gm-desktop-only">Stage 2</span>' : ''}
            </div>
            <span class="gms-stem-meta gm-mono gm-desktop-only">${DEMO_SONG_META.stemSizeLabel}</span>
          </div>
        </div>

        <div class="gms-stem-controls">
          <span class="gms-mix-btn gms-mix-btn-static gm-desktop-only" aria-hidden="true">M</span>
          <span class="gms-mix-btn gms-mix-btn-static gm-desktop-only" aria-hidden="true">S</span>
          <div class="gms-vol-wrap">
            <input
              type="range"
              min="0"
              max="150"
              value="${stem.defaultVol}"
              class="gms-slider"
              style="--slider-color:${stem.color};--slider-pct:${(stem.defaultVol / 150) * 100}%"
              data-stem-vol="${stem.id}"
              aria-label="${stem.fallback} volume"
            />
            <span class="gms-vol-pct gm-mono" data-stem-pct="${stem.id}">${stem.defaultVol}%</span>
          </div>
        </div>

        <div class="gms-stem-wave-wrap gms-wave-static gm-desktop-only">
          <canvas class="gms-stem-canvas" data-stem-canvas="${stem.id}"></canvas>
          <span class="gms-stem-playhead" data-stem-playhead="${stem.id}" aria-hidden="true"></span>
        </div>

        <span class="gms-dl-icon material-symbols-outlined gm-desktop-only" aria-hidden="true">download</span>
      </li>
    `,
  ).join('');

  host.innerHTML = `
    <div class="gm-stage" data-songs-stage>
      <div class="gm-shell" data-songs-root>
        ${renderAppSidebarHtml('songs')}
        <div class="gm-workspace gms-workspace">
          <!-- Top Track Header -->
          <div class="gms-top-bar">
            <div class="gms-top-left">
              <span class="gm-ui-btn gm-ui-btn-static gm-desktop-only">
                <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
                <span data-i18n="mock.songs.backToSongs">Back to Songs</span>
              </span>
              <div class="gms-artwork gms-artwork-cover" aria-hidden="true">
                <svg viewBox="0 0 48 48" width="100%" height="100%" focusable="false">
                  <circle cx="24" cy="24" r="14" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
                  <circle cx="24" cy="24" r="8" fill="none" stroke="rgba(255,255,255,0.48)" stroke-width="1.2" />
                  <circle cx="24" cy="24" r="2.4" fill="#f4f4f5" />
                </svg>
              </div>
              <div class="gms-song-info">
                <div class="gms-song-title">${DEMO_SONG_META.title}</div>
                <div class="gms-song-artist">${DEMO_SONG_META.artist}</div>
                <div class="gms-meta-badges">
                  <span class="gm-badge gm-badge-indigo gm-desktop-only">BS-RoFormer + HT-Demucs 6s</span>
                  <span class="gm-badge gm-mono">5 stems</span>
                  <span class="gm-badge gm-mono gm-desktop-only">MP3</span>
                  <span class="gm-badge gm-mono gm-desktop-only">${formatClock(DEMO_SONG_META.durationSec)}</span>
                  <span class="gm-badge gm-mono">${DEMO_SONG_META.baseBpm} BPM</span>
                </div>
              </div>
            </div>

            <div class="gms-top-actions gm-desktop-only">
              <span class="gm-ui-btn gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">edit</span>
                <span data-i18n="mock.songs.editMetadata">Edit Metadata</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">folder_open</span>
                <span data-i18n="mock.songs.openFolder">Open Stems Folder</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-primary gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">download</span>
                <span data-i18n="mock.songs.exportZip">Export .zip</span>
              </span>
            </div>
          </div>

          <!-- Transport Strip Card (Only Play/Pause and Stop are active) -->
          <div class="gm-panel gms-transport-card">
            <button type="button" class="gm-ui-btn gm-ui-btn-primary" data-songs-play aria-pressed="false">
              <span class="material-symbols-outlined" data-songs-play-icon aria-hidden="true">play_arrow</span>
              <span data-i18n="mock.common.play" data-i18n-dynamic="true" data-songs-play-label>Play</span>
            </button>
            <button type="button" class="gm-ui-btn" data-songs-stop>
              <span class="material-symbols-outlined" aria-hidden="true">stop</span>
              <span data-i18n="mock.common.stop">Stop</span>
            </button>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">repeat</span>
              <span data-i18n="mock.common.loop">Loop</span>
            </span>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">timer</span>
              <span data-i18n="mock.songs.countIn">Count-In</span>
            </span>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">library_music</span>
              <span data-i18n="mock.songs.syncedTabs">Synced Tabs</span>
            </span>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">videocam</span>
              <span data-i18n="mock.songs.recordVideo">Record Video</span>
            </span>
          </div>

          <!-- Master Controls & Beat-Grid Waveform Card -->
          <div class="gm-panel gms-master-card">
            <div class="gms-sliders-row">
              <div class="gms-slider-pill">
                <span class="material-symbols-outlined" aria-hidden="true">speed</span>
                <span class="gms-slider-lbl" data-i18n="mock.common.speed">Speed</span>
                <input type="range" min="50" max="125" step="5" value="100" class="gms-slider" style="--slider-pct:66.7%" data-songs-speed aria-label="Playback speed" />
                <span class="gms-slider-val gm-mono" data-songs-speed-val>100%</span>
              </div>

              <div class="gms-slider-pill">
                <span class="material-symbols-outlined" aria-hidden="true">volume_up</span>
                <span class="gms-slider-lbl" data-i18n="mock.songs.songVol">Song Vol</span>
                <input type="range" min="0" max="100" step="5" value="100" class="gms-slider" style="--slider-pct:100%" data-songs-vol aria-label="Song volume" />
                <span class="gms-slider-val gm-mono" data-songs-vol-val>100%</span>
              </div>

              <div class="gms-seg-group gm-desktop-only" aria-hidden="true">
                <span class="gms-seg-btn gms-seg-static is-active" data-i18n="mock.songs.leadRhythm">Lead &amp; Rhythm</span>
                <span class="gms-seg-btn gms-seg-static" data-i18n="mock.songs.fullGuitar">Full Guitar</span>
              </div>
            </div>

            <div class="gms-timeline-meta">
              <div class="gms-time-group">
                <span class="gms-timecode gm-mono" data-songs-time>0:00 <span class="gms-time-div">/</span> ${formatClock(DEMO_SONG_META.durationSec)}</span>
                <span class="gm-badge gm-mono gm-desktop-only">
                  <span data-i18n="mock.songs.fullSong">Full song</span> (1×)
                </span>
              </div>

              <div class="gms-zoom-group gm-desktop-only" aria-hidden="true">
                <div class="gms-zoom-capsule">
                  <span class="gms-zoom-btn gms-zoom-static is-active">Fit</span>
                  <span class="gms-zoom-btn gms-zoom-static">2×</span>
                  <span class="gms-zoom-btn gms-zoom-static">4×</span>
                  <span class="gms-zoom-btn gms-zoom-static">8×</span>
                  <span class="gms-zoom-btn gms-zoom-static">16×</span>
                </div>
                <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-static" data-i18n="mock.songs.zoomSection">Zoom Section</span>
                <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-static" data-i18n="mock.songs.follow">Follow</span>
              </div>
            </div>

            <!-- Overview Minimap Canvas -->
            <div class="gms-minimap-wrap gm-desktop-only">
              <canvas class="gms-minimap-canvas" data-songs-minimap></canvas>
            </div>

            <!-- Master Beat-Grid Waveform Canvas -->
            <div class="gms-master-wave-wrap gms-wave-static">
              <canvas class="gms-master-canvas" data-songs-master></canvas>
            </div>

            <!-- Named Song Markers Strip (interactive highlight) -->
            <div class="gms-markers-bar gm-desktop-only" role="group" aria-label="Saved song section markers">
              <span class="gms-markers-label" data-i18n="mock.songs.markers">Markers</span>
              <button type="button" class="gms-marker-chip" data-song-marker="0" aria-pressed="false">0:00 Intro</button>
              <button type="button" class="gms-marker-chip is-active" data-song-marker="1" aria-pressed="true">0:12 Chorus Loop</button>
              <button type="button" class="gms-marker-chip" data-song-marker="2" data-marker-solo aria-pressed="false">0:24 Guitar Solo</button>
            </div>
          </div>

          <!-- Metronome Card -->
          <div class="gm-panel gms-metro-card gm-desktop-only">
            <div class="gms-metro-row">
              <div class="gms-metro-left">
                <span class="gm-ui-btn gm-ui-btn-static">
                  ${metronomeIconHtml}
                  <span data-i18n="mock.tabs.metronome">Metronome</span>
                </span>
                <span class="gms-metro-bpm gm-mono" data-songs-bpm>${DEMO_SONG_META.baseBpm} BPM</span>
                <span class="gms-metro-bar gm-mono">
                  <span data-i18n="mock.songs.bar">Bar</span>
                  <span data-songs-bar-num>1</span> · 4/4
                </span>
                <span class="gm-badge gm-badge-indigo gm-mono">Steady ${DEMO_SONG_META.baseBpm}</span>
                <span class="gms-beat-dots" aria-hidden="true">
                  <span class="gms-beat-dot is-downbeat" data-beat="0"></span>
                  <span class="gms-beat-dot" data-beat="1"></span>
                  <span class="gms-beat-dot" data-beat="2"></span>
                  <span class="gms-beat-dot" data-beat="3"></span>
                </span>
              </div>

              <div class="gms-metro-right">
                <div class="gms-metro-vol">
                  <span class="gms-field-lbl">Vol</span>
                  <input type="range" min="0" max="100" value="100" class="gms-slider" style="--slider-pct:100%" data-metro-vol aria-label="Metronome volume" />
                  <span class="gms-vol-pct gm-mono" data-metro-vol-val>100%</span>
                </div>
                <div class="gms-zoom-capsule">
                  <span class="gms-zoom-btn gms-zoom-static is-active" data-i18n="mock.songs.wood">Wood</span>
                  <span class="gms-zoom-btn gms-zoom-static" data-i18n="mock.songs.click">Click</span>
                  <span class="gms-zoom-btn gms-zoom-static" data-i18n="mock.songs.bell">Bell</span>
                </div>
                <div class="gms-zoom-capsule" aria-hidden="true">
                  <span class="gms-zoom-btn gms-zoom-static is-active">1/4</span>
                  <span class="gms-zoom-btn gms-zoom-static">1/8</span>
                  <span class="gms-zoom-btn gms-zoom-static">Trip</span>
                  <span class="gms-zoom-btn gms-zoom-static">1/16</span>
                </div>
                <span class="gm-ui-btn gm-ui-btn-sm gm-ui-btn-accent gm-ui-btn-static" data-i18n="mock.songs.accent1">Accent 1</span>
              </div>
            </div>
            <div class="gms-adjust-grid">
              <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>
              <span data-i18n="mock.songs.adjustGrid">Adjust Beat Grid</span>
            </div>
          </div>

          <!-- Stem Mixer Tracks List -->
          <ul class="gms-stems-list">
            ${stemsHtml}
          </ul>
        </div>
      </div>
    </div>
  `;

  const stage = host.querySelector<HTMLElement>('[data-songs-stage]')!;
  attachProportionalStage(host, stage, 1140);

  const playBtn = host.querySelector<HTMLButtonElement>('[data-songs-play]')!;
  const playIcon = host.querySelector<HTMLElement>('[data-songs-play-icon]')!;
  const playLabel = host.querySelector<HTMLElement>('[data-songs-play-label]')!;
  const stopBtn = host.querySelector<HTMLButtonElement>('[data-songs-stop]')!;
  const speedSlider = host.querySelector<HTMLInputElement>('[data-songs-speed]')!;
  const speedVal = host.querySelector<HTMLElement>('[data-songs-speed-val]')!;
  const volSlider = host.querySelector<HTMLInputElement>('[data-songs-vol]')!;
  const volVal = host.querySelector<HTMLElement>('[data-songs-vol-val]')!;
  const metroVolSlider = host.querySelector<HTMLInputElement>('[data-metro-vol]')!;
  const metroVolVal = host.querySelector<HTMLElement>('[data-metro-vol-val]')!;
  const timeEl = host.querySelector<HTMLElement>('[data-songs-time]')!;
  const bpmEl = host.querySelector<HTMLElement>('[data-songs-bpm]')!;
  const barNumEl = host.querySelector<HTMLElement>('[data-songs-bar-num]')!;
  const minimapCanvas = host.querySelector<HTMLCanvasElement>('[data-songs-minimap]')!;
  const masterCanvas = host.querySelector<HTMLCanvasElement>('[data-songs-master]')!;
  const beatDots = Array.from(host.querySelectorAll<HTMLElement>('[data-beat]'));

  let latestState: SongsMockViewState = initialState;
  let lastBeatIdx = -1;
  let minimapCache: MinimapCache | null = null;
  let masterCache: MasterWaveformCache | null = null;

  const renderPlayhead = (currentSec: number, durationSec: number) => {
    const safeDur = Math.max(0.1, durationSec);
    const progress = Math.max(0, Math.min(1, currentSec / safeDur));

    if (minimapCache) {
      compositeMinimapFrame(minimapCanvas, minimapCache, progress);
    }
    if (masterCache) {
      compositeMasterWaveformFrame(masterCanvas, masterCache, progress, FULL_VIEW_WINDOW);
    }

    for (const stem of STEM_DEFS) {
      const head = host.querySelector<HTMLElement>(`[data-stem-playhead="${stem.id}"]`);
      if (!head) continue;
      const parentW = head.parentElement?.clientWidth ?? 0;
      if (parentW > 0) {
        head.style.transform = `translate3d(${(progress * parentW).toFixed(1)}px, 0, 0)`;
      }
    }

    timeEl.innerHTML = `${formatClock(currentSec)} <span class="gms-time-div">/</span> ${formatClock(safeDur)}`;

    // Find current beat from real BeatThis grid
    let beatIdx = 0;
    for (let i = 0; i < DEMO_SONG_BEATS.length; i++) {
      if ((DEMO_SONG_BEATS[i]?.time ?? 0) <= currentSec + 0.02) {
        beatIdx = i;
      } else {
        break;
      }
    }
    if (beatIdx !== lastBeatIdx) {
      lastBeatIdx = beatIdx;
      const beat = DEMO_SONG_BEATS[beatIdx];
      const barNum = (beat?.barIndex ?? 0) + 1;
      const beatInBar = beat?.beatInBar ?? 0;
      barNumEl.textContent = String(barNum);
      beatDots.forEach((dot, idx) => {
        dot.classList.toggle('is-downbeat', idx === 0 && beatInBar === 0);
        dot.classList.toggle('is-active', idx === beatInBar && beatInBar !== 0);
      });
    }
  };

  const syncPlayButton = () => {
    if (latestState.isLoading) {
      playBtn.setAttribute('aria-pressed', 'false');
      playBtn.setAttribute('aria-busy', 'true');
      playIcon.textContent = 'hourglass_top';
      playLabel.textContent = 'Loading…';
      return;
    }
    playBtn.removeAttribute('aria-busy');
    const key: LandingTranslationKey = latestState.isPlaying ? 'mock.common.pause' : 'mock.common.play';
    const fallback = latestState.isPlaying ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(latestState.isPlaying));
    playIcon.textContent = latestState.isPlaying ? 'pause' : 'play_arrow';
    playLabel.dataset.i18n = key;
    playLabel.textContent = resolveMockText(key, fallback);
  };

  const syncState = (state: SongsMockViewState) => {
    latestState = state;
    syncPlayButton();

    if (Number(speedSlider.value) !== state.speedPct) {
      speedSlider.value = String(state.speedPct);
    }
    speedSlider.style.setProperty('--slider-pct', `${(((state.speedPct - 50) / 75) * 100).toFixed(1)}%`);
    speedVal.textContent = `${state.speedPct}%`;
    bpmEl.textContent = `${Math.round((DEMO_SONG_META.baseBpm * state.speedPct) / 100)} BPM`;

    if (Number(volSlider.value) !== state.masterVolPct) {
      volSlider.value = String(state.masterVolPct);
    }
    volSlider.style.setProperty('--slider-pct', `${state.masterVolPct}%`);
    volVal.textContent = `${state.masterVolPct}%`;

    for (const stem of STEM_DEFS) {
      const vol = state.stemVols[stem.id];
      const slider = host.querySelector<HTMLInputElement>(`[data-stem-vol="${stem.id}"]`);
      if (slider) {
        if (Number(slider.value) !== vol) slider.value = String(vol);
        slider.style.setProperty('--slider-pct', `${((vol / 150) * 100).toFixed(1)}%`);
      }
      const pctEl = host.querySelector<HTMLElement>(`[data-stem-pct="${stem.id}"]`);
      if (pctEl) pctEl.textContent = `${vol}%`;
    }

    renderPlayhead(state.currentSec, state.durationSec);
  };

  const rebuildCanvases = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const palette = readTimelinePalette(masterCanvas);
    const mmW = minimapCanvas.clientWidth;
    const mmH = minimapCanvas.clientHeight;
    if (mmW > 0 && mmH > 0) {
      minimapCache = buildMinimapStaticLayer(
        mmW,
        mmH,
        dpr,
        DEMO_SONG_MASTER_PEAKS,
        [],
        FULL_VIEW_WINDOW,
        undefined,
        palette,
      );
    }

    const mW = masterCanvas.clientWidth;
    const mH = masterCanvas.clientHeight;
    if (mW > 0 && mH > 0) {
      masterCache = buildMasterWaveformLayers(
        mW,
        mH,
        dpr,
        DEMO_SONG_MASTER_PEAKS,
        DEMO_SONG_META.durationSec,
        FULL_VIEW_WINDOW,
        DEMO_SONG_BEATS,
        DEMO_SONG_DOWNBEAT_RATIOS,
        palette,
      );
    }

    for (const stem of STEM_DEFS) {
      const c = host.querySelector<HTMLCanvasElement>(`[data-stem-canvas="${stem.id}"]`);
      if (!c) continue;
      paintStemCanvas(
        c,
        DEMO_SONG_STEM_PEAKS[stem.id],
        DEMO_SONG_DOWNBEAT_RATIOS,
        stemWaveformColor(stem.color, palette),
      );
    }
    renderPlayhead(latestState.currentSec, latestState.durationSec);
  };

  subscribeMockLocale(() => syncPlayButton());

  playBtn.addEventListener('click', () => handlers.onTogglePlay());
  stopBtn.addEventListener('click', () => handlers.onStop());

  speedSlider.addEventListener('input', () => {
    handlers.onSpeedChange(Number(speedSlider.value));
  });

  volSlider.addEventListener('input', () => {
    handlers.onMasterVolChange(Number(volSlider.value));
  });

  metroVolSlider.addEventListener('input', () => {
    const v = Number(metroVolSlider.value);
    metroVolSlider.style.setProperty('--slider-pct', `${v}%`);
    metroVolVal.textContent = `${v}%`;
  });

  host.querySelectorAll<HTMLInputElement>('[data-stem-vol]').forEach((slider) => {
    slider.addEventListener('input', () => {
      const id = slider.dataset.stemVol as DemoStemId | undefined;
      if (!id) return;
      handlers.onStemVolChange(id, Number(slider.value));
    });
  });

  const markerBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-song-marker]'));
  markerBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      markerBtns.forEach((candidate) => {
        const isActive = candidate === btn;
        candidate.classList.toggle('is-active', isActive);
        candidate.setAttribute('aria-pressed', String(isActive));
      });
    });
  });

  const soloMarkerBtn = host.querySelector<HTMLButtonElement>('[data-marker-solo]');
  const bassRow = host.querySelector<HTMLElement>('[data-stem-row="bass"]');

  const setInstrument = (inst: LandingInstrument) => {
    bassRow?.classList.toggle('is-instrument-focus', inst === 'bass');
    if (soloMarkerBtn) {
      soloMarkerBtn.textContent = inst === 'bass' ? '0:24 Bass Break' : '0:24 Guitar Solo';
    }
  };

  const ro =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => requestAnimationFrame(rebuildCanvases))
      : null;
  ro?.observe(masterCanvas);
  window.addEventListener('gt:theme-changed', rebuildCanvases);
  requestAnimationFrame(rebuildCanvases);
  syncState(initialState);

  return {
    syncState,
    renderPlayhead,
    setInstrument,
  };
}

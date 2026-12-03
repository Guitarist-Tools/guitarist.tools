import {
  buildMasterWaveformLayers,
  buildMinimapStaticLayer,
  compositeMasterWaveformFrame,
  compositeMinimapFrame,
  type MasterWaveformCache,
  type MinimapCache,
} from '../components/tracks/timelineCanvasRenderer';
import type { EffectiveBeat } from '../tracks/beatMapMath';
import type { TimelineViewportWindow } from '../tracks/timelineViewportMath';
import type { LandingTranslationKey } from '../i18n/landing/en';
import {
  attachProportionalStage,
  renderAppSidebarHtml,
  resolveMockText,
  subscribeMockLocale,
} from './landingMockShell';

const SONG_DURATION_SEC = 24;
const BASE_BPM = 102;
const FULL_VIEW_WINDOW: TimelineViewportWindow = { startRatio: 0, endRatio: 1, spanRatio: 1 };

interface StemDef {
  readonly id: 'vocals' | 'drums' | 'bass' | 'lead_guitar' | 'rhythm_guitar';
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

function generateRealisticStemPeaks(kind: StemDef['id'] | 'master', length = 480): Float32Array {
  const peaks = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / length;
    const n1 = Math.abs(Math.sin(i * 0.73 + 0.5));
    const n2 = Math.abs(Math.cos(i * 1.91 + 1.3));
    const n3 = Math.abs(Math.sin(i * 3.47 + 2.1));

    if (kind === 'vocals') {
      const inPhrase =
        (t > 0.01 && t < 0.145) ||
        (t > 0.31 && t < 0.545) ||
        (t > 0.72 && t < 0.94);
      if (!inPhrase) {
        peaks[i] = 0.012;
      } else {
        const syllable = 0.48 + 0.5 * Math.abs(Math.sin(t * Math.PI * 28));
        peaks[i] = Math.min(0.96, 0.25 + syllable * (0.45 + 0.28 * n1));
      }
    } else if (kind === 'drums') {
      const beatPhase = (i % 12) / 12;
      const hit = beatPhase < 0.14 ? 0.94 : beatPhase > 0.48 && beatPhase < 0.62 ? 0.82 : 0.28;
      peaks[i] = Math.min(0.98, hit * (0.72 + 0.28 * n2) + 0.12 * n3);
    } else if (kind === 'bass') {
      const groove = 0.65 + 0.26 * Math.abs(Math.sin(i * 0.32)) + 0.12 * n1;
      peaks[i] = Math.min(0.94, groove);
    } else if (kind === 'lead_guitar') {
      const phrase =
        (t > 0.01 && t < 0.29) ||
        (t > 0.315 && t < 0.605) ||
        (t > 0.64 && t < 0.905) ||
        t > 0.94;
      peaks[i] = phrase
        ? Math.min(0.96, 0.28 + 0.58 * Math.abs(Math.sin(i * 0.45 + 0.8)) * (0.7 + 0.3 * n2))
        : 0.04;
    } else if (kind === 'rhythm_guitar') {
      const strum = 0.54 + 0.34 * Math.abs(Math.sin(i * 0.61 + 1.1)) + 0.12 * n3;
      peaks[i] = Math.min(0.95, strum);
    } else {
      const barPulse = 0.72 + 0.18 * Math.abs(Math.sin(t * Math.PI * 10));
      peaks[i] = Math.min(0.98, barPulse * (0.58 + 0.32 * n1 + 0.14 * n2));
    }
  }
  return peaks;
}

function buildEffectiveBeats(): { beats: EffectiveBeat[]; downbeatRatios: number[] } {
  const beatDur = 60 / BASE_BPM;
  const beats: EffectiveBeat[] = [];
  const downbeatRatios: number[] = [];
  let t = 0;
  let barIndex = 0;
  let beatInBar = 0;

  while (t < SONG_DURATION_SEC) {
    const isDownbeat = beatInBar === 0;
    beats.push({
      time: t,
      barIndex,
      beatInBar,
      beatsPerBar: 4,
      isDownbeat,
      localBpm: BASE_BPM + (barIndex % 3 === 1 ? 1 : barIndex % 3 === 2 ? -1 : 0),
    });
    if (isDownbeat && t > 0.05) {
      downbeatRatios.push(t / SONG_DURATION_SEC);
    }
    t += beatDur;
    beatInBar = (beatInBar + 1) % 4;
    if (beatInBar === 0) barIndex += 1;
  }
  return { beats, downbeatRatios };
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
  ctx.globalAlpha = 0.72;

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

const MASTER_PEAKS = generateRealisticStemPeaks('master', 560);
const STEM_PEAKS: Record<StemDef['id'], Float32Array> = {
  vocals: generateRealisticStemPeaks('vocals', 480),
  drums: generateRealisticStemPeaks('drums', 480),
  bass: generateRealisticStemPeaks('bass', 480),
  lead_guitar: generateRealisticStemPeaks('lead_guitar', 480),
  rhythm_guitar: generateRealisticStemPeaks('rhythm_guitar', 480),
};
const { beats: EFFECTIVE_BEATS, downbeatRatios: DOWNBEAT_RATIOS } = buildEffectiveBeats();

export function mountSongsStudioMock(host: HTMLElement): (dtMs?: number) => void {
  const stemsHtml = STEM_DEFS.map(
    (stem) => `
      <li class="gms-stem-row">
        <div class="gms-stem-id">
          <span class="gms-stem-bar" style="background:${stem.color}" aria-hidden="true"></span>
          <div class="gms-stem-titles">
            <div class="gms-stem-name-line">
              <span class="gms-stem-name" data-i18n="${stem.key}">${stem.fallback}</span>
              ${stem.stage2 ? '<span class="gms-stage-badge">Stage 2</span>' : ''}
            </div>
            <span class="gms-stem-meta gm-mono">WAV · 36.6 MB</span>
          </div>
        </div>

        <div class="gms-stem-controls">
          <span class="gms-mix-btn gms-mix-btn-static" aria-hidden="true">M</span>
          <span class="gms-mix-btn gms-mix-btn-static" aria-hidden="true">S</span>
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

        <div class="gms-stem-wave-wrap gms-wave-static">
          <canvas class="gms-stem-canvas" data-stem-canvas="${stem.id}"></canvas>
          <span class="gms-stem-playhead" data-stem-playhead="${stem.id}" aria-hidden="true"></span>
        </div>

        <span class="gms-dl-icon material-symbols-outlined" aria-hidden="true">download</span>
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
              <span class="gm-ui-btn gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
                <span data-i18n="mock.songs.backToSongs">Back to Songs</span>
              </span>
              <div class="gms-artwork" aria-hidden="true">
                <span class="material-symbols-outlined">album</span>
              </div>
              <div class="gms-song-info">
                <div class="gms-song-title">Supersonic.mp3</div>
                <div class="gms-song-artist">Oasis · Definitely Maybe</div>
                <div class="gms-meta-badges">
                  <span class="gm-badge gm-badge-indigo">BS-RoFormer + HT-Demucs 6s</span>
                  <span class="gm-badge" data-i18n="mock.songs.tracks">6 tracks</span>
                  <span class="gm-badge gm-mono">WAV</span>
                  <span class="gm-badge gm-mono">0:24</span>
                  <span class="gm-badge gm-mono">102 BPM</span>
                </div>
              </div>
            </div>

            <div class="gms-top-actions">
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
            <button type="button" class="gm-ui-btn gm-ui-btn-primary" data-songs-play aria-pressed="true">
              <span class="material-symbols-outlined" data-songs-play-icon aria-hidden="true">pause</span>
              <span data-i18n="mock.common.pause" data-i18n-dynamic="true" data-songs-play-label>Pause</span>
            </button>
            <button type="button" class="gm-ui-btn" data-songs-stop>
              <span class="material-symbols-outlined" aria-hidden="true">stop</span>
              <span data-i18n="mock.common.stop">Stop</span>
            </button>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">repeat</span>
              <span data-i18n="mock.common.loop">Loop</span>
            </span>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">timer</span>
              <span data-i18n="mock.songs.countIn">Count-In</span>
            </span>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
              <span class="material-symbols-outlined" aria-hidden="true">library_music</span>
              <span data-i18n="mock.songs.syncedTabs">Synced Tabs</span>
            </span>
            <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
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
                <input type="range" min="50" max="125" step="5" value="100" class="gms-slider" style="--slider-color:#7a85ff;--slider-pct:66.7%" data-songs-speed aria-label="Playback speed" />
                <span class="gms-slider-val gm-mono" data-songs-speed-val>100%</span>
              </div>

              <div class="gms-slider-pill">
                <span class="material-symbols-outlined" aria-hidden="true">volume_up</span>
                <span class="gms-slider-lbl" data-i18n="mock.songs.songVol">Song Vol</span>
                <input type="range" min="0" max="100" step="5" value="100" class="gms-slider" style="--slider-color:#7a85ff;--slider-pct:100%" data-songs-vol aria-label="Song volume" />
                <span class="gms-slider-val gm-mono" data-songs-vol-val>100%</span>
              </div>

              <div class="gms-seg-group" aria-hidden="true">
                <span class="gms-seg-btn gms-seg-static is-active" data-i18n="mock.songs.leadRhythm">Lead &amp; Rhythm</span>
                <span class="gms-seg-btn gms-seg-static" data-i18n="mock.songs.fullGuitar">Full Guitar</span>
              </div>
            </div>

            <div class="gms-timeline-meta">
              <div class="gms-time-group">
                <span class="gms-timecode gm-mono" data-songs-time>0:00 <span class="gms-time-div">/</span> 0:24</span>
                <span class="gm-badge gm-mono">
                  <span data-i18n="mock.songs.fullSong">Full song</span> (1×)
                </span>
              </div>

              <div class="gms-zoom-group" aria-hidden="true">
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
            <div class="gms-minimap-wrap">
              <canvas class="gms-minimap-canvas" data-songs-minimap></canvas>
            </div>

            <!-- Master Beat-Grid Waveform Canvas -->
            <div class="gms-master-wave-wrap gms-wave-static">
              <canvas class="gms-master-canvas" data-songs-master></canvas>
            </div>
          </div>

          <!-- Smart Metronome Card -->
          <div class="gm-panel gms-metro-card">
            <div class="gms-metro-row">
              <div class="gms-metro-left">
                <span class="gm-ui-btn gm-ui-btn-static">
                  <span class="material-symbols-outlined" aria-hidden="true">music_note</span>
                  <span data-i18n="mock.songs.smartMetronome">Smart Metronome</span>
                </span>
                <span class="gms-metro-bpm gm-mono" data-songs-bpm>102 BPM</span>
                <span class="gms-metro-bar gm-mono">
                  <span data-i18n="mock.songs.bar">Bar</span>
                  <span data-songs-bar-num>1</span> · 4/4
                </span>
                <span class="gm-badge gm-badge-indigo gm-mono" data-i18n="mock.songs.dynamicTempo">Dynamic 101–103</span>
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
                  <input type="range" min="0" max="100" value="100" class="gms-slider" style="--slider-color:#7a85ff;--slider-pct:100%" data-metro-vol aria-label="Metronome volume" />
                  <span class="gms-vol-pct gm-mono" data-metro-vol-val>100%</span>
                </div>
                <span class="gms-field-lbl" data-i18n="mock.songs.click">Click</span>
                <span class="gms-select-pill" data-i18n="mock.songs.woodblock">Woodblock</span>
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

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let isPlaying = !reducedMotion;
  let speedPct = 100;
  let currentSec = 3.2;
  let lastBeatIdx = -1;

  let minimapCache: MinimapCache | null = null;
  let masterCache: MasterWaveformCache | null = null;

  const drawPlayheadFrame = () => {
    const progress = Math.max(0, Math.min(1, currentSec / SONG_DURATION_SEC));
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

    const sec = Math.floor(currentSec);
    timeEl.innerHTML = `0:${String(sec).padStart(2, '0')} <span class="gms-time-div">/</span> 0:${SONG_DURATION_SEC}`;

    const beatDur = 60 / BASE_BPM;
    const totalBeats = Math.floor(currentSec / beatDur);
    if (totalBeats !== lastBeatIdx) {
      lastBeatIdx = totalBeats;
      const barNum = Math.floor(totalBeats / 4) + 1;
      const beatInBar = totalBeats % 4;
      barNumEl.textContent = String(barNum);
      beatDots.forEach((dot, idx) => {
        dot.classList.toggle('is-downbeat', idx === 0 && beatInBar === 0);
        dot.classList.toggle('is-active', idx === beatInBar && beatInBar !== 0);
      });
    }
  };

  const rebuildCanvases = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const mmW = minimapCanvas.clientWidth;
    const mmH = minimapCanvas.clientHeight;
    if (mmW > 0 && mmH > 0) {
      minimapCache = buildMinimapStaticLayer(mmW, mmH, dpr, MASTER_PEAKS, [], FULL_VIEW_WINDOW);
    }

    const mW = masterCanvas.clientWidth;
    const mH = masterCanvas.clientHeight;
    if (mW > 0 && mH > 0) {
      masterCache = buildMasterWaveformLayers(
        mW,
        mH,
        dpr,
        MASTER_PEAKS,
        SONG_DURATION_SEC,
        FULL_VIEW_WINDOW,
        EFFECTIVE_BEATS,
        DOWNBEAT_RATIOS,
      );
    }

    for (const stem of STEM_DEFS) {
      const c = host.querySelector<HTMLCanvasElement>(`[data-stem-canvas="${stem.id}"]`);
      if (!c) continue;
      paintStemCanvas(c, STEM_PEAKS[stem.id], DOWNBEAT_RATIOS, stem.color);
    }
    drawPlayheadFrame();
  };

  const syncPlayButton = () => {
    const key: LandingTranslationKey = isPlaying ? 'mock.common.pause' : 'mock.common.play';
    const fallback = isPlaying ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(isPlaying));
    playIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    playLabel.dataset.i18n = key;
    playLabel.textContent = resolveMockText(key, fallback);
  };

  subscribeMockLocale(() => syncPlayButton());

  playBtn.addEventListener('click', () => {
    isPlaying = !isPlaying;
    syncPlayButton();
  });

  stopBtn.addEventListener('click', () => {
    isPlaying = false;
    currentSec = 0;
    syncPlayButton();
    drawPlayheadFrame();
  });

  speedSlider.addEventListener('input', () => {
    speedPct = Number(speedSlider.value);
    const pct = ((speedPct - 50) / 75) * 100;
    speedSlider.style.setProperty('--slider-pct', `${pct.toFixed(1)}%`);
    speedVal.textContent = `${speedPct}%`;
    bpmEl.textContent = `${Math.round((BASE_BPM * speedPct) / 100)} BPM`;
  });

  volSlider.addEventListener('input', () => {
    const v = Number(volSlider.value);
    volSlider.style.setProperty('--slider-pct', `${v}%`);
    volVal.textContent = `${v}%`;
  });

  metroVolSlider.addEventListener('input', () => {
    const v = Number(metroVolSlider.value);
    metroVolSlider.style.setProperty('--slider-pct', `${v}%`);
    metroVolVal.textContent = `${v}%`;
  });

  host.querySelectorAll<HTMLInputElement>('[data-stem-vol]').forEach((slider) => {
    slider.addEventListener('input', () => {
      const id = slider.dataset.stemVol!;
      const v = Number(slider.value);
      slider.style.setProperty('--slider-pct', `${((v / 150) * 100).toFixed(1)}%`);
      const pctEl = host.querySelector<HTMLElement>(`[data-stem-pct="${id}"]`);
      if (pctEl) pctEl.textContent = `${v}%`;
    });
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => requestAnimationFrame(rebuildCanvases)) : null;
  ro?.observe(masterCanvas);
  requestAnimationFrame(rebuildCanvases);
  syncPlayButton();

  return (dtMs?: number) => {
    if (!isPlaying || !dtMs) return;
    currentSec += (dtMs / 1000) * (speedPct / 100);
    if (currentSec >= SONG_DURATION_SEC) {
      currentSec = 0;
    }
    drawPlayheadFrame();
  };
}

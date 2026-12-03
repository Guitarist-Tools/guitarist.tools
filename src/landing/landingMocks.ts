import type { LandingTranslationKey } from '../i18n/landing/en';

export type MockKind = 'songs' | 'tabs' | 'rigs';

type TextResolver = (key: LandingTranslationKey, fallback: string) => string;

interface NavItemSpec {
  readonly id: string;
  readonly icon: string;
  readonly key: LandingTranslationKey;
  readonly fallback: string;
  readonly separatorBefore?: boolean;
}

const SIDEBAR_ITEMS: readonly NavItemSpec[] = [
  { id: 'today', icon: 'today', key: 'mock.nav.today', fallback: 'Today' },
  { id: 'exercises', icon: 'fitness_center', key: 'mock.nav.exercises', fallback: 'Exercises' },
  { id: 'builder', icon: 'tune', key: 'mock.nav.builder', fallback: 'Builder' },
  { id: 'tabs', icon: 'music_note', key: 'mock.nav.tabs', fallback: 'Tabs' },
  { id: 'stats', icon: 'bar_chart', key: 'mock.nav.stats', fallback: 'Statistics' },
  {
    id: 'rigs',
    icon: 'speaker',
    key: 'mock.nav.rig',
    fallback: 'Rig Builder',
    separatorBefore: true,
  },
  { id: 'songs', icon: 'graphic_eq', key: 'mock.nav.songs', fallback: 'Songs' },
  { id: 'tools', icon: 'straighten', key: 'mock.nav.tools', fallback: 'Tools' },
  { id: 'settings', icon: 'settings', key: 'mock.nav.settings', fallback: 'Settings' },
];

interface StemSpec {
  readonly id: string;
  readonly key: LandingTranslationKey;
  readonly fallback: string;
  readonly color: string;
  readonly seed: number;
  readonly profile: 'lead' | 'rhythm' | 'vocals' | 'drums' | 'bass';
}

const STEMS: readonly StemSpec[] = [
  {
    id: 'lead',
    key: 'mock.songs.stemLead',
    fallback: 'Lead Guitar',
    color: '#818cf8',
    seed: 11,
    profile: 'lead',
  },
  {
    id: 'rhythm',
    key: 'mock.songs.stemRhythm',
    fallback: 'Rhythm Guitar',
    color: '#38bdf8',
    seed: 23,
    profile: 'rhythm',
  },
  {
    id: 'vocals',
    key: 'mock.songs.stemVocals',
    fallback: 'Vocals',
    color: '#34d399',
    seed: 37,
    profile: 'vocals',
  },
  {
    id: 'drums',
    key: 'mock.songs.stemDrums',
    fallback: 'Drums',
    color: '#fbbf24',
    seed: 53,
    profile: 'drums',
  },
  {
    id: 'bass',
    key: 'mock.songs.stemBass',
    fallback: 'Bass',
    color: '#f472b6',
    seed: 71,
    profile: 'bass',
  },
];

interface TabBeatSpec {
  readonly notes: ReadonlyArray<{ readonly stringIdx: number; readonly label: string }>;
  readonly tech?: 'pm' | 'hp' | 'bend' | 'slide' | 'vib';
  readonly rhythm: string;
}

const TAB_BEATS: readonly TabBeatSpec[] = [
  { notes: [{ stringIdx: 5, label: '0' }], tech: 'pm', rhythm: '1' },
  { notes: [{ stringIdx: 5, label: '0' }], tech: 'pm', rhythm: 'e' },
  { notes: [{ stringIdx: 5, label: '0' }], tech: 'pm', rhythm: '&' },
  {
    notes: [
      { stringIdx: 4, label: '2' },
      { stringIdx: 5, label: '0' },
    ],
    tech: 'pm',
    rhythm: 'a',
  },
  { notes: [{ stringIdx: 4, label: '5h7' }], tech: 'hp', rhythm: '2' },
  { notes: [{ stringIdx: 3, label: '5' }], rhythm: '&' },
  { notes: [{ stringIdx: 2, label: '12' }], rhythm: '1' },
  { notes: [{ stringIdx: 2, label: '14b' }], tech: 'bend', rhythm: '2' },
  { notes: [{ stringIdx: 2, label: '14~' }], tech: 'vib', rhythm: '3' },
  { notes: [{ stringIdx: 1, label: '15/17' }], tech: 'slide', rhythm: '4' },
];

const STRING_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'] as const;
const SPEEDS = [100, 75, 85] as const;

let currentTextResolver: TextResolver = (_key, fallback) => fallback;
const localeSyncCallbacks: Array<() => void> = [];

function buildWaveformSvg(stem: StemSpec): string {
  const barCount = 72;
  const width = 360;
  const height = 28;
  const mid = height / 2;
  const step = width / barCount;
  const rects: string[] = [];

  for (let i = 0; i < barCount; i++) {
    const t = i / barCount;
    const waveA = Math.abs(Math.sin(i * 0.42 + stem.seed));
    const waveB = Math.abs(Math.cos(i * 1.13 + stem.seed * 0.7));
    let amp = 0.35 + 0.55 * waveA * 0.65 + 0.35 * waveB;

    if (stem.profile === 'lead') {
      amp *= t > 0.16 && t < 0.84 ? 0.95 : 0.35;
    } else if (stem.profile === 'rhythm') {
      amp = 0.52 + 0.42 * (i % 4 === 0 ? 1 : waveA);
    } else if (stem.profile === 'vocals') {
      const phrase = Math.sin(t * Math.PI * 5);
      amp *= phrase > -0.15 ? 0.9 : 0.18;
    } else if (stem.profile === 'drums') {
      amp = i % 4 === 0 ? 0.96 : i % 2 === 0 ? 0.62 : 0.24 + 0.25 * waveB;
    } else {
      amp = 0.48 + 0.38 * Math.abs(Math.sin(i * 0.28 + 1.2));
    }

    const barH = Math.max(2.5, Math.min(height - 4, amp * (height - 4)));
    const x = (i * step + 0.6).toFixed(1);
    const y = (mid - barH / 2).toFixed(1);
    const w = Math.max(1.8, step - 1.5).toFixed(1);
    const opacity = (0.58 + amp * 0.4).toFixed(2);
    rects.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${barH.toFixed(1)}" rx="1" fill="${stem.color}" fill-opacity="${opacity}"/>`,
    );
  }

  return `<svg class="gm-wave-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${rects.join('')}</svg>`;
}

function renderSidebar(activeId: MockKind): string {
  const itemsHtml = SIDEBAR_ITEMS.map((item) => {
    const sep = item.separatorBefore ? '<li class="gm-nav-sep" aria-hidden="true"></li>' : '';
    const activeClass = item.id === activeId ? ' gm-nav-item-active' : '';
    return `${sep}<li class="gm-nav-item${activeClass}"><span class="material-symbols-outlined" aria-hidden="true">${item.icon}</span><span data-i18n="${item.key}">${item.fallback}</span></li>`;
  }).join('');

  return `
    <aside class="gm-sidebar" aria-hidden="true">
      <div class="gm-brand">
        <img src="./favicon.svg" alt="" width="16" height="16" />
        <span class="gm-brand-text">guitarist<span class="gm-brand-tld">.tools</span></span>
      </div>
      <ul class="gm-nav-list">${itemsHtml}</ul>
    </aside>
  `;
}

function mountSongsMock(host: HTMLElement): () => void {
  const stemsHtml = STEMS.map(
    (stem) => `
      <div class="gm-stem-row" data-stem-row="${stem.id}">
        <div class="gm-stem-ctrl">
          <span class="gm-stem-name-wrap">
            <span class="gm-stem-dot" style="background:${stem.color}"></span>
            <span class="gm-stem-name" data-i18n="${stem.key}">${stem.fallback}</span>
          </span>
          <span class="gm-ms-group">
            <button type="button" class="gm-ms-btn" data-mute="${stem.id}" aria-label="Mute ${stem.fallback}" aria-pressed="false">M</button>
            <button type="button" class="gm-ms-btn" data-solo="${stem.id}" aria-label="Solo ${stem.fallback}" aria-pressed="false">S</button>
          </span>
        </div>
        <div class="gm-wave-lane">
          <div class="gm-loop-overlay" data-loop-region></div>
          ${buildWaveformSvg(stem)}
        </div>
      </div>
    `,
  ).join('');

  host.innerHTML = `
    <div class="gm-shell" data-songs-root>
      ${renderSidebar('songs')}
      <div class="gm-main">
        <div class="gm-header">
          <div class="gm-title-group">
            <div class="gm-cover" aria-hidden="true">
              <span class="material-symbols-outlined">album</span>
            </div>
            <div class="gm-heading-stack">
              <div class="gm-title">Supersonic</div>
              <div class="gm-subtitle">
                <span>Oasis</span>
                <span class="gm-chip gm-chip-accent">BS-RoFormer + HT-Demucs 6s</span>
                <span class="gm-chip" data-i18n="mock.songs.tracks">6 stems</span>
              </div>
            </div>
          </div>
          <span class="gm-chip gm-mono" data-songs-time>0:48 / 4:29</span>
        </div>

        <div class="gm-card">
          <div class="gm-toolbar">
            <div class="gm-btn-row">
              <button type="button" class="gm-btn gm-btn-primary" data-songs-play aria-pressed="true">
                <span class="material-symbols-outlined" data-songs-play-icon aria-hidden="true">pause</span>
                <span data-i18n="mock.common.pause" data-i18n-dynamic="true" data-songs-play-label>Pause</span>
              </button>
              <button type="button" class="gm-btn gm-btn-active" data-songs-loop aria-pressed="true">
                <span class="material-symbols-outlined" aria-hidden="true">repeat</span>
                <span data-i18n="mock.common.loop">Loop</span>
              </button>
              <span class="gm-btn gm-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">timer</span>
                <span data-i18n="mock.songs.countIn">Count-In</span>
              </span>
              <span class="gm-btn gm-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">queue_music</span>
                <span data-i18n="mock.songs.syncedTabs">Synced Tabs</span>
              </span>
              <span class="gm-btn gm-btn-static gm-btn-record">
                <span class="material-symbols-outlined" aria-hidden="true">videocam</span>
                <span data-i18n="mock.songs.recordVideo">Record Video</span>
              </span>
            </div>

            <button type="button" class="gm-btn gm-mono" data-songs-speed>
              <span data-i18n="mock.common.speed">Speed</span>
              <strong data-songs-speed-val>100%</strong>
            </button>
          </div>
        </div>

        <div class="gm-metro-bar">
          <div class="gm-metro-left">
            <span class="gm-metro-badge">
              <span class="material-symbols-outlined" aria-hidden="true">music_note</span>
              <span data-i18n="mock.songs.smartMetronome">Smart Metronome</span>
            </span>
            <span class="gm-metro-bpm" data-songs-bpm>103 BPM</span>
            <span class="gm-metro-meta">
              <span data-i18n="mock.songs.bar">Bar</span>
              <span data-songs-bar-num>12</span> · 4/4
            </span>
            <span class="gm-chip gm-chip-accent" data-i18n="mock.songs.dynamicTempo">Dynamic Tempo</span>
          </div>
          <div class="gm-beat-leds" aria-hidden="true">
            <span class="gm-beat-led is-lit" data-beat="0"></span>
            <span class="gm-beat-led" data-beat="1"></span>
            <span class="gm-beat-led" data-beat="2"></span>
            <span class="gm-beat-led" data-beat="3"></span>
          </div>
        </div>

        <div class="gm-stems-panel">
          <div class="gm-stems-ruler">
            <span>0:00</span>
            <div class="gm-ruler-track">
              <span>0:30</span>
              <span class="gm-loop-pill" data-loop-badge data-i18n="mock.songs.loopSection">Chorus Loop</span>
              <span>1:30</span>
            </div>
          </div>

          <div class="gm-stems-list">
            ${stemsHtml}
            <div class="gm-playhead-overlay" aria-hidden="true">
              <div class="gm-playhead" data-songs-playhead></div>
            </div>
          </div>
        </div>

        <div class="gm-footer-hint">
          <span class="material-symbols-outlined" aria-hidden="true">touch_app</span>
          <span data-i18n="mock.common.interactiveHint">Interactive preview — click controls</span>
        </div>
      </div>
    </div>
  `;

  const root = host.querySelector<HTMLElement>('[data-songs-root]')!;
  const playBtn = host.querySelector<HTMLButtonElement>('[data-songs-play]')!;
  const playIcon = host.querySelector<HTMLElement>('[data-songs-play-icon]')!;
  const playLabel = host.querySelector<HTMLElement>('[data-songs-play-label]')!;
  const loopBtn = host.querySelector<HTMLButtonElement>('[data-songs-loop]')!;
  const speedBtn = host.querySelector<HTMLButtonElement>('[data-songs-speed]')!;
  const speedVal = host.querySelector<HTMLElement>('[data-songs-speed-val]')!;
  const bpmEl = host.querySelector<HTMLElement>('[data-songs-bpm]')!;
  const barNumEl = host.querySelector<HTMLElement>('[data-songs-bar-num]')!;
  const timeEl = host.querySelector<HTMLElement>('[data-songs-time]')!;
  const playheadEl = host.querySelector<HTMLElement>('[data-songs-playhead]')!;
  const loopBadge = host.querySelector<HTMLElement>('[data-loop-badge]')!;
  const loopRegions = Array.from(host.querySelectorAll<HTMLElement>('[data-loop-region]'));
  const beatLeds = Array.from(host.querySelectorAll<HTMLElement>('[data-beat]'));

  const mutedStems = new Set<string>();
  const soloStems = new Set<string>();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let isPlaying = !reducedMotion;
  let loopEnabled = true;
  let speedIdx = 0;
  let progress = 0.34;
  let beatAcc = 0;
  let activeBeat = 0;
  let currentBar = 12;

  const syncPlayButton = () => {
    const key: LandingTranslationKey = isPlaying ? 'mock.common.pause' : 'mock.common.play';
    const fallback = isPlaying ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(isPlaying));
    playIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    playLabel.dataset.i18n = key;
    playLabel.textContent = currentTextResolver(key, fallback);
    root.classList.toggle('gm-songs-paused', !isPlaying);
  };

  localeSyncCallbacks.push(syncPlayButton);

  const syncStems = () => {
    const hasSolo = soloStems.size > 0;
    for (const stem of STEMS) {
      const row = host.querySelector<HTMLElement>(`[data-stem-row="${stem.id}"]`);
      const mBtn = host.querySelector<HTMLButtonElement>(`[data-mute="${stem.id}"]`);
      const sBtn = host.querySelector<HTMLButtonElement>(`[data-solo="${stem.id}"]`);
      const isMuted = mutedStems.has(stem.id);
      const isSolo = soloStems.has(stem.id);
      const isSilenced = isMuted || (hasSolo && !isSolo);

      row?.classList.toggle('is-silenced', isSilenced);
      mBtn?.classList.toggle('is-muted', isMuted);
      mBtn?.setAttribute('aria-pressed', String(isMuted));
      sBtn?.classList.toggle('is-solo', isSolo);
      sBtn?.setAttribute('aria-pressed', String(isSolo));
    }
  };

  const syncLoop = () => {
    loopBtn.classList.toggle('gm-btn-active', loopEnabled);
    loopBtn.setAttribute('aria-pressed', String(loopEnabled));
    loopBadge.style.opacity = loopEnabled ? '1' : '0.35';
    for (const r of loopRegions) {
      r.style.opacity = loopEnabled ? '1' : '0';
    }
  };

  const syncSpeed = () => {
    const pct = SPEEDS[speedIdx]!;
    speedVal.textContent = `${pct}%`;
    bpmEl.textContent = `${Math.round((103 * pct) / 100)} BPM`;
  };

  const renderPlayhead = () => {
    const trackWidth = playheadEl.parentElement?.clientWidth ?? 0;
    if (trackWidth > 0) {
      playheadEl.style.transform = `translate3d(${(progress * trackWidth).toFixed(1)}px, 0, 0)`;
    } else {
      playheadEl.style.left = `${(progress * 100).toFixed(1)}%`;
    }
    const sec = Math.floor(24 + progress * 72);
    const mm = Math.floor(sec / 60);
    const ss = String(sec % 60).padStart(2, '0');
    timeEl.textContent = `${mm}:${ss} / 4:29`;
  };

  playBtn.addEventListener('click', () => {
    isPlaying = !isPlaying;
    syncPlayButton();
  });

  loopBtn.addEventListener('click', () => {
    loopEnabled = !loopEnabled;
    syncLoop();
  });

  speedBtn.addEventListener('click', () => {
    speedIdx = (speedIdx + 1) % SPEEDS.length;
    syncSpeed();
  });

  host.querySelectorAll<HTMLButtonElement>('[data-mute]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.mute!;
      if (mutedStems.has(id)) mutedStems.delete(id);
      else mutedStems.add(id);
      syncStems();
    });
  });

  host.querySelectorAll<HTMLButtonElement>('[data-solo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.solo!;
      if (soloStems.has(id)) soloStems.delete(id);
      else soloStems.add(id);
      syncStems();
    });
  });

  syncPlayButton();
  syncLoop();
  syncSpeed();
  syncStems();
  renderPlayhead();

  return (dtMs?: number) => {
    if (!isPlaying || !dtMs) return;
    const speedFactor = SPEEDS[speedIdx]! / 100;
    const loopStart = loopEnabled ? 0.2 : 0.02;
    const loopEnd = loopEnabled ? 0.76 : 0.98;

    progress += (dtMs / 1000) * 0.055 * speedFactor;
    if (progress >= loopEnd || progress < loopStart) {
      progress = loopStart;
    }
    renderPlayhead();

    const beatDurationMs = (60_000 / 103) / speedFactor;
    beatAcc += dtMs;
    if (beatAcc >= beatDurationMs) {
      beatAcc %= beatDurationMs;
      activeBeat = (activeBeat + 1) % 4;
      if (activeBeat === 0) {
        currentBar = currentBar >= 16 ? 12 : currentBar + 1;
        barNumEl.textContent = String(currentBar);
      }
      beatLeds.forEach((led, idx) => {
        led.classList.toggle('is-lit', idx === activeBeat);
      });
    }
  };
}

function mountTabsMock(host: HTMLElement): () => void {
  const stringRowsHtml = STRING_NAMES.map(
    (name, idx) => `
      <span class="gm-string-label" style="grid-row:${idx + 1}">${name}</span>
      <span class="gm-string-line" style="grid-row:${idx + 1}" aria-hidden="true"></span>
    `,
  ).join('');

  const beatsHtml = TAB_BEATS.map((beat, colIdx) => {
    const notesHtml = beat.notes
      .map(
        (n) =>
          `<span class="gm-note" style="grid-row:${n.stringIdx + 1}">${n.label}</span>`,
      )
      .join('');
    return `<button type="button" class="gm-beat-col${colIdx === 0 ? ' is-active' : ''}" style="grid-column:${colIdx + 2}" data-tab-beat="${colIdx}" aria-label="Beat ${colIdx + 1}">${notesHtml}</button>`;
  }).join('');

  const rhythmRowHtml = TAB_BEATS.map(
    (beat, idx) =>
      `<span class="gm-tab-rhythm-cell${idx === 0 ? ' is-active' : ''}" style="grid-column:${idx + 2}" data-tab-rhythm="${idx}">${beat.rhythm}</span>`,
  ).join('');

  host.innerHTML = `
    <div class="gm-shell">
      ${renderSidebar('tabs')}
      <div class="gm-main">
        <div class="gm-header">
          <div class="gm-heading-stack">
            <div class="gm-title" data-i18n="mock.tabs.docTitle">Thrash Riff in E Minor</div>
            <div class="gm-subtitle">
              <span class="gm-chip gm-mono">148 BPM</span>
              <span class="gm-chip gm-mono">4/4</span>
              <span class="gm-chip">E Standard</span>
              <span class="gm-chip gm-chip-accent">
                <span data-i18n="mock.tabs.rig">Rig</span>:
                <span data-i18n="mock.rig.preset">Modern Thrash 5150</span>
              </span>
            </div>
          </div>

          <div class="gm-btn-row">
            <button type="button" class="gm-btn gm-btn-primary" data-tabs-play aria-pressed="true">
              <span class="material-symbols-outlined" data-tabs-play-icon aria-hidden="true">pause</span>
              <span data-i18n="mock.common.pause" data-i18n-dynamic="true" data-tabs-play-label>Pause</span>
            </button>
            <span class="gm-btn gm-btn-static">
              <span class="material-symbols-outlined" aria-hidden="true">trending_up</span>
              <span data-i18n="mock.tabs.ramp">Ramp</span>
            </span>
            <span class="gm-btn gm-btn-static">
              <span class="material-symbols-outlined" aria-hidden="true">mic</span>
              <span data-i18n="mock.tabs.matchGuitar">Match Guitar</span>
            </span>
          </div>
        </div>

        <div class="gm-tab-bands">
          <div class="gm-band-group">
            <span class="gm-band-label" data-i18n="mock.tabs.rhythm">Rhythm</span>
            <span class="gm-pill-key">1/4</span>
            <span class="gm-pill-key">1/8</span>
            <span class="gm-pill-key is-lit">1/16</span>
            <span class="gm-pill-key">Trip</span>
          </div>
          <div class="gm-band-group">
            <span class="gm-band-label" data-i18n="mock.tabs.technique">Technique</span>
            <span class="gm-pill-key is-lit" data-tech-pill="pm">P.M.</span>
            <span class="gm-pill-key" data-tech-pill="hp">H/P</span>
            <span class="gm-pill-key" data-tech-pill="bend" data-i18n="mock.tabs.bend">Bend</span>
            <span class="gm-pill-key" data-tech-pill="slide" data-i18n="mock.tabs.slide">Slide</span>
            <span class="gm-pill-key" data-tech-pill="vib" data-i18n="mock.tabs.vib">Vib</span>
          </div>
        </div>

        <div class="gm-tab-sheet">
          <div class="gm-tab-annotations" aria-hidden="true">
            <span class="gm-pm-span">P.M.</span>
            <span class="gm-bend-label">full ↑</span>
            <span class="gm-vib-label">~~~~</span>
          </div>
          <div class="gm-tab-staff">
            ${stringRowsHtml}
            <span class="gm-barline gm-barline-mid" aria-hidden="true"></span>
            <span class="gm-barline gm-barline-end" aria-hidden="true"></span>
            ${beatsHtml}
          </div>
          <div class="gm-tab-rhythm-row" aria-hidden="true">
            ${rhythmRowHtml}
          </div>
        </div>

        <div class="gm-footer-hint">
          <span class="material-symbols-outlined" aria-hidden="true">touch_app</span>
          <span data-i18n="mock.tabs.clickHint">Click any note to jump</span>
        </div>
      </div>
    </div>
  `;

  const playBtn = host.querySelector<HTMLButtonElement>('[data-tabs-play]')!;
  const playIcon = host.querySelector<HTMLElement>('[data-tabs-play-icon]')!;
  const playLabel = host.querySelector<HTMLElement>('[data-tabs-play-label]')!;
  const beatCols = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-tab-beat]'));
  const rhythmCells = Array.from(host.querySelectorAll<HTMLElement>('[data-tab-rhythm]'));
  const techPills = Array.from(host.querySelectorAll<HTMLElement>('[data-tech-pill]'));

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let isPlaying = !reducedMotion;
  let activeIdx = 0;
  let stepAcc = 0;

  const syncPlayButton = () => {
    const key: LandingTranslationKey = isPlaying ? 'mock.common.pause' : 'mock.common.play';
    const fallback = isPlaying ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(isPlaying));
    playIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    playLabel.dataset.i18n = key;
    playLabel.textContent = currentTextResolver(key, fallback);
  };

  localeSyncCallbacks.push(syncPlayButton);

  const selectBeat = (index: number) => {
    activeIdx = index % TAB_BEATS.length;
    beatCols.forEach((col, i) => col.classList.toggle('is-active', i === activeIdx));
    rhythmCells.forEach((cell, i) => cell.classList.toggle('is-active', i === activeIdx));
    const tech = TAB_BEATS[activeIdx]?.tech;
    techPills.forEach((pill) => {
      pill.classList.toggle('is-lit', pill.dataset.techPill === tech);
    });
  };

  playBtn.addEventListener('click', () => {
    isPlaying = !isPlaying;
    syncPlayButton();
  });

  beatCols.forEach((col, idx) => {
    col.addEventListener('click', () => {
      stepAcc = 0;
      selectBeat(idx);
    });
  });

  syncPlayButton();
  selectBeat(0);

  return (dtMs?: number) => {
    if (!isPlaying || !dtMs) return;
    stepAcc += dtMs;
    if (stepAcc >= 480) {
      stepAcc %= 480;
      selectBeat((activeIdx + 1) % TAB_BEATS.length);
    }
  };
}

function mountRigMock(host: HTMLElement): () => void {
  const pedalsState: Record<'gate' | 'overdrive' | 'delay' | 'reverb', boolean> = {
    gate: true,
    overdrive: true,
    delay: false,
    reverb: true,
  };

  host.innerHTML = `
    <div class="gm-shell">
      ${renderSidebar('rigs')}
      <div class="gm-main">
        <div class="gm-header">
          <div class="gm-heading-stack">
            <div class="gm-title" data-i18n="mock.rig.preset">Modern Thrash 5150</div>
            <div class="gm-subtitle">
              <span class="gm-chip gm-chip-success">
                <span class="gm-live-dot" aria-hidden="true"></span>
                <span data-i18n="mock.rig.namActive">NAM WASM Active</span>
              </span>
              <span class="gm-chip gm-mono">48 kHz · 3.2 ms</span>
            </div>
          </div>
          <span class="gm-chip gm-chip-accent gm-mono">.nam + .wav IR</span>
        </div>

        <div class="gm-chain-bar">
          <span class="gm-chain-label" data-i18n="mock.rig.signalChain">Signal Chain</span>
          <div class="gm-chain-nodes">
            <span class="gm-chain-node" data-chain-id="gate" data-i18n="mock.rig.gate">Noise Gate</span>
            <span class="gm-chain-arrow" aria-hidden="true">→</span>
            <span class="gm-chain-node" data-chain-id="overdrive" data-i18n="mock.rig.overdrive">Overdrive</span>
            <span class="gm-chain-arrow" aria-hidden="true">→</span>
            <span class="gm-chain-node gm-chain-node-amp">EVH 5150 III</span>
            <span class="gm-chain-arrow" aria-hidden="true">→</span>
            <span class="gm-chain-node">Mesa 4×12</span>
            <span class="gm-chain-arrow" aria-hidden="true">→</span>
            <span class="gm-chain-node is-bypassed" data-chain-id="delay" data-i18n="mock.rig.delay">Analog Delay</span>
            <span class="gm-chain-arrow" aria-hidden="true">→</span>
            <span class="gm-chain-node" data-chain-id="reverb" data-i18n="mock.rig.reverb">Hall Reverb</span>
          </div>
        </div>

        <div class="gm-rail-block">
          <div class="gm-rail-heading" data-i18n="mock.rig.topRail">Amp Head · Cabinet IR · Post FX</div>
          <div class="gm-rig-grid">
            <div class="gm-unit gm-unit-amp">
              <div class="gm-unit-top">
                <span class="gm-unit-kind" data-i18n="mock.rig.ampHead">NAM Amp Head</span>
                <span class="gm-led gm-led-red" aria-hidden="true"></span>
              </div>
              <div class="gm-unit-name">EVH 5150 III Red</div>
              <div class="gm-knobs" aria-hidden="true">
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:42deg"></span><span class="gm-knob-label">Gain</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:-18deg"></span><span class="gm-knob-label">Bass</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:12deg"></span><span class="gm-knob-label">Mid</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:34deg"></span><span class="gm-knob-label">Treb</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:22deg"></span><span class="gm-knob-label">Pres</span></div>
              </div>
            </div>

            <div class="gm-unit gm-unit-cab">
              <div class="gm-unit-top">
                <span class="gm-unit-kind" data-i18n="mock.rig.cabIr">Cabinet IR</span>
                <span class="gm-chip gm-mono">SM57</span>
              </div>
              <div class="gm-unit-name">Mesa 4×12 V30</div>
              <svg class="gm-ir-curve" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
                <path d="M0 28 C12 26, 22 8, 36 10 C50 12, 62 6, 78 12 C94 18, 106 24, 120 29" fill="none" stroke="var(--accent-primary)" stroke-width="2" />
                <path d="M0 28 C12 26, 22 8, 36 10 C50 12, 62 6, 78 12 C94 18, 106 24, 120 29 L120 32 L0 32 Z" fill="var(--accent-soft)" />
              </svg>
            </div>

            <button type="button" class="gm-pedal gm-pedal-reverb" data-pedal="reverb" aria-pressed="true">
              <div class="gm-unit-top">
                <span class="gm-unit-kind" data-i18n="mock.rig.reverb">Hall Reverb</span>
                <span class="gm-led gm-led-indigo" aria-hidden="true"></span>
              </div>
              <div class="gm-knobs" aria-hidden="true">
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:-20deg"></span><span class="gm-knob-label">Mix</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:25deg"></span><span class="gm-knob-label">Dec</span></div>
              </div>
              <span class="gm-footswitch" aria-hidden="true"></span>
            </button>
          </div>
        </div>

        <div class="gm-rail-block">
          <div class="gm-rail-heading" data-i18n="mock.rig.bottomRail">Front of Amp · Pre-Amp Pedals</div>
          <div class="gm-pedals-grid">
            <button type="button" class="gm-pedal gm-pedal-gate" data-pedal="gate" aria-pressed="true">
              <div class="gm-unit-top">
                <span class="gm-unit-kind" data-i18n="mock.rig.gate">Noise Gate</span>
                <span class="gm-led gm-led-amber" aria-hidden="true"></span>
              </div>
              <div class="gm-knobs" aria-hidden="true">
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:18deg"></span><span class="gm-knob-label">Thresh</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:-30deg"></span><span class="gm-knob-label">Rel</span></div>
              </div>
              <span class="gm-footswitch" aria-hidden="true"></span>
            </button>

            <button type="button" class="gm-pedal gm-pedal-od" data-pedal="overdrive" aria-pressed="true">
              <div class="gm-unit-top">
                <span class="gm-unit-kind" data-i18n="mock.rig.overdrive">Overdrive</span>
                <span class="gm-led gm-led-emerald" aria-hidden="true"></span>
              </div>
              <div class="gm-knobs" aria-hidden="true">
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:-45deg"></span><span class="gm-knob-label">Drive</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:15deg"></span><span class="gm-knob-label">Tone</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:48deg"></span><span class="gm-knob-label">Level</span></div>
              </div>
              <span class="gm-footswitch" aria-hidden="true"></span>
            </button>

            <button type="button" class="gm-pedal gm-pedal-delay is-bypassed" data-pedal="delay" aria-pressed="false">
              <div class="gm-unit-top">
                <span class="gm-unit-kind" data-i18n="mock.rig.delay">Analog Delay</span>
                <span class="gm-led gm-led-sky" aria-hidden="true"></span>
              </div>
              <div class="gm-knobs" aria-hidden="true">
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:5deg"></span><span class="gm-knob-label">Time</span></div>
                <div class="gm-knob-item"><span class="gm-knob" style="--angle:-12deg"></span><span class="gm-knob-label">Mix</span></div>
              </div>
              <span class="gm-footswitch" aria-hidden="true"></span>
            </button>
          </div>
        </div>

        <div class="gm-footer-hint">
          <span class="material-symbols-outlined" aria-hidden="true">touch_app</span>
          <span data-i18n="mock.rig.bypassHint">Click pedals to toggle</span>
        </div>
      </div>
    </div>
  `;

  const syncPedals = () => {
    (Object.keys(pedalsState) as Array<keyof typeof pedalsState>).forEach((id) => {
      const enabled = pedalsState[id];
      const pedalEl = host.querySelector<HTMLButtonElement>(`[data-pedal="${id}"]`);
      const chainEl = host.querySelector<HTMLElement>(`[data-chain-id="${id}"]`);
      pedalEl?.classList.toggle('is-bypassed', !enabled);
      pedalEl?.setAttribute('aria-pressed', String(enabled));
      chainEl?.classList.toggle('is-bypassed', !enabled);
    });
  };

  host.querySelectorAll<HTMLButtonElement>('[data-pedal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.pedal as keyof typeof pedalsState | undefined;
      if (!id || !(id in pedalsState)) return;
      pedalsState[id] = !pedalsState[id];
      syncPedals();
    });
  });

  syncPedals();

  return () => {};
}

export function syncMockDynamicTranslations(resolver: TextResolver): void {
  currentTextResolver = resolver;
  for (const sync of localeSyncCallbacks) {
    sync();
  }
}

export function initAppMocks(): void {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>('[data-app-mock]'));
  if (hosts.length === 0) return;

  const visibleHosts = new Set<HTMLElement>();
  const tickers = new Map<HTMLElement, (dtMs?: number) => void>();

  for (const host of hosts) {
    const kind = host.dataset.appMock as MockKind | undefined;
    if (kind === 'songs') {
      tickers.set(host, mountSongsMock(host));
    } else if (kind === 'tabs') {
      tickers.set(host, mountTabsMock(host));
    } else if (kind === 'rigs') {
      tickers.set(host, mountRigMock(host));
    }
  }

  if (typeof IntersectionObserver !== 'undefined') {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting) visibleHosts.add(el);
          else visibleHosts.delete(el);
        }
      },
      { rootMargin: '80px' },
    );
    hosts.forEach((h) => observer.observe(h));
  } else {
    hosts.forEach((h) => visibleHosts.add(h));
  }

  let lastTs = performance.now();
  const loop = (ts: number) => {
    const dtMs = Math.min(64, Math.max(0, ts - lastTs));
    lastTs = ts;

    if (!document.hidden) {
      visibleHosts.forEach((host) => {
        // Skip hidden hero showcase panels
        if (host.hidden || host.offsetParent === null) return;
        tickers.get(host)?.(dtMs);
      });
    }
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

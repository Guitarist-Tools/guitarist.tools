/**
 * Interactive controller for the Main Landing Page's new sections:
 * 1. Real lazy-loaded Google Magenta RealTime 3 audio showcase
 *    (4-bit Fast GPTQ vs 8-bit Studio, Guitar + AI Band Mix vs AI Band Only).
 * 2. Offline-First Desktop <-> Phone Sync "Studio View | Inspect Files" toggle.
 */

export type JamModelTier = 'q4' | 'q8';
export type JamMixMode = 'mix' | 'band';

interface JamLoadAttempt {
  readonly id: number;
  readonly fallbackSrc: string | null;
  readonly wantPlay: boolean;
  recoveryPromise: Promise<boolean> | null;
}

const JAM_AUDIO_BASE = './demo-jam';

export function formatJamStatus(tier: JamModelTier, mix: JamMixMode): string {
  const tierText = tier === 'q4' ? '4-bit Fast (GPTQ)' : '8-bit Studio';
  const mixText = mix === 'mix' ? 'Guitar + AI Band' : 'AI Band Only';
  return `${tierText} · ${mixText}`;
}

export function resolveAudioSrc(tier: JamModelTier, mix: JamMixMode): { webm: string; m4a: string } {
  const stem = `${JAM_AUDIO_BASE}/${tier}-${mix}`;
  return { webm: `${stem}.webm`, m4a: `${stem}.m4a` };
}

function selectSupportedSource(audio: HTMLAudioElement, sources: { webm: string; m4a: string }): string {
  const canOpus = audio.canPlayType('audio/webm; codecs="opus"');
  return canOpus === 'probably' || canOpus === 'maybe' ? sources.webm : sources.m4a;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function formatElapsedTime(sec: number): string {
  const clamped = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  return `0:${String(clamped).padStart(2, '0')}`;
}

function syncPressedButtons(buttons: HTMLButtonElement[], attr: 'jamTier' | 'jamMix', value: string): void {
  for (const btn of buttons) {
    const active = btn.dataset[attr] === value;
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.toggle('is-active', active);
  }
}

function seekWhenMetadataReady(player: HTMLAudioElement, prevTime: number): void {
  if (prevTime <= 0 || prevTime >= 9.5) return;
  const applySeek = () => {
    try {
      player.currentTime = prevTime;
    } catch {
      // Ignore seek errors before metadata settles
    }
  };
  if (player.readyState >= 1) applySeek();
  else player.addEventListener('loadedmetadata', applySeek, { once: true });
}

interface JamElements {
  readonly root: HTMLElement;
  readonly playBtn: HTMLButtonElement;
  readonly playIcon: HTMLElement | null;
  readonly playLabel: HTMLElement | null;
  readonly progressFill: HTMLElement | null;
  readonly timeEl: HTMLElement | null;
  readonly statusEl: HTMLElement | null;
  readonly tierButtons: HTMLButtonElement[];
  readonly mixButtons: HTMLButtonElement[];
}

function mountJamController(el: JamElements): void {
  let activeTier: JamModelTier = 'q4';
  let activeMix: JamMixMode = 'mix';
  let audio: HTMLAudioElement | null = null;
  let loadRequestId = 0;
  let activeLoad: JamLoadAttempt | null = null;
  let rafId = 0;

  const syncStatus = (): void => {
    if (el.statusEl) el.statusEl.textContent = formatJamStatus(activeTier, activeMix);
  };

  const stopRaf = (): void => {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const updateProgress = (): void => {
    if (!audio || audio.paused) {
      rafId = 0;
      return;
    }
    const duration = audio.duration && Number.isFinite(audio.duration) ? audio.duration : 10;
    const ratio = Math.min(1, Math.max(0, audio.currentTime / duration));
    if (el.progressFill) el.progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    if (el.timeEl) el.timeEl.textContent = `${formatElapsedTime(audio.currentTime)} / 0:10`;
    if (typeof document !== 'undefined' && document.hidden) {
      rafId = 0;
      return;
    }
    rafId = window.requestAnimationFrame(updateProgress);
  };

  const syncPlaybackUi = (playing: boolean): void => {
    el.playBtn.setAttribute('aria-pressed', String(playing));
    el.root.classList.toggle('is-playing', playing);
    if (el.playIcon) el.playIcon.textContent = playing ? 'pause' : 'play_arrow';
    if (el.playLabel) {
      const playText = el.playLabel.dataset.labelPlay ?? 'Play Real Recording';
      const pauseText = el.playLabel.dataset.labelPause ?? 'Pause Recording';
      el.playLabel.textContent = playing ? pauseText : playText;
    }
    stopRaf();
    if (playing && (typeof document === 'undefined' || !document.hidden)) {
      rafId = window.requestAnimationFrame(updateProgress);
    }
  };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopRaf();
      } else if (audio && !audio.paused && rafId === 0) {
        updateProgress();
      }
    });
  }

  const recoverWithFallback = (load: JamLoadAttempt): Promise<boolean> => {
    if (load.recoveryPromise) return load.recoveryPromise;
    if (!audio || load.id !== loadRequestId || !load.fallbackSrc) return Promise.resolve(false);
    const player = audio;
    const fallbackSrc = load.fallbackSrc;
    load.recoveryPromise = (async () => {
      if (player.src.endsWith(fallbackSrc.replace('./', ''))) return false;
      player.src = fallbackSrc;
      player.load();
      if (!load.wantPlay) return load.id === loadRequestId;
      try {
        await player.play();
        return load.id === loadRequestId;
      } catch (err) {
        if (load.id === loadRequestId && !isAbortError(err)) syncPlaybackUi(false);
        return false;
      }
    })();
    return load.recoveryPromise;
  };

  const ensureAudio = (): HTMLAudioElement => {
    if (audio) return audio;
    audio = new Audio();
    audio.preload = 'none';
    audio.loop = true;
    audio.addEventListener('ended', () => syncPlaybackUi(false));
    audio.addEventListener('pause', () => syncPlaybackUi(false));
    audio.addEventListener('play', () => syncPlaybackUi(true));
    audio.addEventListener('error', () => {
      if (activeLoad) void recoverWithFallback(activeLoad);
    });
    return audio;
  };

  const loadAndOptionallyPlay = async (resumePlaying: boolean): Promise<void> => {
    const player = ensureAudio();
    const requestId = ++loadRequestId;
    const prevTime = player.currentTime || 0;
    const sources = resolveAudioSrc(activeTier, activeMix);
    const preferred = selectSupportedSource(player, sources);
    const load: JamLoadAttempt = {
      id: requestId,
      fallbackSrc: preferred === sources.webm ? sources.m4a : null,
      wantPlay: resumePlaying,
      recoveryPromise: null,
    };
    activeLoad = load;

    if (!player.src.endsWith(preferred.replace('./', ''))) {
      player.src = preferred;
      player.load();
    }
    seekWhenMetadataReady(player, prevTime);
    syncStatus();

    if (!resumePlaying) return;
    try {
      await player.play();
    } catch (err) {
      if (load.id !== loadRequestId || isAbortError(err)) return;
      const recovered = await recoverWithFallback(load);
      if (!recovered && load.id === loadRequestId) syncPlaybackUi(false);
    }
  };

  syncStatus();

  el.playBtn.addEventListener('click', () => {
    const player = ensureAudio();
    if (!player.paused && player.src) {
      ++loadRequestId;
      player.pause();
      return;
    }
    void loadAndOptionallyPlay(true);
  });

  for (const btn of el.tierButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.jamTier as JamModelTier | undefined;
      if (next !== 'q4' && next !== 'q8') return;
      activeTier = next;
      syncPressedButtons(el.tierButtons, 'jamTier', next);
      syncStatus();
      if (audio && !audio.paused) void loadAndOptionallyPlay(true);
    });
  }

  for (const btn of el.mixButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.jamMix as JamMixMode | undefined;
      if (next !== 'mix' && next !== 'band') return;
      activeMix = next;
      syncPressedButtons(el.mixButtons, 'jamMix', next);
      syncStatus();
      if (audio && !audio.paused) void loadAndOptionallyPlay(true);
    });
  }

  document.addEventListener('gm:stop-jam-preview', () => {
    if (audio && !audio.paused) {
      ++loadRequestId;
      audio.pause();
    }
  });
}

export function initJamShowcase(): void {
  const root = document.getElementById('jam-showcase');
  if (!root) return;
  const playBtn = root.querySelector<HTMLButtonElement>('[data-jam-play]');
  if (!playBtn) return;

  mountJamController({
    root,
    playBtn,
    playIcon: root.querySelector<HTMLElement>('[data-jam-play-icon]'),
    playLabel: root.querySelector<HTMLElement>('[data-jam-play-label]'),
    progressFill: root.querySelector<HTMLElement>('[data-jam-progress]'),
    timeEl: root.querySelector<HTMLElement>('[data-jam-time]'),
    statusEl: root.querySelector<HTMLElement>('[data-jam-status]'),
    tierButtons: Array.from(root.querySelectorAll<HTMLButtonElement>('[data-jam-tier]')),
    mixButtons: Array.from(root.querySelectorAll<HTMLButtonElement>('[data-jam-mix]')),
  });
}

const PHONE_RIG_PRESETS: Readonly<Record<string, { readonly name: string; readonly cab: string }>> = {
  clean: { name: 'Deluxe Reverb', cab: '2×12 IR · Spring' },
  highgain: { name: '5150 III High-Gain', cab: '4×12 V30 · Gate' },
  bass: { name: 'Ampeg SVT Classic', cab: '8×10 IR · Comp' },
};

export function initMobileAmpPreview(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-phone-rig]'));
  const nameEl = document.getElementById('phone-rig-name');
  const cabEl = document.getElementById('phone-rig-cab');
  if (buttons.length === 0 || !nameEl || !cabEl) return;

  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.phoneRig;
      if (!key || !(key in PHONE_RIG_PRESETS)) return;
      const preset = PHONE_RIG_PRESETS[key]!;
      nameEl.textContent = preset.name;
      cabEl.textContent = preset.cab;
      for (const candidate of buttons) {
        const active = candidate === btn;
        candidate.setAttribute('aria-pressed', String(active));
        candidate.classList.toggle('is-active', active);
      }
    });
  }
}

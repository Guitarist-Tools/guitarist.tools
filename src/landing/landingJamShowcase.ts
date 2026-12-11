/**
 * Interactive controller for the Main Landing Page's new sections:
 * 1. Real lazy-loaded Google Magenta RealTime 3 audio showcase
 *    (4-bit Fast GPTQ vs 8-bit Studio, Guitar + AI Band Mix vs AI Band Only).
 * 2. Offline-First Desktop <-> Phone Sync "Studio View | Inspect Files" toggle.
 */

type JamModelTier = 'q4' | 'q8';
type JamMixMode = 'mix' | 'band';

const JAM_AUDIO_BASE = './demo-jam';

function resolveAudioSrc(tier: JamModelTier, mix: JamMixMode): { webm: string; m4a: string } {
  const stem = `${JAM_AUDIO_BASE}/${tier}-${mix}`;
  return { webm: `${stem}.webm`, m4a: `${stem}.m4a` };
}

function selectSupportedSource(audio: HTMLAudioElement, sources: { webm: string; m4a: string }): string {
  const canOpus = audio.canPlayType('audio/webm; codecs="opus"');
  return canOpus === 'probably' || canOpus === 'maybe' ? sources.webm : sources.m4a;
}

export function initJamShowcase(): void {
  const root = document.getElementById('jam-showcase');
  if (!root) return;

  const playBtn = root.querySelector<HTMLButtonElement>('[data-jam-play]');
  const playIcon = root.querySelector<HTMLElement>('[data-jam-play-icon]');
  const playLabel = root.querySelector<HTMLElement>('[data-jam-play-label]');
  const progressFill = root.querySelector<HTMLElement>('[data-jam-progress]');
  const timeEl = root.querySelector<HTMLElement>('[data-jam-time]');
  const statusEl = root.querySelector<HTMLElement>('[data-jam-status]');
  const tierButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-jam-tier]'));
  const mixButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-jam-mix]'));

  if (!playBtn) return;

  let activeTier: JamModelTier = 'q4';
  let activeMix: JamMixMode = 'mix';
  let audio: HTMLAudioElement | null = null;
  let rafId = 0;

  const ensureAudio = (): HTMLAudioElement => {
    if (audio) return audio;
    audio = new Audio();
    audio.preload = 'none';
    audio.loop = true;
    audio.addEventListener('ended', () => syncPlaybackUi(false));
    audio.addEventListener('pause', () => syncPlaybackUi(false));
    audio.addEventListener('play', () => syncPlaybackUi(true));
    return audio;
  };

  const formatTime = (sec: number): string => {
    const clamped = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
    return `0:${String(clamped).padStart(2, '0')}`;
  };

  const updateProgress = (): void => {
    if (!audio || audio.paused) return;
    const duration = audio.duration && Number.isFinite(audio.duration) ? audio.duration : 10;
    const pct = Math.min(100, (audio.currentTime / duration) * 100);
    if (progressFill) progressFill.style.inlineSize = `${pct.toFixed(1)}%`;
    if (timeEl) timeEl.textContent = `${formatTime(audio.currentTime)} / 0:10`;
    rafId = window.requestAnimationFrame(updateProgress);
  };

  const syncPlaybackUi = (playing: boolean): void => {
    playBtn.setAttribute('aria-pressed', String(playing));
    root.classList.toggle('is-playing', playing);
    if (playIcon) playIcon.textContent = playing ? 'pause' : 'play_arrow';
    if (playLabel) {
      const playText = playLabel.dataset.labelPlay ?? 'Play Real Recording';
      const pauseText = playLabel.dataset.labelPause ?? 'Pause Recording';
      playLabel.textContent = playing ? pauseText : playText;
    }
    if (playing) {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(updateProgress);
    } else {
      window.cancelAnimationFrame(rafId);
    }
  };

  const loadAndOptionallyPlay = async (resumePlaying: boolean): Promise<void> => {
    const player = ensureAudio();
    const prevTime = player.currentTime || 0;
    const src = selectSupportedSource(player, resolveAudioSrc(activeTier, activeMix));
    if (!player.src.endsWith(src.replace('./', ''))) {
      player.src = src;
      player.load();
    }
    const seekWhenReady = () => {
      if (prevTime > 0 && prevTime < 9.5) {
        try {
          player.currentTime = prevTime;
        } catch {
          // Ignore seek errors before metadata settles
        }
      }
    };
    if (player.readyState >= 1) {
      seekWhenReady();
    } else {
      player.addEventListener('loadedmetadata', seekWhenReady, { once: true });
    }

    if (statusEl) {
      const tierText = activeTier === 'q4' ? '4-bit Fast (GPTQ)' : '8-bit Studio';
      const mixText = activeMix === 'mix' ? 'Guitar + AI Band' : 'AI Band Only';
      statusEl.textContent = `${tierText} · ${mixText}`;
    }

    if (resumePlaying) {
      try {
        await player.play();
      } catch {
        syncPlaybackUi(false);
      }
    }
  };

  playBtn.addEventListener('click', () => {
    const player = ensureAudio();
    if (!player.paused && player.src) {
      player.pause();
      return;
    }
    void loadAndOptionallyPlay(true);
  });

  const syncPressed = (buttons: HTMLButtonElement[], attr: 'jamTier' | 'jamMix', value: string) => {
    for (const btn of buttons) {
      const active = btn.dataset[attr] === value;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    }
  };

  for (const btn of tierButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.jamTier as JamModelTier | undefined;
      if (next !== 'q4' && next !== 'q8') return;
      activeTier = next;
      syncPressed(tierButtons, 'jamTier', next);
      if (audio && !audio.paused) {
        void loadAndOptionallyPlay(true);
      }
    });
  }

  for (const btn of mixButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.jamMix as JamMixMode | undefined;
      if (next !== 'mix' && next !== 'band') return;
      activeMix = next;
      syncPressed(mixButtons, 'jamMix', next);
      if (audio && !audio.paused) {
        void loadAndOptionallyPlay(true);
      }
    });
  }

  // Stop jam audio cleanly if another landing audio source starts
  document.addEventListener('gm:stop-jam-preview', () => {
    if (audio && !audio.paused) audio.pause();
  });
}

const PHONE_RIG_PRESETS: Readonly<Record<string, { readonly name: string; readonly cab: string }>> = {
  clean: { name: 'Deluxe Reverb Clean', cab: '2×12 Jensen IR · Spring Reverb' },
  highgain: { name: '5150 III High-Gain', cab: '4×12 Mesa V30 IR · Noise Gate' },
  bass: { name: 'Ampeg SVT Classic', cab: '8×10 Bass Cab IR · Opto Comp' },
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

import type { LocaleCode } from '../i18n/catalog';
import { mountAnalyticsMock } from './landingAnalyticsMock';
import {
  notifyMockLocaleChanged,
  resolveMockText,
  subscribeMockLocale,
  type LandingInstrument,
  type MockKind,
  type TextResolver,
} from './landingMockShell';
import type { NamEngineStatus } from './landingRigAudio';
import { mountRigFacadeMock, type RigFacadeController } from './landingRigFacade';
import {
  mountScaleExplorerMock,
  type ScaleExplorerMockController,
} from './landingScaleExplorerMock';
import { mountTunerMock, type TunerMockController } from './landingTunerMock';
import { DEMO_SONG_META, type DemoStemId } from './landingSongData';
import {
  mountSongsStudioMock,
  type SongsMockController,
  type SongsMockViewState,
} from './landingSongsMock';
import {
  DEMO_BASS_TAB_BARS,
  DEMO_TAB_BARS,
  DEMO_TAB_BPM,
  mountTabsEditorMock,
  type TabsMockController,
} from './landingTabsMock';

let rigAudioModulePromise: Promise<typeof import('./landingRigAudio')> | null = null;
let rigStatusSubscribed = false;
let latestNamStatus: NamEngineStatus = { state: 'idle' };

let songAudioModulePromise: Promise<typeof import('./landingSongAudio')> | null = null;
let songAudioModule: typeof import('./landingSongAudio') | null = null;
let songAudioSubscribed = false;

const tabControllers: TabsMockController[] = [];
const songControllers: SongsMockController[] = [];
const heroInstrumentListeners: Array<(inst: LandingInstrument) => void> = [];
let heroInstrument: LandingInstrument = 'guitar';

export function setHeroLandingInstrument(inst: LandingInstrument): void {
  if (heroInstrument === inst) return;
  stopLandingTabPlayback();
  heroInstrument = inst;
  heroInstrumentListeners.forEach((fn) => fn(inst));
}

let songViewState: SongsMockViewState = {
  isPlaying: false,
  isLoading: false,
  currentSec: 0,
  durationSec: DEMO_SONG_META.durationSec,
  speedPct: 100,
  masterVolPct: 100,
  stemVols: {
    vocals: 100,
    drums: 100,
    bass: 100,
    lead_guitar: 100,
    rhythm_guitar: 100,
  },
};

let syncPlayheadRaf: (() => void) | null = null;
let hydrateHeroShowcaseMockImpl: (heroId: string) => void = () => {};

/** Hydrates an inactive hero showcase panel on demand before displaying it. */
export function hydrateHeroShowcaseMock(heroId: string): void {
  hydrateHeroShowcaseMockImpl(heroId);
}

function broadcastSongState(next: SongsMockViewState): void {
  songViewState = next;
  songControllers.forEach((ctrl) => ctrl.syncState(next));
  syncPlayheadRaf?.();
}

function loadSongAudioOnDemand(): Promise<typeof import('./landingSongAudio')> {
  if (!songAudioModulePromise) {
    broadcastSongState({ ...songViewState, isLoading: true });
    songAudioModulePromise = import('./landingSongAudio').then((mod) => {
      songAudioModule = mod;
      // Apply any pre-play slider adjustments before subscribing
      mod.setDemoSongSpeedPct(songViewState.speedPct);
      mod.setDemoSongMasterVolPct(songViewState.masterVolPct);
      (Object.keys(songViewState.stemVols) as DemoStemId[]).forEach((stemId) => {
        mod.setDemoSongStemVolPct(stemId, songViewState.stemVols[stemId]);
      });

      if (!songAudioSubscribed) {
        songAudioSubscribed = true;
        mod.subscribeDemoSongAudio((state) => {
          broadcastSongState(state);
        });
      }
      return mod;
    });
  }
  return songAudioModulePromise;
}

function handleSongTogglePlay(): void {
  if (songViewState.isPlaying) {
    songAudioModule?.pauseDemoSong();
    return;
  }
  stopLandingTabPlayback();
  void loadSongAudioOnDemand().then((mod) => mod.toggleDemoSongPlay());
}

export function stopLandingSongPlayback(): void {
  if (songAudioModule) {
    songAudioModule.stopDemoSong();
    return;
  }
  if (songAudioModulePromise) {
    void songAudioModulePromise.then((mod) => mod.stopDemoSong());
    return;
  }
  if (songViewState.isPlaying || songViewState.isLoading || songViewState.currentSec !== 0) {
    broadcastSongState({
      ...songViewState,
      isPlaying: false,
      isLoading: false,
      currentSec: 0,
    });
  }
}

function handleSongSpeedChange(speedPct: number): void {
  const clamped = Math.max(50, Math.min(125, Math.round(speedPct)));
  if (songAudioModule) {
    songAudioModule.setDemoSongSpeedPct(clamped);
  } else {
    broadcastSongState({ ...songViewState, speedPct: clamped });
  }
}

function handleSongMasterVolChange(volPct: number): void {
  const clamped = Math.max(0, Math.min(100, Math.round(volPct)));
  if (songAudioModule) {
    songAudioModule.setDemoSongMasterVolPct(clamped);
  } else {
    broadcastSongState({ ...songViewState, masterVolPct: clamped });
  }
}

function handleSongStemVolChange(stemId: DemoStemId, volPct: number): void {
  const clamped = Math.max(0, Math.min(150, Math.round(volPct)));
  if (songAudioModule) {
    songAudioModule.setDemoSongStemVolPct(stemId, clamped);
  } else {
    broadcastSongState({
      ...songViewState,
      stemVols: { ...songViewState.stemVols, [stemId]: clamped },
    });
  }
}

function syncAllRigStatusBadges(): void {
  document.querySelectorAll<HTMLElement>('[data-rig-status]').forEach((badge) => {
    badge.classList.remove('gm-badge-success', 'gm-badge-indigo');
    badge.title = latestNamStatus.message ?? '';
    if (latestNamStatus.state === 'ready') {
      badge.classList.add('gm-badge-success');
      badge.textContent = resolveMockText('mock.rig.namActive', 'NAM Active');
    } else if (latestNamStatus.state === 'loading') {
      badge.classList.add('gm-badge-indigo');
      badge.textContent = 'Loading…';
    } else {
      badge.textContent = resolveMockText('mock.rig.namReady', 'NAM Ready');
    }
  });
}

function loadRigAudioOnDemand(): Promise<typeof import('./landingRigAudio')> {
  if (!rigAudioModulePromise) {
    latestNamStatus = { state: 'loading' };
    syncAllRigStatusBadges();
    rigAudioModulePromise = import('./landingRigAudio').then((mod) => {
      if (!rigStatusSubscribed) {
        rigStatusSubscribed = true;
        mod.subscribeRigAudioStatus((status) => {
          latestNamStatus = status;
          syncAllRigStatusBadges();
        });
      }
      return mod;
    });
  }
  return rigAudioModulePromise;
}

/**
 * Strictly lazy-loads the distortion NAM audio engine ONLY when the user navigates
 * to the Tabs or Neural Amp Rigs showcase tab, scrolls to Feature 02 / Feature 03,
 * or clicks Play / Audition Riff (zero bytes fetched on initial page load).
 */
export function activateLiveRigMock(_host?: HTMLElement): void {
  void loadRigAudioOnDemand().then((mod) => {
    mod.preloadDistortionRig();
  });
}

function triggerDistortionRiff(): void {
  stopLandingSongPlayback();
  tabControllers.forEach((ctrl) => ctrl.resetCursor());
  void loadRigAudioOnDemand().then((mod) => mod.playDistortionRiff());
}

function triggerDemoTabPlay(host: HTMLElement, targetCtrl: TabsMockController): void {
  stopLandingSongPlayback();
  tabControllers.forEach((ctrl) => ctrl.resetCursor());
  const isHeroBass = host.hasAttribute('data-hero-mock') && heroInstrument === 'bass';
  const bars = isHeroBass ? DEMO_BASS_TAB_BARS : DEMO_TAB_BARS;
  void loadRigAudioOnDemand().then((mod) => {
    mod.playDemoTab(
      bars,
      DEMO_TAB_BPM,
      (barIndex, stepInBar) => {
        targetCtrl.setCursor(barIndex, stepInBar);
      },
      () => {
        targetCtrl.resetCursor();
      },
    );
  });
}

export function stopLandingTabPlayback(): void {
  tabControllers.forEach((ctrl) => ctrl.resetCursor());
  if (!rigAudioModulePromise) return;
  void rigAudioModulePromise.then((mod) => mod.stopDemoTab());
}

export function syncMockDynamicTranslations(locale: LocaleCode, resolver: TextResolver): void {
  notifyMockLocaleChanged(locale, resolver);
  syncAllRigStatusBadges();
}

export interface AppMocksOptions {
  readonly onHostHydrated?: (host: HTMLElement) => void;
}

export function initAppMocks(options: AppMocksOptions = {}): void {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>('[data-app-mock]'));
  if (hosts.length === 0) return;

  const visibleSongHosts = new Map<HTMLElement, SongsMockController>();
  const allSongHostMap = new Map<HTMLElement, SongsMockController>();
  const scrollPreloadHosts: HTMLElement[] = [];
  const belowFoldHosts: HTMLElement[] = [];
  const hydratedHosts = new WeakSet<HTMLElement>();
  const heroMockHostById = new Map<string, HTMLElement>();

  subscribeMockLocale(() => syncAllRigStatusBadges());

  let songPlayheadObserver: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== 'undefined') {
    songPlayheadObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const ctrl = allSongHostMap.get(el);
          if (!ctrl) continue;
          if (entry.isIntersecting) visibleSongHosts.set(el, ctrl);
          else visibleSongHosts.delete(el);
        }
      },
      { rootMargin: '120px' },
    );
  }

  const mountMockHost = (host: HTMLElement): void => {
    if (hydratedHosts.has(host)) return;
    hydratedHosts.add(host);

    const kind = host.dataset.appMock as MockKind | undefined;
    const isHero = host.hasAttribute('data-hero-mock');
    if (kind === 'songs') {
      const ctrl = mountSongsStudioMock(
        host,
        {
          onTogglePlay: handleSongTogglePlay,
          onStop: stopLandingSongPlayback,
          onSpeedChange: handleSongSpeedChange,
          onMasterVolChange: handleSongMasterVolChange,
          onStemVolChange: handleSongStemVolChange,
        },
        songViewState,
      );
      songControllers.push(ctrl);
      allSongHostMap.set(host, ctrl);
      if (isHero) {
        if (heroInstrument !== 'guitar') {
          ctrl.setInstrument(heroInstrument);
        }
        heroInstrumentListeners.push((inst) => ctrl.setInstrument(inst));
      }
      if (songPlayheadObserver) {
        songPlayheadObserver.observe(host);
      } else {
        visibleSongHosts.set(host, ctrl);
      }
    } else if (kind === 'tabs') {
      const ctrl = mountTabsEditorMock(host, {
        onPlay: () => triggerDemoTabPlay(host, ctrl),
        onStop: stopLandingTabPlayback,
      });
      tabControllers.push(ctrl);
      if (isHero) {
        if (heroInstrument !== 'guitar') {
          ctrl.setInstrument(heroInstrument);
        }
        heroInstrumentListeners.push((inst) => ctrl.setInstrument(inst));
      }
    } else if (kind === 'rigs') {
      const ctrl: RigFacadeController = mountRigFacadeMock(host, () => {
        triggerDistortionRiff();
      });
      if (isHero) {
        if (heroInstrument !== 'guitar') {
          ctrl.setInstrument(heroInstrument);
        }
        heroInstrumentListeners.push((inst) => ctrl.setInstrument(inst));
      }
      syncAllRigStatusBadges();
    } else if (kind === 'tools') {
      const ctrl: ScaleExplorerMockController = mountScaleExplorerMock(host, {
        compact: false,
        initialInstrument: heroInstrument,
      });
      if (isHero) {
        heroInstrumentListeners.push((inst) => ctrl.setInstrument(inst));
      }
    } else if (kind === 'tuner') {
      const ctrl: TunerMockController = mountTunerMock(host, {
        initialInstrument: heroInstrument,
      });
      if (isHero) {
        heroInstrumentListeners.push((inst) => ctrl.setInstrument(inst));
      }
    } else if (kind === 'scales-compact') {
      mountScaleExplorerMock(host, { compact: true, initialInstrument: 'bass' });
    } else if (kind === 'analytics') {
      mountAnalyticsMock(host);
    }

    options.onHostHydrated?.(host);
  };

  hydrateHeroShowcaseMockImpl = (heroId: string) => {
    const heroHost = heroMockHostById.get(heroId);
    if (heroHost) {
      mountMockHost(heroHost);
    }
  };

  for (const host of hosts) {
    const kind = host.dataset.appMock as MockKind | undefined;
    const heroId = host.dataset.heroMock;
    if (heroId) {
      heroMockHostById.set(heroId, host);
      if (!host.hidden) {
        mountMockHost(host);
      } else {
        const triggerTab = document.querySelector<HTMLElement>(`[data-showcase-tab="${heroId}"]`);
        if (triggerTab) {
          const prehydrate = () => mountMockHost(host);
          triggerTab.addEventListener('pointerenter', prehydrate, { once: true });
          triggerTab.addEventListener('focus', prehydrate, { once: true });
        }
      }
    } else {
      belowFoldHosts.push(host);
      if (kind === 'tabs' || kind === 'rigs') {
        scrollPreloadHosts.push(host);
      }
    }
  }

  // Lazy-hydrate below-the-fold Feature and Spotlight mocks as they approach the viewport
  if (typeof IntersectionObserver !== 'undefined' && belowFoldHosts.length > 0) {
    let remainingLazy = belowFoldHosts.length;
    const lazyMockObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          lazyMockObserver.unobserve(el);
          mountMockHost(el);
          remainingLazy -= 1;
          if (remainingLazy <= 0) {
            lazyMockObserver.disconnect();
            break;
          }
        }
      },
      { rootMargin: '250px' },
    );
    belowFoldHosts.forEach((el) => lazyMockObserver.observe(el));
  } else {
    belowFoldHosts.forEach((el) => mountMockHost(el));
  }

  // Strictly lazy-preload the shared NAM rig when the user scrolls down to Feature 02 (Tabs) or Feature 03 (Rigs)
  if (typeof IntersectionObserver !== 'undefined' && scrollPreloadHosts.length > 0) {
    const preloadObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            activateLiveRigMock();
            preloadObserver.disconnect();
            break;
          }
        }
      },
      { threshold: 0.15 },
    );
    scrollPreloadHosts.forEach((el) => preloadObserver.observe(el));
  }

  let playheadRafId: number | null = null;

  const stopPlayheadLoop = () => {
    if (playheadRafId !== null) {
      window.cancelAnimationFrame(playheadRafId);
      playheadRafId = null;
    }
  };

  const tickPlayhead = () => {
    playheadRafId = null;
    if (document.hidden || !songViewState.isPlaying || !songAudioModule) return;
    const sec = songAudioModule.getDemoSongCurrentSec();
    const dur = songViewState.durationSec;
    visibleSongHosts.forEach((ctrl, host) => {
      if (host.hidden || host.offsetParent === null) return;
      ctrl.renderPlayhead(sec, dur);
    });
    playheadRafId = window.requestAnimationFrame(tickPlayhead);
  };

  const ensurePlayheadLoop = () => {
    if (!document.hidden && songViewState.isPlaying && songAudioModule) {
      if (playheadRafId === null) {
        playheadRafId = window.requestAnimationFrame(tickPlayhead);
      }
    } else {
      stopPlayheadLoop();
    }
  };

  syncPlayheadRaf = ensurePlayheadLoop;
  document.addEventListener('visibilitychange', ensurePlayheadLoop);
  ensurePlayheadLoop();
}

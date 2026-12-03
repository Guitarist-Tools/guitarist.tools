import type { LocaleCode } from '../i18n/catalog';
import {
  notifyMockLocaleChanged,
  resolveMockText,
  subscribeMockLocale,
  type MockKind,
  type TextResolver,
} from './landingMockShell';
import type { NamEngineStatus } from './landingRigAudio';
import { mountRigFacadeMock } from './landingRigFacade';
import { mountSongsStudioMock } from './landingSongsMock';
import {
  DEMO_TAB_BARS,
  DEMO_TAB_BPM,
  mountTabsEditorMock,
  type TabsMockController,
} from './landingTabsMock';

let rigAudioModulePromise: Promise<typeof import('./landingRigAudio')> | null = null;
let rigStatusSubscribed = false;
let latestNamStatus: NamEngineStatus = { state: 'idle' };
const tabControllers: TabsMockController[] = [];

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
  tabControllers.forEach((ctrl) => ctrl.resetCursor());
  void loadRigAudioOnDemand().then((mod) => mod.playDistortionRiff());
}

function triggerDemoTabPlay(): void {
  void loadRigAudioOnDemand().then((mod) => {
    mod.playDemoTab(
      DEMO_TAB_BARS,
      DEMO_TAB_BPM,
      (barIndex, stepInBar) => {
        tabControllers.forEach((ctrl) => ctrl.setCursor(barIndex, stepInBar));
      },
      () => {
        tabControllers.forEach((ctrl) => ctrl.resetCursor());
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

export function initAppMocks(): void {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>('[data-app-mock]'));
  if (hosts.length === 0) return;

  const visibleHosts = new Set<HTMLElement>();
  const tickers = new Map<HTMLElement, (dtMs?: number) => void>();
  const scrollPreloadHosts: HTMLElement[] = [];

  subscribeMockLocale(() => syncAllRigStatusBadges());

  for (const host of hosts) {
    const kind = host.dataset.appMock as MockKind | undefined;
    if (kind === 'songs') {
      tickers.set(host, mountSongsStudioMock(host));
    } else if (kind === 'tabs') {
      tabControllers.push(
        mountTabsEditorMock(host, {
          onPlay: triggerDemoTabPlay,
          onStop: stopLandingTabPlayback,
        }),
      );
      if (!host.hasAttribute('data-hero-mock')) {
        scrollPreloadHosts.push(host);
      }
    } else if (kind === 'rigs') {
      mountRigFacadeMock(host, () => {
        triggerDistortionRiff();
      });
      if (!host.hasAttribute('data-hero-mock')) {
        scrollPreloadHosts.push(host);
      }
    }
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

  if (typeof IntersectionObserver !== 'undefined') {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting) visibleHosts.add(el);
          else visibleHosts.delete(el);
        }
      },
      { rootMargin: '120px' },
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
        if (host.hidden || host.offsetParent === null) return;
        tickers.get(host)?.(dtMs);
      });
    }
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

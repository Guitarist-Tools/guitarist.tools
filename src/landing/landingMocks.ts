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
import { mountTabsEditorMock } from './landingTabsMock';

let rigAudioModulePromise: Promise<typeof import('./landingRigAudio')> | null = null;
let rigStatusSubscribed = false;
let latestNamStatus: NamEngineStatus = { state: 'idle' };

function syncAllRigStatusBadges(): void {
  document.querySelectorAll<HTMLElement>('[data-rig-status]').forEach((badge) => {
    badge.classList.remove('gm-badge-success', 'gm-badge-indigo');
    if (latestNamStatus.state === 'ready') {
      badge.classList.add('gm-badge-success');
      badge.textContent = resolveMockText('mock.rig.namActive', 'NAM Active');
    } else if (latestNamStatus.state === 'loading') {
      badge.classList.add('gm-badge-indigo');
      badge.textContent =
        latestNamStatus.message ?? resolveMockText('mock.rig.loadingEngine', 'Loading NAM…');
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
 * Strictly lazy-loads the distortion NAM audio engine ONLY when the user opens
 * the Hero Neural Amp Rigs tab (zero bytes fetched on initial page load).
 */
export function activateLiveRigMock(_host?: HTMLElement): void {
  void loadRigAudioOnDemand().then((mod) => {
    mod.preloadDistortionRig();
  });
}

function triggerDistortionRiff(): void {
  void loadRigAudioOnDemand().then((mod) => mod.playDistortionRiff());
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

  subscribeMockLocale(() => syncAllRigStatusBadges());

  for (const host of hosts) {
    const kind = host.dataset.appMock as MockKind | undefined;
    if (kind === 'songs') {
      tickers.set(host, mountSongsStudioMock(host));
    } else if (kind === 'tabs') {
      mountTabsEditorMock(host);
    } else if (kind === 'rigs') {
      mountRigFacadeMock(host, () => {
        triggerDistortionRiff();
      });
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

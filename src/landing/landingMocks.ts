import type { LocaleCode } from '../i18n/catalog';
import {
  notifyMockLocaleChanged,
  type MockKind,
  type TextResolver,
} from './landingMockShell';
import { mountRigFacadeMock } from './landingRigFacade';
import { mountSongsStudioMock } from './landingSongsMock';
import { mountTabsEditorMock } from './landingTabsMock';

const liveRigLoadingHosts = new WeakSet<HTMLElement>();

/**
 * Dynamically imports the real React `RigBoardView` + real NAM WASM `TabPlaybackEngine`
 * strictly on demand (zero bytes downloaded on initial landing page load).
 */
export function activateLiveRigMock(host: HTMLElement, initialAction?: 'riff' | 'chord'): void {
  if (liveRigLoadingHosts.has(host)) return;
  liveRigLoadingHosts.add(host);
  host.dataset.rigLive = 'loading';

  void import('./landingRigPlayer')
    .then(({ mountLiveRigPlayer }) => {
      host.dataset.rigLive = 'ready';
      mountLiveRigPlayer(host, initialAction);
    })
    .catch(() => {
      liveRigLoadingHosts.delete(host);
      host.dataset.rigLive = 'error';
    });
}

export function syncMockDynamicTranslations(locale: LocaleCode, resolver: TextResolver): void {
  notifyMockLocaleChanged(locale, resolver);
}

export function initAppMocks(): void {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>('[data-app-mock]'));
  if (hosts.length === 0) return;

  const visibleHosts = new Set<HTMLElement>();
  const tickers = new Map<HTMLElement, (dtMs?: number) => void>();

  for (const host of hosts) {
    const kind = host.dataset.appMock as MockKind | undefined;
    if (kind === 'songs') {
      tickers.set(host, mountSongsStudioMock(host));
    } else if (kind === 'tabs') {
      tickers.set(host, mountTabsEditorMock(host));
    } else if (kind === 'rigs') {
      mountRigFacadeMock(host, (targetHost, action) => {
        activateLiveRigMock(targetHost, action);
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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatWebAppPagePath, trackWebPageView } from './analytics';

describe('web app analytics helper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('formats root and nested SPA paths under /app', () => {
    expect(formatWebAppPagePath('/')).toBe('/app/');
    expect(formatWebAppPagePath('/exercises', '?tab=open-chords')).toBe('/app/exercises?tab=open-chords');
    expect(formatWebAppPagePath('statistics')).toBe('/app/statistics');
  });

  it('pushes page_view events to window.dataLayer in browser web mode', () => {
    const dataLayer: unknown[] = [];
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        hostname: 'guitarist.tools',
        href: 'https://guitarist.tools/app.html#/statistics',
      },
      dataLayer,
    });

    trackWebPageView('/statistics', '', 'Statistics — guitarist.tools');

    expect(dataLayer).toEqual([
      {
        event: 'page_view',
        page_path: '/app/statistics',
        page_title: 'Statistics — guitarist.tools',
        page_location: 'https://guitarist.tools/app.html#/statistics',
      },
    ]);
  });

  it('does not emit analytics inside Tauri desktop runtime', () => {
    const dataLayer: unknown[] = [];
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      location: {
        protocol: 'tauri:',
        hostname: 'localhost',
        href: 'tauri://localhost/app.html#/statistics',
      },
      dataLayer,
    });

    trackWebPageView('/statistics', '', 'Statistics — guitarist.tools');

    expect(dataLayer).toHaveLength(0);
  });
});

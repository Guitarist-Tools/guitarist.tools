import { expect, type Page } from '@playwright/test';

export type ThemeMode = 'dark' | 'light';

export const APP_ROUTES = [
  { name: 'Today', hash: '#/' },
  { name: 'Exercises', hash: '#/exercises' },
  { name: 'Builder', hash: '#/workouts' },
  { name: 'Tabs', hash: '#/tabs' },
  { name: 'Statistics', hash: '#/statistics' },
  { name: 'Rig Builder', hash: '#/rig-builder' },
  { name: 'Songs', hash: '#/track-extraction' },
  { name: 'AI Jam', hash: '#/jam' },
  { name: 'Tools', hash: '#/tools' },
  { name: 'Settings', hash: '#/settings' },
  { name: 'Scale Explorer', hash: '#/scale-explorer' },
  { name: 'Chords', hash: '#/chords' },
] as const;

export interface ErrorRecorder {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  assertClean: () => void;
}

/** Stubs external third-party network calls (GA/GTM/GitHub API) so E2E tests stay 100% deterministic offline. */
export async function stubExternalNetwork(page: Page): Promise<void> {
  await page.route(
    /google-analytics\.com|googletagmanager\.com|api\.github\.com\/repos\/Guitarist-Tools/i,
    async (route) => {
      const url = route.request().url();
      if (url.includes('api.github.com')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            tag_name: 'v2.0.0',
            html_url: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.0.0',
            draft: false,
            prerelease: false,
          }),
        });
        return;
      }
      await route.fulfill({ status: 204, body: '' });
    },
  );
}

/** Attaches listeners for uncaught exceptions and console.error messages. */
export function attachErrorWatchers(page: Page): ErrorRecorder {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/google-analytics|googletagmanager/i.test(text)) return;
    consoleErrors.push(text);
  });

  return {
    pageErrors,
    consoleErrors,
    assertClean: () => {
      expect(pageErrors, `Uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
      expect(consoleErrors, `Console errors:\n${consoleErrors.join('\n')}`).toEqual([]);
    },
  };
}

/** Persists theme preference before page scripts run so first paint matches the target theme. */
export async function initTheme(page: Page, theme: ThemeMode): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((mode: ThemeMode) => {
    window.localStorage.setItem('color-scheme', mode);
  }, theme);
}

/** Navigates to an app hash route and waits for main content & headings to settle. */
export async function gotoAppRoute(
  page: Page,
  hash: string,
  query = '',
): Promise<void> {
  const qs = query ? `?${query}` : '';
  await page.goto(`/app.html${qs}${hash}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#main-content').waitFor({ state: 'visible' });
  await page.locator('h1').first().waitFor({ state: 'visible' });
}

export async function chooseSavedRoutine(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /Routines/ }).click();
  const switcher = page.getByRole('region', { name: 'Saved Routines' });
  await switcher.getByRole('button').filter({ hasText: name }).click();
  await expect(page.getByRole('textbox', { name: 'Routine name' })).toHaveValue(name);
}

interface SelectGeometryIssue {
  readonly label: string;
  readonly height: number;
  readonly width: number;
  readonly right: number;
  readonly viewportWidth: number;
  readonly reason: string;
}

/**
 * Verifies core layout & design-consistency invariants on the active view:
 * - Zero horizontal document overflow
 * - Exactly 1 visible `<h1>`
 * - Every visible `<select>` stays single-line (no wrapped multi-line bloat) and within viewport bounds
 */
export async function assertLayoutAndControlGeometry(
  page: Page,
  contextLabel: string,
  options?: { readonly maxSelectHeightPx?: number },
): Promise<void> {
  const maxSelectHeightPx = options?.maxSelectHeightPx ?? 36;

  const metrics = await page.evaluate((maxSelectH: number) => {
    const viewportWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;

    const visibleH1s = Array.from(document.querySelectorAll('h1')).filter((el) => {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });

    const selectIssues: SelectGeometryIssue[] = [];
    for (const select of Array.from(document.querySelectorAll('select'))) {
      // Closed mobile disclosures may report placeholder sizes for hidden content.
      if (!select.checkVisibility()) continue;
      if (select.hasAttribute('multiple') || (select.size && select.size > 1)) continue;
      const style = window.getComputedStyle(select);
      const rect = select.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
        continue;
      }
      const label =
        select.getAttribute('aria-label') ||
        select.closest('label')?.textContent?.trim().slice(0, 48) ||
        select.options[select.selectedIndex]?.text?.slice(0, 48) ||
        select.className ||
        '<select>';

      if (rect.height > maxSelectH) {
        selectIssues.push({
          label,
          height: Math.round(rect.height * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          right: Math.round(rect.right),
          viewportWidth,
          reason: `height ${Math.round(rect.height)}px exceeds ${maxSelectH}px (wrapped/bloated select)`,
        });
      }

      // Detect wrapped select boxes (borderless/transparent <select> inside a bordered/filled wrapper)
      // whose wrapper adds extra vertical height compared to standard unwrapped <select> controls.
      const selectHasNoBorder = parseFloat(style.borderTopWidth) === 0 || style.borderTopStyle === 'none';
      const parent = select.parentElement;
      if (selectHasNoBorder && parent) {
        const pStyle = window.getComputedStyle(parent);
        const pRect = parent.getBoundingClientRect();
        const parentHasChrome =
          (parseFloat(pStyle.borderTopWidth) > 0 && pStyle.borderTopStyle !== 'none') ||
          (pStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' && pStyle.backgroundColor !== 'transparent');
        if (parentHasChrome && (pRect.height > maxSelectH || pRect.height - rect.height > 6)) {
          selectIssues.push({
            label: `${label} (wrapper)`,
            height: Math.round(pRect.height * 10) / 10,
            width: Math.round(pRect.width * 10) / 10,
            right: Math.round(pRect.right),
            viewportWidth,
            reason: `wrapped select container height ${Math.round(pRect.height * 10) / 10}px (select=${Math.round(rect.height * 10) / 10}px) exceeds ${maxSelectH}px or adds >6px bloat`,
          });
        }
      }

      if (rect.right > viewportWidth + 2) {
        selectIssues.push({
          label,
          height: Math.round(rect.height * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          right: Math.round(rect.right),
          viewportWidth,
          reason: `clips past viewport right (${Math.round(rect.right)}px > ${viewportWidth}px)`,
        });
      }
    }

    const overflowElements: string[] = [];
    if (scrollWidth > viewportWidth + 1) {
      for (const el of Array.from(document.querySelectorAll('*'))) {
        if (el === document.documentElement || el === document.body) continue;
        const r = el.getBoundingClientRect();
        if (r.right > viewportWidth + 1 || r.left < -1 || el.scrollWidth > viewportWidth + 1) {
          const cls = typeof el.className === 'string' ? el.className.split(' ').slice(0, 2).join('.') : '';
          overflowElements.push(
            `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} (l=${Math.round(r.left)}, r=${Math.round(r.right)}, sw=${el.scrollWidth})`,
          );
          if (overflowElements.length >= 8) break;
        }
      }
    }

    return {
      viewportWidth,
      scrollWidth,
      overflowElements,
      visibleH1Count: visibleH1s.length,
      selectIssues,
    };
  }, maxSelectHeightPx);

  expect(
    metrics.scrollWidth,
    `[${contextLabel}] Horizontal overflow: scrollWidth=${metrics.scrollWidth}px > viewport=${metrics.viewportWidth}px. Culprits: ${metrics.overflowElements.join(', ')}`,
  ).toBeLessThanOrEqual(metrics.viewportWidth + 1);

  expect(
    metrics.visibleH1Count,
    `[${contextLabel}] Expected exactly 1 visible <h1>, found ${metrics.visibleH1Count}`,
  ).toBe(1);

  expect(
    metrics.selectIssues,
    `[${contextLabel}] Select box design/height regressions:\n${JSON.stringify(metrics.selectIssues, null, 2)}`,
  ).toEqual([]);
}

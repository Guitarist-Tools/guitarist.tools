import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  APP_ROUTES,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('WCAG 2.1 AA Accessibility Regression Gate', () => {
  for (const theme of THEMES) {
    test(`All core routes pass axe-core WCAG AA with zero critical/serious violations (${theme} mode)`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      const targets = [
        { name: 'Landing', url: '/' },
        ...APP_ROUTES.map((r) => ({ name: r.name, hash: r.hash })),
      ];

      const failures: string[] = [];

      for (const target of targets) {
        if ('url' in target) {
          await page.goto(target.url, { waitUntil: 'domcontentloaded' });
          await page.locator('h1').first().waitFor({ state: 'visible' });
        } else {
          await gotoAppRoute(page, target.hash);
        }

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        const severe = results.violations.filter(
          (v) => v.impact === 'critical' || v.impact === 'serious',
        );
        for (const v of severe) {
          const sample = v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(' '))
            .join(', ');
          failures.push(`[${target.name} (${theme})] ${v.impact?.toUpperCase()} ${v.id}: ${v.help} (${sample})`);
        }
      }

      expect(failures, `WCAG AA accessibility violations:\n${failures.join('\n')}`).toEqual([]);
      errors.assertClean();
    });
  }
});

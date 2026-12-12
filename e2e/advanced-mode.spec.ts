import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('Advanced Theory Mode & Unified Scale Explorer', () => {
  test('Classic opens the standalone explorer and keeps its Studio CAGED fretboard', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/tools');
    await expect(page.getByRole('button', { name: 'CAGED Fretboard' })).toHaveAttribute('aria-pressed', 'true');

    const nav = page.getByRole('navigation', { name: 'Primary' });
    await nav.getByRole('link', { name: 'Scale Explorer' }).click();
    await page.getByRole('radio', { name: 'Symmetric', exact: true }).click();
    await expect(page.locator('main')).toContainText('24 Frets');

    await nav.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('radio', { name: 'Classic' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('radio', { name: 'Advanced' }).click();
    await nav.getByRole('link', { name: 'Tools', exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Symmetric', exact: true })).toHaveAttribute('aria-checked', 'true');
  });

  test('Advanced search respects the visible collection and supports legacy links', async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/settings');
    const main = page.getByRole('main');
    await expect(main).toContainText('Classic includes CAGED');
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
    await expect(main).toContainText('Compose exercises');
    await expect(main).not.toContainText(/CAGED/i);

    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog');
    const search = palette.getByRole('combobox');
    for (const term of ['CAGED', 'Gallop', 'Call & Response', 'Berklee']) {
      await search.fill(term);
      await expect(palette).toContainText('No matching commands.');
    }
    await search.fill('Harmonic Heatmap');
    await search.press('Enter');
    await expect(page).toHaveURL(/#\/exercises\?tab=study-guitar-heatmap$/);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Harmonic Heatmap');

    await gotoAppRoute(page, '#/exercises?tab=caged-shapes');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Exercises');
    await main.getByRole('button', { name: 'More actions · Harmonic Heatmap' }).click();
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    await page.keyboard.press('ControlOrMeta+k');
    await search.fill('Harmonic Heatmap');
    await expect(palette).toContainText('No matching commands.');
    await page.keyboard.press('Escape');

    // A hidden exercise remains available via the original direct link.
    await gotoAppRoute(page, '#/exercises?tab=scale-heatmap');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Harmonic Heatmap');
    await expect(main).not.toContainText(/accuracy|CAGED|score|misses/i);
    errors.assertClean();
  });

  test('personal studies stay searchable across profiles for the same instrument', async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
    const command = async (name: string) => {
      await page.keyboard.press('ControlOrMeta+k');
      const palette = page.getByRole('dialog');
      await palette.getByRole('combobox').fill(name);
      await palette.getByRole('option', { name: new RegExp(name) }).click();
      await expect(palette).toHaveCount(0);
    };
    await command('New exercise');
    await expect(page).toHaveURL(/#\/exercises\?edit=new$/);
    await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption({ label: 'Rhythmic Displacement' });
    const title = 'Late night sketch';
    await page.getByLabel('Exercise title').fill(title);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const exercise = page.getByRole('button', { name: title, exact: true });
    await expect(exercise).toBeVisible();
    await page.reload();
    await expect(exercise).toBeVisible();

    await command('Switch to Classic');
    await expect(exercise).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gallop & Rhythm Sync', exact: true })).toBeVisible();
    await command(title);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page).toHaveURL(/#\/exercises\?tab=custom-/);

    await command('Switch to Bass');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Exercises');
    await expect(exercise).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog');
    await palette.getByRole('combobox').fill(title);
    await expect(palette).toContainText('No matching commands.');
    await page.keyboard.press('Escape');
    errors.assertClean();
  });

  for (const theme of THEMES) {
    test(`Advanced mode switches cleanly in Settings, renders Scale Explorer cleanly, and passes WCAG AA (${theme})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      // 1. Open Settings and switch Theory & Fretboard Mode to Advanced
      await gotoAppRoute(page, '#/settings');
      const advancedRadio = page.getByRole('radio', { name: 'Advanced' });
      await advancedRadio.click();
      await expect(advancedRadio).toHaveAttribute('aria-checked', 'true');

      // 2. Open the standalone explorer from the sidebar
      const scaleExplorerLink = page.locator('aside nav a', { hasText: 'Scale Explorer' });
      await expect(scaleExplorerLink).toBeVisible();

      // 3. Only the standalone destination is active
      await scaleExplorerLink.click();
      await expect(page).toHaveURL(/#\/scale-explorer$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Scale Explorer');
      await expect(page.getByRole('button', { name: 'Metronome', exact: true })).toHaveCount(0);
      await page.locator('h2', { hasText: 'C Ionian' }).waitFor({ state: 'visible' });
      await expect(scaleExplorerLink).toHaveAttribute('aria-current', 'page');
      const toolsLink = page.locator('aside nav').getByRole('link', { name: 'Tools', exact: true });
      await expect(toolsLink).not.toHaveAttribute('aria-current', 'page');

      // 4. Verify 24-fret span and rotate to Mode 2 (D Dorian, Parent: C Major)
      await expect(page.locator('main')).toContainText('24 Frets');
      await expect(page.getByRole('radio', { name: '4 Frets', exact: true })).toBeVisible();
      await expect(page.locator('main')).not.toContainText(/Berklee|CAGED/i);
      const modeSelect = page.locator('label', { hasText: 'Mode' }).locator('select');
      await modeSelect.selectOption('2');
      await expect(page.locator('h2')).toContainText('D Dorian');
      await expect(page.locator('h2')).toContainText('Mode 2 of C Major');
      await assertLayoutAndControlGeometry(page, `Scale Explorer Families (${theme})`);

      // 5. Switch through Symmetric, Pentatonics, and Bebop & Blues categories
      for (const category of ['Symmetric', 'Pentatonics', 'Bebop & Blues'] as const) {
        await page.getByRole('radio', { name: category }).click();
        await page.waitForTimeout(80);
        await assertLayoutAndControlGeometry(page, `Scale Explorer ${category} (${theme})`);
      }

      // 6. Both instruments use composable studies in Advanced.
      await gotoAppRoute(page, '#/exercises');
      const library = page.getByRole('main');
      await expect(library.getByRole('heading', { level: 1 })).toHaveText('Exercises');
      await expect(library).not.toContainText(/CAGED|Call & Response|Gallop|Berklee/i);
      for (const name of [
        'New exercise', 'Rhythmic Displacement', 'Guide Tones Through Changes', 'Rhythmic Comping',
        'Interval Sequences', 'Articulation Studies', 'Position Studies', 'Harmonic Heatmap', 'Giant Steps · Spread voicings',
      ]) {
        await expect(library.getByRole('button', { name, exact: true })).toBeVisible();
      }
      await assertLayoutAndControlGeometry(page, `Exercises Advanced (${theme})`);

      // 7. Return to Scale Explorer and verify zero critical/serious axe-core WCAG 2.1 AA violations
      await gotoAppRoute(page, '#/scale-explorer');
      await page.locator('h2').first().waitFor({ state: 'visible' });
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
      expect(
        severe,
        `WCAG AA violations in Advanced Scale Explorer (${theme}): ${JSON.stringify(severe, null, 2)}`,
      ).toEqual([]);

      errors.assertClean();
    });
  }

  test('chord-tone controls follow the pitch and spelling of the selected mode', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
    await gotoAppRoute(page, '#/tools?tool=fretboard');

    await page.getByRole('combobox', { name: /^Parent Key/ }).selectOption('5');
    await page.getByRole('combobox', { name: /^Scale Family/ }).selectOption('melodic-minor');
    const mode = page.getByRole('combobox', { name: /^Mode/ });
    const tones = page.getByRole('group', { name: 'Chord Tones & Extensions' });
    const tone = (name: string) => tones.getByRole('button', { name, exact: true });
    const allScale = page.getByRole('button', { name: 'All Scale', exact: true });

    await allScale.click();
    await tone('5').click();
    await mode.selectOption('7');
    await expect(page.getByRole('heading', { name: /E Altered/ })).toBeVisible();
    await expect(tone('5')).toHaveCount(0);
    await expect(allScale).toHaveAttribute('aria-pressed', 'true');

    await mode.selectOption('1');
    await expect(tone('5')).toHaveAttribute('aria-pressed', 'true');
    await allScale.click();
    await tone('♭3').click();
    await mode.selectOption('7');
    await expect(tone('♭3')).toHaveCount(0);
    await expect(tone('♯9')).toHaveAttribute('aria-pressed', 'true');
    const sharpNinth = page.getByTitle('G (♯9) · fret 3', { exact: true }).first();
    await expect(sharpNinth).toHaveClass(/tier_highlight/);
    await tone('♯9').click();
    await expect(allScale).toHaveAttribute('aria-pressed', 'true');
  });

  test('choosing a symmetric root relabels the same frets and survives reload', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
    await gotoAppRoute(page, '#/tools?tool=fretboard');
    await page.getByRole('radio', { name: 'Symmetric', exact: true }).click();

    const root = page.getByRole('combobox', { name: /^Root\b/ });
    const heading = page.getByRole('heading', { level: 2 });
    const spelling = page.getByRole('combobox', { name: /^Spelling\b/ });
    await page.getByRole('radio', { name: 'Intervals', exact: true }).click();
    await expect(root.getByRole('option')).toHaveText(['C', 'E♭', 'F♯', 'A']);
    await expect(page.getByTitle('F♯ (♯11) · fret 2').first()).toHaveText('♯11');

    await root.selectOption({ label: 'F♯' });
    await expect(heading).toContainText('F♯ Diminished (Half–Whole)');
    await expect(heading).toContainText('Collection 1 of 3');
    await expect(page.getByTitle('F♯ (1) · fret 2').first()).toHaveText('1');
    await page.reload();
    await expect(root).toHaveValue('6');
    await expect(heading).toContainText('F♯ Diminished (Half–Whole)');

    await spelling.selectOption('flats');
    await expect(root.locator('option:checked')).toHaveText('G♭');
    await expect(heading).toContainText('G♭ Diminished (Half–Whole)');
    await expect(page.getByTitle('G♭ (1) · fret 2').first()).toHaveText('1');
    await expect(page.getByTitle('C (♯11) · fret 8').first()).toHaveText('♯11');
    await spelling.selectOption('sharps');
    await page.getByRole('radio', { name: 'Collection 2', exact: true }).click();
    await expect(root.getByRole('option')).toHaveText(['C♯', 'E', 'G', 'A♯']);
    await expect(root).toHaveValue('1');
    await page.getByRole('combobox', { name: /^Scale\b/ }).selectOption('whole-tone');
    await expect(root.getByRole('option')).toHaveText(['C', 'D', 'E', 'F♯', 'G♯', 'A♯']);
    await expect(root).toHaveValue('0');
  });

  test('Advanced Scale Explorer maintains zero horizontal overflow on 390px mobile across all categories', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Advanced' }).click();

    await gotoAppRoute(page, '#/scale-explorer');
    const mobileDisclosure = page.locator('summary', { hasText: 'Scale & Position' });
    if (await mobileDisclosure.isVisible()) {
      await mobileDisclosure.click();
    }
    for (const category of ['Modes & Families', 'Symmetric', 'Pentatonics', 'Bebop & Blues'] as const) {
      await page.getByRole('radio', { name: category }).click();
      await page.waitForTimeout(80);
      await assertLayoutAndControlGeometry(page, `Mobile Scale Explorer ${category}`, {
        maxSelectHeightPx: 50,
      });
    }

    errors.assertClean();
  });
});

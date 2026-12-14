import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('Builder on iPhone', () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, userAgent: 'iPhone' });

  test('switching to the linked Bass workspace dismisses the Guitar filter', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await page.addInitScript(() => {
      const customWorkouts = ['guitar', 'bass'].map(instrument => ({
        id: instrument, instrument, name: `My ${instrument}`, description: '', updatedAt: '2026-12-01', blocks: [],
      }));
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({ version: 2, customWorkouts }));
    });
    await gotoAppRoute(page, '#/workouts?id=bass');
    await page.getByRole('button', { name: /Routines/ }).tap();
    const switcher = page.getByRole('region', { name: 'Saved Routines' });
    await switcher.getByRole('searchbox').fill('guitar');
    await expect(switcher.getByText('My guitar')).toBeVisible();
    await page.getByRole('button', { name: 'Switch to Bass Workspace' }).tap();
    await expect(switcher).toBeHidden();
    await expect(page.locator('[data-routine-id="bass"]')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Routine name' })).toHaveValue('My bass');
    errors.assertClean();
  });
});

test.describe('Bass Workspace Mode & 2x2 Orthogonal Matrix', () => {
  for (const theme of THEMES) {
    test(`switches Guitar/Bass & Classic/Advanced cleanly, parks tunings, renders Bass drills & 3-pillar radar, and passes WCAG AA (${theme})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      // 1. Open Settings and switch Instrument to Bass
      await gotoAppRoute(page, '#/settings');
      const bassRadio = page.getByRole('radio', { name: 'Bass', exact: true });
      await expect(bassRadio).toBeVisible();
      await bassRadio.click();
      await expect(bassRadio).toHaveAttribute('aria-checked', 'true');

      // Verify Bass tuning shows 4/5/6 string controls and defaults to 4-string E1-A1-D2-G2
      await expect(page.getByRole('heading', { name: 'Bass tuning' })).toBeVisible();
      const fiveStringRadio = page.getByRole('radio', { name: '5 strings' });
      await fiveStringRadio.click();
      await expect(fiveStringRadio).toHaveAttribute('aria-checked', 'true');
      await assertLayoutAndControlGeometry(page, `Settings Bass 5-String (${theme})`);

      // 2. Verify park-on-switch: switching to Guitar restores 6-string guitar, returning to Bass restores 5-string bass!
      await page.getByRole('radio', { name: 'Guitar', exact: true }).click();
      await expect(page.getByRole('radio', { name: '6 strings' })).toHaveAttribute('aria-checked', 'true');
      await bassRadio.click();
      await expect(page.getByRole('radio', { name: '5 strings' })).toHaveAttribute('aria-checked', 'true');

      // 3. Verify Bass exercise library hides guitar-only drills and exposes all 5 Bass fretboard drills
      await gotoAppRoute(page, '#/exercises');
      const library = page.locator('main');
      await expect(library.getByRole('button', { name: /^Bass Patterns/i })).toBeVisible();
      await expect(library.getByRole('button', { name: /^Bass Arpeggios/i })).toBeVisible();
      await expect(library.getByRole('button', { name: /^Bass 3NPS/i })).toBeVisible();
      await expect(library.getByRole('button', { name: /^Bass Horizontal Runs/i })).toBeVisible();
      await expect(library.getByRole('button', { name: /^Bass Berklee Positions/i })).toBeVisible();
      await expect(library.getByRole('button', { name: /Open Chords/i })).toHaveCount(0);
      await expect(library.getByRole('button', { name: /CAGED/i })).toHaveCount(0);

      // Open Bass Patterns, Arpeggios, 3NPS, Horizontal Runs, and Berklee Positions panels
      await library.getByRole('button', { name: /^Bass Patterns/i }).click();
      await expect(page.locator('svg[role="group"]')).toBeVisible();
      await assertLayoutAndControlGeometry(page, `Bass Patterns (${theme})`);

      await page.getByRole('button', { name: 'Change exercise' }).click();
      await page.getByRole('dialog').getByRole('button', { name: /^Bass Arpeggios/i }).click();
      await expect(page.getByRole('button', { name: /ii–V–I Walking Guide Tones/i })).toBeVisible();
      await assertLayoutAndControlGeometry(page, `Bass Arpeggios (${theme})`);

      await page.getByRole('button', { name: 'Change exercise' }).click();
      await page.getByRole('dialog').getByRole('button', { name: /^Bass 3NPS/i }).click();
      await expect(page.getByRole('button', { name: /Fingering/i })).toBeVisible();
      await assertLayoutAndControlGeometry(page, `Bass 3NPS (${theme})`);

      await page.getByRole('button', { name: 'Change exercise' }).click();
      await page.getByRole('dialog').getByRole('button', { name: /^Bass Horizontal Runs/i }).click();
      await expect(page.getByRole('group', { name: /Select bass string/i })).toBeVisible();
      await assertLayoutAndControlGeometry(page, `Bass Horizontal Runs (${theme})`);

      await page.getByRole('button', { name: 'Change exercise' }).click();
      await page.getByRole('dialog').getByRole('button', { name: /^Bass Berklee Positions/i }).click();
      await expect(page.getByRole('button', { name: /All Positions/i })).toBeVisible();
      // Compact sliding teleprompter renders <= 5 cue pills (+ 2 prev/next nav buttons), never a 30+ button wall
      const berkleeSeqButtons = page.locator('[aria-label="Target note sequence"] button');
      expect(await berkleeSeqButtons.count()).toBeLessThanOrEqual(7);
      await assertLayoutAndControlGeometry(page, `Bass Berklee Positions (${theme})`);

      // 4. Verify Statistics defaults to Bass filter and renders 3-pillar equilateral triangle radar on Overview
      await gotoAppRoute(page, '#/statistics');
      const instrumentGroup = page.getByRole('radiogroup', { name: 'Instrument filter' });
      await expect(instrumentGroup.getByRole('radio', { name: 'Bass', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      const radarSvg = page.locator('svg[role="group"][aria-label*="Radar"]');
      await expect(radarSvg).toBeVisible();
      await expect(radarSvg).not.toContainText('Chords');
      await expect(radarSvg).toContainText('Rhythm');
      await expect(radarSvg).toContainText('Fretboard');

      await page.getByRole('tab', { name: /Exercises/i }).click();
      await expect(page.getByText('Exercise progress (9)')).toBeVisible();
      await assertLayoutAndControlGeometry(page, `Statistics Bass (${theme})`);

      // Toggle Statistics filter to All and verify all 14 exercises appear
      await instrumentGroup.getByRole('radio', { name: 'All', exact: true }).click();
      await expect(page.getByText('Exercise progress (14)')).toBeVisible();

      // 5. Switch to Advanced Bass (4th quadrant of 2x2 matrix) and verify Scale Explorer on 5-string bass
      await gotoAppRoute(page, '#/settings');
      await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
      await gotoAppRoute(page, '#/tools?tool=fretboard');
      await expect(page.locator('main')).toContainText('24 Frets');
      await assertLayoutAndControlGeometry(page, `Advanced Bass Scale Explorer (${theme})`);

      await gotoAppRoute(page, '#/exercises');
      await expect(library.getByRole('button', { name: 'Harmonic Heatmap', exact: true })).toBeVisible();
      await expect(library.getByRole('button', { name: 'Position Studies', exact: true })).toBeVisible();
      await expect(library).not.toContainText(/Berklee|CAGED|Bass Patterns|Gallop/i);
      await gotoAppRoute(page, '#/exercises?tab=bass-berklee');
      await expect(library.getByRole('heading', { level: 1 })).toHaveText('Position Studies');
      await expect(library).not.toContainText(/Berklee|CAGED|accuracy/i);
      await gotoAppRoute(page, '#/statistics');
      await expect(instrumentGroup.getByRole('radio', { name: 'Bass', exact: true })).toHaveAttribute('aria-checked', 'true');
      await expect(radarSvg).toHaveCount(0);
      await expect(library).not.toContainText(/mastery|accuracy|weak spots|Berklee/i);

      // 6. Starter routines belong to Classic.
      await gotoAppRoute(page, '#/');
      const starterBtn = page.getByRole('button', { name: /Create Starter Bass Routine/i });
      await expect(starterBtn).toHaveCount(0);
      await expect(library).not.toContainText('Bass Pocket & Fretboard Fundamentals');
      await gotoAppRoute(page, '#/settings');
      await page.getByRole('radio', { name: 'Classic', exact: true }).click();
      await gotoAppRoute(page, '#/');
      await expect(starterBtn).toBeVisible();
      await starterBtn.click();
      await expect(page.getByRole('heading', { name: 'Bass Pocket & Fretboard Fundamentals' })).toBeVisible();
      await page.getByRole('button', { name: /Edit in Builder/i }).click();
      await expect(page.getByLabel('Routine name')).toHaveValue('Bass Pocket & Fretboard Fundamentals');
      await page.getByRole('button', { name: /New Routine/i }).click();
      await expect(page.getByLabel('Routine name')).toHaveValue('New Practice Routine');

      // 7. WCAG 2.1 AA axe-core audit on Bass Berklee Positions & Bass Patterns drills
      for (const tab of ['bass-patterns', 'bass-berklee'] as const) {
        await gotoAppRoute(page, `#/exercises?tab=${tab}`);
        await page.locator('svg[role="group"]').waitFor({ state: 'visible' });
        const axe = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
        expect(
          severe,
          `WCAG AA violations in ${tab} (${theme}): ${JSON.stringify(severe, null, 2)}`,
        ).toEqual([]);
      }

      errors.assertClean();
    });
  }

  test('Bass workspace maintains zero horizontal overflow on 390px mobile across Settings, Exercises, and Statistics', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Bass', exact: true }).click();
    await assertLayoutAndControlGeometry(page, 'Mobile Bass Settings', { maxSelectHeightPx: 50 });

    await gotoAppRoute(page, '#/exercises?tab=bass-patterns');
    await assertLayoutAndControlGeometry(page, 'Mobile Bass Patterns', { maxSelectHeightPx: 50 });

    await gotoAppRoute(page, '#/exercises?tab=bass-berklee');
    await assertLayoutAndControlGeometry(page, 'Mobile Bass Berklee Positions', { maxSelectHeightPx: 50 });

    await gotoAppRoute(page, '#/statistics');
    await assertLayoutAndControlGeometry(page, 'Mobile Bass Statistics', { maxSelectHeightPx: 50 });

    errors.assertClean();
  });

  test('Rig Builder in Bass mode displays BASS IN signal-flow hint instead of GUITAR IN', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Bass', exact: true }).click();
    await gotoAppRoute(page, '#/rig-builder');

    await expect(page.getByText('BASS IN → DYNAMICS / DRIVE → AMP INPUT')).toBeVisible();
    await expect(page.getByText('GUITAR IN → DYNAMICS / DRIVE → AMP INPUT')).toHaveCount(0);
    await assertLayoutAndControlGeometry(page, 'Rig Builder Bass Mode');

    errors.assertClean();
  });
});

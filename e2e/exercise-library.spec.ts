import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

for (const [width, height] of [[1280, 820], [390, 844], [844, 390]] as const) {
  test(`browse, play, switch and return at ${width} × ${height}`, async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width, height });
    await initTheme(page, width === 390 ? 'light' : 'dark');
    await page.addInitScript(() => {
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
        version: 2,
        exerciseLibrary: Array.from({ length: 12 }, (_, i) => ({
          id: 'custom-' + i,
          updatedAtIso: new Date(2026, 0, 1, 0, 0, i).toISOString(),
          definition: {
            id: 'custom-' + i, trainer: 'gallop-sync', title: 'Lesson ' + i, cues: '',
            settings: { patternId: 'gallop' },
          },
        })),
      }));
    });

    await gotoAppRoute(page, '#/exercises');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const search = page.getByRole('searchbox', { name: 'Search exercises' });
    const change = button('Change exercise');
    const picker = page.getByRole('dialog', { name: 'Change exercise' });
    const stop = button('Stop');
    const lesson = button('Lesson 0');
    const audit = async () => {
      const result = await new AxeBuilder({ page }).include('#main-content')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(result.violations).toEqual([]);
    };
    await assertLayoutAndControlGeometry(page, 'Exercises library');
    await audit();
    await search.fill('lesson');
    await lesson.scrollIntoViewIfNeeded();
    await lesson.focus();
    const scrollTop = await page.evaluate(() => window.scrollY);
    expect(scrollTop).toBeGreaterThan(0);
    await lesson.press('Enter');
    await expect(page.locator('main h1')).toBeFocused();
    await button('Start').click();
    await expect(stop).toBeVisible();
    if (height === 390) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(change).toBeInViewport();
      await expect(page.locator('main h1')).toBeInViewport();
    }
    await change.click();
    await expect(search).toBeFocused();
    await expect(lesson).toHaveAttribute('aria-current', 'true');
    const box = await picker.boundingBox();
    expect(box?.width).toBe(width === 1280 ? 480 : width);
    await audit();
    await search.fill('Rhythm');
    await search.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(change).toBeFocused();
    await expect(stop).toBeVisible();
    await change.click();
    await expect(picker).toBeVisible();
    await page.goBack();
    await expect(picker).toHaveCount(0);
    await expect(stop).toBeVisible();

    // Cross the existing five-second threshold for a recorded practice take.
    await page.waitForTimeout(5100);
    await change.click();
    await search.fill('Gallop');
    await button('Gallop & Rhythm Sync').click();
    await expect(page.locator('main h1')).toHaveText('Gallop & Rhythm Sync');
    await expect(button('Start')).toBeVisible();
    const takes = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).practiceActivities.map(
        (take: { itemId: string }) => take.itemId,
      ),
    );
    await expect.poll(takes).toEqual(['exercise:gallop-sync:custom-0']);
    if (width === 390) await button('Library').click();
    else await page.goBack();
    await expect(search).toHaveValue('lesson');
    await expect(lesson).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollTop);
    expect(await takes()).toEqual(['exercise:gallop-sync:custom-0']);
    errors.assertClean();
  });
}

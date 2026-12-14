import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

const ALL_THEMES = ['light', 'dark', 'studio', 'walnut', 'manuscript'] as const;
type AppTheme = (typeof ALL_THEMES)[number];

async function initAppTheme(page: Page, theme: AppTheme) {
  const colorScheme = theme === 'light' || theme === 'manuscript' ? 'light' : 'dark';
  await page.emulateMedia({ colorScheme });
  await page.addInitScript((preset: AppTheme) => {
    window.localStorage.setItem('color-scheme', preset);
  }, theme);
}

async function openUploadView(page: Page, theme: AppTheme = 'dark') {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await initAppTheme(page, theme);
  await gotoAppRoute(page, '#/track-extraction');
  const addSongBtn = page.getByRole('button', { name: 'Add Song' });
  if (await addSongBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await addSongBtn.click();
  }
  await expect(page.getByRole('radiogroup', { name: 'Separation quality' })).toBeVisible();
}

test.describe('Separation quality UI & tradeoffs toggletip', () => {
  test('desktop click-to-pin, unpin, keyboard focus/Escape, outside click, and card ordering', async ({
    page,
  }) => {
    await openUploadView(page, 'dark');

    const radioGroup = page.getByRole('radiogroup', { name: 'Separation quality' });
    const radios = radioGroup.getByRole('radio');
    await expect(radios).toHaveCount(3);
    await expect(radios.nth(0)).toHaveAttribute('value', 'fast_6stem');
    await expect(radios.nth(1)).toHaveAttribute('value', 'ensemble');
    await expect(radios.nth(2)).toHaveAttribute('value', 'ultra_roformer_6s');

    const trigger = page.getByRole('button', { name: 'Explain separation quality tradeoffs' });
    const tooltip = page.getByRole('tooltip');

    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(tooltip).toBeHidden();

    // Hover opens transiently, click pins it open even after moving the pointer away
    await trigger.hover();
    await expect(tooltip).toBeVisible();
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(tooltip).toBeVisible();

    await page.mouse.move(10, 10);
    await page.waitForTimeout(260);
    await expect(tooltip).toBeVisible();

    // Clicking the trigger a second time unpins and closes it
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(tooltip).toBeHidden();

    // Pin again, then clicking outside dismisses it
    await trigger.click();
    await expect(tooltip).toBeVisible();
    await page.getByText('Drop a recording here').click();
    await expect(tooltip).toBeHidden();

    // Keyboard focus opens and Escape dismisses
    await trigger.focus();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
  });

  test('passes WCAG 1.4.3 color contrast across all 5 themes with tooltip open', async ({ page }) => {
    test.setTimeout(60_000);
    for (const theme of ALL_THEMES) {
      await openUploadView(page, theme);
      const trigger = page.getByRole('button', { name: 'Explain separation quality tradeoffs' });
      await trigger.click();
      await expect(page.getByRole('tooltip')).toBeVisible();

      const results = await new AxeBuilder({ page })
        .withRules(['color-contrast'])
        .analyze();
      expect(
        results.violations,
        `WCAG contrast violations in theme "${theme}": ${JSON.stringify(results.violations)}`,
      ).toEqual([]);
    }
  });

  test.describe('mobile portrait (393x852, touch)', () => {
    test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

    test('first tap pins tooltip and keeps it strictly within viewport and above fixed mobile nav', async ({
      page,
    }) => {
      await openUploadView(page, 'dark');
      const trigger = page.getByRole('button', { name: 'Explain separation quality tradeoffs' });
      await trigger.scrollIntoViewIfNeeded();

      const triggerBox = await trigger.boundingBox();
      expect(triggerBox).not.toBeNull();
      expect(triggerBox!.width).toBeGreaterThanOrEqual(24);
      expect(triggerBox!.height).toBeGreaterThanOrEqual(24);

      await trigger.tap();
      const tooltip = page.getByRole('tooltip');
      await expect(tooltip).toBeVisible();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');

      const box = await tooltip.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(393);
      expect(box!.y + box!.height).toBeLessThanOrEqual(852);

      const mobileNav = page.locator('nav[data-mobile-nav="true"]');
      if (await mobileNav.isVisible().catch(() => false)) {
        const navBox = await mobileNav.boundingBox();
        if (navBox && navBox.height > 0) {
          expect(box!.y + box!.height).toBeLessThanOrEqual(navBox.y);
        }
      }
    });
  });

  test.describe('mobile landscape (852x393, touch)', () => {
    test.use({ viewport: { width: 852, height: 393 }, hasTouch: true });

    test('constrains tooltip inside short viewport, allows internal scroll, and survives keyboard focus-scroll', async ({
      page,
    }) => {
      await openUploadView(page, 'dark');
      const trigger = page.getByRole('button', { name: 'Explain separation quality tradeoffs' });
      const tooltip = page.getByRole('tooltip');

      // Focus an off-screen trigger (scrolls into view) — tooltip must stay open
      await page.evaluate(() => window.scrollTo(0, 0));
      await trigger.focus();
      await expect(tooltip).toBeVisible();

      const box = await tooltip.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(393);

      // Pin via tap and verify scrolling inside the tooltip does not dismiss it
      await trigger.tap();
      await expect(tooltip).toBeVisible();
      await tooltip.evaluate((el) => {
        el.scrollTop = 24;
        el.dispatchEvent(new Event('scroll', { bubbles: false }));
      });
      await expect(tooltip).toBeVisible();
    });
  });

  test('ReseparateTrackModal shows plain-language tradeoffs and Escape closes tooltip before modal', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initAppTheme(page, 'dark');
    await gotoAppRoute(page, '#/track-extraction');

    await page.getByRole('button', { name: 'Open', exact: true }).first().click();

    const reseparateBtn = page.getByRole('button', { name: 'Re-separate', exact: true });
    await expect(reseparateBtn).toBeVisible();
    await reseparateBtn.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('BS-RoFormer SW', { exact: true })).toBeVisible();
    await expect(dialog.getByText('HT-Demucs', { exact: true })).toBeVisible();

    const trigger = dialog.getByRole('button', { name: 'Explain separation quality tradeoffs' });
    const tooltip = dialog.getByRole('tooltip');
    await trigger.click();
    await expect(tooltip).toBeVisible();

    // First Escape closes the tooltip without closing the modal dialog
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
    await expect(dialog).toBeVisible();
  });
});

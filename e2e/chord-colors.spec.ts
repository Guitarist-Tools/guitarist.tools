import { expect, test } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test('keeps a rootless grip and its chord name on reload, then restores slash bass controls', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('minor-ii-v');
  const rootless = page.getByRole('checkbox', { name: 'Rootless', exact: true });
  const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
  await expect(rootless).not.toBeChecked();
  await rootless.check();
  await expect(inversion).toHaveValue('1');
  await expect(inversion.locator('option[value="0"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'G♯ø7', exact: true })).toBeVisible();
  const grip = page.locator('figure figcaption code').first();
  const frets = await grip.innerText();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(rootless).toBeChecked();
  await expect(grip).toHaveText(frets);
  await page.getByRole('radio', { name: 'Slash chord', exact: true }).click();
  await expect(rootless).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Slash bass' })).toBeVisible();
});

test('chooses a rootless voicing in the exercise editor without forcing a specific color', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises');
  await page.getByRole('button', { name: 'New exercise', exact: true }).click();
  await page.getByRole('button', { name: 'Chord progression', exact: true }).click();
  const quality = page.getByRole('combobox', { name: 'Quality', exact: true });
  await quality.selectOption('m7');
  const rootless = page.getByRole('checkbox', { name: 'Rootless', exact: true });
  await rootless.check();
  await expect(page.getByRole('combobox', { name: 'Choose a shape' })).not.toHaveValue('');
  await expect(quality).toHaveValue('m7');
  await quality.selectOption('7alt');
  const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
  await expect(inversion).toHaveValue('1');
  await rootless.uncheck();
  await expect(inversion).toHaveValue('0');
});

test.describe('mobile voicing controls', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('keeps the rootless switch reachable above the mobile navigation', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/chords');
    await expect(page.locator('nav[data-mobile-nav="true"]')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.locator('summary', { hasText: 'Inversion & Spacing' }).click();
    const box = page.getByRole('checkbox', { name: 'Rootless', exact: true });
    await box.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect.poll(() => box.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      return rect.bottom < nav.top && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === el;
    })).toBe(true);
    await box.check();
    await expect(box).toBeChecked();
  });
});

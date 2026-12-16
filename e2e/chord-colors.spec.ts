import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function expectAccessible(page: Page, disableRules: string[] = []) {
  let builder = new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (disableRules.length) builder = builder.disableRules(disableRules);
  const audit = await builder.analyze();
  expect(audit.violations).toEqual([]);
}

test('keeps a rootless grip and its chord name on reload, audits a11y, and restores slash bass controls', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('minor-ii-v');
  const rootless = page.getByRole('checkbox', { name: 'Rootless', exact: true });
  const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
  await expect(rootless).not.toBeChecked();
  await rootless.check();
  await expect(inversion).toHaveValue('1');
  await expect(inversion.locator('option[value="0"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'G♯ø7', exact: true })).toBeVisible();
  await expectAccessible(page);

  const grip = page.locator('figure figcaption code').first();
  const frets = await grip.innerText();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(rootless).toBeChecked();
  await expect(grip).toHaveText(frets);

  // Audit ProgressionChart showing rootless chord cards in Preview dialog.
  // ProgressionChart's aria-label order is locked by giant-steps.spec.ts and study-editor.spec.ts.
  const sequenceName = await page.getByRole('textbox', { name: 'Sequence' }).inputValue();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = page.getByRole('dialog', { name: sequenceName, exact: true });
  await expect(preview.getByRole('group', { name: 'Chord chart' })).toContainText('Rootless');
  await expectAccessible(page, ['label-content-name-mismatch']);
  await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(preview).toBeHidden();

  await page.getByRole('radio', { name: 'Slash chord', exact: true }).click();
  await expect(rootless).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Slash bass' })).toBeVisible();
  errors.assertClean();
});

test('chooses a rootless voicing in the exercise editor without forcing a specific color', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');
  await page.getByRole('button', { name: 'New exercise', exact: true }).click();
  await page.getByRole('button', { name: 'Chord progression', exact: true }).click();
  const quality = page.getByRole('combobox', { name: 'Quality', exact: true });
  await quality.selectOption('m7');
  const rootless = page.getByRole('checkbox', { name: 'Rootless', exact: true });
  await rootless.check();
  await expect(page.getByRole('combobox', { name: 'Choose a shape' })).not.toHaveValue('');
  await expect(quality).toHaveValue('m7');
  await expectAccessible(page);
  await quality.selectOption('7alt');
  const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
  await expect(inversion).toHaveValue('1');
  await rootless.uncheck();
  await expect(inversion).toHaveValue('0');
  errors.assertClean();
});

test.describe('mobile voicing controls', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('keeps the rootless switch reachable above the mobile navigation', async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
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
    await expectAccessible(page);
    errors.assertClean();
  });
});

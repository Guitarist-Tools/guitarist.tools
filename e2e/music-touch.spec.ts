import { expect, test, type Locator } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

async function expectTouchTargets(targets: Locator) {
  await expect(targets.first()).toBeVisible();
  const misses = await targets.evaluateAll((elements) => elements.flatMap((element) => {
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = element.getBoundingClientRect();
    // A full-sized box is still unusable if another row intercepts the tap.
    const xs = [rect.left + 4, rect.right - 4];
    const ys = [rect.top + 4, rect.bottom - 4];
    const covered = xs.some((x) => ys.some((y) => !element.contains(document.elementFromPoint(x, y))));
    return rect.width < 44 || rect.height < 44 || covered
      ? [{ label: element.getAttribute('aria-label') ?? element.textContent, rect, covered }]
      : [];
  }));
  expect(misses).toEqual([]);
}

test('Statistics keeps the first and last weeks tappable while scrolling', async ({ page }) => {
  await gotoAppRoute(page, '#/statistics');
  const grid = page.getByRole('region', { name: 'Consistency Heatmap' });
  const days = grid.getByRole('button');
  await expectTouchTargets(days);
  await days.first().tap();
  await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
  await days.last().tap();
  await expect(days.last()).toHaveAttribute('aria-pressed', 'true');
});

test('Legato notes have independent touch targets without stretching the strings', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises');
  await page.getByRole('combobox', { name: 'Exercises', exact: true }).selectOption('legato');
  const sheet = page.getByRole('region', { name: /Legato .* tablature/ });
  const notes = sheet.getByRole('button');
  await expect(notes).toHaveCount(9);
  await expectTouchTargets(notes);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectTouchTargets(notes);
  const spacing = await notes.evaluateAll(([first, , , nextString]) =>
    Math.abs(first.getBoundingClientRect().top - nextString.getBoundingClientRect().top));
  expect(spacing).toBeLessThan(30);
});

test('Tab Builder fits a touch-sized label editor inside each measure', async ({ page }) => {
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: /New Tab/ }).first().tap();
  const label = page.getByTitle('Edit Bar 1 label');
  await expectTouchTargets(label);
  await label.tap();
  const input = page.getByRole('textbox', { name: 'Bar 1 label' });
  await expectTouchTargets(input);
  await input.fill('');
  await input.press('Enter');
  const add = page.getByTitle('Add custom label to Bar 1');
  await expectTouchTargets(add);
  await add.tap();
  await input.fill('Verse');
  await input.press('Enter');
  await expect(label).toHaveText('Verse');
});

import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const djentCycle = 'Djent-style 17-step rhythmic displacement cycle';
const wholeTone = 'Whole tone · Five against three';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const grid = (page: Page) => page.getByRole('group', { name: 'Rhythmic grid' });

async function openStudy(page: Page, title: string) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/exercises');
  await button(page, title).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
}

test('the 17-step accent moves through eight bars of 4/4 and returns to one', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openStudy(page, djentCycle);
  await expect(page).toHaveURL(/tab=study-guitar-meshuggah/);
  const score = page.getByRole('main').getByRole('button', { name: /^Bar \d+\b/ });
  await expect(score).toHaveCount(8);
  await expect(page.getByText('4/4', { exact: true }).first()).toBeVisible();
  const slots = grid(page).locator('[data-slot]');
  await expect(slots).toHaveCount(16);
  await expect(grid(page).locator('[data-slot][data-accent=true]')).toHaveCount(1);
  await assertLayoutAndControlGeometry(page, djentCycle);

  const speedSlider = page.getByRole('slider', { name: 'Speed' });
  await speedSlider.fill('150');
  await expect(speedSlider).toHaveAttribute('aria-valuetext', /150 percent.*132 BPM/);
  await button(page, 'Play').click();
  for (const bar of [0, 1, 7, 0]) {
    await expect(score.nth(bar)).toHaveAttribute('aria-current', 'true', { timeout: 16000 });
    await expect(slots.nth(bar)).toHaveAttribute('data-accent', 'true');
  }
  await button(page, 'Stop').click();

  await button(page, 'Edit').click();
  await button(page, 'Edit tab').click();
  const editor = page.getByRole('dialog', { name: 'Edit tab' });
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor).toHaveCount(0);

  await gotoAppRoute(page, '#/statistics');
  await page.getByRole('combobox', { name: 'Source' }).selectOption('exercise');
  const entry = page.getByRole('listitem').filter({ hasText: djentCycle });
  await expect(entry).toContainText('132 BPM');
  await expect(entry).toContainText('Repetitions 1');
  await expect(entry).not.toContainText(/accuracy|misses|score/i);
  errors.assertClean();
});

test('five against three accents each third quintuplet step and transposes after the echo', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openStudy(page, wholeTone);
  await expect(page).toHaveURL(/tab=study-guitar-five-against-three/);
  await expect(page.getByText('3/4', { exact: true })).toBeVisible();
  await expect(page.getByText('C Whole Tone', { exact: true })).toBeVisible();
  const slots = grid(page).locator('[data-slot]');
  await expect(slots).toHaveCount(15);
  const accents = grid(page).locator('[data-slot][data-accent=true]');
  expect(await accents.evaluateAll(nodes => nodes.map(node => Number(node.getAttribute('data-slot')))))
    .toEqual([0, 3, 6, 9, 12]);
  await assertLayoutAndControlGeometry(page, wholeTone, { maxSelectHeightPx: 50 });
  await button(page, 'Controls').click();
  await page.getByLabel('Tempo (BPM) · 1/4').fill('120');
  await button(page, 'Hide').click();
  await button(page, 'Play').click();
  await expect(page.getByText('Listen', { exact: true })).toBeVisible();
  await expect(page.getByText('Play it back', { exact: true })).toBeVisible();
  await expect(page.getByText('C Whole Tone', { exact: true })).toBeVisible();
  await expect(page.getByText(/^(C♯|D♭) Whole Tone$/)).toBeVisible();
  await expect(page.getByText('Listen', { exact: true })).toBeVisible();
  await button(page, 'Stop').click();
  errors.assertClean();
});

test('the pulse and chart fit both phone orientations', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openStudy(page, djentCycle);
  for (const title of [djentCycle, wholeTone]) {
    if (title === wholeTone) {
      await button(page, 'Change exercise').click();
      await page.getByRole('dialog').getByRole('button', { name: title, exact: true }).click();
    }
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(title);
    for (const [width, height] of [[390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await expect(grid(page)).toBeVisible();
      expect(await heading.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await assertLayoutAndControlGeometry(page, title, { maxSelectHeightPx: 50 });
      expect(await grid(page).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
  }
  errors.assertClean();
});

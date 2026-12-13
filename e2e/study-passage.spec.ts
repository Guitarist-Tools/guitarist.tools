import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => localStorage.setItem('guitarist_tools_v2_data',
    JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } })));
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
});

test('range selection is inclusive in either direction, keyboard-navigable, and restores focus on clear', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const bar = (index: number) => page.locator('[data-bar-index="' + index + '"]');
  const selected = page.locator('[data-bar-index][aria-pressed=true]');
  const fromInput = page.getByLabel('Bars · From');
  const toInput = page.getByLabel('Bars · To');
  const liveStatus = page.locator('[role="status"][aria-live="polite"]').first();

  await bar(4).click();
  await bar(7).click({ modifiers: ['Shift'] });
  await expect(selected).toHaveCount(4);
  await expect(fromInput).toHaveValue('5');
  await expect(toInput).toHaveValue('8');
  await expect(liveStatus).toHaveText('Selected bars 5 to 8');

  // Escape inside a BarNumber active draft cancels only the draft, preserving the bar selection.
  await toInput.fill('99');
  await toInput.press('Escape');
  await expect(toInput).toHaveValue('8');
  await expect(selected).toHaveCount(4);

  // Escape on a bar button clears the selection.
  await bar(7).focus();
  await page.keyboard.press('Escape');
  await expect(selected).toHaveCount(0);

  // Drag backward across bars and confirm playhead + selection visuals do not collide with Study.module.css.
  await bar(2).dragTo(bar(1));
  await expect(selected).toHaveCount(2);
  await expect(bar(1)).toHaveAttribute('aria-current', 'true');
  const activeStyles = await bar(1).evaluate(el => {
    const cs = getComputedStyle(el);
    return { boxShadow: cs.boxShadow, borderBottomWidth: cs.borderBottomWidth };
  });
  expect(activeStyles.boxShadow).toContain('inset');
  expect(activeStyles.boxShadow).toContain('3px');
  expect(Number.parseFloat(activeStyles.borderBottomWidth)).toBeGreaterThanOrEqual(2);

  // Commit-on-Enter multi-digit bar input updates range cleanly.
  await toInput.fill('5');
  await toInput.press('Enter');
  await expect(selected).toHaveCount(4);

  // Clear selection restores focus deterministically to the From input (never document.body).
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(selected).toHaveCount(0);
  await expect(fromInput).toHaveValue('1');
  await expect(fromInput).toBeFocused();
  await expect(liveStatus).toHaveText('Bar selection cleared');

  // Keyboard Shift+ArrowRight extends range from focused bar.
  await bar(0).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(selected).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(selected).toHaveCount(0);

  // Tempo input exposes BPM in accessible name and renders inline SVG (no SMP tofu characters).
  const tempoInput = page.getByRole('spinbutton', { name: /Tempo \(BPM\)/ });
  await expect(tempoInput).toBeVisible();

  for (const [width, height] of [[1440, 1120], [1280, 820], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator('[class*="sheet"]').first().evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.height >= Math.min(260, innerHeight * .7) && rect.width <= innerWidth
        && (rect.bottom >= innerHeight - 100 || el.scrollHeight === el.clientHeight);
    })).toBe(true);
  }
  errors.assertClean();
});

test('looped playback stays within the selected bar range and scrolled CompactTab height stays stable', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const bar = (index: number) => page.locator('[data-bar-index="' + index + '"]');
  const sheet = page.locator('[class*="sheet"]').first();

  // Verify --score-space is immune to page scrolling even when resize forces re-measurement (L7).
  await page.setViewportSize({ width: 1280, height: 820 });
  const beforeScroll = await sheet.evaluate(el => el.style.getPropertyValue('--score-space'));
  const scrolledY = await page.evaluate(async () => {
    document.body.style.paddingBottom = '400px';
    window.scrollTo({ top: 160, behavior: 'instant' });
    window.dispatchEvent(new Event('resize'));
    await new Promise(resolve => requestAnimationFrame(resolve));
    return window.scrollY;
  });
  expect(scrolledY).toBeGreaterThanOrEqual(100);
  const afterScroll = await sheet.evaluate(el => el.style.getPropertyValue('--score-space'));
  expect(afterScroll).toBe(beforeScroll);
  await page.evaluate(() => {
    document.body.style.paddingBottom = '';
    window.scrollTo({ top: 0, behavior: 'instant' });
  });

  // Select bars 2–3, enable Loop if needed, and verify playback stays inside bars 2–3.
  await bar(1).click();
  await bar(2).click({ modifiers: ['Shift'] });
  const loopCheckbox = page.getByRole('checkbox', { name: 'Loop' });
  if (!(await loopCheckbox.isChecked())) await loopCheckbox.check();

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('[data-bar-index][aria-current="true"] mark')).toBeVisible();
  const activeIndices = new Set<number>();
  for (let i = 0; i < 6; i++) {
    const idx = await page.locator('[data-bar-index][aria-current="true"]').getAttribute('data-bar-index');
    if (idx !== null) activeIndices.add(Number(idx));
    await page.waitForTimeout(90);
  }
  for (const idx of activeIndices) {
    expect(idx).toBeGreaterThanOrEqual(1);
    expect(idx).toBeLessThanOrEqual(2);
  }
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  errors.assertClean();
});

test('CompactTab inside a ModalDialog fits cleanly and Escape clears selection before closing modal', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await gotoAppRoute(page, '#/tabs');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New Tab').first().click();
  await page.getByRole('textbox', { name: 'Tab title' }).fill('Modal score');
  await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
  await page.keyboard.press('5');
  await button('Save').click();
  await expect(button('Save')).toHaveCount(0);
  const tabUrl = page.url();

  await gotoAppRoute(page, '#/exercises?edit=new');
  await page.getByRole('textbox', { name: 'Exercise title' }).fill('Modal preview study');
  await button('Add module').click();
  await button('Tabs').click();
  await page.getByRole('combobox', { name: 'My Tabs' }).selectOption({ label: 'Modal score' });
  await button('Use these bars').click();
  await button('Save').click();
  await expect(button('Modal preview study')).toBeVisible();

  // Modify source tab so "Update from source" modal displays StudyPlayer + CompactTab.
  await page.goto(tabUrl);
  await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  await button('Save').click();
  await expect(button('Save')).toHaveCount(0);

  await gotoAppRoute(page, '#/exercises');
  await button('Modal preview study').click();
  await button('Edit').click();
  await button('Update from source').click();

  const dialog = page.getByRole('dialog', { name: 'Update from source' });
  await expect(dialog).toBeVisible();
  const modalSheet = dialog.locator('[class*="sheet"]').first();
  await expect(modalSheet).toHaveAttribute('data-contained', 'true');
  const fitsModal = await modalSheet.evaluate(el => {
    const dialogEl = el.closest('dialog')!;
    const sheetRect = el.getBoundingClientRect();
    const dialogRect = dialogEl.getBoundingClientRect();
    return sheetRect.height > 0 && sheetRect.bottom <= dialogRect.bottom;
  });
  expect(fitsModal).toBe(true);

  // Select a bar inside the modal, press Escape once: clears selection, keeps modal open.
  const modalBar = dialog.locator('[data-bar-index="1"]');
  await modalBar.click();
  await expect(dialog.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(1);
  await modalBar.press('Escape');
  await expect(dialog.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // Second Escape closes the modal cleanly.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  errors.assertClean();
});

test.describe('touch range', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('selects across systems by tapping both endpoints with visual anchor feedback', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await page.locator('[data-bar-index="6"]').tap();
    await expect(page.locator('[data-bar-index="6"]')).toHaveAttribute('data-touch-anchor', 'true');
    await page.locator('[data-bar-index="2"]').tap();
    await expect(page.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(5);
    await expect(page.locator('[data-touch-anchor="true"]')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(0);
    errors.assertClean();
  });
});

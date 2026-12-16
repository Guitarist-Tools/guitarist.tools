import { expect, test, type Locator, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function editTab(page: Page, slug: string) {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await initTheme(page, 'dark');
  await page.addInitScript(() => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  await gotoAppRoute(page, '#/exercises?edit=study-guitar-' + slug);
  await page.getByRole('button', { name: 'Edit tab', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit tab' });
  const canvas = dialog.getByRole('application');
  const staffs = canvas.locator('[data-bar-staff]');
  await expect(staffs.first()).toBeVisible();
  await expect.poll(() => canvas.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  return { dialog, canvas, staffs, errors };
}

async function checkLegato(staff: Locator) {
  const notes = staff.locator('button[aria-label*="fret"]');
  await expect(notes).toHaveCount(8);
  await expect(notes.locator('sup')).toHaveCount(8);
  await expect(staff.locator('svg text')).toHaveText(['H', 'H', 'P', 'H', 'P', 'P']);
  const geometry = await staff.evaluate(el => {
    const rects = (selector: string) => [...el.querySelectorAll(selector)].map(node => node.getBoundingClientRect());
    const notes = rects('button[aria-label*="fret"] > span').sort((a, b) => a.left - b.left);
    const fingers = rects('sup');
    const slurs = rects('svg path');
    const overlaps = slurs.some(arc => [...notes, ...fingers].some(note =>
      arc.left < note.right && arc.right > note.left && arc.top < note.bottom && arc.bottom > note.top));
    return {
      overlaps,
      fretHeight: Math.min(...notes.map(note => note.height)),
      fingerHeight: Math.min(...fingers.map(finger => finger.height)),
      noteSpacing: Math.min(...notes.slice(1).map((note, i) => note.left - notes[i]!.left)),
    };
  });
  expect(geometry.overlaps).toBe(false);
  expect(geometry.fretHeight).toBeGreaterThanOrEqual(16);
  expect(geometry.fingerHeight).toBeGreaterThanOrEqual(10);
  expect(geometry.noteSpacing).toBeGreaterThanOrEqual(30);
}

test('the exercise editor spreads a single eight-note passage across the dialog', async ({ page }) => {
  const { dialog, canvas, staffs, errors } = await editTab(page, 'articulation');
  await expect(staffs).toHaveCount(2);
  await checkLegato(staffs.last());
  await staffs.first().getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Bar' }).click();
  await expect(staffs).toHaveCount(1);
  const width = await canvas.evaluate(el => el.clientWidth);
  expect(await staffs.first().evaluate(el => el.clientWidth)).toBeGreaterThan(width * 0.9);
  await checkLegato(staffs.first());
  await staffs.first().getByRole('button', { name: /^Bar 1, step 8, string B,/ }).click();
  await page.keyboard.press('6');
  await expect(staffs.first().getByRole('button', { name: 'Bar 1, step 8, string B, fret 6' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply update' }).click();
  await expect(dialog).toBeHidden();
  errors.assertClean();
});

test('eight dense bars wrap into four full rows in a desktop exercise', async ({ page }) => {
  const { canvas, staffs, errors } = await editTab(page, 'meshuggah');
  await expect(staffs).toHaveCount(8);
  const width = await canvas.evaluate(el => el.clientWidth);
  const bars = await staffs.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()));
  expect(new Set(bars.map(rect => rect.top)).size).toBe(4);
  for (const rect of bars) expect(rect.width).toBeGreaterThan(width * 0.4);
  const last = staffs.last().locator('button[aria-label*="fret"]').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toHaveCSS('font-size', '18px');
  errors.assertClean();
});

test('pressing Escape on nested MeterSectionDialog keeps Edit tab open and restores focus to time signature', async ({ page }) => {
  const { dialog, canvas, errors } = await editTab(page, 'articulation');
  await canvas.focus();
  await canvas.press('Control+a');
  const meter = dialog.getByRole('combobox', { name: 'Measure time signature' });
  await meter.focus();
  await meter.selectOption('7/4');

  const choice = page.getByRole('dialog', { name: 'Change to 7/4 · Bars 1–2' });
  await expect(choice).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(choice).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(meter).toHaveValue('4/4');
  await expect(meter).toBeFocused();
  errors.assertClean();
});

test.describe('phone exercise meter', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

  test('selects all bars by touch and carries eighth notes through a section in 7/4', async ({ page }) => {
    const { dialog, staffs, errors } = await editTab(page, 'articulation');
    await dialog.getByRole('button', { name: /Controls/i }).tap();
    await dialog.getByRole('tab', { name: /More/i }).tap();
    await dialog.getByRole('button', { name: /Commands/i }).tap();
    await page.getByRole('option', { name: /Select all bars/i }).tap();
    await dialog.getByRole('tab', { name: /Playback/i }).tap();
    const meter = dialog.getByRole('combobox', { name: 'Measure time signature' });
    await meter.selectOption('7/4');
    const choice = page.getByRole('dialog', { name: 'Change to 7/4 · Bars 1–2' });
    await choice.getByRole('radio', { name: 'Continuous' }).tap();
    const apply = choice.getByRole('button', { name: 'Apply', exact: true });
    expect(await apply.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      return rect.bottom < nav.top && el.contains(document.elementFromPoint(
        rect.x + rect.width / 2, rect.y + rect.height / 2,
      ));
    })).toBe(true);
    await apply.tap();
    await expect(meter).toHaveValue('7/4');
    await dialog.getByRole('button', { name: 'Hide', exact: true }).tap();
    await expect(staffs.first().locator('button[aria-label*="fret"]')).toHaveCount(14);
    await expect(staffs.last().locator('button[aria-label*="fret"]')).toHaveCount(2);
    await expect(staffs.first().locator('svg text').filter({ hasText: 'Hammer-ons' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Apply update' }).tap();
    await expect(dialog).toBeHidden();
    errors.assertClean();
  });
});

test.describe('phone exercise editing', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const [slug, count] of [['articulation', 2], ['meshuggah', 8]] as const) {
    test(slug + ' fits a bar per row without horizontal scrolling', async ({ page }) => {
      const { dialog, staffs, errors } = await editTab(page, slug);
      await expect(staffs).toHaveCount(count);
      const bars = await staffs.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()));
      expect(new Set(bars.map(rect => rect.top)).size).toBe(count);
      for (const rect of bars) expect(rect.width).toBeGreaterThan(240);
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      const last = staffs.last();
      await last.scrollIntoViewIfNeeded();
      if (slug === 'articulation') await checkLegato(last);
      const cell = last.locator('button[aria-label*="fret"]').last();
      await expect(cell).toHaveCSS('font-size', '18px');
      await cell.tap();
      errors.assertClean();
    });
  }
});

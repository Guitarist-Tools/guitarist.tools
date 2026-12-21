import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function openChart(page: Page, instrument: 'guitar' | 'bass', rig = false) {
  await stubExternalNetwork(page);
  await page.addInitScript(({ instrument, rig }) => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, globalRigEnabled: rig, workspaceMode: { instrument, profile: 'advanced' },
    }));
  }, { instrument, rig });
  await gotoAppRoute(page, '#/exercises?tab=study-' + instrument + '-giant-steps');
  const chart = page.getByRole('group', { name: 'Chord chart' });
  const view = page.getByRole('combobox', { name: 'Chord chart' });
  return { chart, view, changes: chart.getByRole('button') };
}

test('the staff follows Chord TAB selection without duplicating the fingerings or adding rhythm', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const { chart, view, changes } = await openChart(page, 'guitar');
  const tab = page.getByRole('checkbox', { name: 'Chord TAB' });
  await tab.check();
  await expect(changes.first().locator('[data-start-fret]')).toBeVisible();
  await view.selectOption({ label: 'Treble staff' });
  await expect(changes).toHaveCount(26);
  await expect(changes.first()).toHaveAccessibleName('Bar 1 · Bmaj7 · B2 D♯3 F♯3 A♯4');
  await expect(chart.locator('.abcjs-note')).toHaveCount(26);
  await expect(chart.locator('.abcjs-bar')).toHaveCount(16);
  await expect(chart.locator('.abcjs-stem, .abcjs-time-signature, [data-start-fret]')).toHaveCount(0);
  await changes.nth(2).click();
  await expect(page.locator('[data-bar-index="1"]')).toHaveAttribute('aria-current', 'true');
  await view.selectOption({ label: 'Grand staff' });
  await expect(chart.locator('.abcjs-clef')).toHaveCount(2);
  await expect(changes.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await tab.uncheck();
  await expect(chart.locator('.abcjs-clef')).toHaveCount(2);
  await view.selectOption({ label: 'Fingerings' });
  await expect(changes.nth(2).locator('[data-start-fret]')).toBeVisible();
  await expect(changes.nth(2)).toHaveAttribute('aria-pressed', 'true');
  errors.assertClean();
});

test('bass uses its own grips and octave-down clef', async ({ page }) => {
  const { chart, view, changes } = await openChart(page, 'bass');
  await view.selectOption({ label: 'Bass staff' });
  await expect(changes.first()).toHaveAccessibleName('Bar 1 · Bmaj7 · B1 F♯2 A♯2 D♯3');
  await expect(chart.locator('.abcjs-clef')).toHaveCount(1);
  await expect(chart.locator('.abcjs-note')).toHaveCount(26);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test('last grand staff chord stays above navigation with the rig bar open', async ({ page }) => {
    const { chart, view, changes } = await openChart(page, 'guitar', true);
    await expect(page.getByRole('region', { name: /Global rig/i })).toBeVisible();
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    const drawer = page.locator('[data-study-controls-drawer]');
    await drawer.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect.poll(() => view.evaluate(select => {
      const rect = select.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      return window.scrollY === 0 && rect.bottom < nav.getBoundingClientRect().top &&
        select.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
    await view.selectOption({ label: 'Grand staff' });
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(chart.locator('.abcjs-clef')).toHaveCount(2);
    await assertLayoutAndControlGeometry(page, 'Grand staff on phone', { maxSelectHeightPx: 44 });
    await chart.evaluate(node => {
      const card = node.closest('[data-study-sticky-host]')!.firstElementChild!;
      card.scrollTop = card.scrollHeight;
      node.scrollLeft = node.scrollWidth;
    });
    await expect.poll(() => changes.last().evaluate(button => {
      const rect = button.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      return window.scrollY === 0 && rect.bottom < nav.getBoundingClientRect().top &&
        button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 8));
    })).toBe(true);
    await changes.last().click();
    await expect(changes.last()).toHaveAttribute('aria-pressed', 'true');
  });
});

test('a short progression can show the staff without Chord TAB', async ({ page }) => {
  const { chart, view, changes } = await openChart(page, 'guitar');
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-comping');
  await expect(page.getByRole('checkbox', { name: 'Chord TAB' })).not.toBeChecked();
  await view.selectOption({ label: 'Treble staff' });
  await expect(changes).toHaveCount(3);
  await expect(chart.locator('.abcjs-note')).toHaveCount(3);
  await changes.nth(1).click();
  await view.selectOption({ label: 'Fingerings' });
  await expect(page.getByRole('button', { name: /^F7 / })).toHaveAttribute('aria-pressed', 'true');
});

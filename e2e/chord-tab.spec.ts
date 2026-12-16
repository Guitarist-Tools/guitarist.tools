import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, gotoAppRoute, stubExternalNetwork } from './helpers';

test('the editor keeps Chord TAB independent from the chart and from authored tablature', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      guitarTuning: { stringCount: 7, presetId: '7-bb-standard', midiNotes: [63,58,54,49,44,39,34] },
    }));
  });
  await gotoAppRoute(page, '#/exercises');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const chordTab = page.getByRole('checkbox', { name: 'Chord TAB' });
  const copy = button('Copy to new TAB exercise');
  await button('New exercise').click();
  await button('Chord progression').click();
  await chordTab.check();
  await expect(copy).toBeDisabled();
  await expect(page.getByText('Choose a shape for C before copying.')).toBeVisible();

  await page.getByRole('combobox', { name: 'Template' }).selectOption('study-guitar-giant-steps');
  const confirmation = page.getByRole('dialog');
  await confirmation.getByRole('button', { name: 'Apply update' }).click();
  await chordTab.check();
  await page.getByLabel('Show chord chart').uncheck();
  await page.getByLabel('Exercise title', { exact: true }).fill('Chord view');
  await button('Save').first().click();
  await button('Chord view').click();
  await page.reload();
  await expect(chordTab).toBeChecked();
  await expect(page.getByRole('group', { name: 'Chord chart' })).toHaveCount(0);
  const firstBar = page.locator('[data-bar-index="0"]');
  await expect(firstBar.locator('svg text').filter({ hasText: 'Bmaj7' })).toBeVisible();
  await expect(firstBar.locator('[data-fret]').first()).toHaveAttribute('data-fret', '7');
  await copy.click();
  await confirmation.getByLabel('Exercise title').fill('Independent TAB');
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(chordTab).toBeChecked();
  await gotoAppRoute(page, '#/exercises');
  await button('Independent TAB').click();
  await expect(chordTab).toHaveCount(0);
  await expect(firstBar.locator('svg text').filter({ hasText: 'Bmaj7' })).toBeVisible();
  await button('Edit').click();
  await expect(button('Edit tab')).toBeVisible();
});

test.describe('phone', () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test('the chord score wraps and its copy control stays above navigation', async ({ page }) => {
    await stubExternalNetwork(page);
    await page.addInitScript(() => {
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
        version: 2, globalRigEnabled: true, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      }));
    });
    await gotoAppRoute(page, '#/exercises?tab=study-guitar-giant-steps');
    await page.getByRole('checkbox', { name: 'Chord TAB' }).check();
    const copy = page.getByRole('button', { name: 'Copy to new TAB exercise' });
    await expect(copy).toBeEnabled();
    await assertLayoutAndControlGeometry(page, 'Chord TAB on phone', { maxSelectHeightPx: 44 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => copy.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      return rect.bottom < nav.getBoundingClientRect().top &&
        button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
    const rows = page.locator('[data-bar-index]');
    await expect(rows).toHaveCount(16);
    expect(await rows.evaluateAll(bars => bars.every(bar => {
      const labels = [...bar.querySelectorAll('svg text')].map(label => label.getBoundingClientRect());
      const rect = bar.getBoundingClientRect();
      return labels.every((label, i) => label.left >= rect.left && label.right <= rect.right &&
        (i === 0 || labels[i - 1]!.right <= label.left));
    }))).toBe(true);
  });
});

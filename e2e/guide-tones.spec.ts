import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function openGuideTones(page: Page) {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const tuning = { stringCount: 6, presetId: '6-drop-d', midiNotes: [64, 59, 55, 50, 45, 38] };
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, guitarTuning: tuning,
      chordSequences: [{
        id: 'saved', name: 'Saved changes', tuning, key: null,
        chords: ['m7', '7', 'maj7'].map((quality, index) => ({
          id: String(index), spec: { rootPc: [4, 9, 2][index], quality, inversion: 0, spacing: 'any' },
          frets: null, overlay: null,
        })),
      }],
    }));
  });
  await gotoAppRoute(page, '#/exercises?tab=guide-tones');
  await expect(page.getByRole('heading', { name: 'Guide Tones Through Changes' })).toBeVisible();
}

for (const theme of ['dark', 'light'] as const) {
  test(`Guide Tones highlights thirds and sevenths through a grouped meter (${theme})`, async ({ page }) => {
    await initTheme(page, theme);
    await openGuideTones(page);
    await expect(page.getByText('3+2+2')).toBeVisible();
    await expect(page.getByText('F · C', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /G7/ }).click();
    await expect(page.getByText('B · F', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Cmaj7/ }).click();
    await expect(page.getByText('E · B', { exact: true })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/accuracy|missed|streak|CAGED/i);
    for (const [width, height] of [[1280, 820], [390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await assertLayoutAndControlGeometry(page, `Guide Tones ${width}`, { maxSelectHeightPx: 50 });
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    }
  });
}

test('a saved Guide Tones duplicate retains transposition and a saved chord sequence', async ({ page }) => {
  await openGuideTones(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Library').click();
  await button('More actions · Guide Tones Through Changes').click();
  await button('Duplicate').click();
  await page.getByLabel('Exercise title').fill('Sevenths practice');
  await page.getByLabel('Saved sequences').selectOption('saved');
  const playback = page.locator('summary').filter({ hasText: 'Playback and sequence' });
  const transpose = page.getByRole('group', { name: 'Transpose', exact: true });
  const keyChange = page.getByRole('group', { name: 'Key change', exact: true });
  await playback.click();
  await transpose.getByRole('combobox', { name: 'Semitones' }).selectOption('2');
  await transpose.getByRole('radio', { name: 'Down' }).click();
  await keyChange.getByRole('combobox', { name: 'Semitones' }).selectOption('0');
  await button('Save').click();
  await button('Sevenths practice').click();
  await expect(page.getByText('Dm7', { exact: true })).toBeVisible();
  await expect(page.getByText('G7', { exact: true })).toBeVisible();
  await expect(page.getByText('Cmaj7', { exact: true })).toBeVisible();
  await button('Edit').click();
  await playback.click();
  await expect(transpose.getByRole('combobox', { name: 'Semitones' })).toHaveValue('2');
  await expect(transpose.getByRole('radio', { name: 'Down' })).toBeChecked();
  await expect(page.getByLabel('Saved sequences')).toHaveValue('saved');
  await expect(keyChange.getByRole('combobox', { name: 'Semitones' })).toHaveValue('0');
});

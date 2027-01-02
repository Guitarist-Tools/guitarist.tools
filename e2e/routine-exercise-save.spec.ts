import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, chooseSavedRoutine, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    // Exercise the audio clock without connecting to the speakers.
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) return args[0];
      return Reflect.apply(connect, this, args);
    } as typeof AudioNode.prototype.connect;
    const key = 'guitarist_tools_v2_data';
    if (localStorage.getItem(key)) return;
    const studyId = 'study-guitar-displacement';
    const block = {
      mode: 'timer', category: 'custom', title: 'Rhythmic Displacement', exerciseId: studyId,
      libraryExerciseId: studyId, durationMin: 5, defaultBpm: 96, useBlockTempo: true,
      subdivision: 1, beatsPerBar: 4, cues: [],
      widget: { type: 'study', studyId, revision: studyId + '-v2', instrument: 'guitar' },
    };
    localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, globalRigEnabled: true,
      customWorkouts: [{ id: 'practice', name: 'Morning practice', blocks: [
        { ...block, id: 'follow' },
        { ...block, id: 'custom', defaultBpm: 60 },
        { ...block, id: 'detached', libraryExerciseId: undefined, title: 'Detached' },
      ] }],
    }));
  });
});

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tempo = page.getByLabel('Tempo (BPM) · 1/4', { exact: true });
  const normal = page.getByRole('combobox', { name: 'Normal', exact: true });
  const steps = page.getByTestId('session-header').locator('nav button');
  const save = button('Save to exercise');
  return { button, tempo, normal, steps, save };
}

test('save keeps the timer running, follows the exercise across steps and protects a custom start', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const { button, tempo, normal, steps, save } = controls(page);
  await gotoAppRoute(page, '#/session/practice');
  await expect(tempo).toHaveValue('96');
  await button('Metronome').click();
  await expect(save).toHaveCount(0);
  await button('Increase tempo by 5 BPM').click();
  await button('Decrease tempo by 5 BPM').click();
  await expect(save).toHaveCount(0);
  await normal.selectOption('clave-low');
  await button('Increase tempo by 5 BPM').click();
  await expect(page.getByText('96 → 101 BPM · Clave Low')).toBeVisible();
  await button('Count-In').click();
  await button('Play').click();
  await save.press('Enter');
  await expect(button('Undo')).toBeFocused();
  await expect(button('Pause')).toHaveCount(2);
  await expect(tempo).toHaveValue('101');
  await button('Stop').click();
  await button('Undo').press('Enter');
  await expect(save).toBeFocused();
  await save.click();
  await expect(button('Undo')).toBeVisible();
  await steps.nth(1).click();
  await expect(tempo).toHaveValue('60');
  await expect(normal).toHaveValue('clave-low');
  await expect(button('Count-In')).toHaveAttribute('aria-pressed', 'false');
  await normal.selectOption('clave-warm');
  await save.click();
  await expect(button('Undo')).toBeVisible();
  await steps.first().click();
  await expect(tempo).toHaveValue('101');
  await expect(normal).toHaveValue('clave-warm');
  await steps.nth(2).click();
  await button('Increase tempo by 5 BPM').click();
  await expect(save).toHaveCount(0);

  await page.reload();
  await expect(tempo).toHaveValue('101');
  await expect(normal).toHaveValue('clave-warm');
  await steps.nth(1).click();
  await expect(tempo).toHaveValue('60');
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-displacement');
  await expect(tempo).toHaveValue('101');
  await expect(normal).toHaveValue('clave-warm');
  errors.assertClean();
});

test('a custom exercise follows library edits and saves practice changes without leaving its routine', async ({ page }) => {
  const { button, tempo, normal, save } = controls(page);
  await gotoAppRoute(page, '#/exercises');
  await button('New exercise').click();
  await page.getByLabel('Exercise title').fill('Custom click');
  await button('Metronome').click();
  await button('Save').first().click();
  await button('More actions · Custom click').click();
  await button('Add to workout').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Saved Routines').selectOption({ label: 'New Routine' });
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await button('More actions · Custom click').click();
  await button('Edit').click();
  await page.locator('summary').filter({ hasText: 'Arrangement' }).click();
  await page.getByLabel('Tempo (BPM)', { exact: true }).fill('112');
  await button('Save').first().click();
  await expect(button('Custom click')).toBeVisible();
  await gotoAppRoute(page, '#/workouts');
  await chooseSavedRoutine(page, 'Custom click');
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(tempo).toHaveValue('112');
  await normal.selectOption('clave-african');
  await button('Increase tempo by 5 BPM').click();
  await save.click();
  await expect(button('Undo')).toBeVisible();
  await gotoAppRoute(page, '#/exercises');
  await button('Custom click').click();
  await expect(tempo).toHaveValue('117');
  await expect(normal).toHaveValue('clave-african');
});

test('Builder can pin the current BPM and return to the latest exercise tempo', async ({ page }) => {
  const { button, tempo, save } = controls(page);
  await gotoAppRoute(page, '#/workouts?id=practice');
  const configure = page.getByRole('button', { name: /Configure/ }).first();
  const dialog = page.getByRole('dialog');
  const override = dialog.getByRole('checkbox', { name: 'Override exercise tempo' });
  await configure.click();
  await override.check();
  await button('Save').click();
  await expect(dialog).toHaveCount(0);
  await gotoAppRoute(page, '#/session/practice');
  await button('Increase tempo by 5 BPM').click();
  await expect(page.getByText(/This step keeps its custom tempo of 96 BPM/)).toBeVisible();
  await save.click();
  await expect(button('Undo')).toBeVisible();
  await page.reload();
  await expect(tempo).toHaveValue('96');
  await gotoAppRoute(page, '#/workouts?id=practice');
  await configure.click();
  await override.uncheck();
  await expect(dialog.getByLabel('Default tempo (BPM)')).toHaveValue('101');
  await button('Save').click();
  await expect(dialog).toHaveCount(0);
  await gotoAppRoute(page, '#/session/practice');
  await expect(tempo).toHaveValue('101');
});

for (const theme of ['dark', 'light'] as const) {
  test(`linked exercise save controls reflow and pass accessibility checks in ${theme} mode`, async ({ page }) => {
    await initTheme(page, theme);
    await gotoAppRoute(page, '#/session/practice');
    const { button, save } = controls(page);
    await button('Increase tempo by 5 BPM').click();
    for (const [width, height] of [[1280, 820], [820, 900]] as const) {
      await page.setViewportSize({ width, height });
      await assertLayoutAndControlGeometry(page, 'Save to exercise');
      await expect(save).toBeInViewport({ ratio: 1 });
      const box = await save.boundingBox();
      const log = await button('Log 101').boundingBox();
      expect(Math.abs(box!.y + box!.height / 2 - log!.y - log!.height / 2)).toBeLessThanOrEqual(2);
    }
    const audit = await new AxeBuilder({ page }).include('[data-study-sticky-host]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(audit.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });
}

test.describe('phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  test('saving from Controls clears navigation and ignores a ramp seek', async ({ page }) => {
    const { button, save, tempo } = controls(page);
    await gotoAppRoute(page, '#/session/practice');
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByTestId('session-header')).toBeVisible();
    await button('Controls').tap();
    await button('Metronome').tap();
    await page.getByRole('switch', { name: 'Tempo ramp' }).check();
    await page.getByLabel('Start (BPM)').fill('70');
    const slider = page.getByLabel('Start at ramp step');
    await slider.press('ArrowRight');
    await expect(tempo).toHaveValue('75');
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => slider.evaluate(el => {
      const drawer = el.closest('[data-study-controls-drawer]')!;
      drawer.scrollTop = drawer.scrollHeight;
      const bounds = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      return window.scrollY === 0 && bounds.bottom < nav.top && el.contains(hit) &&
        drawer.scrollWidth <= drawer.clientWidth + 1;
    })).toBe(true);
    await save.tap();
    await expect(button('Undo')).toBeVisible();
    await page.reload();
    await button('Controls').tap();
    await expect(tempo).toHaveValue('70');
    await expect(save).toHaveCount(0);
  });
});

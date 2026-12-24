import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const tuning = { stringCount: 7, presetId: '7-bb-standard', midiNotes: [63, 58, 54, 49, 44, 39, 34] };
const sequence = {
  id: 'minor', name: 'Minor cadence', key: { rootPc: 6, mode: 'minor' }, tuning,
  chords: [
    { id: 'ii', spec: { rootPc: 8, quality: 'm7b5', inversion: 0, spacing: 'any' },
      frets: [null, 1, 0, 1, 0, null, null], overlay: null },
    { id: 'V', spec: { rootPc: 1, quality: '7alt', inversion: 0, spacing: 'spread' },
      frets: [null, 1, 1, 4, null, 4, 3], overlay: null },
    { id: 'i', spec: { rootPc: 6, quality: 'm7', inversion: 0, spacing: 'spread' },
      frets: [null, null, 3, 3, 1, 3, null], overlay: null },
  ],
};

async function open(page: Page, route = '#/chords', repeats = 1) {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await page.addInitScript(seq => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 2, globalRigEnabled: true, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      guitarTuning: seq.tuning, chordSequences: [seq],
    }));
  }, {
    ...sequence,
    chords: Array.from({ length: repeats }, (_, i) =>
      sequence.chords.map(chord => ({ ...chord, id: chord.id + i }))).flat(),
  });
  await gotoAppRoute(page, route);
  const panel = page.getByRole('dialog', { name: /Voicings ·/ });
  const show = () => page.getByRole('button', { name: 'Voicings', exact: true }).click();
  const button = (name: string) => panel.getByRole('button', { name, exact: true });
  return { errors, show, panel, button };
}

async function expectAccessible(page: Page) {
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(audit.violations).toEqual([]);
}

async function expectAlignedVoicings(panel: Locator, axis: 'left' | 'top') {
  const comparison = panel.getByRole('region', { name: 'Voicings', exact: true });
  const rows = await comparison.locator('section').evaluateAll((sections, edge) =>
    sections.map(section => Array.from(section.querySelectorAll('[role=img]'),
      diagram => Math.round(diagram.parentElement!.getBoundingClientRect()[edge]))), axis);
  expect(rows[0]).toHaveLength(12);
  expect(rows.length).toBeGreaterThan(1);
  for (const row of rows.slice(1)) expect(row).toEqual(rows[0]);
  expect(await panel.evaluate(dialog => [dialog, ...dialog.querySelectorAll('[role=region]')]
    .every(region => region.scrollWidth <= region.clientWidth + 1))).toBe(true);
}

test('remembers the chord chart view across sequence previews, exercises and reloads', async ({ page }) => {
  const { errors } = await open(page);
  const view = page.getByRole('combobox', { name: 'Chord chart' });
  const chart = page.getByRole('group', { name: 'Chord chart' });
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(view).toHaveValue('fingerings');
  await view.selectOption({ label: 'Treble staff' });
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();

  await gotoAppRoute(page, '#/exercises?tab=study-guitar-giant-steps');
  await expect(view).toHaveValue('staff');
  await expect(chart.locator('.abcjs-clef')).toHaveCount(1);
  await view.selectOption({ label: 'Grand staff' });
  await page.reload();
  await expect(view).toHaveValue('grand');
  await expect(chart.locator('.abcjs-clef')).toHaveCount(2);
  await view.selectOption({ label: 'Fingerings' });
  await page.reload();
  await expect(view).toHaveValue('fingerings');
  await expect(chart.locator('[data-start-fret]').first()).toBeVisible();
  errors.assertClean();
});

test('fits twelve chords into two rows on a wide screen and aligns proposals by bar', async ({ page }) => {
  await page.setViewportSize({ width: 1855, height: 998 });
  const { errors, show, panel, button } = await open(page, '#/chords', 4);
  await show();
  const original = panel.getByRole('region', { name: 'Original' });
  const diagrams = original.getByRole('img');
  await expect(diagrams).toHaveCount(12);
  await expect(original).toBeInViewport({ ratio: 1 });
  expect(await diagrams.evaluateAll(items =>
    new Set(items.map(item => Math.round(item.getBoundingClientRect().left))).size)).toBe(6);
  await panel.getByLabel(/Lock grip · 12 /).check();
  await button('Propose variations').click();
  await expectAlignedVoicings(panel, 'left');
  await expect(panel.getByLabel(/Lock grip · 12 /)).toBeChecked();
  errors.assertClean();
});

test('compares the bass line, audits a11y, previews playback, protects draft on copy, and applies on request', async ({ page }) => {
  const { errors, show, panel, button } = await open(page);
  // Preview audition modal directly from Chords page
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const previewDialog = page.getByRole('dialog', { name: 'Minor cadence' });
  await expect(previewDialog).toBeVisible();
  await previewDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(previewDialog).not.toBeVisible();

  await show();
  await panel.getByLabel('From', { exact: true }).selectOption('3');
  await panel.getByLabel('To', { exact: true }).selectOption('6');
  for (const n of [1, 2, 7]) await button(String(n)).click();
  await button('Optimize voice leading').click();
  const row = panel.getByRole('region', { name: 'Variation 1' });
  await expect(row).toContainText('C♯7alt/G');
  await expect(row).toContainText('G♯ → G → F♯');
  await expectAccessible(page);

  // Audition a variation via Play button and verify modal opens and closes cleanly
  await button('Play · Variation 1').click();
  const auditionDialog = page.getByRole('dialog', { name: 'Minor cadence', exact: true });
  await expect(auditionDialog).toBeVisible();
  await auditionDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(auditionDialog).not.toBeVisible();

  await button('Save as new · Variation 1').click();
  const dialog = page.getByRole('dialog', { name: 'Save as new' });
  await expectAccessible(page);
  await dialog.getByRole('textbox').fill('Chromatic bass');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Original' })).not.toContainText('C♯7alt/G');

  await button('Apply · Variation 1').click();
  await expect(page.getByRole('list', { name: 'Sequence' })).toContainText('C♯7alt/G');
  await expect(page.getByRole('textbox', { name: 'Sequence' })).toHaveValue('Minor cadence');
  await expect(page.getByLabel('Open sequence').locator('option')).toContainText(['Chromatic bass']);
  errors.assertClean();
});

test('practice applies a proposal, preserves locked grips, and reset does not dirty an unmodified study', async ({ page }) => {
  const { errors, show, panel, button } = await open(page, '#/exercises?edit=new');
  await page.getByRole('button', { name: 'Chord progression', exact: true }).click();
  await page.getByLabel('Saved sequences').selectOption('minor');
  await page.getByLabel('Exercise Title').fill('Voice leading study');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Reopen the saved study to verify clicking Reset does not dirty an unmodified study
  await page.getByRole('button', { name: 'Voice leading study', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await show();
  await button('Reset').click();
  await panel.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Unsaved/i })).toHaveCount(0);

  // Re-enter edit mode to test locked grips and Apply
  await page.getByRole('button', { name: 'Voice leading study', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await show();
  await panel.getByLabel(/Lock grip · 1/).check();
  await button('Propose variations').click();
  await expect(panel.getByRole('region', { name: /Variation/ })).toHaveCount(3);
  await expect(panel.getByRole('region', { name: 'Variation 1' })).toContainText('x x 0 1 0 1 x');
  await button('Apply · Variation 1').click();
  await expect(panel).not.toBeVisible();
  errors.assertClean();
});

test('the loop, chart, saved variation and TAB copy share the same rootless grips', async ({ page }) => {
  // Keep the real Web Audio clock and scheduler, with no speaker output.
  await page.addInitScript(() => {
    AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
      apply(connect, node, args) {
        return args[0] === node.context.destination ? args[0] : Reflect.apply(connect, node, args);
      },
    });
  });
  const { errors, show, panel, button } = await open(page);
  await show();
  await panel.getByRole('combobox', { name: 'Root note' }).selectOption('rootless');
  await panel.getByLabel('Allow compatible extensions').check();
  await button('Propose variations').click();
  const row = panel.getByRole('region', { name: 'Variation 1' });
  await expect(row).toContainText('C♯7alt · Rootless');
  await expect(row).toContainText('F♯m11 · Rootless');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const player = page.getByRole('dialog', { name: sequence.name });
  const action = (name: string) => player.getByRole('button', { name, exact: true });
  await expect(player.getByRole('checkbox', { name: 'Chord TAB' })).toBeChecked();
  await player.getByLabel('Vary voicings').check();
  await player.getByLabel('Cycles per voicing').fill('1');
  await player.getByRole('spinbutton', { name: /BPM/ }).fill('300');
  const tonic = page.locator('[data-bar-index="2"]');
  await expect(tonic).toContainText('F♯m7');
  await action('Play').click();
  await expect(action('Save variation')).toBeEnabled();
  await action('Hold').click();
  await expect(action('Hold')).toHaveAttribute('aria-pressed', 'true');
  await expect(player.getByRole('group', { name: 'Chord chart' })).toContainText('F♯m11');
  await expect(tonic).toContainText('F♯m11');
  const frets = () => tonic.locator('[data-fret]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-fret')));
  expect(await frets()).toEqual(['0', '1', '1', '1']);
  await action('Save variation').click();
  await action('Pause').click();
  await action('Copy to new TAB exercise').click();
  const copy = page.getByRole('dialog', { name: 'Create exercise', exact: true });
  await copy.getByLabel('Exercise title').fill('Rootless TAB');
  await copy.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(copy).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Open sequence').locator('option')).toContainText(['Minor cadence · Variation 1']);
  await gotoAppRoute(page, '#/exercises');
  await page.getByRole('button', { name: 'Rootless TAB', exact: true }).click();
  await expect(tonic).toContainText('F♯m11');
  expect(await frets()).toEqual(['0', '1', '1', '1']);
  errors.assertClean();
});

test.describe('compact comparison', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test('preview keeps the TAB copy action reachable above navigation', async ({ page }) => {
    const { errors } = await open(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = page.getByRole('dialog', { name: sequence.name });
    await preview.getByRole('button', { name: 'Controls', exact: true }).click();
    await preview.getByLabel('Vary voicings').check();
    await preview.getByRole('button', { name: 'Hide', exact: true }).click();
    const copy = preview.getByRole('button', { name: 'Copy to new TAB exercise' });
    await copy.evaluate(node => node.scrollIntoView({ block: 'end', behavior: 'instant' }));
    await expect.poll(() => copy.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav=true]')!;
      return rect.bottom < nav.getBoundingClientRect().top &&
        node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    errors.assertClean();
  });

  test('locks and compares one proposal at a time in portrait and landscape with WCAG AA compliance', async ({ page }) => {
    const { errors, show, panel, button } = await open(page, '#/chords', 4);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await show();
    await panel.getByLabel(/Lock bass · 2 /).check();
    await button('Propose variations').click();
    await expectAccessible(page);
    await panel.getByRole('combobox', { name: 'Voicings · Propose variations' }).selectOption('1');
    await expect(panel.getByRole('region', { name: /Variation/ })).toHaveCount(1);
    await expectAlignedVoicings(panel, 'top');
    const lastLock = panel.getByLabel(/Lock grip · 12 /);
    await lastLock.evaluate(node => node.scrollIntoView({ block: 'end' }));
    await expect(lastLock).toBeInViewport();
    expect(await lastLock.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav=true]');
      return !!nav && rect.bottom < nav.getBoundingClientRect().top &&
        node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await page.setViewportSize({ width: 852, height: 393 });
    await expectAlignedVoicings(panel, 'top');
    await button('Apply · Variation 2').click();
    errors.assertClean();
  });
});

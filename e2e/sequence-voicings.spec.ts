import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const tuning = { stringCount: 7, presetId: '7-bb-standard', midiNotes: [63,58,54,49,44,39,34] };
const sequence = {
  id: 'minor', name: 'Minor cadence', key: { rootPc: 6, mode: 'minor' }, tuning,
  chords: [
    { id: 'ii', spec: { rootPc: 8, quality: 'm7b5', inversion: 0, spacing: 'any' },
      frets: [null,1,0,1,0,null,null], overlay: null },
    { id: 'V', spec: { rootPc: 1, quality: '7alt', inversion: 0, spacing: 'spread' },
      frets: [null,1,1,4,null,4,3], overlay: null },
    { id: 'i', spec: { rootPc: 6, quality: 'm7', inversion: 0, spacing: 'spread' },
      frets: [null,null,3,3,1,3,null], overlay: null },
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
  }, { ...sequence, chords: Array.from({ length: repeats }, (_, i) =>
    sequence.chords.map(chord => ({ ...chord, id: chord.id + i }))).flat() });
  await gotoAppRoute(page, route);
  const panel = page.getByRole('dialog', { name: /Voicings ·/ });
  const show = () => page.getByRole('button', { name: 'Voicings', exact: true }).click();
  const button = (name: string) => panel.getByRole('button', { name, exact: true });
  return { errors, show, panel, button };
}

test('compares the bass line, protects the draft when saving a copy, and applies on request', async ({ page }) => {
  const { errors, show, panel, button } = await open(page);
  await show();
  await panel.getByLabel('From', { exact: true }).selectOption('3');
  await panel.getByLabel('To', { exact: true }).selectOption('6');
  for (const n of [1,2,7]) await button(String(n)).click();
  await button('Optimize voice leading').click();
  const row = panel.getByRole('region', { name: 'Variation 1' });
  await expect(row).toContainText('C♯7alt/G');
  await expect(row).toContainText('G♯ → G → F♯');
  await button('Save As New').click();
  const dialog = page.getByRole('dialog', { name: 'Save As New' });
  await dialog.getByRole('textbox').fill('Chromatic bass');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Original' })).not.toContainText('C♯7alt/G');
  await button('Apply').click();
  await expect(page.getByRole('list', { name: 'Sequence' })).toContainText('C♯7alt/G');
  await expect(page.getByRole('textbox', { name: 'Sequence' })).toHaveValue('Minor cadence');
  await expect(page.getByLabel('Open sequence').locator('option')).toContainText(['Chromatic bass']);
  errors.assertClean();
});

test('practice applies a proposal to the local harmony and preserves locked grips', async ({ page }) => {
  const { errors, show, panel, button } = await open(page, '#/exercises?edit=new');
  await page.getByRole('button', { name: 'Chord progression', exact: true }).click();
  await page.getByLabel('Saved sequences').selectOption('minor');
  await show();
  await panel.getByLabel(/Lock grip · 1/).check();
  await button('Propose variations').click();
  await expect(panel.getByRole('region', { name: /Variation/ })).toHaveCount(3);
  await expect(panel.getByRole('region', { name: 'Variation 1' })).toContainText('x x 0 1 0 1 x');
  await button('Apply').first().click();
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
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const player = page.getByRole('dialog', { name: sequence.name });
  const action = (name: string) => player.getByRole('button', { name, exact: true });
  await expect(player.getByLabel('Chord TAB')).toBeChecked();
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
  expect(await frets()).toEqual(['0','1','1','1']);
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
  expect(await frets()).toEqual(['0','1','1','1']);
  errors.assertClean();
});

test.describe('compact comparison', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test('preview keeps the TAB copy action reachable above navigation', async ({ page }) => {
    const { errors } = await open(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = page.getByRole('dialog', { name: sequence.name });
    await preview.getByLabel('Vary voicings').check();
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

  test('locks and compares one proposal at a time in a shared scroller', async ({ page }) => {
    const { errors, show, panel, button } = await open(page, '#/chords', 4);
    await show();
    await panel.getByLabel(/Lock bass · 2 /).check();
    await button('Propose variations').click();
    await panel.getByRole('combobox', { name: 'Voicings' }).selectOption('1');
    await expect(panel.getByRole('region', { name: /Variation/ })).toHaveCount(1);
    const scroller = panel.getByRole('region', { name: 'Voicings', exact: true });
    const positions = await scroller.evaluate(node => {
      node.scrollLeft = node.scrollWidth;
      return Array.from(node.querySelectorAll('section'), row => row.querySelector('[role=img]')!.getBoundingClientRect().left);
    });
    expect(positions[0]).toBeCloseTo(positions[1]!, 0);
    const apply = button('Save As New');
    await apply.evaluate(node => node.scrollIntoView({block: 'end'}));
    await expect(apply).toBeInViewport();
    expect(await apply.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav=true]');
      return !!nav && rect.bottom < nav.getBoundingClientRect().top &&
        node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await button('Apply').click();
    errors.assertClean();
  });
});

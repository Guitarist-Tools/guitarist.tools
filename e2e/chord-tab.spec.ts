import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, gotoAppRoute, stubExternalNetwork } from './helpers';

async function assertWcagAA(page: Page, context: string) {
  // Exclude the pre-existing ProgressionChart strip whose aria-label order is locked by giant-steps.spec.ts.
  const results = await new AxeBuilder({ page })
    .exclude('[role="group"][aria-label="Chord chart"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious');
  const formatted = severe.map(v => {
    const sample = v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ');
    return `[${context}] ${v.impact?.toUpperCase()} ${v.id}: ${v.help} (${sample})`;
  });
  expect(formatted, `WCAG 2.1 AA violations:\n${formatted.join('\n')}`).toEqual([]);
}

async function assertLandmarkUnique(page: Page, context: string) {
  const results = await new AxeBuilder({ page })
    .withRules(['landmark-unique'])
    .analyze();
  const formatted = results.violations.map(v => {
    const sample = v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ');
    return `[${context}] ${v.id}: ${v.help} (${sample})`;
  });
  expect(formatted, `Landmark uniqueness violations:\n${formatted.join('\n')}`).toEqual([]);
}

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
  await assertWcagAA(page, 'Chord TAB desktop');
  await copy.click();
  await expect(confirmation).toBeVisible();
  await assertWcagAA(page, 'CreateTabExerciseDialog');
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

test('Chord TAB with 1-bar authored TAB uses unique landmarks and Escape inside copy dialog preserves active bar range', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  await gotoAppRoute(page, '#/exercises');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const chordTab = page.getByRole('checkbox', { name: 'Chord TAB' });

  // 1. Study displaying both Chord TAB and a 1-bar authored TAB must have unique region landmarks.
  await button('New exercise').click();
  await page.getByRole('combobox', { name: 'Template' }).selectOption('study-guitar-giant-steps');
  await button('Tabs').click();
  await chordTab.check();
  await page.getByLabel('Exercise title', { exact: true }).fill('Both TABs');
  await button('Save').first().click();
  await button('Both TABs').click();
  await expect(page.getByRole('region', { name: 'Chord TAB' })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Bars' })).toHaveCount(1);
  await assertWcagAA(page, 'Chord TAB with 1-bar authored TAB');
  await assertLandmarkUnique(page, 'Chord TAB with 1-bar authored TAB');

  // 2. Pressing Escape inside "Copy to new TAB exercise" dialog closes it without clearing an active bar range.
  await gotoAppRoute(page, '#/exercises');
  await button('New exercise').click();
  await page.getByRole('combobox', { name: 'Template' }).selectOption('study-guitar-meshuggah');
  await button('Chord progression').click();
  await page.getByRole('combobox', { name: 'Choose a shape' }).selectOption({ index: 1 });
  await chordTab.check();
  await page.getByLabel('Exercise title', { exact: true }).fill('Range Escape');
  await button('Save').first().click();
  await button('Range Escape').click();

  const loopBtn = page.getByRole('button', { name: /^Loop/ });
  if ((await loopBtn.getAttribute('aria-pressed')) === 'true') {
    await loopBtn.click();
  }
  await loopBtn.click();
  const endHandle = page.locator('[data-loop-handle="end"]');
  await endHandle.press('ArrowLeft');
  await expect(endHandle).toHaveAttribute('aria-valuetext', /^Bar 7,/);
  const clearRange = page.getByRole('button', { name: 'Clear selection' });
  await expect(clearRange).toBeVisible();

  await button('Copy to new TAB exercise').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await assertWcagAA(page, 'CreateTabExerciseDialog with active range');
  // Focus a non-input button inside the dialog so the dialog guard (not the text-input guard) is exercised.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(clearRange).toBeVisible();
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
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
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Chord TAB' }).check();
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    const copy = page.getByRole('button', { name: 'Copy to new TAB exercise' });
    await expect(copy).toBeEnabled();
    await assertWcagAA(page, 'Chord TAB phone portrait');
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
    await expect(rows.first()).toContainText('Bar 1 · 4/4');
    await expect(rows.filter({ hasText: '4/4' })).toHaveCount(1);
    expect(await rows.evaluateAll(bars => bars.every(bar => {
      const labels = [...bar.querySelectorAll('svg text')].map(label => label.getBoundingClientRect());
      const rect = bar.getBoundingClientRect();
      return labels.every((label, i) => label.left >= rect.left && label.right <= rect.right &&
        (i === 0 || labels[i - 1]!.right <= label.left));
    }))).toBe(true);
  });
});

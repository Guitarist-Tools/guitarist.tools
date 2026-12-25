import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test('Builder excludes legacy presets, supports Quick-Add, multi-select modal, and round-trips with StudyEditor', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);

  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/workouts');
  await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();

  // Quick-Add excludes Timer and tab / generic Song and adds on Enter
  const quickAdd = page.getByRole('combobox', { name: 'Quick add exercise, tab, or song…' });
  await quickAdd.fill('timer and tab');
  await expect(page.getByRole('option', { name: /^Timer and tab/i })).toHaveCount(0);
  await quickAdd.fill('harmonic heatmap');
  await quickAdd.press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: 'Harmonic Heatmap' })).toBeVisible();

  // Browse Library excludes Timer and tab and supports multi-select batch add
  await page.getByRole('button', { name: 'Browse Library', exact: true }).first().click();
  const libDialog = page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' });
  await expect(libDialog.getByRole('checkbox', { name: /^Timer and tab$/i })).toHaveCount(0);
  await expect(libDialog.getByRole('checkbox', { name: /^Song$/i })).toHaveCount(0);
  await libDialog.getByRole('checkbox', { name: 'Giant Steps · Spread voicings', exact: true }).check();
  await libDialog.getByRole('checkbox', { name: 'Rhythmic Displacement', exact: true }).check();
  await libDialog.getByRole('button', { name: 'Add Selected (2)', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Giant Steps · Spread voicings' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Rhythmic Displacement' })).toBeVisible();

  // Create new exercise from Quick-Add, assign Folder + Song module, save -> auto-adds and returns to Builder
  await quickAdd.fill('Custom Song Drill');
  await page.getByRole('option', { name: /Create “Custom Song Drill” as new exercise/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Will be added to' })).toBeVisible();
  await page.getByRole('button', { name: 'Song', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Song', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  const folderDialog = page.getByRole('dialog', { name: 'Create folder' });
  await folderDialog.getByRole('textbox').fill('Songs Study');
  await folderDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();

  await expect(page).toHaveURL(/#\/workouts\?id=/);
  const customRow = page.getByRole('listitem').filter({ hasText: 'Custom Song Drill' });
  await expect(customRow).toBeVisible();

  // Edit linked exercise directly from Builder row -> returns to routine on Back to routine
  await customRow.getByRole('button', { name: 'Edit exercise · Custom Song Drill' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Editing from routine' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to routine', exact: true }).click();
  await expect(page).toHaveURL(/#\/workouts\?id=/);

  errors.assertClean();
});

test('Exercises sidebar puts user exercises above collapsible Templates and StudyPlayer logs BPM trend to Statistics', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'light');
  const errors = attachErrorWatchers(page);

  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/exercises?edit=new');
  await page.getByLabel('Exercise title').fill('Manual BPM Etude');
  await page.getByRole('button', { name: 'Metronome', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();

  // User exercise appears before collapsible Templates section
  const mineHeading = page.getByRole('heading', { name: /^Exercises \(1\)/ });
  const collapseBtn = page.getByRole('button', { name: 'Collapse Templates' });
  await expect(mineHeading).toBeVisible();
  await expect(collapseBtn).toBeVisible();
  const mineBox = await mineHeading.boundingBox();
  const tplBox = await collapseBtn.boundingBox();
  expect(mineBox!.y).toBeLessThan(tplBox!.y);
  await collapseBtn.click();
  await expect(page.getByRole('button', { name: 'Expand Templates' })).toBeVisible();

  // Log BPM twice inside StudyPlayer -> trend card appears and Statistics resolves study title
  await page.getByRole('button', { name: 'Manual BPM Etude', exact: true }).click();
  await page.getByRole('button', { name: 'Log 80', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Logged', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Log 80', exact: true }).or(page.getByRole('button', { name: 'Logged', exact: true })).click();
  await expect(page.getByText(/BPM trend|BPM progression/i)).toBeVisible();

  await gotoAppRoute(page, '#/statistics');
  await expect(page.getByRole('heading', { name: 'BPM Personal Bests' })).toBeVisible();
  await expect(page.getByText('Manual BPM Etude')).toBeVisible();

  // Tabs omits redundant root breadcrumb and uses All Tabs in sidebar
  await gotoAppRoute(page, '#/tabs');
  await expect(page.getByRole('button', { name: /All Tabs/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Location' })).toHaveCount(0);
  await expect(page.getByText('My Tabs')).toHaveCount(0);

  const axe = await new AxeBuilder({ page }).include('#main-content')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  errors.assertClean();
});

test('mobile portrait keeps Quick-Add dropdown and Browse Library modal clear of fixed bottom nav', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/workouts');
    await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();

    const quickAdd = page.getByRole('combobox', { name: 'Quick add exercise, tab, or song…' });
    await quickAdd.tap();
    const listbox = page.getByRole('listbox', { name: 'Add exercises, tabs, and songs' });
    await expect(listbox).toBeVisible();
    const clearance = await listbox.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')?.getBoundingClientRect();
      const maxBottom = nav?.height ? nav.top : window.innerHeight;
      return { bottom: rect.bottom, maxBottom };
    });
    expect(clearance.bottom).toBeLessThanOrEqual(clearance.maxBottom + 1);

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Browse Library', exact: true }).first().tap();
    const modal = page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' });
    await expect(modal).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axe.violations).toEqual([]);
    errors.assertClean();
  } finally {
    await context.close();
  }
});

test('adds direct Tab blocks from Browse Library and Quick-Add, persists Both view across Session and Tabs, and Staff view in Exercises', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    await page.addInitScript(() => {
      if (localStorage.getItem('guitarist_tools_v2_data')) return;
      const now = new Date().toISOString();
      const tuning = { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] };
      const mkBars = (prefix: string) => [
        {
          index: 0, barNumber: 1, beats: 4, beatType: 4, stepsPerBar: 8,
          columns: [0, 2, 4, 6].map((stepInBar, i) => ({
            id: `${prefix}-0-${stepInBar}`, barIndex: 0, stepInBar, isPalmMuted: false,
            notes: [{ stringIndex: [4, 3, 2, 1][i]!, fret: [0, 2, 2, 1][i]!, midiNote: [45, 52, 57, 60][i]!, durationSteps: 2 }],
          })),
        },
        {
          index: 1, barNumber: 2, beats: 4, beatType: 4, stepsPerBar: 8,
          columns: [0, 2, 4, 6].map((stepInBar, i) => ({
            id: `${prefix}-1-${stepInBar}`, barIndex: 1, stepInBar, isPalmMuted: false,
            notes: [{ stringIndex: [4, 3, 2, 1][i]!, fret: [3, 2, 0, 1][i]!, midiNote: [48, 52, 55, 60][i]!, durationSteps: 2 }],
          })),
        },
      ];
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
        version: 2,
        workspaceMode: { instrument: 'guitar', profile: 'advanced' },
        globalRigEnabled: false,
        onboardingCompleted: true,
      }));
      localStorage.setItem('color-scheme', 'light');
      localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
        version: 1,
        folders: [{ id: 'f-etudes', name: 'Etudes', parentId: null, createdAt: now, updatedAt: now }],
        tabs: [
          {
            id: 'tab-am-arpeggio',
            title: 'Am Arpeggio',
            artist: 'Folk Study',
            folderId: 'f-etudes',
            bpm: 84,
            tuning,
            bars: mkBars('am'),
            activeTrackId: 'lead',
            tracks: [
              { id: 'lead', name: 'Lead', role: 'lead', bars: mkBars('am-l') },
              { id: 'rhythm', name: 'Rhythm', role: 'rhythm', bars: mkBars('am-r') },
            ],
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'tab-g-run',
            title: 'G Open Run',
            artist: '',
            folderId: null,
            bpm: 96,
            tuning,
            bars: mkBars('g'),
            createdAt: now,
            updatedAt: now,
          },
        ],
      }));
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/workouts');
    await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();

    // Browse Library -> Tabs tab -> filter by folder -> select Am Arpeggio
    await page.getByRole('button', { name: 'Browse Library', exact: true }).first().click();
    const modal = page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' });
    await expect(modal).toBeVisible();
    await modal.getByRole('radio', { name: /^Tabs \(2\)$/ }).click();
    const axeModal = await new AxeBuilder({ page }).include('dialog')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axeModal.violations).toEqual([]);
    await modal.getByRole('button', { name: 'Etudes', exact: true }).click();
    await expect(modal.getByRole('checkbox', { name: 'G Open Run', exact: true })).toHaveCount(0);
    await modal.getByRole('checkbox', { name: 'Am Arpeggio', exact: true }).check();
    await modal.getByRole('button', { name: 'Add Selected (1)', exact: true }).click();

    const amRow = page.getByRole('listitem').filter({ hasText: 'Am Arpeggio' });
    await expect(amRow).toBeVisible();
    await expect(amRow.getByText('Tab', { exact: true })).toBeVisible();
    await expect(amRow.getByRole('button', { name: 'Edit tab · Am Arpeggio' })).toBeVisible();

    // Configure shows Tab & Track selectors
    await amRow.getByRole('button', { name: 'Configure · Am Arpeggio' }).click();
    const configModal = page.getByRole('dialog', { name: /Configure · Am Arpeggio/ });
    await expect(configModal.getByRole('combobox', { name: 'Tab', exact: true })).toBeVisible();
    await expect(configModal.getByRole('combobox', { name: 'Part', exact: true })).toBeVisible();
    await configModal.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Quick-Add finds and adds unfiled tab
    const quickAdd = page.getByRole('combobox', { name: 'Quick add exercise, tab, or song…' });
    await quickAdd.fill('G Open Run');
    await page.getByRole('option', { name: /^G Open Run/ }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'G Open Run' })).toBeVisible();

    // Run Session -> switch Am Arpeggio to Both -> reload -> verify persistence + #/tabs sync
    await page.getByRole('button', { name: /Run/i }).first().click();
    const scoreViewGroup = page.getByRole('radiogroup', { name: 'Score view' });
    await expect(scoreViewGroup).toBeVisible();
    await scoreViewGroup.getByRole('radio', { name: 'Both', exact: true }).click();
    await expect(page.locator('svg[data-tab-staff="measure"]').first()).toBeVisible();
    const axeSession = await new AxeBuilder({ page }).include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axeSession.violations).toEqual([]);
    await page.reload();
    await expect(page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Both', exact: true })).toBeChecked();

    await gotoAppRoute(page, '#/tabs?tab=tab-am-arpeggio&view=read');
    await expect(page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Both', exact: true })).toBeChecked();

    // Modular Exercise with Tab module -> switch to Staff -> reload -> verify persistence
    await gotoAppRoute(page, '#/exercises');
    await page.getByRole('button', { name: 'Articulation Studies', exact: true }).click();
    const exScoreGroup = page.getByRole('radiogroup', { name: 'Score view' });
    await expect(exScoreGroup).toBeVisible();
    await exScoreGroup.getByRole('radio', { name: 'Staff', exact: true }).click();
    await expect(page.locator('svg[data-tab-staff="measure"]').first()).toBeVisible();
    await expect(page.locator('[data-tab-strings]')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Staff', exact: true })).toBeChecked();
    errors.assertClean();
  } finally {
    await context.close();
  }
});

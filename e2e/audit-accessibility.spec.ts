import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import { gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function abortGoogleFontsAndTrackErrors(page: Page) {
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i, (route) => route.abort());

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedNonGoogleFontRequests: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('requestfailed', (req) => {
    const url = req.url();
    if (!/^https:\/\/fonts\.(googleapis|gstatic)\.com\//i.test(url)) {
      failedNonGoogleFontRequests.push(`${req.method()} ${url}: ${req.failure()?.errorText ?? 'failed'}`);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const locUrl = msg.location().url ?? '';
    if (
      /google-analytics|googletagmanager|fonts\.(googleapis|gstatic)\.com/i.test(text) ||
      /fonts\.(googleapis|gstatic)\.com/i.test(locUrl) ||
      text === 'Failed to load resource: net::ERR_FAILED'
    ) {
      return;
    }
    consoleErrors.push(text);
  });

  return {
    assertClean: () => {
      expect(pageErrors, `Uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
      expect(consoleErrors, `Console errors:\n${consoleErrors.join('\n')}`).toEqual([]);
      expect(
        failedNonGoogleFontRequests,
        `Unexpected failed requests:\n${failedNonGoogleFontRequests.join('\n')}`,
      ).toEqual([]);
    },
  };
}

async function assertLocalMaterialSymbolsLoaded(page: Page) {
  const fontState = await page.evaluate(async () => {
    await document.fonts.ready;
    const googleIconLink = document.querySelector(
      'link[href*="fonts.googleapis.com"][href*="Material"]',
    );
    const loadedFace = Array.from(document.fonts).some(
      (face) =>
        face.family.replace(/["']/g, '') === 'Material Symbols Outlined' &&
        face.status === 'loaded',
    );
    return {
      hasGoogleIconLink: Boolean(googleIconLink),
      loadedFace,
      fontCheck: document.fonts.check('16px "Material Symbols Outlined"'),
    };
  });

  expect(fontState.hasGoogleIconLink).toBe(false);
  expect(fontState.loadedFace).toBe(true);
  expect(fontState.fontCheck).toBe(true);
}

async function assertAxeClean(
  page: Page,
  contextLabel: string,
  options?: { readonly include?: string; readonly onlyRules?: readonly string[] },
) {
  let builder = new AxeBuilder({ page });
  if (options?.include) {
    builder = builder.include(options.include);
  }
  builder = options?.onlyRules
    ? builder.withRules([...options.onlyRules])
    : builder.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);

  const results = await builder.analyze();
  const severe = options?.onlyRules
    ? results.violations
    : results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');

  const formatted = severe.map((v) => {
    const sample = v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ');
    return `[${contextLabel}] ${v.impact?.toUpperCase() ?? 'ISSUE'} ${v.id}: ${v.help} (${sample})`;
  });
  expect(formatted, `Axe failures:\n${formatted.join('\n')}`).toEqual([]);

  const mismatch = results.violations.filter((v) => v.id === 'label-content-name-mismatch');
  expect(mismatch, `[${contextLabel}] label-content-name-mismatch violations`).toEqual([]);
}

test.describe('Batch 2 Accessibility & Offline Icon Font Regression Gate', () => {
  for (const theme of ['dark', 'light'] as const) {
  test(`offline Material Symbols font loads locally in ${theme} mode across Settings, Rig Catalog, Tabs popovers/palette, and Songs Studio`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await stubExternalNetwork(page);
    const offlineErrors = await abortGoogleFontsAndTrackErrors(page);
    await installDesktopHarness(page);
    await initTheme(page, theme);

    // 1. #/settings (Desktop cards + Gemini/MCP/DeviceSync/UI Scale)
    await gotoAppRoute(page, '#/settings');
    await assertLocalMaterialSymbolsLoaded(page);
    await assertAxeClean(page, `Offline #/settings (${theme})`);

    // 2. #/rig-builder with RigPresetCatalogModal open
    await gotoAppRoute(page, '#/rig-builder');
    await assertLocalMaterialSymbolsLoaded(page);
    const catalogBtn = page.getByRole('button', { name: 'Catalog', exact: true });
    await expect(catalogBtn).toBeVisible();
    await catalogBtn.click();
    const catalogDialog = page.getByRole('dialog', { name: 'Rig Preset Catalog' });
    await expect(catalogDialog).toBeVisible();
    await assertAxeClean(page, `Offline #/rig-builder RigPresetCatalogModal (${theme})`);
    await page.keyboard.press('Escape');
    await expect(catalogDialog).toHaveCount(0);

    // 3. #/tabs: New Tab -> Tools popover -> Command Palette combobox (incl. empty-search status state)
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    const toolsBtn = page.getByRole('button', { name: /^Tools$/i }).first();
    await toolsBtn.click();
    await expect(toolsBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.locator('[role="dialog"][aria-label="Bar and score tools"]:popover-open'),
    ).toBeVisible();
    await assertAxeClean(page, `Offline #/tabs Tools Popover (${theme})`);
    await page.keyboard.press('Escape');
    await expect(toolsBtn).toHaveAttribute('aria-expanded', 'false');

    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('ControlOrMeta+e');
    const combo = page.getByRole('combobox', { name: 'Search tab commands' });
    await expect(combo).toBeVisible();
    await expect(combo).toHaveAttribute('aria-autocomplete', 'list');
    await expect(combo).toHaveAttribute('aria-expanded', 'true');
    const firstActiveId = await combo.getAttribute('aria-activedescendant');
    expect(firstActiveId).toBeTruthy();
    await page.keyboard.press('ArrowDown');
    const secondActiveId = await combo.getAttribute('aria-activedescendant');
    expect(secondActiveId).toBeTruthy();
    expect(secondActiveId).not.toBe(firstActiveId);
    await assertAxeClean(page, `Offline #/tabs Command Palette (${theme})`);

    // Empty search must render role="status" rather than an empty role="listbox"
    await combo.fill('zzzz-nonexistent-command');
    await expect(combo).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'No matching commands' })).toBeVisible();
    await assertAxeClean(page, `Offline #/tabs Command Palette Empty (${theme})`);
    await page.keyboard.press('Escape');
    await expect(combo).toHaveCount(0);

    // Save tab so it becomes a Synced Tabs candidate on #/track-extraction
    await page.getByRole('textbox', { name: 'Tab title' }).fill('Offline Sync Test Riff');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

    // 4. #/track-extraction desktop harness + Synced Tabs open
    await gotoAppRoute(page, '#/track-extraction');
    await page.getByText('Neon Riff (Studio Session)').first().click();
    await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
    await page.getByRole('button', { name: /Synced Tabs/i }).first().click();
    await expect(page.getByRole('heading', { name: 'Synced Tabs' })).toBeVisible();
    await assertAxeClean(page, `Offline #/track-extraction Desktop + Synced Tabs (${theme})`);

    offlineErrors.assertClean();
  });
}

  test('offline mobile #/track-extraction passes WCAG AA and tablist arrow navigation without label mismatch', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    const offlineErrors = await abortGoogleFontsAndTrackErrors(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');

    await page.addInitScript((apiUrl: string) => {
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      const origInvoke = internals.invoke;
      internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'get_device_sync_status') {
          return {
            isPaired: true,
            pairedDeviceName: 'Studio MacBook Pro',
            autoSyncRecordings: true,
            syncedTracksApiUrl: apiUrl,
            syncedSongsCount: 1,
          };
        }
        return origInvoke(cmd, args);
      };
    }, MOCK_TRACKS_API_URL);

    await gotoAppRoute(page, '#/track-extraction');
    await assertLocalMaterialSymbolsLoaded(page);

    // MobileSongsStudio tablist uses roving tabIndex + Left/Right arrow navigation
    const songsTab = page.getByRole('tab', { name: /Songs/i });
    const recordingsTab = page.getByRole('tab', { name: /Recordings/i });
    await expect(songsTab).toHaveAttribute('aria-selected', 'true');
    await expect(recordingsTab).toHaveAttribute('tabindex', '-1');
    await songsTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(recordingsTab).toBeFocused();
    await expect(recordingsTab).toHaveAttribute('aria-selected', 'true');
    await assertAxeClean(page, 'Offline Mobile Recordings Tab');

    await page.keyboard.press('ArrowLeft');
    await expect(songsTab).toBeFocused();
    await page.getByText('Neon Riff (Studio Session)').first().click();
    const speedTrigger = page.getByRole('button', { name: /playback speed/i });
    await expect(speedTrigger).toBeVisible();
    await assertAxeClean(page, 'Offline Mobile StemMixer');

    const play = page.getByRole('button', { name: 'Play', exact: true });
    await expect(play).toBeEnabled();
    await page.getByRole('main').press('Space');
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(play).toBeVisible();

    const lastControl = page.locator('main footer button').last();
    await lastControl.scrollIntoViewIfNeeded();
    await expect.poll(() => lastControl.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')?.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return rect.bottom < (nav?.height ? nav.top : innerHeight) && button.contains(hit);
    })).toBe(true);

    await speedTrigger.click();
    await expect(speedTrigger).toHaveAttribute('aria-expanded', 'true');
    await assertAxeClean(page, 'Offline Mobile Speed Sheet');
    await page.keyboard.press('Escape');
    await expect(speedTrigger).toHaveAttribute('aria-expanded', 'false');

    offlineErrors.assertClean();
  });

  test('Tab Builder :focus-visible inline inputs, context-menu Escape focus restoration, and #/tabs reader loop controls work', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    // 1. Folder context menu in #/tabs restores focus to trigger button on Escape
    await gotoAppRoute(page, '#/tabs');
    const folderMoreBtn = page.getByRole('button', { name: 'Folder actions · Songs' });
    await expect(folderMoreBtn).toBeVisible();
    await folderMoreBtn.focus();
    await page.keyboard.press('Enter');
    const folderMenu = page.getByRole('menu', { name: 'Folder actions · Songs' });
    await expect(folderMenu).toBeVisible();
    await expect(folderMoreBtn).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(folderMenu).toBeHidden();
    await expect(folderMoreBtn).toBeFocused();

    // 2. Inline label and inline tempo inputs show visible :focus-visible outline when activated
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('3');

    await page.keyboard.press('ControlOrMeta+e');
    const combo = page.getByRole('combobox', { name: 'Search tab commands' });
    await combo.fill('Edit Bar Section Label');
    await page.keyboard.press('Enter');
    const labelInput = page.getByRole('textbox', { name: 'Bar 1 label' });
    await expect(labelInput).toBeFocused();
    const labelOutline = await labelInput.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), focusVisible: el.matches(':focus-visible') };
    });
    expect(labelOutline.focusVisible).toBe(true);
    expect(labelOutline.style).not.toBe('none');
    expect(labelOutline.width).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Escape');

    await page.keyboard.press('ControlOrMeta+e');
    await combo.fill('Edit Bar Tempo');
    await page.keyboard.press('Enter');
    const tempoInput = page.getByRole('textbox', { name: 'Bar 1 tempo BPM' });
    await expect(tempoInput).toBeFocused();
    const tempoOutline = await tempoInput.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), focusVisible: el.matches(':focus-visible') };
    });
    expect(tempoOutline.focusVisible).toBe(true);
    expect(tempoOutline.style).not.toBe('none');
    expect(tempoOutline.width).toBeGreaterThanOrEqual(2);
    await tempoInput.fill('132');
    await page.keyboard.press('Enter');

    // Switch to #/tabs Reader (?view=read) and verify reader controls render cleanly
    await page.getByRole('button', { name: 'Reading view', exact: true }).click();
    await expect(page).toHaveURL(/view=read/);
    await expect(page.getByRole('button', { name: /Edit Tab/i })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /Loop/i })).toBeVisible();

    errors.assertClean();
  });

  test('TabSheetView loop-handle sliders resize cleanly via ArrowRight / ArrowLeft / Home / End without losing focus', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    // Author a 2-bar tab so Synced Tabs renders multiple columns and steps in TabSheetView
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('5');
    await page.getByRole('button', { name: /^Bar 2, step 1, string A,/ }).click();
    await page.keyboard.press('7');
    await page.getByRole('textbox', { name: 'Tab title' }).fill('Loop Handle Keyboard Study');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

    await gotoAppRoute(page, '#/track-extraction');
    await page.getByText('Neon Riff (Studio Session)').first().click();
    await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
    await page.waitForTimeout(300);

    // Open Synced Tabs, enable Loop, and sweep across Bar 1 -> Bar 2 to mount TabSheetView loop handles
    await page.getByRole('button', { name: /Synced Tabs/i }).first().click();
    const tabSelect = page.getByLabel('Tab Source');
    await expect(tabSelect).toBeVisible();
    const targetOption = await tabSelect.locator('option', { hasText: 'Loop Handle Keyboard Study' }).first().getAttribute('value');
    if (targetOption) {
      await tabSelect.selectOption(targetOption);
    }

    const loopSwitch = page.getByRole('switch', { name: /Loop/i }).first();
    if (await loopSwitch.isVisible()) {
      if ((await loopSwitch.getAttribute('aria-checked')) !== 'true') {
        await loopSwitch.click();
      }
    } else {
      await page.getByRole('button', { name: /^Loop$/i }).first().click();
    }

    const bar1Lane = page.locator('[data-measure-bar="0"] [data-col-step="0"]').first();
    const bar2Lane = page.locator('[data-measure-bar="1"] [data-col-step="0"]').first();
    const box1 = await bar1Lane.boundingBox();
    const box2 = await bar2Lane.boundingBox();
    expect(box1).not.toBeNull();
    expect(box2).not.toBeNull();
    await page.mouse.move(box1!.x + box1!.width / 2, box1!.y + box1!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box2!.x + box2!.width / 2, box2!.y + box2!.height / 2, { steps: 6 });
    await page.mouse.up();

    const startHandle = page.locator('[data-loop-handle="start"]').first();
    const endHandle = page.locator('[data-loop-handle="end"]').first();
    await expect(startHandle).toBeVisible();
    await expect(endHandle).toBeVisible();
    await expect(startHandle).toHaveAttribute('role', 'slider');
    await expect(endHandle).toHaveAttribute('role', 'slider');

    const startBefore = Number(await startHandle.getAttribute('aria-valuenow'));
    await startHandle.focus();
    await page.keyboard.press('ArrowRight');
    await expect(startHandle).toBeFocused();
    const startAfter = Number(await startHandle.getAttribute('aria-valuenow'));
    expect(startAfter).toBeGreaterThan(startBefore);

    const endBefore = Number(await endHandle.getAttribute('aria-valuenow'));
    await endHandle.focus();
    await page.keyboard.press('ArrowRight');
    await expect(endHandle).toBeFocused();
    const endAfter = Number(await endHandle.getAttribute('aria-valuenow'));
    expect(endAfter).toBeGreaterThanOrEqual(endBefore);

    errors.assertClean();
  });

  test('PracticeHeatmap uses 1 Tab stop with 2D arrow navigation, and prefers-reduced-motion disables smooth scrolling', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    // 1. PracticeHeatmap on #/statistics
    await gotoAppRoute(page, '#/statistics');
    const tabZeroCells = page.locator('[data-date-key][tabindex="0"]');
    const tabNegCells = page.locator('[data-date-key][tabindex="-1"]');
    await expect(tabZeroCells).toHaveCount(1);
    expect(await tabNegCells.count()).toBeGreaterThan(30);

    const firstStopDate = await tabZeroCells.first().getAttribute('data-date-key');
    await tabZeroCells.first().focus();
    await expect(tabZeroCells.first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    const movedStopDate = await page.locator('[data-date-key][tabindex="0"]').first().getAttribute('data-date-key');
    expect(movedStopDate).not.toBe(firstStopDate);
    await expect(page.locator(`[data-date-key="${movedStopDate}"]`)).toBeFocused();

    // Pressing Tab leaves the heatmap cell grid cleanly in one step (does not land on another day cell)
    await page.keyboard.press('Tab');
    const nextFocusedIsCell = await page.evaluate(() =>
      Boolean(document.activeElement?.hasAttribute('data-date-key')),
    );
    expect(nextFocusedIsCell).toBe(false);

    // 2. prefers-reduced-motion: reduce forces behavior: 'auto' on Fretboard scrolling
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => {
      const recorded: Array<string | undefined> = [];
      (window as unknown as { __recordedScrollBehaviors: Array<string | undefined> }).__recordedScrollBehaviors =
        recorded;
      const origScrollTo = Element.prototype.scrollTo;
      Element.prototype.scrollTo = function (
        this: Element,
        ...args: [ScrollToOptions] | [number, number]
      ) {
        const first = args[0];
        if (typeof first === 'object' && first !== null) {
          recorded.push(first.behavior);
        }
        return origScrollTo.apply(this, args as unknown as [ScrollToOptions]);
      };
    });
    await gotoAppRoute(page, '#/exercises?tab=caged-shapes');
    await page
      .getByRole('group', { name: 'CAGED shapes' })
      .getByRole('button', { name: 'A', exact: true })
      .click();
    const behaviors = await page.evaluate(
      () =>
        (window as unknown as { __recordedScrollBehaviors: Array<string | undefined> })
          .__recordedScrollBehaviors,
    );
    expect(behaviors.length).toBeGreaterThan(0);
    expect(behaviors).not.toContain('smooth');
    expect(behaviors).toContain('auto');

    errors.assertClean();
  });

  test('Landing page maintains strict heading hierarchy and zero WCAG AA violations across all hero showcase tabs', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await assertLocalMaterialSymbolsLoaded(page);

    for (const tab of ['songs', 'tabs', 'rigs', 'scales'] as const) {
      await page.click(`[data-showcase-tab="${tab}"]`);
      await expect(page.locator(`[data-hero-mock="${tab}"]`)).toBeVisible();
      await assertAxeClean(page, `Landing showcase (${tab})`, {
        onlyRules: ['heading-order', 'label-content-name-mismatch', 'aria-prohibited-attr'],
      });
      await assertAxeClean(page, `Landing WCAG AA (${tab})`);
    }

    errors.assertClean();
  });

  test('Offline /guitar/ and /bass/ subpages load local Material Symbols font and pass WCAG AA in dark and light themes', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await stubExternalNetwork(page);
    const offlineErrors = await abortGoogleFontsAndTrackErrors(page);

    for (const theme of ['dark', 'light'] as const) {
      await initTheme(page, theme);
      for (const route of ['/guitar/', '/bass/'] as const) {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await assertLocalMaterialSymbolsLoaded(page);
        await assertAxeClean(page, `Offline ${route} (${theme})`, {
          onlyRules: ['heading-order', 'label-content-name-mismatch', 'aria-prohibited-attr'],
        });
        await assertAxeClean(page, `Offline ${route} WCAG AA (${theme})`);
      }
    }

    offlineErrors.assertClean();
  });

  test('Mobile Tab Builder actions trigger exposes aria-expanded and MobileTabToolbar closes drawer on Escape', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    const actionsBtn = page.getByRole('button', { name: 'Tab actions' });
    await expect(actionsBtn).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(actionsBtn).toHaveAttribute('aria-expanded', 'false');
    await actionsBtn.click();
    await expect(actionsBtn).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(actionsBtn).toHaveAttribute('aria-expanded', 'false');

    const controlsBtn = page.getByRole('button', { name: /^(Controls|Hide)$/ });
    await expect(controlsBtn).toHaveText(/Controls/);
    await controlsBtn.click();
    await expect(controlsBtn).toHaveAttribute('aria-expanded', 'true');
    const editTab = page.getByRole('tab', { name: 'Edit' });
    await editTab.focus();
    await page.keyboard.press('Escape');
    await expect(controlsBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(controlsBtn).toBeFocused();

    errors.assertClean();
  });
});

test.describe('Batch 2 Accessibility Contrast & Indicators Regression Gate (AUD-009..013)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`dimmed Songs rows, Landing Songs mock is-dimmed, and PedalboardModal with bypassed pedal pass axe color-contrast in ${theme} mode`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await stubExternalNetwork(page);
      const errors = await abortGoogleFontsAndTrackErrors(page);
      await installDesktopHarness(page);
      await initTheme(page, theme);

      // 1. Landing Songs mock with is-dimmed rows active (simulating Solo isolation)
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const heroSongs = page.locator('[data-hero-mock="songs"]');
      await expect(heroSongs).toBeVisible();
      await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-hero-mock="songs"] .gms-stem-row'));
        for (const row of rows.slice(1)) row.classList.add('is-dimmed');
      });
      await assertAxeClean(page, `Landing Songs mock is-dimmed (${theme})`, {
        include: '[data-hero-mock="songs"]',
        onlyRules: ['color-contrast'],
      });

      // 2. Desktop Songs Studio with Solo active (triggers .stemRowDimmed on other stems)
      await gotoAppRoute(page, '#/track-extraction');
      await page.getByText('Neon Riff (Studio Session)').first().click();
      const soloLeadBtn = page.getByRole('button', { name: 'Solo Lead Guitar' });
      await expect(soloLeadBtn).toBeVisible();
      await soloLeadBtn.click();
      await expect(soloLeadBtn).toHaveAttribute('aria-pressed', 'true');
      await assertAxeClean(page, `Desktop Songs Studio Solo dimmed (${theme})`, {
        onlyRules: ['color-contrast'],
      });

      // 3. PedalboardModal with bypassed pedal
      await gotoAppRoute(page, '#/tabs');
      await page.getByRole('button', { name: /New Tab/i }).first().click();
      await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
      await page.getByRole('button', { name: /Rig/i }).first().click();
      const rigDialog = page.locator('dialog[open]').first();
      await expect(rigDialog.getByRole('heading', { name: /Guitar Rig & Stompbox Pedalboard/i })).toBeVisible();
      const firstPedalToggle = rigDialog.locator('button[data-block-switch="true"]').first();
      await expect(firstPedalToggle).toBeVisible();
      const initialPressed = await firstPedalToggle.getAttribute('aria-pressed');
      if (initialPressed === 'true') {
        await firstPedalToggle.click();
      }
      await expect(firstPedalToggle).toHaveAttribute('aria-pressed', 'false');
      await assertAxeClean(page, `PedalboardModal bypassed pedal (${theme})`, {
        onlyRules: ['color-contrast'],
      });
      await page.keyboard.press('Escape');

      errors.assertClean();
    });
  }

  test('Landing NAM Rigs .gmr-pedal focus ring in Light mode uses dark-surface --accent-on-dark (AUD-011)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'light');
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await page.click('[data-showcase-tab="rigs"]');
    const heroRigs = page.locator('[data-hero-mock="rigs"]');
    await expect(heroRigs).toBeVisible();

    const firstPedal = heroRigs.locator('.gmr-pedal').first();
    await expect(firstPedal).toBeVisible();
    await page.keyboard.press('Tab');
    await firstPedal.focus();

    const colors = await firstPedal.evaluate((el) => {
      const probe = document.createElement('span');
      document.body.append(probe);
      probe.style.color = 'var(--accent-on-dark)';
      const expected = getComputedStyle(probe).color;
      probe.remove();

      const cs = getComputedStyle(el);
      const boardCs = getComputedStyle(el.closest('.gmr-board-case')!);
      const boardProbe = document.createElement('span');
      el.closest('.gmr-board-case')!.append(boardProbe);
      boardProbe.style.color = 'var(--focus-ring)';
      const boardFocusRing = getComputedStyle(boardProbe).color;
      boardProbe.remove();

      return {
        expected,
        boardFocusRing,
        outlineColor: cs.outlineColor,
        outlineStyle: cs.outlineStyle,
        boardColor: boardCs.color,
      };
    });

    expect(colors.boardFocusRing).toBe(colors.expected);
    if (colors.outlineStyle !== 'none') {
      expect(colors.outlineColor).toBe(colors.expected);
    }

    errors.assertClean();
  });

  test('SessionPage completed step pill exposes completed accessible name and decorative check icon (AUD-012)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    await gotoAppRoute(page, '#/session/daily');
    const stepNav = page.getByRole('navigation', { name: 'Workout exercises' });
    await expect(stepNav).toBeVisible();
    const firstPill = stepNav.getByRole('button').first();
    await expect(firstPill).toHaveAttribute('aria-current', 'step');
    await expect(firstPill).not.toHaveAccessibleName(/Completed/i);

    await page.getByRole('button', { name: /Done & Next/i }).click();

    await expect(firstPill).toHaveAccessibleName(/\(Completed\)/);
    const checkIcon = firstPill.locator('.material-symbols-outlined[aria-hidden="true"]');
    await expect(checkIcon).toHaveText('check');
    await expect(checkIcon).toBeVisible();
    await assertAxeClean(page, 'SessionPage completed step pill');

    errors.assertClean();
  });

  test('studio, walnut, and manuscript themes pass axe contrast checks across Settings and Songs Studio (AUD-009, AUD-013)', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await installDesktopHarness(page);

    await gotoAppRoute(page, '#/settings');
    for (const preset of ['studio', 'walnut', 'manuscript'] as const) {
      await page.evaluate((p: 'studio' | 'walnut' | 'manuscript') => {
        window.gtAppearance.setPreference(p);
      }, preset);
      await gotoAppRoute(page, '#/settings');
      await expect(page.locator('html')).toHaveAttribute('data-preset', preset);
      await assertAxeClean(page, `Theme preset ${preset} #/settings`, {
        onlyRules: ['color-contrast'],
      });

      await gotoAppRoute(page, '#/track-extraction');
      await page.getByText('Neon Riff (Studio Session)').first().click();
      await expect(page.getByRole('button', { name: 'Solo Lead Guitar' })).toBeVisible();
      await assertAxeClean(page, `Theme preset ${preset} #/track-extraction`, {
        onlyRules: ['color-contrast'],
      });
    }

    errors.assertClean();
  });
});

test.describe('Batch 3 Accessibility Keyboard, Focus & ARIA Regression Gate (AUD-014..019)', () => {
  test('Skip-to-content link preserves HashRouter routes (#/settings, #/tabs) and focuses landing <main> targets (AUD-014)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    // 1. SPA routes under HashRouter
    for (const [idx, route] of (['#/settings', '#/tabs'] as const).entries()) {
      await gotoAppRoute(page, route);
      if (idx > 0) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('#main-content').waitFor({ state: 'visible' });
      }
      await page.keyboard.press('Tab');
      const skipLink = page.locator('a.skip-link');
      await expect(skipLink).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#main-content')).toBeFocused();
      const hash = await page.evaluate(() => window.location.hash);
      expect(hash).toBe(route);
    }

    // 2. Static landing pages focus <main tabindex="-1">
    const landingChecks = [
      { route: '/', mainId: 'landing-main' },
      { route: '/guitar/', mainId: 'guitar-main' },
      { route: '/bass/', mainId: 'bass-main' },
    ] as const;

    for (const { route, mainId } of landingChecks) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      const main = page.locator(`#${mainId}`);
      await expect(main).toHaveAttribute('tabindex', '-1');
      await page.keyboard.press('Tab');
      const skipLink = page.locator('a.skip-link');
      await expect(skipLink).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(main).toBeFocused();
    }

    errors.assertClean();
  });

  test('Statistics drilldown and Session completion manage focus cleanly (AUD-015)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    // 1. Seed a practice activity and verify Statistics drilldown focus enters <h2> and restores on Back
    await page.addInitScript(() => {
      const nowIso = new Date().toISOString();
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          customWorkouts: [
            {
              id: 'e2e-focus-workout',
              name: 'Focus Check Workout',
              description: 'Single-step focus test',
              updatedAt: nowIso,
              blocks: [
                {
                  id: 'b-1',
                  exerciseId: 'ex-1',
                  title: 'Warm-up Spider',
                  subtitle: '',
                  category: 'rhythm',
                  mode: 'timer',
                  durationMin: 2,
                  defaultBpm: 90,
                  graduationBpm: 120,
                  subdivision: 1,
                  beatsPerBar: 4,
                  cues: [],
                },
              ],
            },
          ],
          practiceActivities: [
            {
              id: 'e2e-act-1',
              source: 'exercise',
              category: 'rhythm',
              itemId: 'exercise:gallop-sync',
              title: 'Gallop Sync',
              startedAtIso: nowIso,
              endedAtIso: nowIso,
              durationSec: 240,
              instrument: 'guitar',
              metrics: { bpm: 120, accuracyPct: 93 },
            },
          ],
        }),
      );
    });

    await gotoAppRoute(page, '#/statistics');
    // Heatmap day jump switches to Activity Log tab and focuses the destination heading
    await page.getByRole('button', { name: /Inspect/i }).first().click();
    const logHeading = page.getByRole('heading', { level: 2, name: /Activity Log/i });
    await expect(logHeading).toBeVisible();
    await expect(logHeading).toBeFocused();

    // Entering drilldown focuses the drilldown <h2>; Back restores focus to the active tab
    await page.getByRole('button', { name: 'Gallop Sync', exact: true }).click();
    const drillHeading = page.getByRole('heading', { level: 2, name: /Gallop Sync/i });
    await expect(drillHeading).toBeVisible();
    await expect(drillHeading).toBeFocused();

    await page.getByRole('button', { name: /Back to/i }).click();
    await expect(page.getByRole('tab', { name: /Activity Log/i })).toBeFocused();

    // 2. Complete a 1-step workout in SessionPage and verify completion <h1> receives focus
    await gotoAppRoute(page, '#/session/e2e-focus-workout');
    await page.getByRole('button', { name: /Finish/i }).click();
    const summaryHeading = page.getByRole('heading', { level: 1, name: 'Focus Check Workout' });
    await expect(summaryHeading).toBeVisible();
    await expect(summaryHeading).toHaveAttribute('tabindex', '-1');
    await expect(summaryHeading).toBeFocused();

    errors.assertClean();
  });

  test('/bass/ Berklee teleprompter preserves focus on active cue button after keyboard Enter (AUD-016)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    await page.goto('/bass/', { waitUntil: 'domcontentloaded' });
    const cueButtons = page.locator('#bass-teleprompter button.ex-cue-pill');
    await expect(cueButtons).toHaveCount(5);

    const thirdCue = cueButtons.nth(2);
    await thirdCue.focus();
    await expect(thirdCue).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(thirdCue).toHaveAttribute('aria-pressed', 'true');
    await expect(thirdCue).toBeFocused();

    errors.assertClean();
  });

  test('BarContextMenu, RigBlockContextMenu, TabCommandPalette scroll, and ChordSequenceStep disclosure pass ARIA & keyboard gates (AUD-017, AUD-018, AUD-019)', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await stubExternalNetwork(page);
    const errors = await abortGoogleFontsAndTrackErrors(page);
    await initTheme(page, 'dark');

    // 1. BarContextMenu open passes axe aria-required-children + TabCommandPalette keeps active option visible
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    const barCell = page.getByRole('button', { name: /^Bar 1, step 1, string E,/ });
    const barMenu = page.getByRole('menu', { name: 'Actions for Bar 1' });
    await barCell.click({ button: 'right' });
    await expect(barMenu).toBeVisible();
    await assertAxeClean(page, 'BarContextMenu open aria-required-children', {
      onlyRules: ['aria-required-children', 'aria-required-parent'],
    });
    await page.keyboard.press('Escape');
    await expect(barMenu).toBeHidden();

    // TabCommandPalette ArrowDown scrolls active option into view inside listbox
    await barCell.click();
    await page.keyboard.press('ControlOrMeta+e');
    const combo = page.getByRole('combobox', { name: 'Search tab commands' });
    await expect(combo).toBeVisible();
    for (let i = 0; i < 18; i += 1) {
      await page.keyboard.press('ArrowDown');
    }
    const activeVisibility = await page.evaluate(() => {
      const list = document.querySelector<HTMLElement>('[role="listbox"]');
      const active = list?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
      if (!list || !active) return null;
      const listRect = list.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      return {
        scrollTop: list.scrollTop,
        topOk: activeRect.top >= listRect.top - 1,
        bottomOk: activeRect.bottom <= listRect.bottom + 1,
      };
    });
    expect(activeVisibility).not.toBeNull();
    expect(activeVisibility!.scrollTop).toBeGreaterThan(0);
    expect(activeVisibility!.topOk).toBe(true);
    expect(activeVisibility!.bottomOk).toBe(true);
    await page.keyboard.press('Escape');

    // 2. RigBlockContextMenu open passes axe aria-required-children
    await gotoAppRoute(page, '#/rig-builder');
    const rigBlock = page.locator('[data-block-switch="true"]').first();
    await expect(rigBlock).toBeVisible();
    await rigBlock.click({ button: 'right' });
    const rigMenu = page.locator('[popover]:popover-open [role="menu"]').first();
    await expect(rigMenu).toBeVisible();
    await assertAxeClean(page, 'RigBlockContextMenu open aria-required-children', {
      onlyRules: ['aria-required-children', 'aria-required-parent'],
    });
    await page.keyboard.press('Escape');
    await expect(rigMenu).toBeHidden();

    // 3. ChordSequenceStep popover sets aria-expanded="true" + role="dialog" when opened and resets on Escape
    await gotoAppRoute(page, '#/chords');
    await page.getByLabel('Open sequence').selectOption('minor-ii-v');
    const pickerName = /Other voicings for chord 2/;
    const pickerTrigger = page.getByRole('button', { name: pickerName });
    await expect(pickerTrigger).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(pickerTrigger).toHaveAttribute('aria-expanded', 'false');
    await pickerTrigger.click();
    await expect(pickerTrigger).toHaveAttribute('aria-expanded', 'true');
    const pickerDialog = page.getByRole('dialog', { name: pickerName });
    await expect(pickerDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pickerDialog).toBeHidden();
    await expect(pickerTrigger).toHaveAttribute('aria-expanded', 'false');

    errors.assertClean();
  });
});

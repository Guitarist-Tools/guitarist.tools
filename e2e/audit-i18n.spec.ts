import { expect, test, type Page } from '@playwright/test';
import { landingDe } from '../src/i18n/landing/de';
import { landingEn, type LandingTranslationKey } from '../src/i18n/landing/en';
import { landingJa } from '../src/i18n/landing/ja';
import { de } from '../src/i18n/locales/de';
import { installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(0);
}

test.describe('Audit Batch 7: 11-Locale i18n Parity & Localization Flows', () => {
  test('/guitar/ and /bass/ translate headings, nav links, and drill titles in de and ja with zero overflow', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    const targets = [
      {
        path: '/guitar/',
        h1Key: 'guitar.hero.title' as LandingTranslationKey,
        navKey: 'guitar.nav.rhythm' as LandingTranslationKey,
        drillKeys: ['guitar.gallop.title', 'guitar.chords.title'] as readonly LandingTranslationKey[],
      },
      {
        path: '/bass/',
        h1Key: 'bass.hero.title' as LandingTranslationKey,
        navKey: 'bass.nav.fretboard' as LandingTranslationKey,
        drillKeys: ['bass.berklee.title', 'bass.arp.title'] as readonly LandingTranslationKey[],
      },
    ] as const;

    const langs = [
      { code: 'de', dict: landingDe },
      { code: 'ja', dict: landingJa },
    ] as const;

    for (const target of targets) {
      // Desktop viewport
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.goto(target.path, { waitUntil: 'domcontentloaded' });

      for (const { code, dict } of langs) {
        await page.selectOption('#lang-select', code);
        await expect(page.locator('html')).toHaveAttribute('lang', code);

        const h1 = page.locator('h1').first();
        await expect(h1).toHaveText(dict[target.h1Key]);
        expect(dict[target.h1Key]).not.toBe(landingEn[target.h1Key]);

        const navEl = page.locator(`[data-i18n="${target.navKey}"]`).first();
        await expect(navEl).toHaveText(dict[target.navKey]);
        expect(dict[target.navKey]).not.toBe(landingEn[target.navKey]);

        for (const drillKey of target.drillKeys) {
          const drillEl = page.locator(`[data-i18n="${drillKey}"]`).first();
          await expect(drillEl).toHaveText(dict[drillKey]);
          expect(dict[drillKey]).not.toBe(landingEn[drillKey]);
        }

        await assertNoHorizontalOverflow(page, `${target.path} desktop (${code})`);
      }

      // Mobile viewport (393x852)
      await page.setViewportSize({ width: 393, height: 852 });
      await page.goto(target.path, { waitUntil: 'domcontentloaded' });

      for (const { code, dict } of langs) {
        await page.locator('#header-menu-toggle').click();
        await page.locator('#lang-select').waitFor({ state: 'visible' });
        await page.selectOption('#lang-select', code);
        await page.keyboard.press('Escape');

        await expect(page.locator('html')).toHaveAttribute('lang', code);
        await expect(page.locator('h1').first()).toHaveText(dict[target.h1Key]);
        for (const drillKey of target.drillKeys) {
          await expect(page.locator(`[data-i18n="${drillKey}"]`).first()).toHaveText(dict[drillKey]);
        }
        await assertNoHorizontalOverflow(page, `${target.path} mobile 393px (${code})`);
      }
    }

    errors.assertClean();
  });

  test('Studio app in German translates Tab Builder popovers and dirty navigation guard on starter-tab-blues', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });

    // Switch locale cleanly via Settings UI -> German (de)
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
    await expect(page.locator('h1').first()).toHaveText(de['settings.title']);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    // Open starter-tab-blues in German and edit title to trigger dirty state
    await gotoAppRoute(page, '#/tabs', '');
    await page.goto('/app.html#/tabs?tab=starter-tab-blues', { waitUntil: 'domcontentloaded' });
    const titleInput = page.getByRole('textbox', { name: de['tabs.titleInput'] });
    await expect(titleInput).toBeVisible();
    await titleInput.fill('Blues Audit DE');
    await expect(page.getByText(de['common.unsaved'], { exact: true })).toBeVisible();

    // Tools popover
    await page.getByRole('button', { name: de['tabs.tools'] }).click();
    const toolsDialog = page.getByRole('dialog', { name: de['tabTools.dialogAria'] });
    await expect(toolsDialog).toBeVisible();
    await expect(toolsDialog).toContainText(de['tabTools.capo']);
    await expect(toolsDialog).toContainText(de['tabTools.transformsHeading']);
    await assertNoHorizontalOverflow(page, 'Tab Editor de + Tools popover');
    await page.keyboard.press('Escape');

    // Effects popover
    await page.getByRole('button', { name: de['tabs.effects'] }).click();
    const fxDialog = page.getByRole('dialog', { name: de['tabFx.dialogAria'] });
    await expect(fxDialog).toBeVisible();
    await expect(fxDialog).toContainText(de['tabFx.harmonicsHeading']);
    await expect(fxDialog).toContainText(de['tabFx.slidesHeading']);
    await assertNoHorizontalOverflow(page, 'Tab Editor de + Effects popover');
    await page.keyboard.press('Escape');

    // Export menu
    await page.getByRole('button', { name: de['common.export'] }).click();
    const exportMenu = page.getByRole('menu', { name: de['tabExport.menuAria'] });
    await expect(exportMenu).toBeVisible();
    await expect(exportMenu).toContainText(de['tabExport.pdf']);
    await expect(exportMenu).toContainText(de['tabExport.musicXml']);
    await assertNoHorizontalOverflow(page, 'Tab Editor de + Export menu');
    await page.keyboard.press('Escape');

    // Dirty navigation guard
    const sidebar = page.getByRole('complementary', { name: de['nav.studioNavigation'] });
    await sidebar.getByRole('link', { name: de['nav.today'], exact: true }).click();
    const guardDialog = page.getByRole('dialog');
    await expect(guardDialog).toBeVisible();
    await expect(guardDialog.getByRole('button', { name: de['guard.keepEditing'], exact: true })).toBeVisible();
    await expect(guardDialog.getByRole('button', { name: de['guard.discardChanges'], exact: true })).toBeVisible();
    await expect(guardDialog.getByRole('button', { name: de['guard.saveAndLeave'], exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Tab Editor de + Navigation Guard');

    await guardDialog.getByRole('button', { name: de['guard.discardChanges'], exact: true }).click();
    await expect(page).toHaveURL(/\/app\.html#\/$/);

    errors.assertClean();
  });

  test('Mobile Songs Studio & Recordings tabs translate cleanly in de on iPhone 393x852 without overflow', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);

    await page.setViewportSize({ width: 393, height: 852 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
      window.localStorage.setItem('gt_language', 'de');
    });

    await gotoAppRoute(page, '#/track-extraction');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    const tablist = page.getByRole('tablist', { name: de['songs.studioTabs'] });
    await expect(tablist).toBeVisible();
    const songsTab = tablist.getByRole('tab', { name: new RegExp(de['songs.title']) });
    const recordingsTab = tablist.getByRole('tab', { name: new RegExp(de['recordings.tabRecordings']) });
    await expect(songsTab).toBeVisible();
    await expect(recordingsTab).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile Songs Studio de (Songs tab)');

    await recordingsTab.click();
    await expect(recordingsTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('searchbox', { name: de['recordings.searchAria'] })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile Songs Studio de (Recordings tab)');

    errors.assertClean();
  });

  test('Landing page language switch persists into app.html for returning users with saved PracticeData.language', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });

    // 1. Seed a returning user with English explicitly persisted in PracticeData.language
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
    await expect(page.locator('h1').first()).toHaveText(de['settings.title']);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.getByRole('combobox', { name: de['settings.language.label'] }).selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // 2. Visit landing page and switch language to German (de)
    await page.goto('/index.html', { waitUntil: 'domcontentloaded' });
    await page.selectOption('#lang-select', 'de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    // 3. Open app.html -> German must persist instead of snapping back to stale English
    await page.goto('/app.html#/settings', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('h1').first()).toHaveText(de['settings.title']);

    // Pending marker must be consumed and PracticeData.language updated across reload
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('h1').first()).toHaveText(de['settings.title']);

    errors.assertClean();
  });

  test('Batch 5 (de): Tab Editor ? shortcut help & Cmd/Ctrl+E command palette render localized German labels', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });

    await page.addInitScript(() => {
      window.localStorage.setItem('gt_language', 'de');
    });

    await gotoAppRoute(page, '#/tabs?tab=starter-tab-blues');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    // Open ? Shortcut Help dialog via toolbar shortcut button or '?'
    await page.getByRole('button', { name: de['tabStrip.shortcutsAria'] }).click();
    const helpDialog = page.getByRole('dialog');
    await expect(helpDialog).toBeVisible();
    await expect(helpDialog).toContainText(de['tabShortcuts.group.nav']);
    await expect(helpDialog).toContainText(de['tabShortcuts.group.entry']);
    await expect(helpDialog).toContainText(de['tabShortcuts.group.articulations']);
    await expect(helpDialog).not.toContainText('Navigation & Selection');
    await page.keyboard.press('Escape');
    await expect(helpDialog).toBeHidden();

    // Open Command Palette via Cmd/Ctrl+E
    const modKey = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${modKey}+e`);
    const paletteDialog = page.getByRole('dialog');
    await expect(paletteDialog).toBeVisible();
    await expect(paletteDialog.getByPlaceholder(de['tabPalette.placeholder'])).toBeVisible();
    await expect(paletteDialog).toContainText(de['tabCmd.smartHp']);
    await expect(paletteDialog).toContainText(de['tabCmd.cat.validation']);
    await page.keyboard.press('Escape');

    await assertNoHorizontalOverflow(page, 'Tab Editor de (shortcuts & palette)');
    errors.assertClean();
  });

  test('Batch 5 (de): Rig Builder Bass mode shows localized BASS IN signal flow, and mobile shows localized TONE3000 entry & hint', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    // 1. Desktop Bass mode in German
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.addInitScript(() => {
      window.localStorage.setItem('gt_language', 'de');
    });
    await gotoAppRoute(page, '#/settings');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.getByRole('radio', { name: de['settings.workspace.bass'], exact: true }).click();

    await gotoAppRoute(page, '#/rig-builder');
    await expect(page.getByText(de['rig.bottomRailFlowBass'])).toBeVisible();
    await expect(page.getByText(de['rig.bottomRailFlowGuitar'])).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'Rig Builder Bass de');

    // 2. Mobile Rig Builder (iPhone 393x852) exposes localized TONE3000 trigger and hint
    const mobileContext = await page.context().browser()!.newContext({
      viewport: { width: 393, height: 852 },
      isMobile: true,
      hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
    });
    const mobilePage = await mobileContext.newPage();
    try {
      await stubExternalNetwork(mobilePage);
      const mobileErrors = attachErrorWatchers(mobilePage);
      await mobilePage.addInitScript(() => {
        window.localStorage.setItem('gt_language', 'de');
      });

      await gotoAppRoute(mobilePage, '#/rig-builder');
      await expect(mobilePage.locator('html')).toHaveAttribute('lang', 'de');
      const t3kTrigger = mobilePage.getByRole('button', { name: de['rig.browseTone'] });
      await expect(t3kTrigger).toBeVisible();
      // Clicking T3K on mobile web opens the localized Desktop & Mobile App install prompt
      await t3kTrigger.click();
      const t3kDialog = mobilePage.locator('dialog[open]').first();
      await expect(t3kDialog).toContainText(de['tone3k.webGateTitle']);
      await expect(t3kDialog).toContainText(de['tone3k.webGateDownloadBtn']);
      await mobilePage.keyboard.press('Escape');
      await expect(t3kDialog).toBeHidden();
      // Click Amp block to open NamAmpPanel inspector (mobile web exposes local/sync hint via tooltip)
      const ampBtn = mobilePage.locator('button[aria-label*="NAM"]').first();
      await ampBtn.click();
      const loadCustomBtn = mobilePage.getByRole('button', { name: de['nam.loadCustomBtn'] });
      await expect(loadCustomBtn).toBeVisible();
      await expect(loadCustomBtn).toHaveAttribute(
        'title',
        `${de['nam.hintEngine']} ${de['ui.syncRigs']}`,
      );
      await assertNoHorizontalOverflow(mobilePage, 'Mobile Rig Builder de');
      mobileErrors.assertClean();
    } finally {
      await mobileContext.close();
    }

    errors.assertClean();
  });

  test('Batch 5 (de): Scale Heatmap & Legato render localized KPI and legend strings', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.addInitScript(() => {
      window.localStorage.setItem('gt_language', 'de');
    });

    // Scale Heatmap in German
    await gotoAppRoute(page, '#/exercises?tab=heatmap');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.getByText(de['heatmap.notesPlayed'])).toBeVisible();
    await expect(page.getByText(de['heatmap.scaleCoverage'])).toBeVisible();
    await expect(page.getByRole('button', { name: de['heatmap.resetHeatmap'] })).toBeVisible();
    await expect(page.getByText(de['heatmap.legendUnplayed'])).toBeVisible();
    await expect(page.locator('main')).not.toContainText('Notes Played');
    await assertNoHorizontalOverflow(page, 'Scale Heatmap de');

    // Legato in German
    await gotoAppRoute(page, '#/exercises?tab=legato');
    await expect(page.getByText(de['legato.legendPickOnce'])).toBeVisible();
    await expect(page.getByText(de['legato.legendFinger'])).toBeVisible();
    await expect(page.locator('main')).not.toContainText('Pick once');
    await assertNoHorizontalOverflow(page, 'Legato de');

    errors.assertClean();
  });

  test('Batch 5 (de): Desktop Songs Studio renders localized StemMixer & TrackLoopTimeline controls', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.addInitScript(() => {
      window.localStorage.setItem('gt_language', 'de');
    });

    await gotoAppRoute(page, '#/track-extraction');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    // Open seeded "Neon Riff (Studio Session)" song in StemMixer
    await page.getByText('Neon Riff (Studio Session)').first().click();
    await expect(page.getByRole('button', { name: de['songs.backToSongs'] })).toBeVisible();
    await expect(page.getByText(de['songs.guitarModeSplit'])).toBeVisible();
    await expect(page.getByText(de['songs.guitarModeCombined'])).toBeVisible();
    await expect(page.getByRole('button', { name: de['songs.openStemsFolder'] })).toBeVisible();
    await expect(page.getByRole('link', { name: de['songs.exportZip'] })).toBeVisible();
    await expect(page.getByText(de['timeline.fullSong'])).toBeVisible();
    await expect(page.getByRole('button', { name: de['timeline.fit'], exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: de['timeline.zoomSection'] })).toBeVisible();
    await expect(page.getByRole('button', { name: de['timeline.follow'] })).toBeVisible();

    // Enable Loop to reveal localized Set A / Set B / Snap Bars controls
    await page.getByRole('button', { name: de['common.loop'], exact: true }).click();
    await expect(page.getByRole('button', { name: de['timeline.snapBars'] })).toBeVisible();
    await expect(page.getByRole('button', { name: de['timeline.setA'] })).toBeVisible();
    await expect(page.getByRole('button', { name: de['timeline.setB'] })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Desktop Songs Studio StemMixer de');

    errors.assertClean();
  });
});

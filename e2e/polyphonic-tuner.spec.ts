import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { getTauriInvocations, installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test('Tools polyphonic tuner switches modes, strobe, 10-string Just Intonation setup, intonation check, and passes WCAG 2.1 AA', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=tuner');

  const tunerCard = page.locator('#studio-tuner');
  await expect(tunerCard.getByRole('button', { name: 'Start Tuner' })).toBeVisible();
  await expect(tunerCard.locator('input[type="range"]')).toHaveCount(0);

  // Switch modes & displays
  await tunerCard.getByRole('button', { name: 'Poly', exact: true }).click();
  await expect(tunerCard.getByRole('button', { name: 'Poly', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(tunerCard.getByLabel('Poly', { exact: true })).toBeVisible();

  await tunerCard.getByRole('button', { name: 'Chromatic', exact: true }).click();
  await tunerCard.getByRole('button', { name: 'Strobe', exact: true }).click();
  await expect(tunerCard.getByRole('button', { name: 'Strobe', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Open Setup drawer -> 10-String Guitar Standard (G#0) + Just Intonation (5-limit) + A4 = 432 Hz
  await tunerCard.getByRole('button', { name: 'Setup', exact: true }).click();
  await tunerCard.getByRole('combobox', { name: 'Target source', exact: true }).selectOption('extended');
  await tunerCard.getByRole('combobox', { name: 'Extended / Custom (4–12)', exact: true }).selectOption('ext-10-std');
  await tunerCard.getByRole('combobox', { name: 'Temperament', exact: true }).selectOption('just-5-limit');
  await tunerCard.getByRole('button', { name: '432', exact: true }).click();

  await expect(tunerCard.locator('p').getByText('10-String Guitar Standard (G#0)')).toBeVisible();
  await expect(tunerCard.locator('p').getByText('A4 = 432 Hz')).toBeVisible();
  await expect(tunerCard.getByRole('button', { name: /10th/i })).toBeVisible();
  const subtitleSingleLine = await tunerCard.locator('p').first().evaluate((el) => {
    return el.scrollHeight <= el.clientHeight + 2;
  });
  expect(subtitleSingleLine).toBe(true);

  // Open 2-strum 12th-fret intonation view
  await tunerCard.getByRole('button', { name: 'Intonation', exact: true }).click();
  await expect(tunerCard.getByRole('button', { name: '1. Open strings' })).toBeVisible();
  await expect(tunerCard.getByRole('button', { name: '2. 12th fret' })).toBeVisible();

  // Accessibility check (Dark & Light themes)
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.waitForTimeout(350);
    const axe = await new AxeBuilder({ page })
      .include('#studio-tuner')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations, `WCAG violations in ${theme} theme`).toEqual([]);
  }
});

test('Desktop Rig Builder inline tuner drawer and GlobalRigBar popover integrate with Silent Tune', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': {
        practice: JSON.stringify({
          version: 2,
          globalRigEnabled: true,
          activeRigId: 'british-ac10',
          workspaceMode: { instrument: 'guitar', profile: 'advanced' },
        }),
      },
    },
  });

  await gotoAppRoute(page, '#/rig-builder');
  await page.waitForTimeout(250);

  // Open inline Tuner drawer next to Audio
  const rigTunerBtn = page.locator('main').getByRole('button', { name: 'Tuner', exact: true }).first();
  await expect(rigTunerBtn).toBeVisible();
  await rigTunerBtn.click();
  await expect(rigTunerBtn).toHaveAttribute('aria-expanded', 'true');

  // Verify Silent Tune toggle appears when attached to live rig DI tap
  const silentBtn = page.locator('main').getByRole('button', { name: /Silent Tune|Muted/i });
  await expect(silentBtn).toBeVisible();
  await silentBtn.click();
  await expect(page.locator('main').getByRole('button', { name: 'Muted' })).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(async () =>
      (await getTauriInvocations(page)).some(
        (c) => c.cmd === 'live_rig_set_tuner_mute' && c.args?.muted === true,
      ),
    )
    .toBe(true);

  // Navigate to Tabs and open the GlobalRigBar Tuner popover
  await gotoAppRoute(page, '#/tabs');
  const globalRigRegion = page.getByRole('region', { name: /Global Rig/i });
  await expect(globalRigRegion).toBeVisible();
  const barTunerBtn = globalRigRegion.getByRole('button', { name: 'Tuner', exact: true });
  await barTunerBtn.click();
  const dialog = page.getByRole('dialog', { name: /Tuner/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Open Full Tuner' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Mobile portrait GlobalRigBar popover and Tools setup drawer clear bottom nav at scrollY = 0', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await stubExternalNetwork(page);
  await installDesktopHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': {
        practice: JSON.stringify({
          version: 2,
          globalRigEnabled: true,
          activeRigId: 'british-ac10',
          workspaceMode: { instrument: 'guitar', profile: 'advanced' },
        }),
      },
    },
  });

  await gotoAppRoute(page, '#/tools?tool=tuner');
  const mobileNav = page.locator('nav[data-mobile-nav="true"]');
  await expect(mobileNav).toBeVisible();

  // 1. GlobalRigBar Tuner popover at scrollY = 0
  const globalRigRegion = page.getByRole('region', { name: /Global Rig/i });
  await globalRigRegion.getByRole('button', { name: 'Tuner', exact: true }).click();
  const popover = page.getByRole('dialog', { name: /Tuner/i });
  await expect(popover).toBeVisible();

  await popover.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const popoverCheck = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]');
    const link = dlg?.querySelector<HTMLElement>('a[href="#/tools?tool=tuner"]');
    if (!nav || !dlg || !link) return null;
    const navRect = nav.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    const hit = document.elementFromPoint(
      linkRect.left + linkRect.width / 2,
      linkRect.top + linkRect.height / 2,
    );
    return {
      linkBottom: linkRect.bottom,
      navTop: navRect.top,
      hitInsideLink: Boolean(hit && link.contains(hit)),
    };
  });
  expect(popoverCheck).not.toBeNull();
  expect(popoverCheck!.linkBottom).toBeLessThan(popoverCheck!.navTop);
  expect(popoverCheck!.hitInsideLink).toBe(true);

  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();

  // 2. Tools page Setup drawer scrolled into view and to bottom clears nav[data-mobile-nav="true"]
  const tunerCard = page.locator('#studio-tuner');
  await tunerCard.getByRole('button', { name: 'Setup', exact: true }).click();
  await page.evaluate(async () => {
    const card = document.querySelector<HTMLElement>('#studio-tuner');
    const drawer = Array.from(card?.querySelectorAll<HTMLElement>('div') ?? []).find(
      (el) => getComputedStyle(el).overflowY === 'auto',
    );
    drawer?.scrollIntoView({ block: 'start', behavior: 'instant' });
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  const setupCheck = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
    const card = document.querySelector<HTMLElement>('#studio-tuner');
    const drawer = Array.from(card?.querySelectorAll<HTMLElement>('div') ?? []).find(
      (el) => getComputedStyle(el).overflowY === 'auto',
    );
    if (!nav || !drawer) return null;
    drawer.scrollTop = drawer.scrollHeight;
    const buttons = drawer.querySelectorAll<HTMLElement>('button');
    const lastBtn = buttons[buttons.length - 1];
    if (!lastBtn) return null;
    const navRect = nav.getBoundingClientRect();
    const btnRect = lastBtn.getBoundingClientRect();
    const hit = document.elementFromPoint(
      btnRect.left + btnRect.width / 2,
      btnRect.top + btnRect.height / 2,
    );
    return {
      btnBottom: btnRect.bottom,
      navTop: navRect.top,
      hitInsideBtn: Boolean(hit && lastBtn.contains(hit)),
    };
  });
  expect(setupCheck).not.toBeNull();
  expect(setupCheck!.btnBottom).toBeLessThan(setupCheck!.navTop);
  expect(setupCheck!.hitInsideBtn).toBe(true);

  await context.close();
});

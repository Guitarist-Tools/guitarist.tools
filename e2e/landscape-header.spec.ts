import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 852, height: 393 },
});

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  // Headless Chromium denies real OS screen-wake-lock permission; stub a spec-compliant sentinel
  // so default-on wake lock acquisition and toggling are verified deterministically.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          const listeners = new Set<() => void>();
          const sentinel = {
            released: false,
            async release() {
              if (sentinel.released) return;
              sentinel.released = true;
              for (const fn of listeners) fn();
            },
            addEventListener(_type: string, fn: () => void) {
              listeners.add(fn);
            },
            removeEventListener(_type: string, fn: () => void) {
              listeners.delete(fn);
            },
          };
          return sentinel;
        },
      },
    });
  });
});

test('phone landscape Session header and Global Rig bar stay compact without double top spacing', async ({ page }) => {
  const errors = attachErrorWatchers(page);

  // Enable Global Rig via Rig Builder so the live GlobalRigBar renders above SessionPage
  await gotoAppRoute(page, '#/rig-builder');
  const globalRigSwitch = page.getByRole('switch', { name: /Use globally/i });
  await expect(globalRigSwitch).toBeVisible();
  await globalRigSwitch.click();
  await expect(globalRigSwitch).toHaveAttribute('aria-checked', 'true');

  await gotoAppRoute(page, '#/session/daily');

  const rigBar = page.getByRole('region', { name: 'Active global rig' });
  const header = page.getByTestId('session-header');
  const timerProgress = page.getByRole('progressbar', { name: 'Exercise timer progress' });

  await expect(rigBar).toBeVisible();
  await expect(header).toBeVisible();
  await expect(timerProgress).toBeVisible();

  const geometry = await page.evaluate(() => {
    const rig = document.querySelector('[aria-label="Active global rig"]')?.getBoundingClientRect();
    const hdr = document.querySelector('[data-testid="session-header"]')?.getBoundingClientRect();
    const timer = document.querySelector('[aria-label="Exercise timer progress"]')?.closest('section')?.getBoundingClientRect();
    const exitBtn = document.querySelector('[data-testid="session-header"] button')?.getBoundingClientRect();
    const wakeBtn = document.querySelector('[data-testid="session-wake-lock"]')?.getBoundingClientRect();
    const stepNav = document.querySelector('[data-testid="session-header"] nav')?.getBoundingClientRect();
    return {
      rigHeight: rig?.height ?? -1,
      rigBottom: rig?.bottom ?? -1,
      headerTop: hdr?.top ?? -1,
      headerHeight: hdr?.height ?? -1,
      timerTop: timer?.top ?? -1,
      timerBottom: timer?.bottom ?? -1,
      exitRight: exitBtn?.right ?? -1,
      wakeLeft: wakeBtn?.left ?? -1,
      wakeRight: wakeBtn?.right ?? -1,
      wakeWidth: wakeBtn?.width ?? -1,
      stepNavLeft: stepNav?.left ?? -1,
      hasWakeLock: 'wakeLock' in navigator,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

  // Positive lower bounds guard against missing-element false passes.
  expect(geometry.rigHeight).toBeGreaterThan(24);
  expect(geometry.rigHeight).toBeLessThanOrEqual(52);
  expect(geometry.headerTop - geometry.rigBottom).toBeGreaterThanOrEqual(0);
  expect(geometry.headerTop - geometry.rigBottom).toBeLessThanOrEqual(16);

  // Unified single-row Session header keeping visual order aligned with DOM/Tab order.
  expect(geometry.headerHeight).toBeGreaterThan(24);
  expect(geometry.headerHeight).toBeLessThanOrEqual(46);
  if (geometry.hasWakeLock) {
    expect(geometry.wakeWidth).toBeGreaterThanOrEqual(32);
    expect(geometry.wakeWidth).toBeLessThanOrEqual(56);
    expect(geometry.exitRight).toBeLessThanOrEqual(geometry.wakeLeft + 1);
    expect(geometry.wakeRight).toBeLessThanOrEqual(geometry.stepNavLeft + 1);

    const wakeBtn = page.getByTestId('session-wake-lock');
    await expect(wakeBtn).toHaveAttribute('aria-pressed', 'true');
    await wakeBtn.click();
    await expect(wakeBtn).toHaveAttribute('aria-pressed', 'false');
    await wakeBtn.click();
    await expect(wakeBtn).toHaveAttribute('aria-pressed', 'true');
  }

  // Combined Global Rig + Session header + Timer leaves >215px of the 393px viewport for practice content.
  expect(geometry.timerTop).toBeGreaterThan(geometry.headerTop);
  expect(geometry.timerBottom).toBeLessThanOrEqual(175);
  expect(geometry.overflowX).toBeLessThanOrEqual(1);

  const a11y = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = a11y.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(severe).toEqual([]);

  errors.assertClean();
});

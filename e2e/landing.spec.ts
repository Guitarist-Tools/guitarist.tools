import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('Landing Page (Proposal B — Interactive Studio Showcase)', () => {
  test('Hero tabs, Guitar/Bass mode switcher, and authentic mocks work end-to-end', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      window.localStorage.setItem('color-scheme', 'dark');
    });
    await page.goto('/');

    // 1. Songs Studio active by default with named markers
    const heroSongs = page.locator('[data-hero-mock="songs"]');
    await expect(heroSongs).toBeVisible();
    const introMarker = heroSongs.locator('[data-song-marker="0"]');
    await introMarker.click();
    await expect(introMarker).toHaveAttribute('aria-pressed', 'true');

    // 2. Tabs Editor: 6-string Guitar -> 4-string Bass + clickable note cell
    await page.click('[data-showcase-tab="tabs"]');
    const heroTabs = page.locator('[data-hero-mock="tabs"]');
    await expect(heroTabs).toBeVisible();
    await expect(heroTabs.locator('[data-tabs-strings]')).toContainText('6-Str');

    const secondNote = heroTabs.locator('[data-tab-cell="0:1"]');
    await secondNote.click();
    await expect(secondNote).toHaveClass(/is-selected-cell/);

    await page.click('[data-hero-instrument="bass"]');
    await expect(heroTabs.locator('[data-tabs-strings]')).toContainText('4-Str');
    await expect(heroTabs.locator('[data-tabs-rig-name]')).toContainText('Classic P-Bass Clean');

    // 3. NAM Rigs: Bass rig -> Guitar rig + pedal bypass & pickup toggle
    await page.click('[data-showcase-tab="rigs"]');
    const heroRigs = page.locator('[data-hero-mock="rigs"]');
    await expect(heroRigs).toBeVisible();
    await expect(heroRigs.locator('[data-rig-chain-text]')).toContainText('JC-120 NAM');

    const firstBassPedal = heroRigs.locator('[data-rig-pedal]').first();
    await expect(firstBassPedal).toHaveAttribute('aria-pressed', 'true');
    await firstBassPedal.click();
    await expect(firstBassPedal).toHaveAttribute('aria-pressed', 'false');

    await page.click('[data-hero-instrument="guitar"]');
    await expect(heroRigs.locator('[data-rig-chain-text]')).toContainText('5150 III NAM');
    const neckPickup = heroRigs.locator('[data-rig-pickup]').nth(1);
    await neckPickup.click();
    await expect(neckPickup).toHaveAttribute('aria-pressed', 'true');

    // 4. Scale Explorer: 24-fret neck, scale switch, chord tone & left-handed toggle
    await page.click('[data-showcase-tab="scales"]');
    const heroScales = page.locator('[data-hero-mock="scales"]');
    await expect(heroScales).toBeVisible();
    await heroScales.locator('[data-sc-scale="harmMin"]').click();
    await expect(heroScales.locator('.gmsc-title')).toHaveText('E Harmonic Minor');
    await heroScales.locator('[data-sc-lefty]').click();
    await expect(heroScales.locator('.gmsc-meta')).toContainText('Left-Handed');

    // 4b. Polyphonic Tuner: 7-string Bb Standard, temperament switch, Lock In Tune, Strobe & Intonation
    await page.click('[data-showcase-tab="tuner"]');
    const heroTuner = page.locator('[data-hero-mock="tuner"]');
    await expect(heroTuner).toBeVisible();
    await expect(heroTuner.locator('.gmpt-col')).toHaveCount(7);
    await heroTuner.locator('[data-pt-temp="sweet"]').click();
    await expect(heroTuner.locator('[data-pt-subtitle]')).toContainText('Sweetened Electric');
    await heroTuner.locator('[data-pt-lock-all]').click();
    await expect(heroTuner.locator('[data-pt-status]')).toContainText('All strings in tune');
    await heroTuner.locator('[data-pt-view="intonation"]').click();
    await expect(heroTuner.locator('.gmpt-table')).toBeVisible();
    await heroTuner.locator('[data-pt-view="strobe"]').click();
    await expect(heroTuner.locator('.gmpt-strobe-panel')).toBeVisible();
    await page.click('[data-hero-instrument="bass"]');
    await expect(heroTuner.locator('[data-pt-subtitle]')).toContainText('5-String Bass Low B');
    await page.click('[data-hero-instrument="guitar"]');
    await expect(heroTuner.locator('[data-pt-subtitle]')).toContainText('7-String Bb Standard');

    // 5. Spotlight Cards: Scroll into view to lazy-hydrate, then test Frontier telemetry & compact Scale Explorer
    const analytics = page.locator('[data-app-mock="analytics"]');
    await analytics.scrollIntoViewIfNeeded();
    await analytics.locator('[data-frontier-idx="9"]').click();
    await expect(analytics).toContainText('162 BPM · 72%');

    const compactScales = page.locator('[data-app-mock="scales-compact"]');
    await compactScales.scrollIntoViewIfNeeded();
    await expect(compactScales.locator('.gmsc-meta')).toContainText('4-String Bass');
    await compactScales.locator('[data-sc-inst="guitar"]').click();
    await expect(compactScales.locator('.gmsc-meta')).toContainText('Standard E (E A D G B E)');

    expect(pageErrors).toEqual([]);
  });

  test('preserves non-English localization and keyboard focus across interactive mock updates', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('color-scheme', 'dark');
    });
    await page.goto('/');

    // Switch landing page language to German (de)
    await page.selectOption('#lang-select', 'de');
    await expect(page.locator('[data-showcase-tab="scales"]')).toHaveText('Skalen-Explorer');

    // Keyboard arrow navigation on Hero tablist -> End focuses Polyphonic Tuner -> ArrowLeft focuses Scale Explorer
    const songsTab = page.locator('[data-showcase-tab="songs"]');
    await songsTab.focus();
    await page.keyboard.press('End');
    await expect(page.locator('[data-showcase-tab="tuner"]')).toBeFocused();
    await expect(page.locator('[data-showcase-tab="tuner"]')).toHaveText('Polyphoner Tuner');
    await expect(page.locator('[data-hero-mock="tuner"]')).toBeVisible();

    const tunerLockBtn = page.locator('[data-hero-mock="tuner"] [data-pt-lock-all]');
    await tunerLockBtn.focus();
    await page.keyboard.press('Enter');
    await expect(tunerLockBtn).toBeFocused();
    await expect(tunerLockBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-hero-mock="tuner"] [data-pt-status]')).toContainText(
      'Alle Saiten gestimmt',
    );

    await page.locator('[data-showcase-tab="tuner"]').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-showcase-tab="scales"]')).toBeFocused();
    await expect(page.locator('[data-hero-mock="scales"]')).toBeVisible();

    // Scale Explorer retains German labels and keyboard focus after interacting
    const heroScales = page.locator('[data-hero-mock="scales"]');
    const leftyBtn = heroScales.locator('[data-sc-lefty]');
    await expect(leftyBtn).toContainText('Linkshänder');
    await leftyBtn.focus();
    await page.keyboard.press('Enter');
    await expect(leftyBtn).toBeFocused();
    await expect(leftyBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(leftyBtn).toContainText('Linkshänder');
    await expect(heroScales.locator('.gmsc-legend')).toContainText('Grundton (1)');

    // Analytics Frontier retains German labels and keyboard focus on dot Enter activation
    const analytics = page.locator('[data-app-mock="analytics"]');
    await analytics.scrollIntoViewIfNeeded();
    await expect(analytics.locator('.gma-title')).toHaveText('Tempo-vs.-Genauigkeit-Grenze');
    const breakdownDot = analytics.locator('[data-frontier-idx="9"]');
    await breakdownDot.focus();
    await page.keyboard.press('Enter');
    await expect(breakdownDot).toBeFocused();
    await expect(breakdownDot).toHaveAttribute('aria-pressed', 'true');
    await expect(analytics.locator('.gma-title')).toHaveText('Tempo-vs.-Genauigkeit-Grenze');
    await expect(analytics).toContainText('162 BPM · 72%');

    // Rig Builder preserves German preset & rail labels across Guitar -> Bass -> Guitar toggles
    await page.click('[data-showcase-tab="rigs"]');
    const heroRigs = page.locator('[data-hero-mock="rigs"]');
    await expect(heroRigs.locator('[data-rig-preset-count]')).toHaveText('Gespeicherte Rigs (8)');
    await page.click('[data-hero-instrument="bass"]');
    await expect(heroRigs.locator('[data-rig-preset-count]')).toHaveText('Gespeicherte Rigs (3)');
    await expect(heroRigs.locator('[data-i18n="mock.rig.addPedal"]')).toHaveText('Pedal hinzufügen');
    await page.click('[data-hero-instrument="guitar"]');
    await expect(heroRigs.locator('[data-i18n="mock.rig.addFx"]')).toHaveText('FX hinzufügen');

    // Tabs Editor preserves German doc title when switching back to Guitar
    await page.click('[data-showcase-tab="tabs"]');
    await expect(page.locator('[data-hero-mock="tabs"] [data-tabs-doc-title]')).toHaveText(
      'E-Moll-Pentatonik Bend & Legato',
    );
  });

  test('passes WCAG 2.1 AA with zero horizontal overflow on desktop and mobile in dark & light themes', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    for (const theme of ['dark', 'light'] as const) {
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.addInitScript((t) => {
        window.localStorage.setItem('color-scheme', t);
      }, theme);
      await page.goto('/');

      const desktopOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(desktopOverflow, `desktop ${theme} horizontal overflow`).toBe(0);

      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const severe = axe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(severe, `WCAG AA violations (${theme})`).toEqual([]);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Compact single-row mobile header (<= 68px, no double-row subbar)
    const headerHeight = await page
      .locator('.landing-header')
      .evaluate((el) => Math.round(el.getBoundingClientRect().height));
    expect(headerHeight, 'mobile header stays single-row compact').toBeLessThanOrEqual(68);

    // Mobile popover menu opens, exposes Studio/Guitar/Bass + language + theme, and closes cleanly
    const menuBtn = page.locator('#header-menu-toggle');
    const menuPanel = page.locator('#header-menu-panel');
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(menuPanel).toBeVisible();
    await expect(page.locator('#header-menu-panel #lang-select')).toBeVisible();
    await expect(page.locator('#header-menu-panel #theme-toggle')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(menuPanel).not.toBeVisible();

    // Clicking an in-page anchor inside the mobile sheet dismisses the sheet
    await menuBtn.click();
    await expect(menuPanel).toBeVisible();
    await page.click('#header-menu-panel a[href="#features"]');
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(menuPanel).not.toBeVisible();

    // Resizing from open mobile sheet to desktop restores inline header with zero overflow
    await menuBtn.click();
    await expect(menuPanel).toBeVisible();
    await page.setViewportSize({ width: 1120, height: 820 });
    await expect(menuPanel).toBeVisible();
    await expect(menuBtn).not.toBeVisible();
    await page.selectOption('#lang-select', 'ru');
    const narrowDesktopRuOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(narrowDesktopRuOverflow, 'narrow desktop 1120px ru header overflow').toBe(0);
    await page.selectOption('#lang-select', 'en');
    await page.setViewportSize({ width: 390, height: 844 });

    // Showcase tabs remain on a single horizontal row (no 2x2 grid wrapping)
    const tabTopPositions = await page
      .locator('.showcase-tab')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tabTopPositions).size, 'showcase tabs stay on one row').toBe(1);

    for (const tab of ['songs', 'tabs', 'rigs', 'scales', 'tuner'] as const) {
      await page.click(`[data-showcase-tab="${tab}"]`);
      const mobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(mobileOverflow, `mobile 390px overflow on ${tab}`).toBe(0);
    }

    // Songs Studio sliders must paint their track on runnable-track, never on the 44px <input> host
    await page.click('[data-showcase-tab="songs"]');
    const sliderBg = await page.locator('[data-hero-mock="songs"] .gms-slider').first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { bgColor: style.backgroundColor, bgImage: style.backgroundImage };
    });
    expect(sliderBg.bgImage, 'slider host has no gradient fill').toBe('none');
    expect(sliderBg.bgColor, 'slider host background is transparent').toBe('rgba(0, 0, 0, 0)');

    // Scale Explorer on mobile must keep strictly <= 2 rows of visible buttons and hide Bass Cell in Guitar mode
    await page.click('[data-showcase-tab="scales"]');
    await expect(page.locator('[data-hero-mock="scales"] [data-sc-pos="basscell"]')).toBeHidden();
    const heroScaleButtonRows = await page
      .locator('[data-hero-mock="scales"] .gmsc-card button:visible')
      .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    expect(heroScaleButtonRows, 'hero Scale Explorer mobile button rows <= 2').toBeLessThanOrEqual(2);

    const compactScaleHost = page.locator('[data-app-mock="scales-compact"]');
    await compactScaleHost.scrollIntoViewIfNeeded();
    await expect(compactScaleHost.locator('.gmsc-note').first()).toBeVisible();
    const compactScaleButtonRows = await compactScaleHost
      .locator('.gmsc-card button:visible')
      .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    expect(compactScaleButtonRows, 'compact Scale Explorer mobile button rows <= 2').toBeLessThanOrEqual(2);

    // Every Scale Explorer fretboard note pill on mobile must stay a true 1:1 circle inside its fret cell
    for (const selector of ['[data-hero-mock="scales"]', '[data-app-mock="scales-compact"]'] as const) {
      const noteGeometry = await page.locator(`${selector} .gmsc-note`).evaluateAll((els) =>
        els.map((el) => {
          const rect = el.getBoundingClientRect();
          const cell = el.parentElement!.getBoundingClientRect();
          return {
            width: rect.width,
            height: rect.height,
            delta: Math.abs(rect.width - rect.height),
            fitsCell: rect.width <= cell.width - 2 && rect.height <= cell.height - 2,
          };
        }),
      );
      expect(noteGeometry.length, `${selector} renders fretboard notes`).toBeGreaterThan(0);
      for (const note of noteGeometry) {
        expect(note.delta, `${selector} note width (${note.width}) matches height (${note.height})`).toBeLessThanOrEqual(0.5);
        expect(note.fitsCell, `${selector} note fits cleanly inside its fret cell`).toBe(true);
      }
    }
  });

  test('AI Jam requirements, Magenta link, and Offline-First Inspect Files toggle work', async ({
    page,
  }) => {
    await page.goto('/');

    const magentaLink = page.locator('a[href="https://magenta.withgoogle.com/mrt3"]');
    await expect(magentaLink).toBeVisible();

    const q8Btn = page.locator('[data-jam-tier="q8"]');
    await q8Btn.click();
    await expect(q8Btn).toHaveAttribute('aria-pressed', 'true');

    const bandBtn = page.locator('[data-jam-mix="band"]');
    await bandBtn.click();
    await expect(bandBtn).toHaveAttribute('aria-pressed', 'true');

    const highGainBtn = page.locator('[data-phone-rig="highgain"]');
    await highGainBtn.click();
    await expect(highGainBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#phone-rig-name')).toHaveText('5150 III High-Gain');
  });

  test('dedicated /guitar/ and /bass/ exercise pages pass interactive, deep-link, and WCAG AA checks', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    for (const subpage of ['/guitar/', '/bass/'] as const) {
      for (const theme of ['dark', 'light'] as const) {
        await page.setViewportSize({ width: 1280, height: 820 });
        await page.addInitScript((t) => {
          window.localStorage.setItem('color-scheme', t);
        }, theme);
        await page.goto(subpage);

        const desktopOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(desktopOverflow, `${subpage} desktop ${theme} overflow`).toBe(0);

        const axe = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        const severe = axe.violations.filter(
          (v) => v.impact === 'critical' || v.impact === 'serious',
        );
        expect(severe, `${subpage} WCAG AA violations (${theme})`).toEqual([]);
      }

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(subpage);
      const mobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(mobileOverflow, `${subpage} mobile 390px overflow`).toBe(0);
    }

    // Guitar interactive controls & deep links
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto('/guitar/');
    await page.click('[data-caged-shape="E"]');
    await expect(page.locator('[data-caged-shape="E"]')).toHaveAttribute('aria-pressed', 'true');
    await page.click('[data-bend-target="100"]');
    await expect(page.locator('#bend-cents-readout')).toContainText('+100¢');
    await expect(page.locator('a[href*="instrument=guitar&tab=open-chords"]')).toBeVisible();
    await expect(page.locator('a[href*="instrument=guitar&tab=barre-chords"]')).toBeVisible();

    // Bass global 4/5/6-string switcher, Berklee teleprompter, and 1-click app deep link
    await page.goto('/bass/');
    await page.click('[data-bass-strings="4"]');
    await expect(page.locator('#bass-tuning-readout')).toContainText('4-String');
    await page.click('[data-bass-strings="6"]');
    await expect(page.locator('#bass-tuning-readout')).toContainText('6-String');
    await page.click('[data-berklee-mode="intervals"]');
    await expect(page.locator('#bass-teleprompter')).toContainText('b7');

    // Deep-link into app.html in Bass mode directly on Berklee Positions
    await page.click('a[href*="instrument=bass&tab=bass-berklee"]');
    await expect(page).toHaveURL(/app\.html#\/exercises\?.*tab=bass-berklee/);
    await expect(page.getByRole('heading', { name: /Berklee Positions/i })).toBeVisible();
  });
});

test.describe('Coarse-pointer landing touch targets & font CLS hygiene (AUD-016)', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('bend slider, Scale Explorer mock controls meet >= 44px touch targets and landing page uses display=optional', async ({
    page,
  }) => {
    await page.goto('/guitar/');
    const bendSlider = page.locator('#bend-cents-slider');
    await bendSlider.scrollIntoViewIfNeeded();
    const bendBox = await bendSlider.boundingBox();
    expect(bendBox).not.toBeNull();
    expect(bendBox!.height).toBeGreaterThanOrEqual(44);

    await page.goto('/');
    await page.click('[data-showcase-tab="scales"]');
    const heroScales = page.locator('[data-hero-mock="scales"]');
    await expect(heroScales).toBeVisible();

    const targetHeights = await heroScales
      .locator('.gmsc-seg-btn:visible, .gmsc-pos-btn:visible, .gmsc-lefty-btn:visible')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(targetHeights.length).toBeGreaterThan(0);
    for (const h of targetHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }

    await page.click('[data-showcase-tab="tuner"]');
    const heroTuner = page.locator('[data-hero-mock="tuner"]');
    await expect(heroTuner).toBeVisible();
    const tunerTargetHeights = await heroTuner
      .locator('.gmpt-card button:visible')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(tunerTargetHeights.length).toBeGreaterThan(0);
    for (const h of tunerTargetHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }

    const fontLinks = await page.request.get('/');
    const html = await fontLinks.text();
    expect(html).toContain('display=optional');
    expect(html).not.toContain('display=swap');
  });
});

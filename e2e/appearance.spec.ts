import { expect, test, type Page } from '@playwright/test';
import { THEME_PREFERENCES } from '../src/domain/types';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

const option = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

test('legacy theme, preset defaults and accent overrides survive reload and follow the OS only in System', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await gotoAppRoute(page, '#/settings');
  await page.evaluate(() => localStorage.setItem('color-scheme', 'dark'));
  await page.reload();
  const root = page.locator('html');
  await expect(option(page, 'Dark')).toBeChecked();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await option(page, 'Studio').check();
  await expect(root).toHaveAttribute('data-accent', 'teal');
  await page.keyboard.press('ArrowRight');
  await expect(option(page, 'Walnut')).toBeChecked();
  await expect(root).toHaveAttribute('data-accent', 'copper');
  await option(page, 'Indigo').check();
  await option(page, 'Manuscript').check();
  await page.reload();
  await expect(option(page, 'Manuscript')).toBeChecked();
  await expect(option(page, 'Indigo')).toBeChecked();
  await expect(root).toHaveAttribute('data-accent', 'indigo');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await option(page, 'Theme default').check();
  await expect(root).toHaveAttribute('data-accent', 'blue');
  await option(page, 'System').check();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(option(page, 'System')).toBeChecked();
  expect(await page.evaluate(() => [localStorage.getItem('color-scheme'), localStorage.getItem('color-accent')]))
    .toEqual([null, null]);
});

test('fretboard markers update across tabs without changing scale degrees', async ({ page, context }) => {
  await gotoAppRoute(page, '#/scale-explorer');
  await option(page, 'Intervals').click();
  const board = page.getByRole('region', { name: /fretboard/i });
  const markers = board.locator('[data-fret-marker]');
  await expect(markers).toHaveCount(10);
  expect(await markers.evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-fret-marker')))))
    .toEqual([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
  const degrees = await board.getByRole('table').textContent();
  await page.evaluate(() => {
    window.addEventListener('gt:theme-changed', () => document.body.dataset.paletteChanged = 'true');
  });

  const settings = await context.newPage();
  await stubExternalNetwork(settings);
  await gotoAppRoute(settings, '#/settings');
  const group = settings.getByRole('radiogroup', { name: 'Fretboard markers' });
  await expect(group.getByRole('radio', { name: 'Dots', exact: true })).toBeChecked();
  for (const [label, style, shape] of [
    ['Dots', 'dots', 'circle'], ['Bars', 'bars', 'rect'],
    ['Triangles', 'triangles', 'path'], ['Side dots', 'sideDots', 'circle'],
  ]) {
    await group.getByRole('radio', { name: label, exact: true }).check();
    await expect(board.locator(`[data-marker-style="${style}"]`)).toHaveCount(10);
    for (const fret of [3, 12, 24]) {
      await expect(board.locator(`[data-fret-marker="${fret}"] ${shape}`)).toHaveCount(fret === 3 ? 1 : 2);
    }
  }
  const scrollerBox = await board.boundingBox();
  const sideDot = await markers.first().locator('circle').boundingBox();
  const topNote = await board.locator('[role="cell"] [class*="noteDot"]').first().boundingBox();
  expect(sideDot!.y).toBeGreaterThanOrEqual(scrollerBox!.y);
  // Leave at least 4px above string 1 note dots so .chordTone rings (2px outline + 2px offset) stay clear.
  expect(sideDot!.y + sideDot!.height).toBeLessThan(topNote!.y - 4);

  await group.getByRole('radio', { name: 'None' }).check();
  await expect(markers).toHaveCount(0);
  expect(await board.getByRole('table').textContent()).toBe(degrees);
  await expect(page.locator('body')).not.toHaveAttribute('data-palette-changed');
  await settings.reload();
  await expect(group.getByRole('radio', { name: 'None' })).toBeChecked();

  // Clearing localStorage in another tab must also notify marker subscribers back to defaults.
  await settings.evaluate(() => localStorage.clear());
  await expect(board.locator('[data-marker-style="dots"]')).toHaveCount(10);
});

test('side dots clear chord-tone rings without clipping and 4-string bass octave dots sit between strings', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  await option(page, 'Side dots').check();

  for (const [label, route, viewport] of [
    ['guitar desktop', '#/scale-explorer?instrument=guitar', { width: 1280, height: 800 }],
    ['bass desktop', '#/scale-explorer?instrument=bass', { width: 1280, height: 800 }],
    ['guitar mobile landscape', '#/scale-explorer?instrument=guitar', { width: 844, height: 390 }],
    ['bass mobile landscape', '#/scale-explorer?instrument=bass', { width: 844, height: 390 }],
  ] as const) {
    await page.setViewportSize(viewport);
    await gotoAppRoute(page, route);
    const board = page.getByRole('region', { name: /fretboard/i });
    const scrollerBox = await board.boundingBox();
    const sideDot = await board.locator('[data-marker-style="sideDots"] circle').first().boundingBox();
    const topNote = await board.locator('[role="cell"] [class*="noteDot"]').first().boundingBox();
    expect(sideDot!.y, `${label}: not clipped at top`).toBeGreaterThanOrEqual(scrollerBox!.y);
    expect(sideDot!.y + sideDot!.height, `${label}: clears chord-tone outline ring`).toBeLessThan(topNote!.y - 4);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoAppRoute(page, '#/settings');
  await option(page, 'Dots').check();

  // Verify 4-string bass 12th-fret double dots sit cleanly between strings 1-2 (G-D) and 3-4 (A-E).
  await gotoAppRoute(page, '#/exercises?instrument=bass&tab=bass-patterns');
  const bassDiagram = page.locator('svg[role="group"]');
  const octaveDots = bassDiagram.locator('[data-fret-marker="12"] circle');
  await expect(octaveDots).toHaveCount(2);
  const alignment = await bassDiagram.evaluate((svg) => {
    const dots = Array.from(svg.querySelectorAll('[data-fret-marker="12"] circle')).map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, centerY: r.top + r.height / 2 };
    });
    const strings = Array.from(svg.querySelectorAll('line'))
      .map((line) => line.getBoundingClientRect())
      .filter((r) => r.width > r.height * 2)
      .sort((a, b) => a.top - b.top)
      .map((r) => r.top + r.height / 2);
    return { dots, strings };
  });
  expect(alignment.strings).toHaveLength(4);
  const [gY, dY, aY, eY] = alignment.strings;
  const [upperDot, lowerDot] = alignment.dots.sort((a, b) => a.centerY - b.centerY);
  expect(upperDot.top).toBeGreaterThan(gY);
  expect(upperDot.bottom).toBeLessThan(dY);
  expect(lowerDot.top).toBeGreaterThan(aY);
  expect(lowerDot.bottom).toBeLessThan(eY);
});

test('triangle previews mirror the frets and keep their tips toward the treble strings', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  const sample = page.locator('[data-marker-style="triangles"]');
  await option(page, 'Bars').check();
  await page.keyboard.press('ArrowRight');
  await expect(option(page, 'Triangles')).toBeFocused();
  await expect(option(page, 'Triangles')).toBeChecked();

  for (const leftHanded of [false, true]) {
    if (leftHanded) await page.getByRole('switch', { name: /Left-handed fretboard/i }).click();
    const single = await sample.first().boundingBox();
    const octave = await sample.last().boundingBox();
    expect(octave!.x < single!.x).toBe(leftHanded);

    // Probe the rendered shape in screen coordinates, including the mirrored preview.
    const tips = await sample.locator('path').evaluateAll((paths) => paths.map((path) => {
      const triangle = path as SVGPathElement;
      const { x, y, width, height } = triangle.getBoundingClientRect();
      const inverse = triangle.getScreenCTM()!.inverse();
      const filled = (u: number, v: number) =>
        triangle.isPointInFill(new DOMPoint(x + u * width, y + v * height).matrixTransform(inverse));
      return [filled(0.15, 0.25), filled(0.85, 0.25), filled(0.5, 0.75)];
    }));
    expect(tips).toEqual(Array(3).fill([leftHanded, !leftHanded, true]));
  }
});

test('bar inlays leave a margin at both ends of the fret wires on drill diagrams', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  await option(page, 'Bars').check();
  for (const [tab, diagram] of [
    ['open-chords', 'div[role="img"]'], ['bending', 'svg[role="img"]'], ['bass-berklee', 'svg[role="group"]'],
  ]) {
    const instrument = tab === 'bass-berklee' ? 'bass' : 'guitar';
    await gotoAppRoute(page, `#/exercises?instrument=${instrument}&tab=${tab}`);
    const bars = page.locator(diagram).locator('[data-marker-style="bars"] rect');
    await expect(bars.first()).toBeVisible();
    const inside = await bars.evaluateAll((elements) => elements.every((bar) => {
      const bounds = bar.getBoundingClientRect();
      const marker = bar.closest('svg')!;
      const fret = marker.ownerSVGElement?.querySelector('line') ?? marker;
      const { top, bottom } = fret.getBoundingClientRect();
      return bounds.top > top && bounds.bottom < bottom;
    }));
    expect(inside, tab).toBe(true);
  }
});

test('fretboard marker previews keep all four strings visible at sub-100% zoom', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  const sample = option(page, 'None').locator('..').locator('[class*="markerSample"]');
  await expect(sample).toBeVisible();

  for (const zoom of ['0.8', '0.95']) {
    await page.evaluate((value) => {
      document.documentElement.style.zoom = value;
    }, zoom);
    const png = await sample.screenshot();
    const lineCount = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const x = Math.floor(canvas.width * 0.35);
      const px = (y: number) => {
        const i = (y * canvas.width + x) * 4;
        return [data[i]!, data[i + 1]!, data[i + 2]!];
      };
      const [bgR, bgG, bgB] = px(2);
      let count = 0;
      let inLine = false;
      for (let y = 0; y < canvas.height; y++) {
        const [r, g, b] = px(y);
        const diff = Math.abs(r - bgR!) + Math.abs(g - bgG!) + Math.abs(b - bgB!);
        const isString = diff > 20;
        if (isString && !inLine) count++;
        inLine = isString;
      }
      return count;
    }, png.toString('base64'));
    expect(lineCount, `zoom=${zoom}`).toBe(4);
  }
});

test('invalid preferences fall back to System and the palette can switch themes in place', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('color-scheme', 'unknown');
    localStorage.setItem('color-accent', 'unknown');
    localStorage.setItem('fretboard-markers', 'unknown');
  });
  await gotoAppRoute(page, '#/scale-explorer');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preset', 'system');
  await expect(root).toHaveAttribute('data-accent', 'indigo');
  await expect(page.locator('[data-marker-style="dots"]')).toHaveCount(10);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('combobox').fill('Manuscript');
  await page.keyboard.press('Enter');
  await expect(root).toHaveAttribute('data-preset', 'manuscript');
  await expect(root).toHaveAttribute('data-accent', 'blue');
  await expect(page).toHaveURL(/#\/scale-explorer/);
});

test('a saved palette is ready before the app and landing modules load', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('color-scheme', 'walnut');
    localStorage.setItem('color-accent', 'blue');
  });
  await page.route('**/*', (route) => route.request().resourceType() === 'script' ? route.abort() : route.fallback());
  for (const entry of ['/app.html', '/', '/guitar/', '/bass/']) {
    await page.goto(entry, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-preset', 'walnut');
    await expect(page.locator('html')).toHaveAttribute('data-accent', 'blue');
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(43, 33, 29)');
  }
});

test('a second tab repaints the idle rhythm canvas without remounting it', async ({ page, context }) => {
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
  const canvas = page.locator('canvas[role="img"]').first();
  await canvas.scrollIntoViewIfNeeded();
  const before = await canvas.elementHandle();
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const other = await context.newPage();
  await stubExternalNetwork(other);
  await gotoAppRoute(other, '#/settings');
  const initial = await pixels();
  await option(other, 'Studio').check();
  await expect(page.locator('html')).toHaveAttribute('data-preset', 'studio');
  await expect.poll(async () => await pixels() !== initial).toBe(true);
  const studio = await pixels();
  await option(other, 'Copper').check();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'copper');
  await expect.poll(async () => await pixels() !== studio).toBe(true);
  expect(await before!.evaluate((el) => el.isConnected)).toBe(true);
});

test('every theme and accent keeps notation, fret markers, text and focus readable', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  await expect(option(page, 'System')).toBeChecked();
  await checkContrast(page, 'tokens');
});

test('Legato strings and exercise labels remain readable over the actual tinted backgrounds', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises?tab=legato');
  await expect(page.getByRole('region', { name: /Legato .*tablature/ })).toBeVisible();
  await checkContrast(page, 'legato');
  await gotoAppRoute(page, '#/exercises?tab=bending');
  await expect(page.getByRole('button', { name: /200¢/, pressed: true })).toBeVisible();
  await checkContrast(page, 'bending');
});

test('Rig Builder keeps the rack focus ring and global switch visible in every theme', async ({ page }) => {
  await gotoAppRoute(page, '#/rig-builder');
  const toggle = page.getByRole('switch', { name: /Use globally/ });
  const addFx = page.getByRole('button', { name: 'Add FX' });
  for (const enabled of [false, true]) {
    if (enabled) await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', String(enabled));
    await page.keyboard.press('Tab');
    await addFx.focus();
    await expect(addFx).toHaveCSS('outline-style', 'solid');
    await checkContrast(page, 'rack');
  }
});

async function checkContrast(page: Page, view: 'tokens' | 'bending' | 'legato' | 'rack') {
  const failures = await page.evaluate(({ themes, view }) => {
    // Resolve CSS functions in the browser and measure sRGB relative luminance.
    const probe = document.createElement('span');
    document.body.append(probe);
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const token = (name: string) => {
      probe.style.color = `var(--${name})`;
      return getComputedStyle(probe).color;
    };
    const luminance = (color: string, opacity = 1) => {
      ctx.globalAlpha = opacity;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
        const v = byte / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const errors: string[] = [];
    for (const theme of themes) {
      window.gtAppearance.setPreference(theme);
      for (const accent of ['default', 'indigo', 'teal', 'copper', 'blue'] as const) {
        window.gtAppearance.setAccent(accent);
        function checkColors(label: string, fg: string, bg: string, minimum = 4.5, opacity = 1) {
          // Paint the background first so thin, translucent lines are measured as rendered.
          const b = luminance(bg);
          const a = luminance(fg, opacity);
          const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (contrast < minimum) errors.push(`${theme}/${accent} ${label}: ${contrast.toFixed(2)}`);
        }
        if (view === 'rack') {
          const slot = document.querySelector('main :focus-visible')!;
          const thumb = document.querySelector('main [class*="globalToggleThumb"]')!;
          const selected = document.querySelector('main [class*="blockSelected"]')!;
          const ring = getComputedStyle(slot).outlineColor;
          if (getComputedStyle(selected).outlineColor !== ring || ring !== token('accent-on-dark')) {
            errors.push(`${theme}/${accent} rack selection and focus must follow the accent`);
          }
          checkColors('rack focus', ring, getComputedStyle(slot.parentElement!).backgroundColor, 3);
          checkColors(
            'switch thumb', getComputedStyle(thumb).backgroundColor,
            getComputedStyle(thumb.parentElement!).backgroundColor, 3,
          );
          continue;
        }
        if (view === 'legato' || view === 'bending') {
          const label = document.querySelector(view === 'legato'
            ? 'main [class*="nextTargetLabel"]'
            : 'main [aria-pressed="true"] [class*="chipSub"]')!;
          checkColors(view, getComputedStyle(label).color, getComputedStyle(label.parentElement!).backgroundColor);
          if (view === 'legato') {
            const sheet = document.querySelector('main [class*="tabSheetWrap"]')!;
            const line = getComputedStyle(sheet.querySelector('[class*="stringLineRow"]')!, '::before');
            const cursor = sheet.querySelector('[class*="tabColCurrent"]')!;
            for (const surface of [sheet, cursor]) {
              checkColors(
                'legato string', line.borderBlockStartColor, getComputedStyle(surface).backgroundColor,
                3, Number(line.opacity),
              );
            }
            for (const note of sheet.querySelectorAll('button')) {
              const style = getComputedStyle(note);
              checkColors('legato fret', style.color, style.backgroundColor);
            }
          }
          continue;
        }
        function check(fg: string, bg: string, minimum = 4.5) {
          checkColors(`${fg} on ${bg}`, token(fg), token(bg), minimum);
        }
        for (const surface of ['surface-canvas', 'surface-panel', 'surface-raised']) {
          for (const label of ['text-primary', 'text-secondary', 'text-muted', 'accent-primary',
            'status-danger', 'status-success', 'status-warning', 'status-info']) {
            check(label, surface);
          }
          check('focus-ring', surface, 3);
        }
        check('accent-contrast', 'accent-primary');
        check('fretboard-root-text', 'fretboard-root-bg');
        check('text-primary', 'fretboard-scale-bg');
        check('fretboard-string', 'fretboard-wood', 3);
        check('fretboard-wire', 'fretboard-wood', 3);
        for (const paper of ['tab-paper', 'tab-selection', 'tab-hit', 'tab-miss']) {
          check('tab-ink', paper);
          check('tab-line', paper, 3);
        }
        check('tab-accent', 'tab-paper');
        check('tab-label', 'tab-paper');
      }
    }
    probe.remove();
    return errors;
  }, { themes: THEME_PREFERENCES, view });
  expect(failures).toEqual([]);
}

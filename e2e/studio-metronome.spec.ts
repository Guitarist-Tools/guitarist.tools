import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function setPercentNudge(page: Page, value: number) {
  await page.addInitScript(value => {
    const key = 'guitarist_tools_v2_data';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify({
      version: 2,
      workspaceMode: { instrument: 'guitar', profile: 'classic' },
      exercisePrefs: { tools: { tempoNudge: { unit: 'percent', value } } },
    }));
  }, value);
}

test('Space plays an opened Studio metronome and respects keyboard focus on its toggle', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const toggle = page.getByRole('button', { name: 'Metronome', exact: true });
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  await toggle.press('Space');
  await expect(toggle).toBeFocused();
  await expect(deck).toBeHidden();
  await page.getByRole('main').press('Shift+Slash');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toBeVisible();
  await expect(help.getByText('Space', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await toggle.click();
  await page.keyboard.press('Space');
  await expect(deck.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(deck.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
});

test('Studio edits pulse states by keyboard and restores the pattern with the click stopped', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const meter = deck.getByRole('combobox', { name: 'Time signature' });
  const notes = deck.getByRole('combobox', { name: 'Note value' });
  const accent = deck.getByRole('combobox', { name: 'Accent pattern' });
  const pattern = deck.getByRole('group', { name: 'Pulse pattern' });
  const dots = pattern.getByRole('button');
  const start = deck.getByRole('button', { name: 'Start', exact: true });
  await expect(start).toBeVisible();
  expect(await notes.locator('option').evaluateAll((options) => options.map((opt) => opt.getAttribute('value')))).toEqual([
    'half', 'dotted-quarter', 'quarter', 'dotted-eighth', 'eighth', 'dotted-sixteenth',
    'eighth-triplet', 'sixteenth', 'sixteenth-triplet',
  ]);
  for (const signature of ['3/8', '7/8', '5/4', '12/8']) {
    await expect(meter.getByRole('option', { name: signature, exact: true })).toHaveCount(1);
  }

  await meter.selectOption('7/4');
  await notes.selectOption('quarter');
  await expect(dots).toHaveCount(7);
  await accent.selectOption('none');
  await expect(pattern.locator('[data-state="accent"]')).toHaveCount(0);
  for (const interval of [2, 3, 4, 5, 6]) {
    await accent.selectOption(String(interval));
    const states = await dots.evaluateAll((buttons) => buttons.map((btn) => btn.dataset.state));
    expect(states).toEqual(Array.from({ length: 7 }, (_, i) => i % interval === 0 ? 'accent' : 'normal'));
  }

  await meter.selectOption('6/8');
  await expect(notes).toHaveValue('dotted-quarter');
  await accent.selectOption('bar');
  await expect(deck.locator('[data-tempo-note="dotted-quarter"]')).toBeVisible();
  await expect(pattern.locator('[data-state="off"]')).toHaveCount(4);
  await notes.selectOption('eighth');
  await expect(dots).toHaveCount(6);
  await expect(pattern.locator('[data-state="off"]')).toHaveCount(0);
  await expect(pattern.locator('[data-main="true"]')).toHaveCount(2);
  await dots.first().focus();
  const edited = dots.nth(1);
  await page.keyboard.press('Tab');
  await expect(edited).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dots.nth(2)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(edited).toBeFocused();
  for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
    await page.keyboard.press(key);
    await expect(edited).toBeFocused();
  }
  await page.keyboard.press('Shift+Slash');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help.getByRole('heading', { name: 'Metronome', exact: true })).toBeVisible();
  await expect(help.getByRole('heading', { name: 'Pulse pattern' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(edited).toBeFocused();
  for (const [key, state] of [['Space', 'accent'], ['Enter', 'off'], ['Space', 'normal']] as const) {
    await page.keyboard.press(key);
    await expect(edited).toHaveAttribute('data-state', state);
    await expect(edited).toHaveAccessibleName(new RegExp(state, 'i'));
    await expect(start).toBeVisible();
  }
  await edited.click();
  await edited.click();
  await expect(edited).toHaveAttribute('data-state', 'off');
  await accent.selectOption('3');
  await expect(edited).toHaveAttribute('data-state', 'off');

  await start.click();
  await expect(deck.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.reload();
  await expect(start).toBeVisible();
  await expect(meter).toHaveValue('6/8');
  await expect(notes).toHaveValue('eighth');
  await expect(accent).toHaveValue('3');
  await expect(edited).toHaveAttribute('data-state', 'off');
  await expect(pattern.locator('[data-current="true"]')).toHaveCount(0);
  await meter.selectOption('5/4');
  await expect(notes).toHaveValue('eighth');
  await expect(deck.locator('[data-tempo-note="quarter"]')).toBeVisible();
});

test('Studio remembers 7/8 accent groups and can silence, fill and restore the group clicks', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const meter = deck.getByRole('combobox', { name: 'Time signature' });
  const accent = deck.getByRole('combobox', { name: 'Accent pattern' });
  const groups = deck.getByRole('textbox', { name: 'Accent groups', exact: true });
  const pattern = deck.getByRole('group', { name: 'Pulse pattern' });
  const sizes = () => pattern.locator('[data-pulse-group]').evaluateAll(rows => rows.map(row => row.childElementCount));
  const states = () => pattern.getByRole('button').evaluateAll(dots => dots.map(dot => dot.dataset.state));

  await meter.selectOption('7/8');
  await expect(groups).toHaveValue('2+2+3');
  const help = deck.getByRole('button', { name: 'Accent groups help' });
  const tip = deck.getByRole('tooltip');
  await expect(tip).toBeHidden();
  await help.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveJSProperty('textContent', [
    'Indicate groupings with comma or +',
    '',
    'Shortcuts:',
    '1: One group per beat',
    'x: All pulses without accents',
    '0: Silence all pulses',
  ].join('\n'));
  await groups.hover();
  await groups.focus();
  await expect(tip).toBeHidden();
  await groups.press('Tab');
  await expect(help).toBeFocused();
  await expect(tip).toBeVisible();
  await help.press('Escape');
  await expect(tip).toBeHidden();
  await groups.selectText();
  await groups.pressSequentially('3,2,2');
  await expect(groups).toHaveValue('3,2,2');
  await groups.press('Enter');
  await expect(groups).toHaveValue('3+2+2');
  expect(await sizes()).toEqual([3, 2, 2]);
  await expect(accent).toHaveValue('bar');
  expect(await states()).toEqual(['accent', 'off', 'off', 'normal', 'off', 'normal', 'off']);

  await accent.selectOption('1');
  const accented = ['accent', 'off', 'off', 'accent', 'off', 'accent', 'off'];
  expect(await states()).toEqual(accented);
  await page.reload();
  await expect(meter).toHaveValue('7/8');
  await expect(groups).toHaveValue('3+2+2');
  expect(await sizes()).toEqual([3, 2, 2]);
  expect(await states()).toEqual(accented);

  for (const [command, state] of [['x', 'normal'], ['0', 'off']] as const) {
    await groups.fill(command);
    await groups.press('Enter');
    expect(await states()).toEqual(Array(7).fill(state));
    expect(await sizes()).toEqual([3, 2, 2]);
  }
  await groups.selectText();
  await groups.pressSequentially('3+2+2');
  await groups.blur();
  expect((await states()).flatMap((state, i) => state === 'off' ? [] : [i + 1])).toEqual([1, 4, 6]);
  await groups.fill('1');
  await groups.press('Enter');
  await accent.selectOption('3');
  expect(await sizes()).toEqual(Array(7).fill(1));
  expect(await states()).toEqual(['accent', 'normal', 'normal', 'accent', 'normal', 'normal', 'accent']);
  await meter.selectOption('6/8');
  await expect(groups).toHaveValue('3+3');
  await meter.selectOption('7/8');
  await expect(groups).toHaveValue('2+2+3');
  expect(await sizes()).toEqual([2, 2, 3]);
});

test('Every group accents the main pulses and remembers a manually muted beat', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const meter = deck.getByRole('combobox', { name: 'Time signature' });
  const notes = deck.getByRole('combobox', { name: 'Note value' });
  const accent = deck.getByRole('combobox', { name: 'Accent pattern' });
  const pattern = deck.getByRole('group', { name: 'Pulse pattern' });
  const accented = pattern.getByRole('button', { name: /, Accent$/ });
  const normal = pattern.getByRole('button', { name: /, Normal$/ });
  const rest = pattern.getByRole('button', { name: 'Pulse 4, Off', exact: true });

  await meter.selectOption('4/4');
  await notes.selectOption('quarter');
  await accent.selectOption({ label: 'Every group' });
  await expect(accented).toHaveCount(4);

  await meter.selectOption('6/8');
  await notes.selectOption('eighth');
  await expect(accented).toHaveCount(2);
  await expect(normal).toHaveCount(4);
  await expect(accented.nth(0)).toHaveAccessibleName('Pulse 1, Accent');
  await expect(accented.nth(1)).toHaveAccessibleName('Pulse 4, Accent');
  await accented.nth(1).click();
  await expect(rest).toBeVisible();
  await accent.selectOption('bar');
  await accent.selectOption({ label: 'Every group' });
  await expect(rest).toBeVisible();
  await page.reload();
  await expect(accent.locator('option:checked')).toHaveText('Every group');
  await expect(accented).toHaveCount(1);
  await expect(normal).toHaveCount(4);
  await expect(rest).toBeVisible();

  await deck.getByRole('button', { name: 'Start', exact: true }).click();
  const litBeatGroup = pattern.locator('[data-pulse-group]:has([data-main="true"][data-lit="true"])');
  await litBeatGroup.locator('[data-main="false"][data-lit="true"]').waitFor();
  await rest.and(pattern.locator('[data-current="true"][data-lit="false"]')).waitFor();
  await deck.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(pattern.locator('[data-lit="true"]')).toHaveCount(0);
});

test('12/8 keeps the pulse groups and all editable triplets within a narrow Studio card', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  await deck.getByRole('combobox', { name: 'Time signature' }).selectOption('12/8');
  const notes = deck.getByRole('combobox', { name: 'Note value' });
  const pattern = deck.getByRole('group', { name: 'Pulse pattern' });
  for (const [value, count] of [['eighth-triplet', 24], ['sixteenth-triplet', 36]] as const) {
    await notes.selectOption(value);
    await expect(pattern.getByRole('button')).toHaveCount(count);
    await expect(pattern.locator('[data-main="true"]')).toHaveCount(4);
    const geometry = await pattern.evaluate((el) => {
      const card = el.closest('section')!.getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        dotsFit: [...el.querySelectorAll('button')].every((button) => {
          const dot = button.getBoundingClientRect();
          return dot.width > 0 && dot.left >= card.left && dot.right <= card.right;
        }),
      };
    });
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(geometry.dotsFit).toBe(true);
  }
  const audit = await new AxeBuilder({ page }).include('#studio-metronome')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations.filter((issue) => issue.impact === 'serious' || issue.impact === 'critical')).toEqual([]);
});

test('Studio rounds live tempo multipliers to whole BPM and restores the rounded tempo', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const half = deck.getByRole('button', { name: 'Halve tempo' });
  const double = deck.getByRole('button', { name: 'Double tempo' });
  const slider = deck.getByRole('slider', { name: 'Tempo slider in BPM' });
  const start = deck.getByRole('button', { name: 'Start', exact: true });
  await expect(slider).toHaveValue('120');
  await expect(deck.getByRole('button', { name: /tempo by/i })).toHaveText(['−5', '+5']);
  await start.click();
  await half.click();
  await expect(slider).toHaveValue('60');
  await double.click();
  await expect(slider).toHaveValue('120');
  await deck.getByRole('button', { name: 'Increase tempo by 5 BPM' }).click();
  await expect(slider).toHaveValue('125');
  await half.click();
  await expect(deck.getByText('63', { exact: true })).toBeVisible();
  await half.click();
  await expect(deck.getByText('32', { exact: true })).toBeVisible();
  await expect(half).toBeDisabled();
  await expect(deck.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.reload();
  await expect(start).toBeVisible();
  await expect(slider).toHaveValue('32');
  await double.click();
  await double.click();
  await expect(slider).toHaveValue('128');

  await slider.press('End');
  await expect(slider).toHaveValue('300');
  await expect(double).toBeDisabled();
  await half.click();
  await expect(slider).toHaveValue('150');
  await expect(double).toBeEnabled();
  await double.click();
  await expect(slider).toHaveValue('300');
  await page.reload();
  await expect(slider).toHaveValue('300');
  await half.click();
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('151');
  await expect(double).toBeDisabled();
  await slider.press('Home');
  await expect(slider).toHaveValue('30');
  await expect(half).toBeDisabled();
  await double.click();
  await expect(slider).toHaveValue('60');
  await expect(half).toBeEnabled();
  await half.click();
  await expect(slider).toHaveValue('30');
  await double.click();
  await slider.press('ArrowLeft');
  await expect(slider).toHaveValue('59');
  await expect(half).toBeDisabled();
});

test('Studio changes the running tempo by ten percent within the full tempo range', async ({ page }) => {
  await stubExternalNetwork(page);
  await setPercentNudge(page, 10);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const decrease = deck.getByRole('button', { name: 'Decrease tempo by 10 percent' });
  const increase = deck.getByRole('button', { name: 'Increase tempo by 10 percent' });
  const slider = deck.getByRole('slider');
  await expect(decrease).toHaveText('−10%');
  await expect(increase).toHaveText('+10%');
  await expect(slider).toHaveValue('120');
  await deck.getByRole('button', { name: 'Start', exact: true }).click();
  await increase.click();
  await expect(slider).toHaveValue('132');
  await decrease.click();
  await expect(slider).toHaveValue('119');
  await expect(deck.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.reload();
  await expect(slider).toHaveValue('119');

  await slider.press('Home');
  await expect(decrease).toBeDisabled();
  await increase.click();
  await expect(slider).toHaveValue('33');
  await expect(decrease).toBeDisabled();
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('34');
  await decrease.click();
  await expect(slider).toHaveValue('31');

  await slider.press('End');
  await expect(increase).toBeDisabled();
  await decrease.click();
  await expect(slider).toHaveValue('270');
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  await expect(increase).toBeEnabled();
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('273');
  await expect(increase).toBeDisabled();
});

test('Classic uses the same nudge in Studio and warm-ups with or without a custom pattern', async ({ page }) => {
  await stubExternalNetwork(page);
  await setPercentNudge(page, 7);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const tempo = page.getByRole('slider', { name: 'Tempo slider in BPM' });
  const faster = page.getByRole('button', { name: 'Increase tempo by 7 percent' });
  const slower = page.getByRole('button', { name: 'Decrease tempo by 7 percent' });
  await expect(page.getByRole('button', { name: /tempo by/i })).toHaveText(['−7%', '+7%']);
  await faster.click();
  await expect(tempo).toHaveValue('128');

  await gotoAppRoute(page, '#/exercises?tab=caged-shapes');
  await tempo.press('Home');
  await page.getByRole('button', { name: 'Double tempo' }).click();
  await expect(tempo).toHaveValue('60');
  await faster.click();
  await expect(tempo).toHaveValue('64');
  await page.getByRole('button', { name: 'Pulse pattern', exact: true }).click();
  await slower.click();
  await expect(tempo).toHaveValue('60');
  await page.getByRole('button', { name: 'Halve tempo' }).click();
  await expect(tempo).toHaveValue('30');
  await gotoAppRoute(page, '#/tools?tool=metronome');
  await expect(tempo).toHaveValue('128');
});

for (const bpm of [30, 300]) {
  test(`Studio tap tempo accepts ${bpm} BPM`, async ({ page }) => {
    await stubExternalNetwork(page);
    await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
    await gotoAppRoute(page, '#/tools?tool=metronome');
    const deck = page.getByRole('region', { name: 'Metronome', exact: true });
    const tap = deck.getByRole('button', { name: 'Tap', exact: true });
    await tap.focus();
    await page.clock.pauseAt(new Date('2026-01-01T12:01:00Z'));
    await page.keyboard.press('Space');
    await page.clock.runFor(60000 / bpm);
    await page.keyboard.press('Space');
    await expect(deck.getByRole('slider')).toHaveValue(String(bpm));
  });
}

test('Studio keeps each tempo pair together on a monitor and in a narrow card', async ({ page }) => {
  await stubExternalNetwork(page);
  await setPercentNudge(page, 10);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  await page.getByRole('button', { name: 'Tuner', exact: true }).click();
  const tuner = page.getByRole('region', { name: 'Tuner', exact: true });
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const half = deck.getByRole('button', { name: 'Halve tempo' });
  const double = deck.getByRole('button', { name: 'Double tempo' });
  const slower = deck.getByRole('button', { name: 'Decrease tempo by 10 percent' });
  const faster = deck.getByRole('button', { name: 'Increase tempo by 10 percent' });
  const number = deck.getByText('120', { exact: true });
  await expect(half).toBeVisible();
  await expect(half).toHaveText('÷2');
  await expect(double).toHaveText('×2');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [2048, 1440, 1280, 1056, 650, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    const [bounds, bpm, nudgeDown, nudgeUp, halve, twice] = await Promise.all(
      [deck, number, slower, faster, half, double].map((control) => control.boundingBox()),
    );
    if (!bounds || !halve || !twice || !nudgeDown || !nudgeUp || !bpm) {
      throw new Error(`Missing Studio tempo control at ${width}px`);
    }
    for (const [left, right] of [[nudgeDown, nudgeUp], [halve, twice]] as const) {
      expect(left.y).toBeCloseTo(right.y, 0);
      const gap = right.x - left.x - left.width;
      expect(gap).toBeGreaterThanOrEqual(-1);
      expect(gap, `Adjacent tempo buttons at ${width}px`).toBeLessThanOrEqual(12);
    }
    const controls = [bpm, nudgeDown, nudgeUp, halve, twice];
    for (const [i, box] of controls.entries()) {
      expect(box.x).toBeGreaterThanOrEqual(Math.max(0, bounds.x) - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(Math.min(width, bounds.x + bounds.width) + 1);
      for (const next of controls.slice(i + 1)) {
        const below = next.y >= box.y + box.height - 1;
        expect(below || next.x >= box.x + box.width - 1, `Tempo reading order at ${width}px`).toBe(true);
      }
    }
    if (width > 640) {
      const tunerBox = await tuner.boundingBox();
      if (!tunerBox) throw new Error('Missing tuner card');
      if (width === 1440) expect(tunerBox.y).toBeCloseTo(bounds.y, 1);
      if (width === 650) expect(tunerBox.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
    }
    for (const button of [slower, faster, half, double]) {
      const textFits = await button.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        return text.left >= bounds.left - 1 && text.right <= bounds.right + 1;
      });
      expect(textFits, `Tempo text at ${width}px`).toBe(true);
    }
  }
});

test('a disabled Studio multiplier has no hover or pressed feedback and skips keyboard focus', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const double = deck.getByRole('button', { name: 'Double tempo' });
  await deck.getByRole('button', { name: 'Decrease tempo by 5 BPM' }).click();
  await double.click();
  await expect(deck.getByRole('slider')).toHaveValue('230');
  await expect(double).toBeDisabled();

  await deck.getByRole('button', { name: 'Halve tempo' }).focus();
  await page.keyboard.press('Tab');
  await expect(deck.getByRole('slider')).toBeFocused();
  await deck.getByRole('heading', { name: 'Metronome' }).hover();
  const appearance = () => double.evaluate(async (button) => {
    await Promise.all(button.getAnimations().map((animation) => animation.finished));
    const style = getComputedStyle(button);
    return [style.borderColor, style.backgroundColor, style.boxShadow, style.outline, style.transform];
  });
  const idle = await appearance();
  const box = await double.boundingBox();
  if (!box) throw new Error('Missing double tempo button');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  expect(await appearance()).toEqual(idle);
  await page.mouse.down();
  expect(await appearance()).toEqual(idle);
  await page.mouse.up();
  await expect(deck.getByRole('slider')).toHaveValue('230');
});

for (const theme of ['light', 'dark'] as const) {
  test(`Studio dots show accents in yellow and normal notes in purple at rest (${theme})`, async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, theme);
    await gotoAppRoute(page, '#/tools?tool=metronome');
    const deck = page.getByRole('region', { name: 'Metronome', exact: true });
    const grid = deck.getByRole('group', { name: 'Pulse pattern' });
    await deck.getByRole('combobox', { name: 'Time signature' }).selectOption('6/8');
    await deck.getByRole('combobox', { name: 'Note value' }).selectOption('eighth');
    const colors = await grid.evaluate((group) => {
      const probe = group.appendChild(document.createElement('span'));
      const resolve = (property: string) => {
        probe.style.backgroundColor = `var(${property})`;
        return getComputedStyle(probe).backgroundColor;
      };
      const tokens = {
        yellow: resolve('--palette-amber-300'), purple: resolve('--status-purple'),
        subdivision: resolve('--led-sub'),
      };
      probe.remove();
      return tokens;
    });
    const accented = grid.locator('[data-tick="0"] > span');
    const normalMain = grid.locator('[data-tick="36"] > span');
    const subdivision = grid.locator('[data-tick="12"] > span');
    await expect(grid.locator('button svg')).toHaveCount(0);
    await expect(accented).toHaveCSS('background-color', colors.yellow);
    await expect(normalMain).toHaveCSS('background-color', colors.purple);
    await expect(subdivision).toHaveCSS('background-color', colors.purple);
    await deck.getByRole('slider').press('Home');
    await deck.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(grid.locator('[data-tick="0"][data-lit="true"] > span')).toHaveCSS('background-color', colors.yellow);
    await expect(grid.locator('[data-main="false"][data-lit="true"] > span').first()).toHaveCSS('background-color', colors.subdivision);
    await expect(grid.locator('[data-tick="36"][data-lit="true"] > span')).toHaveCSS('background-color', colors.purple);
    await deck.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(accented).toHaveCSS('background-color', colors.yellow);
    await expect(subdivision).toHaveCSS('background-color', colors.purple);
  });
}

test('Bar downbeat re-accents touched cross-bar downbeats and cycling a dot back clears overrides', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const meter = deck.getByRole('combobox', { name: 'Time signature' });
  const notes = deck.getByRole('combobox', { name: 'Note value' });
  const accent = deck.getByRole('combobox', { name: 'Accent pattern' });
  const pattern = deck.getByRole('group', { name: 'Pulse pattern' });

  // Cross-bar dotted-quarter in 4/4: touch beat 1 (accent -> off -> normal), then switch accent to Bar downbeat.
  await meter.selectOption('4/4');
  await notes.selectOption('dotted-quarter');
  const downbeat = pattern.locator('[data-tick="0"]');
  await downbeat.click();
  await downbeat.click();
  await expect(downbeat).toHaveAttribute('data-state', 'normal');
  await accent.selectOption('none');
  await accent.selectOption('bar');
  await expect(downbeat).toHaveAttribute('data-state', 'accent');

  // Cycling a dot 3 times back to default removes the override so exercise subdivision changes sync again.
  await notes.selectOption('quarter');
  const beatTwo = pattern.locator('[data-tick="24"]');
  await beatTwo.click();
  await beatTwo.click();
  await beatTwo.click();
  await expect(beatTwo).toHaveAttribute('data-state', 'normal');

  await gotoAppRoute(page, '#/exercises?tab=caged');
  await page.getByRole('radio', { name: '1/8', exact: true }).click();
  await gotoAppRoute(page, '#/tools?tool=metronome');
  await expect(notes).toHaveValue('eighth');

  // Call & Response shortcut help shows the concise localized action label.
  await gotoAppRoute(page, '#/exercises?tab=call-response');
  await page.keyboard.press('Shift+Slash');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help.getByText('Tap beat during Response', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Studio sound buttons follow keyboard focus and remember the default sound', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  const picker = page.getByRole('radiogroup', { name: 'Metronome sound' });
  const sounds = picker.getByRole('radio');
  await expect(sounds).toHaveText(['Wood', 'Click', 'Bell', 'Clave']);
  const wood = sounds.nth(0);
  const clave = sounds.nth(3);
  const tones = page.getByRole('radiogroup', { name: 'Clave tone' });
  const low = tones.getByRole('radio', { name: 'Low' });
  await expect(wood).toBeChecked();
  await expect(tones).toHaveCount(0);
  await wood.press('ArrowLeft');
  await expect(clave).toBeFocused();
  await expect(clave).toBeChecked();
  await expect(tones.getByRole('radio')).toHaveText(['Warm', 'Low', 'African', 'Meinl']);
  await expect(tones.getByRole('radio').first()).toBeChecked();
  await tones.getByRole('radio').first().press('ArrowRight');
  await expect(low).toBeChecked();
  await expect(low).toBeFocused();
  await page.reload();
  await expect(low).toBeChecked();
  await clave.press('Home');
  await expect(wood).toBeChecked();
  await expect(tones).toHaveCount(0);
  await wood.press('End');
  await expect(low).toBeChecked();
  await clave.press('Home');
  await wood.press('ArrowRight');
  await expect(sounds.nth(1)).toBeFocused();
  await expect(sounds.nth(1)).toBeChecked();
  await page.reload();
  await expect(sounds.nth(1)).toBeChecked();
  await expect(sounds.nth(1)).toHaveAttribute('tabindex', '0');
  await expect(wood).toHaveAttribute('tabindex', '-1');
});

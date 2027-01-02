import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createEmptyBar } from '../src/domain/tabBars';
import type { TabBar } from '../src/domain/tabModel';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const scoreView = (page: Page, name: 'TAB' | 'Staff' | 'Both') =>
  page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name, exact: true });
const column = (bar: number, step: number) => `[data-measure-bar="${bar}"] [data-col-step="${step}"]`;
const lane = (page: Page, bar: number, step: number) => page.locator(column(bar, step));

// A column is active for half a second. Poll on animation frames so assertion
// retries cannot back off past the very step the test is trying to observe.
const waitForPlayhead = (page: Page, bar: number, step: number) =>
  page.waitForFunction(selector => document.querySelector(selector)?.getAttribute('data-playhead') === 'true',
    column(bar, step), { polling: 'raf', timeout: 5000 });

async function openReader(page: Page, { count = 6, rig = false, theme = 'manuscript', meter = '4/4', nudgePercent, score, zoom }: {
  count?: number; rig?: boolean; nudgePercent?: number; theme?: 'manuscript' | 'studio'; meter?: 'mixed' | '7/8' | '4/4';
  score?: TabBar[]; zoom?: number;
} = {}) {
  await stubExternalNetwork(page);
  await page.addInitScript(({ count, rig, theme, meter, nudgePercent, score, zoom }) => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, globalRigEnabled: rig,
      trackStudio: zoom ? { syncedTabZoom: zoom } : undefined,
      exercisePrefs: nudgePercent ? { tools: { tempoNudge: { unit: 'percent', value: nudgePercent } } } : undefined,
    }));
    localStorage.setItem('color-scheme', theme);
    const bars = score ?? Array.from({ length: count }, (_, index) => {
      const signature = meter === '7/8' || (meter === 'mixed' && index % 2 === 0)
        ? { beats: 7, beatType: 8, stepsPerBar: 7 } : { beats: 4, beatType: 4, stepsPerBar: 8 };
      return {
        index, barNumber: index + 1, ...signature,
        columns: Array.from({ length: signature.stepsPerBar }, (_, stepInBar) => ({
          id: index + '-' + stepInBar, barIndex: index, stepInBar, isPalmMuted: false,
          notes: [{ stringIndex: 1, fret: stepInBar, midiNote: 59 + stepInBar, durationSteps: 1 }],
        })),
      };
    });
    const now = new Date().toISOString();
    const tab = {
      id: 'reader', title: 'Reading practice', bpm: 60, artist: '', folderId: null,
      tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
      bars, createdAt: now, updatedAt: now,
    };
    const parts = bars.length > 10 ? {} : {
      activeTrackId: 'lead', tracks: ['lead', 'rhythm'].map(id => ({ id, name: id, role: id, bars })),
    };
    localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
      version: 1, folders: [], tabs: [{ ...tab, ...parts }, { ...tab, id: 'second', title: 'Other tab', bars: bars.slice(0, 1) }],
    }));
  }, { count, rig, theme, meter, nudgePercent, score, zoom });
  await gotoAppRoute(page, '#/tabs?tab=reader&view=read');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
}

test('shares the score view across parts, reader and editor without saving a draft', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page);
  const score = () => page.evaluate(() => localStorage.getItem('guitarist_tools_tab_library_fallback_v1'));
  const original = await score();
  const rig = page.getByRole('combobox', { name: 'Playback rig' });
  await expect(scoreView(page, 'TAB')).toBeChecked();
  await rig.selectOption('clean');
  await scoreView(page, 'Both').click();
  await page.getByLabel('Part', { exact: true }).selectOption('rhythm');
  await expect(scoreView(page, 'Both')).toBeChecked();
  await button(page, 'Edit tab').click();
  const title = page.getByRole('textbox', { name: 'Tab title' });
  await expect(title).toHaveValue('Reading practice');
  await expect(scoreView(page, 'Both')).toBeChecked();
  await scoreView(page, 'TAB').click();
  await expect(scoreView(page, 'TAB')).toBeChecked();
  await expect(button(page, 'Save')).toHaveCount(0);
  await title.fill('Unfinished edit');
  await scoreView(page, 'Staff').click();
  await expect(title).toHaveValue('Unfinished edit');
  await button(page, 'Discard changes').click();
  await expect(title).toHaveValue('Reading practice');
  await page.reload();
  await expect(scoreView(page, 'Staff')).toBeChecked();
  await button(page, 'Reading view').click();
  await expect(rig).toHaveValue('clean');
  await expect(scoreView(page, 'Staff')).toBeChecked();
  await button(page, 'Metronome').click();
  const reset = button(page, 'Reset practice settings');
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(scoreView(page, 'Staff')).toBeChecked();
  await gotoAppRoute(page, '#/tabs?tab=second&view=read');
  await expect(scoreView(page, 'TAB')).toBeChecked();
  expect(await score()).toBe(original);
  errors.assertClean();
});

test('shows staff, TAB or both for the same measures in the reader and editor', async ({ page }) => {
  await openReader(page);
  const staff = page.locator('svg[data-tab-staff="measure"]').first();
  const strings = page.locator('[data-tab-strings]').first();
  for (const edit of [false, true]) {
    if (edit) {
      await button(page, 'Edit tab').click();
      await expect(page.getByRole('textbox', { name: 'Tab title' })).toBeVisible();
    }
    await expect(staff).toBeHidden();
    await expect(strings).toBeVisible();
    await scoreView(page, 'Both').click();
    await expect(staff).toBeVisible();
    await expect(page.locator('[data-staff-meter="4/4"]')).toHaveCount(1);
    await expect(strings).toBeVisible();
    await scoreView(page, 'Staff').click();
    await expect(staff).toBeVisible();
    await expect(strings).toBeHidden();
    const expectPosition = () => edit
      ? expect(page.getByRole('application')).toHaveAttribute('aria-activedescendant', /-cell-1-2-1$/)
      : expect(lane(page, 1, 2)).toHaveAttribute('data-playhead', 'true');
    if (edit) await page.locator('[data-bar-idx="1"] button[data-staff-step="2"]').click();
    else await lane(page, 1, 2).click();
    await expectPosition();
    await scoreView(page, 'TAB').click();
    await expect(staff).toBeHidden();
    await expect(strings).toBeVisible();
    await expectPosition();
  }
});

test('engraves repeat barlines and two-bar endings in the reader and editor', async ({ page }) => {
  const score = [
    {}, { repeatStart: true },
    { volta: 1 }, { volta: 1, repeatEnd: 2 },
    { volta: 2 }, { volta: 2 },
    { repeatStart: true }, { repeatEnd: 4 },
  ].map((marks, index) => {
    const bar = createEmptyBar(index, 4, 8);
    bar.columns[0]!.notes.push({ stringIndex: 2, fret: 5, midiNote: 60, durationSteps: 8 });
    return { ...bar, ...marks };
  });
  await openReader(page, { score });
  const marks = page.locator('[data-repeat-barline]');
  const endings = page.locator('[data-volta]');
  for (const edit of [false, true]) {
    if (edit) await button(page, 'Edit tab').click();
    const staff = (bar: number) => page.locator(`[${edit ? 'data-bar-idx' : 'data-measure-bar'}="${bar - 1}"]`);
    await expect(staff(1)).toBeVisible();
    await expect(marks).toHaveCount(4);
    for (const [bar, side] of [[2, 'start'], [4, 'end'], [7, 'start'], [8, 'end']] as const) {
      const sign = staff(bar).locator(`[data-repeat-barline="${side}"]`);
      await expect(sign).toBeVisible();
      await expect(sign.locator('circle')).toHaveCount(2);
    }
    await expect(page.locator('[data-repeat-count]')).toHaveText(['4×']);
    await expect(endings).toHaveText(['1.', '', '2.', '']);
    await expect(page.locator('[data-volta][data-closed]')).toHaveCount(1);
    await expect(endings.nth(1)).toHaveAttribute('data-closed', 'true');
    for (const [number, bar] of [[1, 3], [2, 5]] as const) {
      const bracket = `[data-volta="${number}"]`;
      await expect(staff(bar).locator('..').locator(bracket)).toHaveAttribute('data-volta-start', 'true');
      await expect(staff(bar + 1).locator('..').locator(bracket)).toHaveAttribute('data-volta-end', 'true');
      const gap = await page.locator(bracket).evaluateAll(([first, last]) => {
        const system = '[data-system-idx], [data-system-index]';
        if (first!.closest(system) !== last!.closest(system)) return null;
        const a = first!.getBoundingClientRect();
        const b = last!.getBoundingClientRect();
        return Math.max(Math.abs(a.top - b.top), Math.abs(a.right - b.left));
      });
      if (gap !== null) expect(gap).toBeLessThanOrEqual(1);
    }

    await scoreView(page, 'Both').click();
    await expect(staff(2).locator('[data-tab-staff="measure"]')).toBeVisible();
    await expect(marks).toHaveCount(4);
    await scoreView(page, 'Staff').click();
    await expect(marks).toHaveCount(0);
    await expect(endings).toHaveText(['1.', '', '2.', '']);
    await scoreView(page, 'TAB').click();
  }
});

for (const zoom of [0.8, 1, 1.5]) {
  test(`dense TAB clears repeat barlines and aligns frets, stems and cursor at ${zoom * 100}%`, async ({ page }) => {
    const bar = createEmptyBar(1, 4, 48, { section: 'Intro' });
    bar.repeatStart = true;
    bar.repeatEnd = 2;
    for (const col of bar.columns) {
      const fret = col.stepInBar === 0 ? 7 : 12;
      col.notes.push({ stringIndex: 4, fret, midiNote: 45 + fret, durationSteps: 1 });
    }
    bar.columns[0]!.notes.push({ stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 1 });
    await openReader(page, { score: [createEmptyBar(0), bar], zoom });
    if (zoom === 1.5) await expect(page.locator('[data-measure-bar="1"][data-bar-slice="1"]')).toBeVisible();

    for (const edit of [false, true]) {
      if (edit) await button(page, 'Edit tab').click();
      await expect(scoreView(page, 'TAB')).toBeChecked();
      await expect(page.locator('[data-tab-zoom-control]')).toContainText(`${zoom * 100}%`);
      const measure = page.locator(edit ? '[data-bar-idx="1"]' : '[data-measure-bar="1"]');
      for (const side of ['start', 'end'] as const) {
        const sign = measure.locator(`[data-repeat-barline="${side}"]`);
        await expect(sign).toHaveCount(1);
        const metrics = await sign.evaluate((svg, start) => {
          const staff = svg.closest('[data-bar-idx], [data-measure-bar]')!;
          const step = start ? 0 : 47;
          const edge = svg.getBoundingClientRect();
          const lane = staff.querySelector(`[data-col-step="${step}"], [data-play-lane="${step}"]`)!;
          const stems = staff.parentElement!.querySelectorAll('[data-rhythm-stem]');
          const stem = stems[start ? 0 : stems.length - 1]!;
          const center = (rect: DOMRect) => rect.left + rect.width / 2;
          const x = center(lane.getBoundingClientRect());
          const glyphs = staff.querySelectorAll(`[data-fret-step="${step}"], [data-play-note-step="${step}"] > span`);
          return Array.from(glyphs, glyph => {
            // Exclude padding and the editor's full-width hit area from the ink measurement.
            const range = document.createRange();
            range.selectNodeContents(glyph);
            const text = range.getBoundingClientRect();
            const target = glyph.closest('button') ?? lane;
            return {
              gap: start ? text.left - edge.right : edge.left - text.right,
              drift: Math.max(...[text, stem.getBoundingClientRect(), target.getBoundingClientRect()]
                .map(rect => Math.abs(center(rect) - x))),
            };
          });
        }, side === 'start');
        expect(metrics).toHaveLength(side === 'start' ? 2 : 1);
        for (const { gap, drift } of metrics) {
          expect(gap, `${side} repeat to fret text`).toBeGreaterThanOrEqual(4);
          expect(drift, `${side} repeat column alignment`).toBeLessThanOrEqual(1.5);
        }
      }
      if (edit) {
        await measure.locator('[data-play-note-step="0"]').first().click();
        await expect(page.getByRole('application')).toHaveAttribute('aria-activedescendant', /-cell-1-0-4$/);
      } else {
        await lane(page, 1, 0).click();
        await expect(lane(page, 1, 0)).toHaveAttribute('data-playhead', 'true');
        await lane(page, 1, 0).dragTo(lane(page, 1, 7));
        await expect(page.locator('[data-loop-handle="end"]')).toHaveAttribute('aria-valuetext', 'Bar 2, step 8');
      }
    }
  });
}

test('moves just the group clicks from 1, 3, 5 to 1, 4, 6 and keeps the other dots silent', async ({ page }) => {
  await openReader(page, { meter: 'mixed' });
  const panel = button(page, 'Metronome');
  await panel.click();
  for (const pulse of [2, 4, 6, 7]) {
    await button(page, 'Pulse ' + pulse + ', Normal').click();
    await button(page, 'Pulse ' + pulse + ', Accent').click();
  }
  const states = () => page.locator('[data-tick]').evaluateAll(dots => dots.map(dot => dot.getAttribute('data-state')));
  expect(await states()).toEqual(['accent', 'off', 'normal', 'off', 'normal', 'off', 'off']);
  const field = page.getByRole('textbox', { name: 'Accent groups' });
  await field.fill('3,2,2');
  await field.blur();
  const expected = ['accent', 'off', 'off', 'normal', 'off', 'normal', 'off'];
  expect(await states()).toEqual(expected);
  await page.reload();
  await panel.click();
  await expect(field).toHaveValue('3+2+2');
  expect(await states()).toEqual(expected);

  const accent = page.getByLabel('Accent pattern');
  await field.fill('x');
  await field.press('Enter');
  expect(await states()).toEqual(Array(7).fill('normal'));
  await expect(accent).toHaveValue('custom');
  await accent.selectOption({ label: 'Every group' });
  expect(await states()).toEqual(['accent', 'normal', 'normal', 'accent', 'normal', 'accent', 'normal']);
  await page.reload();
  await panel.click();
  await expect(accent.locator('option:checked')).toHaveText('Every group');
  await expect(field).toHaveValue('3+2+2');
  await accent.selectOption('bar');
  expect(await states()).toEqual(['accent', ...Array(6).fill('normal')]);
  await field.fill('0');
  await field.blur();
  expect(await states()).toEqual(Array(7).fill('off'));
  await expect(field).toHaveValue('3+2+2');
  await field.press('Enter');
  expect(await states()).toEqual(expected);
});

test('alternates accents across successive 7/8 bars with three clicks and Every 2 groups', async ({ page }) => {
  await openReader(page, { meter: '7/8' });
  const panel = button(page, 'Metronome');
  await panel.click();
  await page.getByLabel('Note value').selectOption('quarter');
  const field = page.getByRole('textbox', { name: 'Accent groups' });
  await field.fill('3,2,2');
  await field.press('Enter');
  await page.getByLabel('Accent pattern').selectOption({ label: 'Every 2 groups' });
  await page.reload();
  await panel.click();
  const states = () => page.locator('[data-tick]').evaluateAll(dots => dots.map(dot => dot.getAttribute('data-state')));
  const first = ['accent', 'off', 'off', 'normal', 'off', 'accent', 'off'];
  expect(await states()).toEqual(first);
  await lane(page, 1, 0).click();
  expect(await states()).toEqual(['normal', 'off', 'off', 'accent', 'off', 'normal', 'off']);
  await lane(page, 2, 0).click();
  expect(await states()).toEqual(first);
});

test('1 then Every 3 groups counts individual eighth notes through three 7/8 bars', async ({ page }) => {
  await openReader(page, { meter: '7/8' });
  await button(page, 'Metronome').click();
  const field = page.getByRole('textbox', { name: 'Accent groups' });
  for (const invalid of ['3', '11', '5']) {
    await field.fill(invalid);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await field.press('Enter');
    await expect(field).toHaveValue('2+2+3');
  }
  await field.fill('1');
  await field.press('Enter');
  await expect(field).toHaveValue('1+1+1+1+1+1+1');
  await page.getByLabel('Accent pattern').selectOption({ label: 'Every 3 groups' });
  for (const [bar, accents] of [[1, 4, 7], [3, 6], [2, 5], [1, 4, 7]].entries()) {
    await lane(page, bar, 0).click();
    const states = await page.locator('[data-tick]').evaluateAll(dots => dots.map(dot => dot.getAttribute('data-state')));
    expect(states).toEqual(Array.from({ length: 7 }, (_, i) => accents.includes(i + 1) ? 'accent' : 'normal'));
  }
});

test('keeps an unfinished grouping attached to its meter as the playhead crosses a barline', async ({ page }) => {
  await openReader(page, { meter: 'mixed' });
  await button(page, 'Count-In').click();
  await button(page, 'Metronome').click();
  const field = page.getByRole('textbox', { name: 'Accent groups' });
  await button(page, 'Play').click();
  await field.fill('3,2');
  await waitForPlayhead(page, 1, 1);
  await expect(field).toBeFocused();
  await field.pressSequentially(',2');
  await field.press('Enter');
  await expect(field).toHaveValue('1+1+1+1');
  await button(page, 'Stop').click();
  await expect(field).toHaveValue('3+2+2');
});

test('regroups matching bars and parts of one tab and resets without editing the score', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page, { count: 3, meter: 'mixed' });
  const score = () => page.evaluate(() => localStorage.getItem('guitarist_tools_tab_library_fallback_v1'));
  const original = await score();
  const panel = button(page, 'Metronome');
  const field = page.getByRole('textbox', { name: 'Accent groups', exact: true });
  const dots = page.locator('[data-pulse-group]');
  await panel.click();
  await expect(field).toHaveValue('2+2+3');
  await page.getByLabel('Accent pattern').selectOption({ label: 'Every group' });
  await field.fill('3,2');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('2+2+3', { exact: true })).toBeVisible();
  await field.pressSequentially(',2');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('3,2,2');
  await field.press('Enter');
  await expect(field).toHaveValue('3+2+2');
  await expect(page.getByText('3+2+2', { exact: true })).toBeVisible();
  expect(await dots.evaluateAll(groups => groups.map(g => g.childElementCount))).toEqual([3, 2, 2]);
  for (const pulse of [1, 4, 6]) await expect(button(page, 'Pulse ' + pulse + ', Accent')).toBeVisible();
  await lane(page, 1, 0).click();
  await expect(field).toHaveValue('1+1+1+1');
  await field.fill('2+2');
  await field.blur();
  await expect(field).toHaveValue('2+2');
  await lane(page, 2, 1).click();
  await expect(field).toHaveValue('3+2+2');
  await field.fill('0,7');
  await field.blur();
  await expect(field).toHaveValue('3+2+2');
  await page.getByLabel('Part', { exact: true }).selectOption('rhythm');
  await panel.click();
  await expect(field).toHaveValue('3+2+2');
  await page.reload();
  await panel.click();
  await expect(field).toHaveValue('3+2+2');
  await lane(page, 1, 0).click();
  await expect(field).toHaveValue('2+2');
  await button(page, 'Reset practice settings').click();
  await expect(field).toHaveValue('1+1+1+1');
  await lane(page, 0, 0).click();
  await expect(field).toHaveValue('2+2+3');
  expect(await score()).toBe(original);
  errors.assertClean();
});

test('overrides the playback rig per tab without switching live input', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page, { rig: true });
  const rig = page.getByRole('combobox', { name: 'Playback rig' });
  const live = page.getByRole('region', { name: 'Active global rig' });
  const backing = page.getByRole('switch', { name: 'Play backing' });
  await expect(rig).toHaveValue('global');
  await expect(live).toContainText('Modern Metal');
  await rig.selectOption('clean');
  await expect(live).toContainText('Modern Metal');
  await backing.click();
  await rig.selectOption({ label: 'British Crunch (AC10 NAM)' });
  await expect(backing).not.toBeChecked();
  await expect(live).toContainText('Modern Metal');
  await live.getByRole('button', { name: 'Bypass', exact: true }).click();
  await expect(live.getByRole('button', { name: 'Bypassed', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await live.getByRole('button', { name: 'Stop using globally' }).click();
  await expect(live).toHaveCount(0);
  await backing.click();
  await page.getByLabel('Part', { exact: true }).selectOption('rhythm');
  await expect(rig).toHaveValue('preset:british-ac10');
  await expect.poll(() => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!);
    return [data.globalRigEnabled, data.activeRigId, data.tabPracticeById?.reader?.settings?.playbackRig];
  })).toEqual([false, 'metal-5153', 'preset:british-ac10']);
  await page.reload();
  await expect(rig).toHaveValue('preset:british-ac10');
  await expect(live).toHaveCount(0);
  await gotoAppRoute(page, '#/tabs?tab=second&view=read');
  await expect(rig).toHaveValue('global');
  await gotoAppRoute(page, '#/tabs?tab=reader&view=read');
  await button(page, 'Metronome').click();
  await button(page, 'Reset practice settings').click();
  await expect(rig).toHaveValue('global');
  errors.assertClean();
});

test('starts click-only and loads the selected rig only when backing comes in', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page);
  const resources: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/\/(nam|samples\/guitar-di)\//.test(path)) resources.push(path);
  });
  const backing = page.getByRole('switch', { name: 'Play backing' });
  await backing.click();
  await button(page, 'Count-In').click();
  await button(page, 'Play').click();
  await waitForPlayhead(page, 0, 0);
  await page.getByRole('combobox', { name: 'Playback rig' }).selectOption('preset:metal-5153');
  await waitForPlayhead(page, 0, 2);
  expect(resources).toEqual([]);
  await backing.click();
  await expect.poll(() => resources.some(path => path.endsWith('/nam/models/5153.nam'))).toBe(true);
  await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);
  await button(page, 'Stop').click();
  errors.assertClean();
});

test('wide TAB reader keeps percentage nudges together and updates the single canonical BPM field', async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1000 });
  await openReader(page, { nudgePercent: 7 });
  await button(page, 'Metronome').click();
  await expect(button(page, 'Tempo')).toHaveAttribute('aria-expanded', 'true');
  const tempo = page.getByRole('spinbutton', { name: /Tempo/ });
  const strip = page.getByRole('group', { name: 'Metronome tempo' });
  const buttons = strip.getByRole('button');
  await expect(buttons).toHaveText(['−7%', '+7%', '÷2', '×2']);
  const boxes = await buttons.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect()));
  expect(boxes.at(-1)!.right - boxes[0]!.left).toBeLessThan(200);
  expect(boxes.at(-1)!.top).toBe(boxes[0]!.top);
  await expect(page.getByRole('slider', { name: 'Speed' })).toHaveCount(0);
  await button(page, '75%').click();
  await expect(tempo).toHaveValue('45');
  await expect(button(page, '75%')).toHaveAttribute('aria-pressed', 'true');
  await buttons.nth(1).click();
  await expect(tempo).toHaveValue('48');
  await expect(page.locator('[data-study-sticky-host]')).not.toContainText(/\d+ BPM/);
});

test('reader remembers the mix and tempo across parts without editing the tab', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page);
  const score = () => page.evaluate(() => localStorage.getItem('guitarist_tools_tab_library_fallback_v1'));
  const original = await score();
  const click = page.getByRole('switch', { name: 'Click' });
  const backing = page.getByRole('switch', { name: 'Play backing' });
  const panel = button(page, 'Metronome');
  const sound = page.getByRole('combobox', { name: 'Normal', exact: true });
  const accent = page.getByRole('combobox', { name: 'Accent', exact: true });
  const tempo = page.getByRole('spinbutton', { name: /Tempo/ });
  await expect(click).toBeChecked();
  await expect(backing).toBeChecked();
  await click.press('Space');
  await backing.press('Space');
  await button(page, 'Count-In').click();
  await button(page, 'Loop On').click();
  await expect(button(page, 'Tempo')).toHaveAttribute('aria-expanded', 'true');
  await button(page, '75%').click();
  await expect(tempo).toHaveValue('45');
  await panel.click();
  await expect(click).not.toBeChecked();
  await tempo.fill('92');
  await tempo.press('Enter');
  await sound.selectOption('cowbell');
  await accent.selectOption('clave-warm');
  await page.getByLabel('Note value').selectOption('eighth');
  await page.getByLabel('Accent pattern').selectOption('none');
  await page.locator('[data-tick="12"]').click();
  await panel.click();
  await expect(sound).toHaveCount(0);
  await expect(page.locator('[data-tick]')).toHaveCount(0);
  await expect(backing).not.toBeChecked();
  await page.getByLabel('Part', { exact: true }).selectOption('rhythm');
  await expect(tempo).toHaveValue('92');
  await expect(click).not.toBeChecked();
  await lane(page, 2, 3).click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).tabPracticeById?.reader?.settings?.metronome?.overrides,
  )).toEqual({ '4/4': { 12: 'accent' } });
  await page.reload();
  await expect(tempo).toHaveValue('92');
  await expect(page.getByText('Bar 1 / 6')).toBeVisible();
  await expect(click).not.toBeChecked();
  await expect(backing).not.toBeChecked();
  await expect(button(page, 'Count-In')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Loop')).toHaveAttribute('aria-pressed', 'false');
  await expect(panel).toHaveAttribute('aria-expanded', 'false');
  await panel.click();
  await expect(sound).toHaveValue('cowbell');
  await expect(accent).toHaveValue('clave-warm');
  await expect(page.locator('[data-tick="12"]')).toHaveAttribute('data-state', 'accent');
  expect(await score()).toBe(original);
  await gotoAppRoute(page, '#/tabs?tab=second&view=read');
  await expect(click).toBeChecked();
  await expect(tempo).toHaveValue('60');
  await gotoAppRoute(page, '#/tabs?tab=reader&view=read');
  await panel.click();
  await button(page, 'Reset practice settings').click();
  await expect(sound).toHaveValue('woodblock');
  await expect(accent).toHaveValue('');
  await expect(tempo).toHaveValue('60');
  await expect(backing).toBeChecked();
  await expect(click).toBeChecked();
  await expect(button(page, 'Loop On')).toBeVisible();
  await expect(page.locator('[data-tick]')).toHaveCount(4);
  errors.assertClean();
});

test('loop covers the whole TAB and a seek past a resized range returns to its start', async ({ page }) => {
  await openReader(page);
  const loop = page.getByRole('button', { name: /^Loop/ });
  const start = page.locator('[data-loop-handle="start"]');
  const end = page.locator('[data-loop-handle="end"]');
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await loop.click();
  await expect(start).toHaveCount(0);
  await lane(page, 3, 2).click();
  await loop.click();
  await expect(start).toHaveAttribute('aria-valuetext', 'Bar 1, step 1');
  await expect(end).toHaveAttribute('aria-valuetext', 'Bar 6, step 8');
  await expect(page.locator('[class*="colLaneLooped"]')).toHaveCount(0);
  await expect(lane(page, 3, 2)).toHaveAttribute('data-playhead', 'true');
  await lane(page, 1, 2).dragTo(lane(page, 2, 6));
  await expect(page.locator('[class*="colLaneLooped"]')).toHaveCount(13);
  await lane(page, 2, 2).click();
  await expect(lane(page, 2, 2)).toHaveAttribute('data-playhead', 'true');
  await lane(page, 0, 3).click();
  await expect(lane(page, 0, 3)).toHaveAttribute('data-playhead', 'true');
  await lane(page, 4, 2).click();
  await expect(lane(page, 1, 2)).toHaveAttribute('data-playhead', 'true');
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await expect(start).toHaveAttribute('aria-valuetext', 'Bar 2, step 3');
  await expect(end).toHaveAttribute('aria-valuetext', 'Bar 3, step 7');
  await page.reload();
  await expect(start).toHaveAttribute('aria-valuetext', 'Bar 2, step 3');
  await expect(end).toHaveAttribute('aria-valuetext', 'Bar 3, step 7');
});

test('a selected column survives the disclosure and plays after a custom pulse edit', async ({ page }) => {
  await openReader(page);
  const panel = button(page, 'Metronome');
  await button(page, 'Count-In').click();
  await lane(page, 1, 1).click();
  await page.keyboard.press('Space');
  await waitForPlayhead(page, 1, 2);
  await button(page, 'Pause').click();
  await lane(page, 2, 3).click();
  await panel.click();
  await page.getByLabel('Note value').selectOption('eighth');
  await panel.click();
  await expect(lane(page, 2, 3)).toHaveAttribute('data-playhead', 'true');
  await button(page, 'Play').click();
  await waitForPlayhead(page, 2, 4);
  await panel.click();
  await expect(page.locator('[data-tick][aria-current="step"]')).toHaveCount(1);
  await lane(page, 4, 1).click();
  await waitForPlayhead(page, 4, 2);
  await button(page, 'Pause').click();
  await expect(page.getByText('Bar 5 / 6')).toBeVisible();
  await button(page, 'Stop').click();
  await expect(page.getByText('Bar 1 / 6')).toBeVisible();
  await panel.click();
  await page.locator('[data-measure-jump-btn]').nth(3).click();
  await expect(lane(page, 3, 0)).toHaveAttribute('data-playhead', 'true');
  await page.keyboard.press('Space');
  await expect(button(page, 'Pause')).toBeVisible();
  await button(page, 'Stop').click();
  await lane(page, 1, 2).dragTo(lane(page, 2, 6));
  await button(page, 'Go to start').click();
  await expect(lane(page, 0, 0)).toHaveAttribute('data-playhead', 'true');
  await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
  await button(page, 'Stop').click();
  await expect(page.getByText('Bar 2 / 6')).toBeVisible();
  await page.getByRole('main').press('Space');
  await waitForPlayhead(page, 1, 3);
  await button(page, 'Stop').click();
  await page.reload();
  await expect(page.getByText('Bar 2 / 6')).toBeVisible();
  await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
  await button(page, 'Clear selection').click();
  await page.reload();
  await expect(page.getByText('Bar 1 / 6')).toBeVisible();
  await expect(page.locator('[data-loop-handle="start"]')).toHaveAttribute('aria-valuetext', 'Bar 1, step 1');
  await expect(page.locator('[data-loop-handle="end"]')).toHaveAttribute('aria-valuetext', 'Bar 6, step 8');
  await expect(page.locator('[class*="colLaneLooped"]')).toHaveCount(0);
});

async function expectResetReachable(page: Page) {
  const reset = button(page, 'Reset practice settings');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => reset.evaluate(el => {
    const panel = el.closest('[data-study-controls-drawer="true"]') ?? el.closest('[id]')!;
    panel.scrollTop = panel.scrollHeight;
    const bounds = panel.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
    const safeBottom = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    const bottom = nav.width > nav.height ? nav.top : window.innerHeight - safeBottom;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return window.scrollY === 0 && rect.top >= bounds.top && rect.bottom <= bounds.bottom &&
      rect.bottom < bottom && el.contains(hit);
  })).toBe(true);
}

test.describe('phone reader', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('keeps the score view controls reachable in the reader and editor', async ({ page }) => {
    await openReader(page, { rig: true });
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await scoreView(page, 'Both').tap();
    await expect(scoreView(page, 'Both')).toBeChecked();
    await button(page, 'Edit tab').tap();
    await expect(page.getByRole('textbox', { name: 'Tab title' })).toBeVisible();
    await expect(scoreView(page, 'Both')).toBeChecked();
    await scoreView(page, 'Staff').tap();
    await expect(scoreView(page, 'Staff')).toBeChecked();
    await expect(button(page, 'Save')).toHaveCount(0);
    await button(page, 'Reading view').tap();
    await expect(page.locator('[data-study-toolbar]')).toBeVisible();
    await expect(scoreView(page, 'Staff')).toBeChecked();
  });

  for (const theme of ['manuscript', 'studio'] as const) {
    test(`both panels stay usable on a multipart tab after rotation (${theme})`, async ({ page }) => {
      const errors = attachErrorWatchers(page);
      await openReader(page, { rig: true, theme });
      await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Reading practice' })).toBeVisible();
      await expect(page.getByLabel('Part', { exact: true })).toBeVisible();
      await button(page, 'Controls').tap();
      await page.getByText('Click', { exact: true }).tap();
      await button(page, 'Metronome').tap();
      await page.getByRole('combobox', { name: 'Normal', exact: true }).selectOption('clave-low');
      const tone = page.getByRole('combobox', { name: 'Accent', exact: true });
      await tone.selectOption('clave-meinl');
      await expect(tone).toHaveValue('clave-meinl');
      const field = page.getByRole('textbox', { name: 'Accent groups' });
      const help = button(page, 'Accent groups help');
      const tip = page.getByRole('tooltip');
      await expect(tip).toBeHidden();
      await help.tap();
      await expect(tip).toBeInViewport();
      await expect(tip).toContainText('1: One group per beat');
      await help.tap();
      await expect(tip).toBeHidden();
      await field.tap();
      await field.fill('2,2');
      await field.press('Enter');
      await expect(field).toHaveValue('2+2');
      await expectResetReachable(page);
      await page.setViewportSize({ width: 852, height: 393 });
      await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '21px'));
      await expectResetReachable(page);
      await button(page, 'Controls').tap();
      await expectResetReachable(page);
      await button(page, 'Hide').tap();
      await expectResetReachable(page);
      await button(page, 'Reset practice settings').tap();
      await expect(page.getByRole('switch', { name: 'Click' })).toBeChecked();
      errors.assertClean();
    });
  }

  test('keeps the last control above navigation and returns from bar 300', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await openReader(page, { count: 300, rig: true });
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Reading practice' })).toBeVisible();
    await button(page, 'Controls').tap();
    const panel = button(page, 'Metronome');
    await page.getByText('Click', { exact: true }).tap();
    await panel.tap();
    await expectResetReachable(page);
    await button(page, 'Reset practice settings').tap();
    await panel.tap();
    await button(page, 'Hide').tap();
    const viewport = page.locator('[data-tab-scroll-viewport]');
    await expect(viewport).toHaveAttribute('data-scroll-flow', 'page');
    // Scroll the page to the bottom of the virtualized 300-bar score (unified full-page scroll).
    await expect(async () => {
      await page.evaluate(() => {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      });
      await expect(lane(page, 299, 2)).toBeInViewport({ timeout: 500 });
    }).toPass({ timeout: 4000 });
    await lane(page, 299, 2).tap();
    await expect(page.getByText('Bar 300 / 300')).toBeVisible();
    await button(page, 'Go to start').tap();
    await expect(lane(page, 0, 0)).toBeInViewport();
    await expect(page.getByText('Bar 1 / 300')).toBeVisible();
    await button(page, 'Controls').tap();
    await button(page, '75%').tap();
    const speedResetBtn = page.getByRole('button', { name: /Speed 75%/i });
    await expect(speedResetBtn).toBeVisible();
    const resetBox = await speedResetBtn.boundingBox();
    expect(resetBox!.height).toBeGreaterThanOrEqual(44);
    await button(page, 'Hide').tap();
    for (const width of [393, 320]) {
      await page.setViewportSize({ width, height: 852 });
      const toolbar = page.locator('[data-study-toolbar] [role="toolbar"]');
      await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    errors.assertClean();
  });
});

test('keeps staff barlines aligned and string lines continuous across accidental lead padding', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, globalRigEnabled: false,
    }));
    localStorage.setItem('color-scheme', 'manuscript');
    const tuning = { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] };
    const mkCol = (barIndex: number, stepInBar: number, notes: [number, number][]) => ({
      id: `${barIndex}-${stepInBar}`, barIndex, stepInBar, isPalmMuted: false,
      notes: notes.map(([stringIndex, fret]) => ({
        stringIndex, fret, midiNote: tuning.midiNotes[stringIndex] + fret, durationSteps: 4,
      })),
    });
    const now = new Date().toISOString();
    const bars = [
      { index: 0, barNumber: 1, beats: 4, beatType: 4, stepsPerBar: 8, repeatStart: true,
        columns: [mkCol(0, 0, [[5, 6], [3, 6], [2, 7], [1, 6]]), mkCol(0, 4, [[5, 5], [3, 5], [2, 6], [1, 5]])] },
      { index: 1, barNumber: 2, beats: 4, beatType: 4, stepsPerBar: 8,
        columns: [mkCol(1, 0, [[3, 5], [2, 6], [1, 5], [0, 6]]), mkCol(1, 4, [[3, 4], [2, 5], [1, 4], [0, 5]])] },
      { index: 2, barNumber: 3, beats: 4, beatType: 4, stepsPerBar: 8,
        columns: [mkCol(2, 0, [[4, 5], [3, 7], [2, 6], [1, 5]]), mkCol(2, 4, [[4, 3], [3, 5], [2, 4], [1, 3]])] },
      { index: 3, barNumber: 4, beats: 4, beatType: 4, stepsPerBar: 8,
        columns: [mkCol(3, 0, [[4, 3], [3, 5], [2, 3], [1, 4]]), mkCol(3, 4, [[0, 10], [1, 10], [2, 11], [3, 10]])] },
    ];
    localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
      version: 1, folders: [],
      tabs: [{ id: 'barline-align', title: 'Barline test', bpm: 90, artist: '', folderId: null, tuning, bars, createdAt: now, updatedAt: now }],
    }));
  });

  const assertSystemGeometry = async (checkStrings: boolean) => {
    const metrics = await page.evaluate((strings) => {
      const svgs = Array.from(document.querySelectorAll('svg[data-tab-staff="clef"], svg[data-tab-staff="measure"]'));
      const firstClef = svgs.find(el => el.getAttribute('data-tab-staff') === 'clef');
      if (!firstClef) return { count: 0, rects: [], stringGaps: [] };
      const clefTop = firstClef.getBoundingClientRect().top;
      const row = svgs
        .map(el => {
          const lineEl = el.querySelector('g path');
          return {
            kind: el.getAttribute('data-tab-staff'),
            rect: el.getBoundingClientRect(),
            lineRect: (lineEl ?? el).getBoundingClientRect(),
          };
        })
        .filter(item => Math.abs(item.rect.top - clefTop) < 30);
      const stringGaps: { leadPx: number; beforeLeft: number }[] = [];
      if (strings) {
        const bars = Array.from(document.querySelectorAll<HTMLElement>('[style*="--staff-lead"]'));
        for (const bar of bars) {
          const lead = parseFloat(getComputedStyle(bar).getPropertyValue('--staff-lead')) || 0;
          if (lead <= 0) continue;
          const rowEl = bar.querySelector<HTMLElement>('[data-tab-strings]');
          if (!rowEl) continue;
          const beforeLeft = parseFloat(getComputedStyle(rowEl, '::before').left) || 0;
          stringGaps.push({ leadPx: lead, beforeLeft });
        }
      }
      return {
        count: row.length,
        rects: row.map(({ kind, rect, lineRect }) => ({
          kind,
          top: rect.top,
          height: rect.height,
          lineLeft: lineRect.left,
          lineRight: lineRect.right,
        })),
        stringGaps,
      };
    }, checkStrings);

    expect(metrics.count).toBeGreaterThanOrEqual(3);
    const refTop = metrics.rects[0].top;
    const refHeight = metrics.rects[0].height;
    for (const rect of metrics.rects) {
      expect(Math.abs(rect.top - refTop)).toBeLessThanOrEqual(1);
      expect(Math.abs(rect.height - refHeight)).toBeLessThanOrEqual(1);
    }
    for (let i = 0; i < metrics.rects.length - 1; i += 1) {
      const gap = metrics.rects[i + 1].lineLeft - metrics.rects[i].lineRight;
      expect(gap).toBeLessThanOrEqual(0.5);
    }
    if (checkStrings) {
      expect(metrics.stringGaps.length).toBeGreaterThan(0);
      for (const { leadPx, beforeLeft } of metrics.stringGaps) {
        expect(beforeLeft).toBeLessThanOrEqual(-leadPx + 0.5);
      }
    }
  };

  await gotoAppRoute(page, '#/tabs?tab=barline-align&view=read');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await scoreView(page, 'Both').click();
  await expect(page.locator('svg[data-tab-staff="measure"]').first()).toBeVisible();
  await assertSystemGeometry(true);

  await scoreView(page, 'Staff').click();
  await expect(page.locator('[data-tab-strings]')).toHaveCount(0);
  await assertSystemGeometry(false);

  await scoreView(page, 'Both').click();
  await button(page, 'Edit tab').click();
  await expect(page.getByRole('textbox', { name: 'Tab title' })).toBeVisible();
  await expect(page.locator('svg[data-tab-staff="measure"]').first()).toBeVisible();
  await assertSystemGeometry(true);
  errors.assertClean();
});

test('routine Tab block hides boilerplate Coaching Cues and shares backing, metronome, notes, and loop with Tabs', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await page.addInitScript(() => {
    const now = new Date().toISOString();
    const bars = Array.from({ length: 4 }, (_, index) => ({
      index,
      barNumber: index + 1,
      beats: 7,
      beatType: 8,
      stepsPerBar: 7,
      columns: Array.from({ length: 7 }, (_, stepInBar) => ({
        id: `${index}-${stepInBar}`,
        barIndex: index,
        stepInBar,
        isPalmMuted: false,
        notes: [{ stringIndex: 0, fret: 5 + stepInBar, midiNote: 69 + stepInBar, durationSteps: 1 }],
      })),
    }));
    localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
      version: 1,
      folders: [],
      tabs: [
        {
          id: 'shared-routine-tab',
          title: '7-String Permutations',
          artist: '',
          folderId: null,
          bpm: 84,
          tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
          bars,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'other-tab',
          title: 'Other Tab',
          artist: '',
          folderId: null,
          bpm: 100,
          tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
          bars: bars.slice(0, 1),
          createdAt: now,
          updatedAt: now,
        },
      ],
    }));
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2,
      workspaceMode: { instrument: 'guitar', profile: 'classic' },
      customWorkouts: [{
        id: 'wk-shared-tab',
        name: 'FUNDAMENTALS A',
        description: '',
        updatedAt: now,
        blocks: [{
          id: 'blk-tab-1',
          exerciseId: 'widget-tab-blk-tab-1',
          title: '7-String Permutations',
          subtitle: 'Play a saved tab from your library with tempo, loop, and staff view.',
          category: 'picking',
          mode: 'timer',
          durationMin: 10,
          defaultBpm: 84,
          subdivision: 2,
          beatsPerBar: 7,
          cues: ['Play a saved tab from your library with tempo, loop, and staff view.'],
          widget: {
            type: 'tab',
            tabId: 'shared-routine-tab',
            tabTitle: '7-String Permutations',
            sourceBpm: 84,
          },
        }],
      }],
    }));
  });

  // 1. Open routine Tab block -> verify zero boilerplate Coaching Cues card
  await gotoAppRoute(page, '#/session/wk-shared-tab');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await expect(page.getByText('Play a saved tab from your library with tempo, loop, and staff view.')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Coaching Cues' })).toHaveCount(0);

  // 2. Toggle Play backing off, switch Score view to Both, and add a personal note inline
  const backingSwitch = page.getByRole('switch', { name: 'Play backing' });
  await expect(backingSwitch).toBeChecked();
  await backingSwitch.click();
  await expect(backingSwitch).not.toBeChecked();

  await scoreView(page, 'Both').click();
  await expect(scoreView(page, 'Both')).toBeChecked();

  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const noteBox = page.getByRole('textbox', { name: 'Notes' });
  await noteBox.fill('Keep thumb relaxed on 7/8.');

  // 3. Log BPM remains visible inside routine Tab blocks
  await expect(page.getByRole('button', { name: /Log 84/ })).toBeVisible();

  // 4. Exit immediately with no modal (no meaningful practice yet)
  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 5. Open parent tab in Tabs -> backing off, Both view, and note persisted; other tab stays on TAB!
  await gotoAppRoute(page, '#/tabs?tab=shared-routine-tab&view=read');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Play backing' })).not.toBeChecked();
  await expect(scoreView(page, 'Both')).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Notes' })).toHaveValue('Keep thumb relaxed on 7/8.');

  await gotoAppRoute(page, '#/tabs?tab=other-tab&view=read');
  await expect(scoreView(page, 'TAB')).toBeChecked();

  errors.assertClean();
});

test('aligns Count-in on loop and Reset practice settings with Tempo ramp and persists per-exercise overrides', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page);
  await page.setViewportSize({ width: 1280, height: 820 });

  // 1. Reader Metronome panel aligns Tempo ramp, Count-in on loop, and Reset practice settings on one row
  await button(page, 'Metronome').click();
  const rampSwitch = page.getByRole('switch', { name: 'Tempo ramp', exact: true });
  const loopCountSwitch = page.getByRole('switch', { name: 'Count-in on loop', exact: true });
  const resetBtn = button(page, 'Reset practice settings');
  await expect(rampSwitch).toBeVisible();
  await expect(loopCountSwitch).toBeVisible();
  await expect(resetBtn).toBeVisible();

  const rowCenters = await Promise.all([
    rampSwitch.evaluate((el) => {
      const r = (el.closest('label') ?? el).getBoundingClientRect();
      return r.top + r.height / 2;
    }),
    loopCountSwitch.evaluate((el) => {
      const r = (el.closest('label') ?? el).getBoundingClientRect();
      return r.top + r.height / 2;
    }),
    resetBtn.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    }),
  ]);
  expect(Math.abs(rowCenters[0] - rowCenters[1])).toBeLessThanOrEqual(2);
  expect(Math.abs(rowCenters[0] - rowCenters[2])).toBeLessThanOrEqual(2);

  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((mode) => {
      window.gtAppearance?.setPreference(mode);
    }, theme);
    for (const [width, height] of [[1280, 820], [820, 900]] as const) {
      await page.setViewportSize({ width, height });
      await assertLayoutAndControlGeometry(page, `Reader metronome ${theme} ${width}`, { maxSelectHeightPx: 50 });
      const axe = await new AxeBuilder({ page })
        .include('[data-metronome-panel="true"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    }
  }

  // 2. TAB exercise allows toggling Count-in on loop even while Count-In is off, and persists alongside scoreView
  await page.setViewportSize({ width: 1280, height: 820 });
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-articulation');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await scoreView(page, 'Both').click();
  await expect(scoreView(page, 'Both')).toBeChecked();

  const countInBtn = page.getByRole('button', { name: 'Count-In', exact: true });
  if ((await countInBtn.getAttribute('aria-pressed')) === 'true') {
    await countInBtn.click();
  }
  await expect(countInBtn).toHaveAttribute('aria-pressed', 'false');

  await button(page, 'Metronome').click();
  const exerciseLoopCount = page.getByRole('switch', { name: 'Count-in on loop', exact: true });
  await expect(exerciseLoopCount).toBeEnabled();
  await expect(exerciseLoopCount).toBeChecked();
  await exerciseLoopCount.click();
  await expect(exerciseLoopCount).not.toBeChecked();

  await page.reload();
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await expect(scoreView(page, 'Both')).toBeChecked();
  await button(page, 'Metronome').click();
  await expect(page.getByRole('switch', { name: 'Count-in on loop', exact: true })).not.toBeChecked();

  errors.assertClean();
});

test('Settings Count-in on loop default applies to tabs and TAB exercises while per-item overrides persist', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem('guitarist_tools_v2_data')) {
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
        version: 2,
        workspaceMode: { instrument: 'guitar', profile: 'advanced' },
        globalRigEnabled: false,
      }));
    }
    if (!localStorage.getItem('guitarist_tools_tab_library_fallback_v1')) {
      const tuning = { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] };
      const now = new Date().toISOString();
      localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
        version: 1,
        folders: [],
        tabs: [{
          id: 'default-off-tab',
          title: 'Default Off Tab',
          artist: '',
          folderId: null,
          bpm: 90,
          tuning,
          bars: [{
            index: 0,
            barNumber: 1,
            beats: 4,
            beatType: 4,
            stepsPerBar: 8,
            columns: [{
              id: '0-0',
              barIndex: 0,
              stepInBar: 0,
              isPalmMuted: false,
              notes: [{ stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 4 }],
            }],
          }],
          createdAt: now,
          updatedAt: now,
        }],
      }));
    }
  });

  // 1. Toggle global Settings default OFF and verify reload persistence
  await gotoAppRoute(page, '#/settings');
  const globalSwitch = page.getByRole('switch', { name: 'Count-in on loop', exact: true });
  await expect(globalSwitch).toBeChecked();
  await globalSwitch.click();
  await expect(globalSwitch).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Count-in on loop', exact: true })).not.toBeChecked();

  // 2. Open an unconfigured Advanced TAB exercise -> inherits OFF from Settings, override ON and reload
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-articulation');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await button(page, 'Metronome').click();
  const loopCountSwitch = page.getByRole('switch', { name: 'Count-in on loop', exact: true });
  await expect(loopCountSwitch).not.toBeChecked();
  await loopCountSwitch.click();
  await expect(loopCountSwitch).toBeChecked();

  await page.reload();
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await button(page, 'Metronome').click();
  await expect(page.getByRole('switch', { name: 'Count-in on loop', exact: true })).toBeChecked();

  // 3. An unconfigured My Tabs reader tab still inherits OFF from Settings
  await gotoAppRoute(page, '#/tabs?tab=default-off-tab&view=read');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await button(page, 'Metronome').click();
  await expect(page.getByRole('switch', { name: 'Count-in on loop', exact: true })).not.toBeChecked();

  errors.assertClean();
});

test('Both view draws smooth cross-barline staff ties, packs chord-melody bars adaptively, and renders >=12px chord labels', async ({ page }) => {
  await page.setViewportSize({ width: 1960, height: 900 });
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, globalRigEnabled: false,
    }));
    localStorage.setItem('color-scheme', 'manuscript');
    const tuning = { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] };
    const mkCol = (barIndex: number, stepInBar: number, notes: [number, number, number, boolean?][], chordName?: string) => ({
      id: `${barIndex}-${stepInBar}`, barIndex, stepInBar, isPalmMuted: false,
      ...(chordName ? { chordName } : {}),
      notes: notes.map(([stringIndex, fret, durationSteps, tied]) => ({
        stringIndex, fret, midiNote: tuning.midiNotes[stringIndex]! + fret, durationSteps,
        ...(tied ? { tied: true } : {}),
      })),
    });
    const busy = (i: number, c1: string, c2: string) => ({
      index: i, barNumber: i + 1, beats: 4, beatType: 4, stepsPerBar: 8,
      columns: [
        mkCol(i, 0, [[2, 4, 4]], c1),
        mkCol(i, 4, [[2, 3, 3]], c2),
        mkCol(i, 7, [[0, 7, 1]]),
      ],
    });
    const whole = (i: number, c1: string) => ({
      index: i, barNumber: i + 1, beats: 4, beatType: 4, stepsPerBar: 8,
      columns: [
        mkCol(i, 0, [[0, 7, 8, true], [1, 8, 8], [2, 6, 8]], c1),
      ],
    });
    const now = new Date().toISOString();
    const bars = [
      busy(0, 'Bmaj7', 'D13'),
      busy(1, 'Gmaj7', 'Bb13'),
      whole(2, 'Ebmaj7'),
      busy(3, 'Am9', 'D9'),
      busy(4, 'Gmaj9', 'Bb7'),
      busy(5, 'Ebmaj9', 'F#13'),
      whole(6, 'Bmaj9'),
      busy(7, 'Fm9', 'Bb9'),
    ];
    localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
      version: 1, folders: [],
      tabs: [{ id: 'giant-steps-tie-test', title: 'Giant Steps Tie Test', bpm: 160, artist: '', folderId: null, tuning, bars, createdAt: now, updatedAt: now }],
    }));
  });

  await gotoAppRoute(page, '#/tabs?tab=giant-steps-tie-test&view=read');
  await expect(page.locator('[data-study-toolbar="true"]')).toBeVisible();
  await scoreView(page, 'Both').click();
  await expect(page.locator('svg[data-tab-staff="measure"]').first()).toBeVisible();

  const report = await page.evaluate(() => {
    const measures = Array.from(document.querySelectorAll<HTMLElement>('[data-measure-bar]'));
    const rects = measures.map(m => ({ bar: Number(m.dataset.measureBar), rect: m.getBoundingClientRect() }));
    const firstTop = rects[0]?.rect.top ?? 0;
    const row0Bars = rects.filter(r => Math.abs(r.rect.top - firstTop) < 8);

    const b1Svg = document.querySelector('[data-measure-bar="1"] svg[data-tab-staff="measure"]');
    const b2Svg = document.querySelector('[data-measure-bar="2"] svg[data-tab-staff="measure"]');
    const outPath = Array.from(b1Svg?.querySelectorAll('path') ?? []).find(p => /L[-\d.]+ [-\d.]+ Q.*Z$/.test(p.getAttribute('d') ?? ''))?.getAttribute('d') ?? '';
    const inPath = Array.from(b2Svg?.querySelectorAll('path') ?? []).find(p => /Q.*Z$/.test(p.getAttribute('d') ?? '') && !/ L/.test(p.getAttribute('d') ?? ''))?.getAttribute('d') ?? '';

    const chordText = Array.from(document.querySelectorAll('svg text')).find(el => el.textContent === 'Ebmaj7');
    const chordFontSize = chordText ? parseFloat(getComputedStyle(chordText).fontSize) : 0;

    return {
      row0Count: row0Bars.length,
      wBusy: rects.find(r => r.bar === 1)?.rect.width ?? 0,
      wWhole: rects.find(r => r.bar === 2)?.rect.width ?? 0,
      outPath,
      inPath,
      chordFontSize,
    };
  });

  expect(report.row0Count).toBe(8);
  expect(report.wWhole).toBeLessThan(report.wBusy * 0.8);
  expect(report.chordFontSize).toBeGreaterThanOrEqual(12);

  const outMatch = /M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) L/.exec(report.outPath);
  const inMatch = /M([-\d.]+) ([-\d.]+) Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Q/.exec(report.inPath);
  expect(outMatch).not.toBeNull();
  expect(inMatch).not.toBeNull();
  const outSlope = (Number(outMatch![6]) - Number(outMatch![4])) / (Number(outMatch![5]) - Number(outMatch![3]));
  const inSlope = (Number(inMatch![4]) - Number(inMatch![2])) / (Number(inMatch![3]) - Number(inMatch![1]));
  expect(outSlope).toBeCloseTo(inSlope, 2);
  expect(outSlope).toBeLessThan(0);

  errors.assertClean();
});

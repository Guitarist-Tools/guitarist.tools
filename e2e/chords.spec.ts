import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

function sequenceSteps(page: Page) {
  return page.getByRole('list', { name: 'Sequence' }).getByRole('listitem').locator(':scope > button:first-child');
}

function selectedFigure(page: Page) {
  return page.locator('figure').filter({ has: page.getByRole('table', { name: / chord shape$/ }) });
}

function stepDiagram(step: Locator) {
  return step.locator('..').getByRole('img');
}

async function confirmTranspose(page: Page, transpose: Locator, direction: 'Up' | 'Down') {
  await transpose.getByRole('button', { name: direction, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Transpose sequence?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Transpose', exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function diagramFrets(step: Locator) {
  const diagram = stepDiagram(step);
  await expect(diagram).toBeVisible();
  return diagram.locator('[data-string]').evaluateAll(strings =>
    strings.map(string => string.getAttribute('data-fret')).join(' '));
}

async function expectAlignedStrings(chart: Locator, tab: string) {
  const columns = await chart.evaluate(element => {
    const main = element.tagName === 'FIGURE';
    const strings = element.querySelectorAll(main ? 'thead th[scope="col"]' : '[data-string]');
    const glyphCenter = (node: Element) => {
      const text = document.createRange();
      text.selectNodeContents(node);
      const bounds = text.getBoundingClientRect();
      return bounds.left + bounds.width / 2;
    };
    return [...strings].map(string => {
      const number = string.getAttribute('data-string');
      const mark = main
        ? element.querySelector(`thead td[data-string="${number}"] [aria-hidden="true"]`)
        : string.querySelector('[data-string-mark]');
      const token = main
        ? element.querySelector(`figcaption code [data-string="${number}"]`)
        : string.querySelector('[data-fret-label]');
      const grid = main ? element.querySelector('tbody') : mark?.nextElementSibling;
      if (!token || !grid) throw new Error(`Missing grid or fret underneath string ${number}`);
      const column = string.getBoundingClientRect();
      const middle = column.left + column.width / 2;
      return {
        number: Number(number),
        token: token.textContent?.trim(),
        mark: mark?.textContent?.trim() ?? '',
        tokenOffset: Math.abs(glyphCenter(token) - middle),
        markOffset: mark?.textContent?.trim() ? Math.abs(glyphCenter(mark) - middle) : 0,
        belowGrid: token.getBoundingClientRect().top >= grid.getBoundingClientRect().bottom - 1,
      };
    });
  });
  const tokens = tab.split(' ');
  expect(columns).toHaveLength(tokens.length);
  for (const column of columns) {
    const token = tokens[tokens.length - column.number];
    expect(column.token).toBe(token);
    expect(column.mark).toBe(token === 'x' ? '×' : token === '0' ? '○' : '');
    expect(column.tokenOffset).toBeLessThanOrEqual(1.5);
    expect(column.markOffset).toBeLessThanOrEqual(1.5);
    expect(column.belowGrid).toBe(true);
  }
}

async function expectCompactVoicingFamilies(families: Locator) {
  const layout = await families.evaluateAll(groups => groups.map(group => ({
    bounds: group.getBoundingClientRect().toJSON(),
    cards: Array.from(group.querySelectorAll('label'), card => card.getBoundingClientRect().toJSON()),
  })));
  expect(layout.length).toBeGreaterThan(1);
  let previousBottom = -Infinity;
  for (const { bounds, cards } of layout) {
    expect(bounds.top).toBeGreaterThanOrEqual(previousBottom - 1);
    previousBottom = bounds.bottom;
    expect(cards.length).toBeGreaterThan(0);
    for (const [i, card] of cards.entries()) {
      const previous = cards[i - 1];
      const sameRow = previous && Math.abs(previous.top - card.top) < 1;
      const gap = card.left - (sameRow ? previous.right : bounds.left);
      expect(gap).toBeGreaterThanOrEqual(-1);
      expect(gap).toBeLessThan(card.width / 2);
      if (previous && !sameRow) {
        expect(bounds.right - previous.right).toBeLessThan(card.width);
      }
    }
  }
}

test('transposes a cadence in position, chooses another voicing and reopens the saved result', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  const open = page.getByLabel('Open sequence');
  await open.selectOption('minor-ii-v');
  const steps = sequenceSteps(page);
  const transpose = page.getByRole('group', { name: 'Transpose', exact: true });
  await expect(page.getByRole('combobox', { name: 'Key', exact: true })).toHaveCount(0);
  await expect(transpose.getByRole('radio', { name: 'Position' })).toBeChecked();
  await transpose.getByRole('radio', { name: '3', exact: true }).click();
  await expect(steps.first()).toContainText('G♯ Locrian ♮2');
  await confirmTranspose(page, transpose, 'Up');
  await expect(steps.first()).toContainText('B Locrian ♮2');
  await expect(steps.last()).toContainText('E Altered');
  const firstChord = await steps.first().textContent() ?? '';
  const pickerName = /Other voicings for chord 2/;
  const pickerButton = page.getByRole('button', { name: pickerName });
  await pickerButton.click();
  const picker = page.getByRole('dialog', { name: pickerName });
  const alternative = picker.getByRole('button').first();
  const chosen = (await alternative.innerText()).trim();
  await alternative.click();
  await expect(picker).toBeHidden();
  await expect(pickerButton).toBeFocused();
  await expect(steps.last()).toContainText(chosen);
  expect(await diagramFrets(steps.last())).toBe(chosen);
  await expect(steps.first()).toHaveText(firstChord);
  await steps.last().click();
  await expect(selectedFigure(page).locator('figcaption code')).toHaveText(chosen);
  await page.getByRole('textbox', { name: 'Sequence' }).fill('A minor cadence');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await open.selectOption('blank');
  await open.selectOption({ label: 'A minor cadence' });
  await page.reload();
  await expect(steps.first()).toHaveText(firstChord);
  await expect(steps.last()).toContainText('E Altered');
  await expect(steps.last()).toContainText(chosen);
  expect(await diagramFrets(steps.last())).toBe(chosen);
});

test('shape mode moves a grip across the nut and position mode returns to the original fret area', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  const step = sequenceSteps(page).first();
  const transpose = page.getByRole('group', { name: 'Transpose', exact: true });
  const help = transpose.getByRole('button', { name: 'Transpose help' });
  await help.focus();
  await help.press('Enter');
  await expect(page.getByText(/Choose an interval in half steps/)).toBeVisible();
  await help.press('Enter');
  await expect(step).toContainText('1 x x 2 3 x');
  await transpose.getByRole('radio', { name: 'Shape', exact: true }).click();
  await transpose.getByRole('radio', { name: '3', exact: true }).click();
  await confirmTranspose(page, transpose, 'Down');
  await expect(step).toContainText('Bm/D');
  await expect(step).toContainText('10 x x 11 12 x');
  expect(await diagramFrets(step)).toBe('10 x x 11 12 x');
  await expect(stepDiagram(step)).toHaveAccessibleName('Bm/D chord shape');
  await expect(stepDiagram(step)).toHaveAttribute('data-start-fret', '10');
  await transpose.getByRole('radio', { name: 'Position', exact: true }).click();
  await confirmTranspose(page, transpose, 'Up');
  await expect(step).toContainText('Dm/F');
  const tab = (await step.textContent())?.match(/(?:\d+|x)(?: (?:\d+|x)){5}/)?.[0];
  expect(tab).toBeDefined();
  const stops = tab!.split(' ').map(Number).filter(fret => fret > 0);
  expect(Math.min(...stops)).toBeLessThanOrEqual(3);
});

test('mirrors the sequence diagram in left-handed mode and keeps the tab in reading order', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('switch', { name: 'Left-handed fretboard' }).check();
  await page.getByRole('link', { name: 'Chords', exact: true }).click();
  const step = sequenceSteps(page).first();
  await expect(step).toContainText('1 x x 2 3 x');
  expect(await diagramFrets(step)).toBe('x 3 2 x x 1');
  const main = page.locator('figure').filter({ has: page.getByRole('table', { name: 'Dm/F chord shape' }) });
  await expect(main.locator('figcaption code')).toHaveText('1 x x 2 3 x');
  await expectAlignedStrings(main, '1 x x 2 3 x');
  await expectAlignedStrings(stepDiagram(step), '1 x x 2 3 x');
  const bassString = stepDiagram(step).locator('[data-string="6"]');
  await expect(bassString.getByText('F', { exact: true })).toHaveAttribute('data-bass', 'true');
});

test('respells a saved B-flat 9sus4 without changing its fingering', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('blank');
  const sequence = page.getByRole('region', { name: 'Sequence', exact: true });
  const tuning = sequence.getByRole('combobox', { name: 'Tuning', exact: true });
  const spelling = sequence.getByRole('combobox', { name: 'Spelling', exact: true });
  await expect(spelling).toHaveValue('auto');
  await expect(spelling.locator('option')).toHaveText(['Auto', '♯', '♭']);
  const tuningBox = await tuning.boundingBox();
  const spellingBox = await spelling.boundingBox();
  if (!tuningBox || !spellingBox) throw new Error('Expected tuning and spelling controls');
  expect(spellingBox.x).toBeGreaterThanOrEqual(tuningBox.x + tuningBox.width);
  expect(Math.abs(spellingBox.y - tuningBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(spellingBox.height - tuningBox.height)).toBeLessThanOrEqual(1);

  await sequence.getByLabel('String count').selectOption('7');
  await tuning.selectOption('7-bb-standard');
  const root = page.getByRole('combobox', { name: 'Root', exact: true });
  await root.selectOption('10');
  await page.getByRole('radio', { name: 'Jazz', exact: true }).click();
  await page.getByRole('radio', { name: 'Extensions', exact: true }).click();
  await page.getByRole('radio', { name: 'B♭9sus4 Dominant 9 sus4', exact: true }).click();
  const frets = 'x x 2 2 2 2 x';
  const shape = page.getByRole('group', { name: 'Choose a shape' }).locator('label')
    .filter({ has: page.getByText(frets, { exact: true }) });
  await shape.click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const step = sequenceSteps(page).first();
  const thumbnail = stepDiagram(step);
  const saved = page.getByRole('button', { name: 'Saved', exact: true });

  async function expectSpelling(symbol: string, seventh: string) {
    const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
    await expect(inversion.locator('option[value="3"]')).toHaveText(`Inversion 3 · ${seventh} bass`);
    await expect(step.locator('strong')).toHaveText(symbol);
    await expect(thumbnail).toHaveAccessibleName(`${symbol} chord shape`);
    await expect(thumbnail.getByText(seventh, { exact: true })).toBeVisible();
    const diagram = page.getByRole('table', { name: `${symbol} chord shape`, exact: true });
    await expect(diagram.locator('tbody').getByText(seventh, { exact: true })).toBeVisible();
    expect(await diagramFrets(step)).toBe(frets);
    await expect(selectedFigure(page).locator('figcaption code')).toHaveText(frets);
    await expect(shape.getByRole('radio')).toBeChecked();
    await expect(saved).toBeDisabled();
  }

  await expectSpelling('B♭9sus4', 'A♭');
  await spelling.selectOption('sharps');
  await expect(root.locator('option')).toHaveText(['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']);
  await expectSpelling('A♯9sus4', 'G♯');
  await spelling.selectOption('flats');
  await expect(root.locator('option')).toHaveText(['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B']);
  await expectSpelling('B♭9sus4', 'A♭');
  await page.reload();
  await expect(spelling).toHaveValue('flats');
  await expectSpelling('B♭9sus4', 'A♭');
});

test('restores the tuning, chosen shape and scale on each step of a minor ii–V', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/chords');
  const steps = sequenceSteps(page);
  await expect(steps.first()).toContainText('1 x x 2 3 x');
  await page.getByLabel('Open sequence').selectOption('minor-ii-v');
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toContainText('G♯ Locrian ♮2');
  await expect(steps.last()).toContainText('C♯ Altered');
  await expect(page.getByText('Mode 6 of B Melodic Minor')).toBeVisible();

  await page.getByRole('combobox', { name: 'Tuning', exact: true }).selectOption('6-drop-d');
  await page.getByRole('textbox', { name: 'Sequence' }).fill('Cadence in Drop D');
  const alternative = page.getByRole('group', { name: 'Choose a shape' }).locator('label').nth(1);
  const selectedShape = (await alternative.locator('code').innerText()).trim();
  await alternative.click();
  await expect(steps.first()).toContainText(selectedShape);

  await steps.last().click();
  const overlay = page.getByRole('region', { name: 'Scale overlay', exact: true });
  await expect(overlay).toContainText('Mode 7 of D Melodic Minor');
  await expect(overlay.getByRole('region', { name: /C♯ Altered/ })).toBeVisible();
  await expect(overlay.locator('[title*="Chord shape"]').first()).toBeVisible();
  await overlay.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('4');
  await expect(steps.last()).toContainText('D♭ Lydian Dominant');
  await assertLayoutAndControlGeometry(page, 'Chords');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await page.reload();

  await expect(page.getByRole('textbox', { name: 'Sequence' })).toHaveValue('Cadence in Drop D');
  await expect(page.getByRole('combobox', { name: 'Tuning', exact: true })).toHaveValue('6-drop-d');
  await expect(steps.first()).toContainText(selectedShape);
  await expect(steps.first()).toContainText('G♯ Locrian ♮2');
  await steps.last().click();
  await expect(overlay).toContainText('D♭ Lydian Dominant');
  errors.assertClean();
});

test('keeps the chord and scale controls within a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('minor-ii-v');
  await expect(page.getByRole('region', { name: /G♯ Locrian ♮2 with/ })).toBeVisible();
  const sequence = page.getByRole('region', { name: 'Sequence', exact: true });
  const settings = sequence.locator('summary', { hasText: 'Sequence' });
  const transposeSummary = sequence.locator('summary', { hasText: 'Transpose' });
  const spelling = sequence.getByRole('combobox', { name: 'Spelling' });
  const transposeGroup = sequence.getByRole('group', { name: 'Transpose', exact: true });
  await expect(spelling).toBeHidden();
  await expect(transposeSummary).toBeVisible();
  await expect(transposeGroup).toBeHidden();
  await transposeSummary.click();
  await expect(transposeGroup).toBeVisible();
  await transposeSummary.click();
  await expect(transposeGroup).toBeHidden();
  await settings.click();
  await expect(spelling).toBeVisible();
  await expect(sequence.getByRole('combobox', { name: 'Tuning', exact: true })).toBeVisible();
  await assertLayoutAndControlGeometry(page, 'Chords on mobile', { maxSelectHeightPx: 50 });
  await settings.click();
  await expect(spelling).toBeHidden();

  const add = sequence.getByRole('button', { name: 'Add chord' });
  await add.click();
  await add.click();
  const strip = sequence.getByRole('list', { name: 'Sequence' });
  const last = sequenceSteps(page).last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 0.9 });
  await expect.poll(() => strip.evaluate(list => list.scrollLeft)).toBeGreaterThan(0);
});

test('aligns the open C grip across diagrams and puts voicing controls after the chart', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('blank');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const main = page.locator('figure').filter({ has: page.getByRole('table', { name: 'C chord shape' }) });
  const step = stepDiagram(sequenceSteps(page).first());
  const shape = page.getByRole('group', { name: 'Choose a shape' })
    .locator('label:has(input:checked) [data-start-fret]');
  const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
  const spacing = page.getByRole('radiogroup', { name: 'Spacing', exact: true });
  const help = page.getByRole('button', { name: 'Voicing help', exact: true });
  const inversionHelp = page.getByText('Inversion sets which chord tone is lowest.');
  const message = page.getByText('Close spans up to one octave. Spread spans more than one octave.');
  await expect(message).toBeHidden();
  await help.focus();
  await help.press('Enter');
  await expect(message).toBeVisible();
  await expect(inversionHelp).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(message).toBeHidden();
  await expect(help).toBeFocused();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await expect(page.getByText('Low to high · x = mute · 0 = open')).toBeHidden();

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    if (width === 390) {
      const voicing = page.locator('summary', { hasText: 'Inversion & Spacing' });
      await expect(voicing).toBeVisible();
      await expect(inversion).toBeHidden();
      await expect(spacing).toBeHidden();
      await voicing.click();
      await expect(inversion).toBeVisible();
      await expect(spacing).toBeVisible();
    }
    for (const chart of [main, step, shape]) await expectAlignedStrings(chart, 'x 3 2 0 1 0');
    const [table, figure, inv, space, seq, picker] = await Promise.all(
      [main.getByRole('table'), main, inversion, spacing, step, shape].map(locator => locator.boundingBox()),
    );
    if (!table || !figure || !inv || !space || !seq || !picker) throw new Error('Expected chart and voicing controls');
    expect(picker.width).toBeCloseTo(seq.width, 0);
    expect(picker.height).toBeCloseTo(seq.height, 0);
    expect(inv.y + inv.height).toBeLessThanOrEqual(space.y);
    for (const control of [inv, space]) {
      if (width === 1280) {
        expect(control.x).toBeGreaterThanOrEqual(figure.x + figure.width);
        expect(control.y + control.height).toBeGreaterThan(table.y);
        expect(control.y).toBeLessThan(table.y + table.height);
      } else {
        expect(control.y).toBeGreaterThanOrEqual(figure.y + figure.height);
      }
    }
  }
});

test('stacks full-width chord panels and lets the page scroll through shapes on desktop and phone', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByRole('radio', { name: 'Jazz', exact: true }).click();
  await page.getByRole('radio', { name: 'Extensions', exact: true }).click();
  const picker = page.getByRole('group', { name: 'Choose a shape' });
  const sequence = page.getByRole('region', { name: 'Sequence', exact: true });
  const builder = page.getByRole('heading', { name: 'Chord builder' }).locator('../..');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = await sequence.boundingBox();
    const top = await builder.boundingBox();
    const bottom = await picker.locator('..').boundingBox();
    if (!bounds || !top || !bottom) throw new Error('Expected visible sequence, builder and shape panels');
    for (const panel of [top, bottom]) {
      expect(panel.x).toBeCloseTo(bounds.x);
      expect(panel.width).toBeCloseTo(bounds.width);
    }
    expect(bottom.y).toBeGreaterThan(top.y + top.height);
    const scrollers = await picker.evaluate(field => [field, ...field.querySelectorAll('*')].filter(
      el => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight,
    ).length);
    expect(scrollers).toBe(0);
  }
});

test('keeps extension columns fixed across roots and fits symbols and names on one line', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  const root = page.getByRole('combobox', { name: 'Root', exact: true });
  const roots = await root.locator('option').allTextContents();
  await page.getByRole('radio', { name: 'Jazz', exact: true }).click();
  await page.getByRole('radio', { name: 'Extensions', exact: true }).click();
  const quality = page.getByRole('group', { name: 'Quality', exact: true });
  const cards = quality.locator('label');
  const cardWidths = new Set<number>();
  let widest = 0;

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    let startingColumns: number[] | undefined;
    for (const note of roots) {
      await root.selectOption({ label: note });
      const layout = await cards.evaluateAll(labels => labels.map(card => {
        const bounds = card.getBoundingClientRect();
        const text = Array.from(card.querySelectorAll('strong, span'), element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const rects = [...range.getClientRects()];
          return {
            neededWidth: range.getBoundingClientRect().width + bounds.width - element.getBoundingClientRect().width,
            fits: rects.length === 1 && rects[0].left >= bounds.left && rects[0].right <= bounds.right,
          };
        });
        return {
          symbol: card.querySelector('strong')!.textContent!,
          left: bounds.left,
          top: bounds.top,
          bottom: bounds.bottom,
          width: bounds.width,
          neededWidth: Math.max(...text.map(item => item.neededWidth)),
          fits: text.every(item => item.fits),
        };
      }));
      const upperRow = layout.filter(card => !/11|13/.test(card.symbol));
      const lowerRow = layout.filter(card => /11|13/.test(card.symbol));
      expect(upperRow.map(card => card.symbol)).toContain(`${note}6/9`);
      expect(lowerRow.map(card => card.symbol)).toContain(`${note}maj9(♯11)`);
      expect(Math.max(...upperRow.map(card => card.bottom))).toBeLessThan(Math.min(...lowerRow.map(card => card.top)));
      expect(layout.filter(card => !card.fits)).toEqual([]);
      widest = Math.max(widest, ...layout.map(card => card.neededWidth));
      layout.forEach(card => cardWidths.add(card.width));
      const columns = layout.map(card => card.left);
      const firstRowColumns = new Set(layout.filter(card => card.top === layout[0].top).map(card => card.left));
      expect(columns.every(column => firstRowColumns.has(column))).toBe(true);
      startingColumns ??= columns;
      expect(columns).toEqual(startingColumns);
      if (width === 1280) {
        for (const row of [upperRow, lowerRow]) {
          expect(new Set(row.map(card => card.top)).size).toBeLessThanOrEqual(2);
        }
      }
    }
  }
  expect([...cardWidths]).toEqual([Math.ceil(widest)]);

  const lastNinth = quality.getByRole('radio', { name: 'B9sus4 Dominant 9 sus4', exact: true });
  await lastNinth.click();
  await lastNinth.press('ArrowRight');
  await expect(quality.getByRole('radio', { name: 'B11 Dominant 11', exact: true })).toBeChecked();
});

async function openSevenStringSharpEleven(page: Page) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('blank');
  const sequenceSettings = page.getByRole('region', { name: 'Sequence', exact: true }).locator('summary', { hasText: 'Sequence' });
  if (await sequenceSettings.isVisible()) await sequenceSettings.click();
  await page.getByLabel('String count').selectOption('7');
  await page.getByRole('combobox', { name: 'Tuning', exact: true }).selectOption('7-bb-standard');
  await page.getByRole('combobox', { name: 'Root', exact: true }).selectOption('2');
  await page.getByRole('radio', { name: 'Jazz', exact: true }).click();
  await page.getByRole('radio', { name: 'Extensions', exact: true }).click();
  await page.getByRole('radio', { name: 'Dmaj9(♯11) Major 9 sharp 11', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
}

function sourceComparison(page: Page) {
  const table = page.getByRole('table', { name: 'Four-note source', exact: true });
  return {
    main: selectedFigure(page),
    source: page.locator('figure').filter({ has: table }),
    toggle: page.getByRole('button', { name: 'Compare source', exact: true }),
  };
}

async function expectAddedStop(figure: Locator, string: number, note: string) {
  const added = figure.locator('[data-added="true"]');
  await expect(added).toHaveCount(1);
  const cell = figure.locator(`td[data-string="${string}"]:has([data-added="true"])`);
  await expect(cell.locator('[data-added="true"]')).toHaveText(note);
  await expect(cell).toHaveAccessibleName(/added note/i);
}

async function expectAccessibleShapePanel(page: Page) {
  const audit = await new AxeBuilder({ page }).include('section:has(figure)')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations.filter(issue => issue.impact === 'critical' || issue.impact === 'serious')).toEqual([]);
}

test('compares exact sources without moving playable shapes and restores the source after harmony edits', async ({ page }) => {
  await openSevenStringSharpEleven(page);
  const { main, source, toggle } = sourceComparison(page);
  const picker = page.getByRole('group', { name: 'Choose a shape' });
  const families = picker.getByRole('group', { name: /^(V-\d|Other shapes$)/ });
  const v2 = picker.getByRole('group', { name: 'V-2 · Drop 2', exact: true });
  const extended = 'x x 6 5 7 6 5';
  const basic = 'x x 6 5 7 6 x';
  const variation = v2.getByRole('radio', { name: new RegExp(extended) });
  const original = v2.getByRole('radio', { name: new RegExp(basic) });
  const major9 = page.getByRole('radio', { name: 'Dmaj9 Major 9', exact: true });
  const sharp11 = page.getByRole('radio', { name: 'Dmaj9(♯11) Major 9 sharp 11', exact: true });
  const saved = page.getByRole('button', { name: 'Saved', exact: true });

  const openExtension = picker.getByRole('radio', { name: /4 3 0 3 x 3 x/ });
  await openExtension.check();
  await expect(source.locator('figcaption code')).toHaveText('4 3 x 3 x 3 x');
  await expectAddedStop(main, 5, '○');

  // This grip and its source have different natural starting frets (2 and 3).
  const lowerGrip = v2.getByRole('radio', { name: /4 3 5 3 2 x x/ });
  await lowerGrip.focus();
  await lowerGrip.press('Space');
  await expect(lowerGrip).toBeChecked();
  await expect(source.locator('figcaption code')).toHaveText('4 3 5 3 x x x');
  const fretsShown = (figure: Locator) => figure.locator('tbody th[scope="row"]').allTextContents();
  const rows = await fretsShown(main);
  expect(rows).toContain('2');
  expect(await fretsShown(source)).toEqual(rows);
  await expectAddedStop(main, 3, 'G♯');

  await variation.check();
  expect(await diagramFrets(sequenceSteps(page).first())).toBe(extended);
  await expect(source.locator('figcaption code')).toHaveText(basic);
  await expect(source.locator('input,button,select')).toHaveCount(0);
  await expectAccessibleShapePanel(page);
  await expectAddedStop(main, 1, 'G♯');
  const [grip, parent, inversion] = await Promise.all([
    main, source, page.getByRole('combobox', { name: 'Inversion', exact: true }),
  ].map(locator => locator.boundingBox()));
  if (!grip || !parent || !inversion) throw new Error('Expected both diagrams and the voicing controls');
  expect(parent.x).toBeGreaterThanOrEqual(grip.x + grip.width);
  expect(inversion.x).toBeGreaterThanOrEqual(parent.x + parent.width);
  expect(parent.y).toBeCloseTo(grip.y, 0);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(variation).toBeChecked();
  await expect(source.locator('figcaption code')).toHaveText(basic);
  await expectCompactVoicingFamilies(families);
  await expect(picker.getByText('Four-note source', { exact: true })).toHaveCount(0);
  const grid = () => families.evaluateAll(groups => groups.map(group => {
    const origin = group.getBoundingClientRect();
    return Array.from(group.querySelectorAll('label'), card => {
      const bounds = card.getBoundingClientRect();
      return [card.querySelector('code')?.textContent, bounds.left - origin.left, bounds.top - origin.top];
    });
  }));

  const layout = await grid();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.focus();
  await toggle.press('Space');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(source).toBeHidden();
  await expectAccessibleShapePanel(page);
  expect(await grid()).toEqual(layout);
  await expect(variation).toBeChecked();
  await expect(saved).toBeDisabled();
  const withoutSource = await main.boundingBox();
  expect(withoutSource?.x).toBeCloseTo(grip.x, 0);

  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(source).toBeHidden();
  await expect(variation).toBeChecked();
  await toggle.focus();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(source.locator('figcaption code')).toHaveText(basic);
  expect(await grid()).toEqual(layout);
  await expect(saved).toBeDisabled();

  await major9.click();
  await expect(original).toBeChecked();
  await expect(main.locator('figcaption code')).toHaveText(basic);
  await expect(source).toBeHidden();
  await expect(toggle).toBeHidden();
  const caption = main.locator('figcaption');
  const familyLabel = caption.getByText('V-2 · Shell + 9 · Drop 2', { exact: true });
  const readoutBounds = await caption.locator('code').boundingBox();
  const familyBounds = await familyLabel.boundingBox();
  if (!readoutBounds || !familyBounds) throw new Error('Expected the fret readout and voicing family');
  expect(familyBounds.y).toBeGreaterThanOrEqual(readoutBounds.y + readoutBounds.height);
  await sharp11.click();
  await expect(variation).toBeChecked();
  await expect(source.locator('figcaption code')).toHaveText(basic);

  // The exact same five notes can be reached by adding a ninth to a different source.
  await page.getByRole('radio', { name: 'Dmaj7(♯11) Major 7 sharp 11', exact: true }).click();
  const alternateSource = 'x x 6 5 7 x 5';
  const v3 = picker.getByRole('group', { name: 'V-3', exact: true });
  await expect(v3.getByRole('radio', { name: new RegExp(alternateSource) })).toBeChecked();
  await sharp11.click();
  const fromV3 = v3.getByRole('radio', { name: new RegExp(extended) });
  await expect(fromV3).toBeChecked();
  await expect(main.locator('figcaption')).toContainText('V-3 + 9');
  await expectAddedStop(main, 2, 'E');
  await expect(source.locator('figcaption code')).toHaveText(alternateSource);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(fromV3).toBeChecked();
  await expect(source.locator('figcaption code')).toHaveText(alternateSource);
});

test.describe('phone source comparison', () => {
  test.use({ hasTouch: true });

  test('discloses the exact source on demand in portrait and short landscape', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSevenStringSharpEleven(page);
    const picker = page.getByRole('group', { name: 'Choose a shape' });
    const choice = picker.getByRole('group', { name: 'V-2 · Drop 2', exact: true })
      .getByRole('radio', { name: /x x 6 5 7 6 5/ });
    await choice.check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const { main, source, toggle } = sourceComparison(page);
    const details = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Four-note source' }) });
    const summary = details.locator(':scope > summary');
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await page.reload();
      await expect(main.locator('figcaption code')).toHaveText('x x 6 5 7 6 5');
      await expect(choice).toBeChecked();
      await expect(toggle).toBeHidden();
      await expect(summary).toBeVisible();
      await expect(details).toHaveJSProperty('open', false);
      await expect(source).toBeHidden();
      if (viewport.width === 390) await expectAccessibleShapePanel(page);
      await summary.focus();
      await summary.press('Enter');
      await expect(details).toHaveJSProperty('open', true);
      await expect(source.locator('figcaption code')).toHaveText('x x 6 5 7 6 x');
      await expectAddedStop(main, 1, 'G♯');
      if (viewport.width === 390) await expectAccessibleShapePanel(page);
      await expect(choice).toBeChecked();
      await expect(picker.getByText('Four-note source', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
      await assertLayoutAndControlGeometry(page, 'Expanded four-note source', { maxSelectHeightPx: 50 });
      await summary.press('Space');
      await expect(details).toHaveJSProperty('open', false);
    }
  });
});

test('builds and reorders a slash chord and a polychord from the Studio sidebar', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools');
  await page.getByRole('link', { name: 'Chords', exact: true }).click();
  await page.getByLabel('Open sequence').selectOption('blank');
  const steps = sequenceSteps(page);
  await page.getByRole('radio', { name: 'Slash chord', exact: true }).click();
  await expect(steps.first()).toHaveAccessibleName(/^1 C\/B♭ /);
  await page.getByRole('button', { name: 'Add chord' }).click();
  await page.getByRole('radio', { name: 'Polychord', exact: true }).click();
  await page.getByLabel('Upper root').selectOption('2');
  await page.getByLabel('Lower root').selectOption('0');
  await expect(steps.last()).toHaveAccessibleName(/^2 D over C /);
  await expect(steps.last()).toContainText(/(?:\d+|x)(?: (?:\d+|x)){5}/);
  await page.getByRole('button', { name: 'Move chord earlier' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(steps.first()).toHaveAccessibleName(/^1 D over C /);
  await expect(steps.last()).toHaveAccessibleName(/^2 C\/B♭ /);
  await steps.first().click();
  await page.getByRole('button', { name: 'Remove chord' }).click();
  await expect(steps).toHaveCount(1);
  await expect(steps.first()).toHaveAccessibleName(/^1 C\/B♭ /);
});

test('keeps the Jazz palette active when editing a jazz chord, guards navigation on leave, and deletes saved sequences', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/chords');
  const open = page.getByLabel('Open sequence');
  await open.selectOption('minor-ii-v');
  await expect(page.getByRole('radio', { name: 'Jazz', exact: true })).toBeChecked();
  await page.evaluate(() => document.fonts.ready);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(severe).toEqual([]);

  // Picking a classic triad from the Jazz palette must keep the Jazz palette open.
  await page.getByRole('radio', { name: 'Triads', exact: true }).click();
  await page.getByRole('radio', { name: 'G♯ Major', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Jazz', exact: true })).toBeChecked();

  // Leaving with unsaved edits via "Save & Leave" must persist the sequence and complete navigation.
  await page.getByRole('textbox', { name: 'Sequence' }).fill('Guarded progression');
  await page.getByRole('link', { name: 'Tools', exact: true }).click();
  const guardDialog = page.getByRole('dialog');
  await expect(guardDialog).toBeVisible();
  await guardDialog.getByRole('button', { name: 'Save & Leave' }).click();
  await expect(page).toHaveURL(/#\/tools$/);

  await page.getByRole('link', { name: 'Chords', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Sequence' })).toHaveValue('Guarded progression');

  // Deleting the saved sequence clears it from the library and starts a blank sequence.
  await page.getByRole('button', { name: 'Delete sequence' }).click();
  const deleteDialog = page.getByRole('dialog');
  await expect(deleteDialog).toBeVisible();
  await deleteDialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Sequence' })).toHaveValue('Untitled sequence');
  await expect(open.locator('option', { hasText: 'Guarded progression' })).toHaveCount(0);
  errors.assertClean();
});

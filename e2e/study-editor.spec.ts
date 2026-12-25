import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { bg } from '../src/i18n/locales/bg';
import { en } from '../src/i18n/locales/en';
import { fr } from '../src/i18n/locales/fr';
import { ru } from '../src/i18n/locales/ru';
import { assertLayoutAndControlGeometry, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function author(page: Page, newExercise = 'New exercise') {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    const tuning = { stringCount:6, presetId:'6-standard', midiNotes:[64,59,55,50,45,40] };
    localStorage.setItem('guitarist_tools_v2_data',JSON.stringify({
      version:2, workspaceMode:{instrument:'guitar',profile:'advanced'},
      chordSequences: [{ id:'source', name:'Changes', tuning, key:null,
        chords: ['m7','7','maj7'].map((quality,i) => ({ id:String(i), frets:null, overlay:null,
          spec:{rootPc:[2,7,0][i],quality,spacing:'any',inversion:0} })) }],
    }));
  });
  await gotoAppRoute(page,'#/exercises');
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  const field = (name:string) => page.getByLabel(name,{exact:true});
  await button(newExercise).click();
  return { button, field };
}

test('spells exercise inversion options by degree to match slash chords', async ({ page }) => {
  const { button } = await author(page);
  await button('Chord progression').click();
  const root = page.getByRole('combobox', { name: 'Root', exact: true });
  const inversion = page.getByRole('combobox', { name: 'Inversion', exact: true });
  await root.selectOption('8');
  await expect(inversion.locator('option')).toHaveText(['0 · G♯', '1 · B♯', '2 · D♯']);
  await inversion.selectOption('1');
  await expect(button('G♯/B♯ 4/4').first()).toBeVisible();
  await root.selectOption('6');
  await expect(inversion.locator('option')).toHaveText(['0 · F♯', '1 · A♯', '2 · C♯']);
  await expect(button('F♯/A♯ 4/4').first()).toBeVisible();
});

test('author the 7/8 reference from blank and practice after a reload without input',async ({page}) => {
  const {button,field} = await author(page);
  await field('Exercise title').fill('Guide-tone displacement');
  await page.getByText('Tags · Untagged').click();
  await button('Create tag').click();
  await field('Tag name').fill('Voice leading');
  await page.getByRole('dialog', { name: 'Create tag' }).getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('summary').filter({ hasText: 'Arrangement' }).click();
  await field('Bar 1 · Numerator').selectOption('7');
  await field('Bar 1 · Denominator').selectOption('8');
  await page.locator('summary').filter({ hasText: 'Accent groups' }).click();
  await field('Bar 1 · Accent groups').fill('3+2+2');
  await button('Add bar').click();
  await button('Rhythm').click();
  await field('Steps').fill('14');
  await field('Accent').check();
  await page.getByRole('button',{name:'3 · Hit · 1/8',exact:true}).click();
  await page.getByRole('combobox',{name:'Rhythm',exact:true}).selectOption('rest');
  await button('Chord progression').click();
  await page.getByRole('combobox',{name:'Saved sequences'}).selectOption('source');
  await button('G7 7/8').first().click();
  await field('Exact Duration').last().fill('3');
  await button('Cmaj7 7/8').first().click();
  await field('Exact Duration').last().fill('4');
  await field('Show fretboard').check();
  await page.locator('summary').filter({ hasText: 'Instrument and fretboard' }).click();
  const stringGroup = page.getByRole('group', { name: 'Strings', exact: true });
  const toneGroup = page.getByRole('group', { name: 'Chord tones', exact: true });
  for (const n of [1,5,6]) await stringGroup.getByRole('button',{name:`String ${n}`,exact:true}).click();
  for (const n of [3,7]) await toneGroup.getByRole('button',{name:`Chord tones ${n}`,exact:true}).click();
  await field('Starting fret').fill('5');
  await field('Last fret').fill('12');
  await page.locator('summary').filter({ hasText: 'Playback and sequence' }).click();
  const keyChange = page.getByRole('group', { name: 'Key change', exact: true });
  await keyChange.getByRole('combobox', { name: 'Semitones' }).selectOption('5');
  await expect(keyChange.getByRole('radio', { name: 'Up' })).toBeChecked();
  await field('Count-In · Bars').fill('0');
  await button('Save').first().click();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Guide-tone displacement' }).getByText('#Voice leading', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await button('Guide-tone displacement').click();
  await expect(page.getByText('F · C',{exact:true})).toBeVisible();
  await expect(button('G7 3/8')).toBeVisible();
  await expect(button('Cmaj7 4/8')).toBeVisible();
  await expect(page.getByText('3+2+2')).toBeVisible();
  await expect(field('Harmonic Heatmap')).not.toBeChecked();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      document.body.dataset.inputRequested = 'yes';
      throw new Error('Input unavailable');
    };
  });
  await button('Play').click();
  await expect(button('Gm7 7/8')).toBeVisible();
  await button('Stop').click();
  const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).practiceActivities);
  await expect.poll(history).toHaveLength(1);
  const [take] = await history();
  expect(take.metrics).toMatchObject({ completedCycles:1, bpm:80, studyRevision:expect.any(String) });
  expect(await page.locator('body').getAttribute('data-input-requested')).toBeNull();
  expect(take.metrics.usedGuitarInput).toBeFalsy();
  expect(take.metrics.accuracyPct).toBeUndefined();
});

for (const theme of ['dark','light'] as const) {
  test('keyboard and phone composition, ' + theme, async ({page}) => {
    await initTheme(page,theme);
    const {button,field} = await author(page);
    await page.getByRole('combobox',{name:'Template'}).selectOption('study-guitar-guide');
    await field('Exercise title').fill('Custom');
    for (const hasText of ['Arrangement', 'Instrument and fretboard', 'Playback and sequence']) {
      await page.locator('summary').filter({ hasText }).press('Enter');
    }
    for (const [width,height] of [[1280,820],[390,844],[844,390]]) {
      await page.setViewportSize({ width:width!,height:height! });
      await assertLayoutAndControlGeometry(page,'Study editor',{maxSelectHeightPx:50});
      const axe = await new AxeBuilder({page}).include('#main-content')
        .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
      expect(axe.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
    }
    await button('Play').press('Enter');
    await button('Stop').press('Enter');
    await button('Save').first().press('Enter');
    await expect(button('Custom')).toBeVisible();
  });
}

test('saved rhythm revisions require an explicit update',async ({page}) => {
  const {button,field} = await author(page);
  await field('Exercise title').fill('First');
  await button('Rhythm').click();
  await page.getByText('Saved modules',{exact:true}).click();
  await button('Save As New').click();
  await button('Save').first().click();
  await button('New exercise').click();
  await field('Exercise title').fill('Second');
  await page.getByRole('combobox',{name:'Saved modules'}).selectOption({index:1});
  await field('Steps').fill('5');
  await page.locator('summary').filter({hasText:'Saved modules'}).click();
  await button('Save').last().click();
  await button('Save').first().click();
  await button('First').click();
  await button('Edit').click();
  await expect(field('Steps')).toHaveValue('8');
  await page.getByRole('button',{name:/Update from source/}).click();
  await button('Apply update').click();
  await expect(field('Steps')).toHaveValue('5');
  await button('Save').first().click();
  await expect(button('First')).toBeVisible();
  await page.reload();
  await button('First').click();
  await button('Edit').click();
  await expect(field('Steps')).toHaveValue('5');
});

test('a failed save retains the draft and can be retried', async ({page}) => {
  const {button,field} = await author(page);
  await field('Exercise title').fill('Keep this draft');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    const fail = () => { throw new DOMException('Storage unavailable', 'QuotaExceededError'); };
    Object.defineProperty(IDBObjectStore.prototype, 'put', {value:fail, configurable:true});
    const setItem = Storage.prototype.setItem;
    Object.defineProperty(Storage.prototype, 'setItem', {value(this:Storage, key:string, value:string) {
      if (key.includes('studies_fallback')) fail();
      setItem.call(this,key,value);
    }, configurable:true});
    Object.assign(window, { restoreStorage() {
      Object.defineProperty(IDBObjectStore.prototype, 'put', {value:original, configurable:true});
      Object.defineProperty(Storage.prototype, 'setItem', {value:setItem, configurable:true});
    } });
  });
  await button('Save').first().click();
  await expect(page.getByText(/Unable to save/)).toBeVisible();
  await expect(field('Exercise title')).toHaveValue('Keep this draft');
  await page.evaluate(() => (window as Window & { restoreStorage?: () => void }).restoreStorage?.());
  await button('Save').first().click();
  await expect(button('Keep this draft')).toBeVisible();
});

async function openTuningSettings(page: Page) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const preset = page.getByRole('combobox', { name: 'Tuning preset', exact: true });
  const newExercise = async () => {
    await nav.getByRole('link', { name: 'Exercises', exact: true }).click();
    await button('New exercise').click();
    await page.locator('summary').filter({ hasText: 'Instrument and fretboard' }).click();
  };
  await radio('Advanced').click();
  return { nav, radio, button, preset, newExercise };
}

test('blank and template exercises inherit Settings tuning and save overrides locally', async ({ page }) => {
  const { nav, radio, button, preset, newExercise } = await openTuningSettings(page);
  const expectSettingsTuning = async () => {
    await expect(radio('7 strings')).toHaveAttribute('aria-checked', 'true');
    await expect(preset.locator('option:checked')).toHaveText('Custom — B E A D G B F');
  };
  await radio('7 strings').click();
  await button('Raise string 1 by a semitone').click();
  await expectSettingsTuning();

  await newExercise();
  await expectSettingsTuning();
  await page.getByRole('combobox', { name: 'Template' }).selectOption('study-guitar-guide');
  await expectSettingsTuning();
  await page.setViewportSize({ width: 390, height: 844 });
  await radio('8 strings').click();
  const pitches = page.getByRole('group', { name: 'Open string pitches' });
  await expect(pitches.getByRole('button')).toHaveCount(16);
  await assertLayoutAndControlGeometry(page, 'Eight-string tuning on a phone', { maxSelectHeightPx: 50 });
  await expect.poll(() => pitches.evaluate(group => [...group.querySelectorAll('button')].every(button => {
    const rect = button.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= window.innerWidth;
  }))).toBe(true);
  await radio('6 strings').click();
  await preset.selectOption('6-drop-d');
  await expect(preset).toHaveValue('6-drop-d');
  await button('Use Settings tuning').click();
  await expectSettingsTuning();

  await button('Raise string 2 by a semitone').click();
  await page.setViewportSize({ width: 1280, height: 820 });
  const selected = preset.locator('option:checked');
  await expect(selected).toHaveText('Custom — B E A D G C F');
  await page.getByLabel('Exercise title', { exact: true }).fill('Local tuning');
  await button('Save').first().click();
  await expect(button('Local tuning')).toBeVisible();
  await page.reload();
  await button('Local tuning').click();
  await button('Edit').click();
  await page.locator('summary').filter({ hasText: 'Instrument and fretboard' }).click();
  await expect(selected).toHaveText('Custom — B E A D G C F');
  await button('Cancel').click();
  await nav.getByRole('link', { name: 'Settings', exact: true }).click();
  await expectSettingsTuning();
});

test('bass tuning offers only bass string counts and resets to the five-string Settings preset', async ({ page }) => {
  const { radio, button, preset, newExercise } = await openTuningSettings(page);
  await radio('Bass').click();
  await radio('5 strings').click();
  await preset.selectOption('5-bass-drop-a');
  await newExercise();
  await expect(preset).toHaveValue('5-bass-drop-a');
  await expect(page.getByRole('radio', { name: /^\d+ strings$/ })).toHaveText(['4 strings', '5 strings', '6 strings']);
  await radio('6 strings').click();
  await expect(preset).toHaveValue('6-bass-standard');
  await button('Use Settings tuning').click();
  await expect(radio('5 strings')).toHaveAttribute('aria-checked', 'true');
  await expect(preset).toHaveValue('5-bass-drop-a');
});

test('Giant Steps retains the spread voices when saving a seven-string B♭ study', async ({ page }) => {
  const { radio, button, preset, newExercise } = await openTuningSettings(page);
  await radio('7 strings').click();
  await preset.selectOption('7-bb-standard');
  await newExercise();
  await page.getByRole('combobox', { name: 'Template' }).selectOption('study-guitar-giant-steps');
  await expect(preset).toHaveValue('7-bb-standard');
  await expect(page.getByRole('combobox', { name: 'Spacing' })).toHaveValue('spread');
  await expect(page.getByRole('combobox', { name: 'Choose a shape' })).toHaveValue('x 8 7 5 x x 7');
  await page.getByLabel('Exercise title', { exact: true }).fill('Seven-string changes');
  await button('Save').first().click();
  await expect(button('Seven-string changes')).toBeVisible();
  await page.reload();
  await button('Seven-string changes').click();
  const chart = page.getByRole('group', { name: 'Chord chart' });
  await expect(chart.getByRole('button')).toHaveCount(26);
  await expect(chart.getByRole('button').first()).toHaveAccessibleName(/Bmaj7 · x 8 7 5 x x 7 · Bar 1/);
});

test('module switches keep drafts and shared displays, while removal allows a fresh module', async ({page}) => {
  const {button, field} = await author(page);
  const melody = button('Melody');
  await expect(button('Add module')).toHaveCount(0);
  await expect(melody).toHaveAttribute('aria-pressed', 'false');
  await melody.press('Space');
  await expect(melody).toBeFocused();
  await expect(melody).toHaveAttribute('aria-pressed', 'true');
  await field('Pattern').fill('1 4 5 7');
  await field('Show fretboard').uncheck();
  await button('Scale Explorer').click();
  await expect(field('Show fretboard')).not.toBeChecked();
  await field('Show fretboard').check();
  await button('Rhythm').click();
  await expect(field('Show rhythmic grid')).toBeChecked();
  await melody.click();
  await expect(field('Pattern')).toHaveCount(0);
  await expect(field('Show fretboard')).toBeChecked();
  await melody.click();
  await expect(field('Pattern')).toHaveValue('1 4 5 7');
  await button('Remove · Rhythm').click();
  await expect(field('Show rhythmic grid')).toBeChecked();
  await button('Undo').click();
  await expect(button('Rhythm')).toHaveAttribute('aria-pressed', 'true');
  await button('Remove · Melody').click();
  await expect(melody).toBeFocused();
  await button('Melody').click();
  await expect(field('Pattern')).toHaveValue('1 2 3 5');
  await expect(button('Undo')).toHaveCount(0);
});

test('accent groups follow the numerator and the tempo note remains independent', async ({page}) => {
  const {button, field} = await author(page);
  const arrangement = page.locator('summary').filter({ hasText: 'Arrangement' });
  await expect(field('Bar 1 · Numerator')).toBeHidden();
  await arrangement.click();
  await field('Bar 1 · Numerator').selectOption('7');
  await field('Bar 1 · Denominator').selectOption('8');
  const tempoNote = page.getByRole('combobox', { name: 'Tempo note', exact: true });
  await expect(tempoNote).toHaveValue('1/4');
  await page.locator('summary').filter({ hasText: 'Accent groups' }).click();
  const hint = 'Accents fall on the first beat of each group.';
  await expect(page.getByText(hint)).toBeHidden();
  await button('Bar 1 · Accent groups help').hover();
  await expect(page.getByRole('tooltip')).toHaveText(hint);
  const groups = field('Bar 1 · Accent groups');
  await groups.hover();
  await groups.fill('3,2,2');
  await expect(groups).toHaveValue('3,2,2');
  await expect(arrangement).toContainText('7/8 (3+2+2)');
  await groups.blur();
  await expect(groups).toHaveValue('3+2+2');
  await groups.fill('3+2');
  await expect(page.getByText('Use positive numbers that add up to 7.')).toBeVisible();
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(groups).toHaveAttribute('aria-invalid', 'true');
  await expect(button('Add bar')).toBeDisabled();
  await field('Bar 1 · Numerator').selectOption('6');
  await expect(groups).toHaveValue('6');
  await groups.fill('3+3');
  await tempoNote.selectOption('3/8');
  await expect(arrangement).toContainText('6/8 (3+3)');
  await expect(arrangement).toContainText('3/8');
  await arrangement.click();
  await button('Metronome').click();
  await expect(page.getByRole('spinbutton', { name: 'Tempo (BPM) · 3/8' })).toBeVisible();
});

test('key change help opens on focus, stays hoverable, toggles, and closes with Escape', async ({page}) => {
  const {button} = await author(page);
  await page.locator('summary').filter({ hasText: 'Playback and sequence' }).click();
  const help = button('Key change help');
  const tip = page.getByRole('tooltip');
  const hint = 'With Loop on, the key changes after each set of repeats.';
  await expect(page.getByText(hint)).toBeHidden();
  await help.focus();
  await expect(tip).toHaveText(hint);
  await help.press('Enter');
  await expect(tip).toBeHidden();
  await help.press('Enter');
  await expect(tip).toBeVisible();
  await help.press('Escape');
  await expect(tip).toBeHidden();
  await expect(help).toBeFocused();
  await help.blur();
  await help.hover();
  await expect(tip).toBeVisible();
  await tip.hover();
  await page.waitForTimeout(200);
  await expect(tip).toBeVisible();
});

test('setting help falls back inline when CSS position-area is unsupported', async ({page}) => {
  await page.addInitScript(() => {
    const origSupports = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string] | [string, string]) => {
      if (String(args[0]).includes('position-area')) return false;
      return origSupports(...(args as [string, string]));
    }) as typeof CSS.supports;
  });
  const {button} = await author(page);
  await page.locator('summary').filter({ hasText: 'Playback and sequence' }).click();
  const help = button('Key change help');
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeHidden();
  await help.click();
  await expect(tip).toBeVisible();
  await expect(tip).not.toHaveAttribute('popover', 'auto');
  await help.click();
  await expect(tip).toBeHidden();
  await help.click();
  await expect(tip).toBeVisible();
  await help.press('Escape');
  await expect(tip).toBeHidden();
});

test('Melody and saved module controls share the field baseline', async ({page}) => {
  const {button, field} = await author(page);
  await button('Melody').click();
  await button('Tabs').click();
  await page.locator('summary').filter({ hasText: 'Saved modules' }).last().click();
  await page.evaluate(() => document.fonts.ready);
  for (const [left, right] of [
    [page.getByRole('combobox', { name: 'Melody', exact: true }), field('Pattern')],
    [page.getByRole('textbox', {name: 'Tabs', exact: true}), button('Save As New')],
  ] as const) {
    const [a,b] = await Promise.all([left.boundingBox(), right.boundingBox()]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(a!.height - b!.height)).toBeLessThanOrEqual(1);
  }
});

test.describe('touch exercise composition', () => {
  test.use({viewport: {width: 393, height: 852}, hasTouch: true});

  test('setting help works inline without the Popover API', async ({page}) => {
    await page.addInitScript(() => {
      for (const method of ['showPopover', 'hidePopover']) Reflect.deleteProperty(HTMLElement.prototype, method);
    });
    const {button, field} = await author(page);
    await page.locator('summary').filter({ hasText: 'Playback and sequence' }).tap();
    const help = button('Key change help');
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeHidden();
    await help.hover();
    await expect(tip).toHaveText('With Loop on, the key changes after each set of repeats.');
    await field('Count-In · Bars').hover();
    await expect(tip).toBeHidden();
    await help.focus();
    await expect(tip).toBeVisible();
    await help.press('Escape');
    await expect(tip).toBeHidden();
    await expect(help).toBeFocused();
    await help.tap();
    await expect(tip).toBeInViewport({ratio: 1});
    const nav = page.locator('nav[data-mobile-nav="true"]');
    await expect.poll(() => tip.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThan((await nav.boundingBox())!.y);
    await field('Count-In · Bars').tap();
    await expect(tip).toBeHidden();
  });

  test('tap key change help toggles open and closed and dismisses on outside tap', async ({page}) => {
    const {button, field} = await author(page);
    await page.locator('summary').filter({ hasText: 'Playback and sequence' }).tap();
    const help = button('Key change help');
    const tip = page.getByRole('tooltip');
    await help.tap();
    await expect(tip).toBeInViewport({ratio: 1});
    await help.tap();
    await expect(tip).toBeHidden();
    await help.tap();
    await expect(tip).toBeVisible();
    await field('Count-In · Bars').tap();
    await expect(tip).toBeHidden();
  });

  for (const [locale, labels] of Object.entries({ en, bg, fr, ru })) {
    test('module choices stay reachable above the fixed navigation in ' + locale, async ({page}) => {
      await page.addInitScript(code => localStorage.setItem('gt_language', code), locale);
      const {button} = await author(page, labels['study.new']);
      const metronome = button(labels['tools.metronome']);
      await expect(metronome).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo({top: 0, behavior: 'instant'});
      });
      const nav = page.locator('nav[data-mobile-nav="true"]');
      await expect(nav).toBeVisible();
      const navTop = (await nav.boundingBox())!.y;
      await expect.poll(() => metronome.evaluate((el, top) => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && r.bottom < top &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }, navTop)).toBe(true);
      await metronome.tap();
      await expect(metronome).toHaveAttribute('aria-pressed', 'true');
      await assertLayoutAndControlGeometry(page, 'Exercise modules', {maxSelectHeightPx: 50});
    });
  }
});

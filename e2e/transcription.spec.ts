import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import { buildDeterministicWavBuffer, installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import { attachErrorWatchers, assertLayoutAndControlGeometry, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', {name, exact:true});
const waveform = (page: Page) => page.getByRole('slider', { name:'Waveform' });
const library = '#/exercises?transcription';

async function importWav(page: Page, relink = false) {
  const picking = page.waitForEvent('filechooser');
  await button(page, relink ? 'Relink WAV' : 'Import WAV').click();
  await (await picking).setFiles({name:'Passage.wav', mimeType:'audio/wav', buffer:buildDeterministicWavBuffer(440, 8)});
  await expect(waveform(page)).toBeVisible();
}

async function writeNote(page: Page) {
  await button(page,'Edit tab').click();
  await page.getByRole('button', {name:/^Bar 1, step 1, string G,/}).click();
  await page.keyboard.press('7');
  await button(page,'Done').click();
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
}

test('WAV transcription resumes with anchored TAB, source-independent progress and editable exports', async ({page}) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises');
  await button(page,'Transcription').click();
  await importWav(page);
  await expect(button(page,'Suggest TAB')).toHaveCount(0);
  await writeNote(page);
  await page.getByRole('combobox', {name:'Speed presets'}).selectOption('25');
  await expect(page.getByRole('slider', {name:'Speed'})).toHaveValue('25');
  await button(page,'Play').click();
  await expect.poll(async () => Number(await waveform(page).getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await button(page,'Pause').click();
  const speed = page.getByRole('spinbutton', {name:'Playback speed (%)'});
  await speed.fill('37');
  await speed.press('Enter');
  await expect(page.getByRole('slider', {name:'Speed'})).toHaveValue('37');
  await page.getByText(/^Bar timing/).click();
  const anchor = page.locator('details').getByLabel('Start (s)');
  await anchor.fill('1.875');
  await anchor.press('Enter');
  await button(page,'Notation').click();
  await page.getByRole('group', {name:'Notation'}).getByRole('button',{name:/^Bar 2/}).first().click();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','1.875');
  await button(page,'Mark complete').click();
  await button(page,'Next passage').click();
  await expect(page.locator('[data-fret]')).toHaveCount(0);
  const start = page.getByLabel('Start (s)', {exact:true}).first();
  await start.fill('3');
  await start.press('Enter');
  await button(page,'Mark complete').click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('value','1');
  await page.getByRole('combobox', {name:'Passage', exact:true}).selectOption('0');
  await waveform(page).press('ArrowRight');
  await page.reload();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','0.01');
  await expect(speed).toHaveValue('37');
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  await page.getByText(/^Bar timing/).click();
  await expect(anchor).toHaveValue('1.875');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('guitarist_tools_transcription_audio_v1');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });
  await page.reload();
  await expect(button(page,'Play')).toBeDisabled();
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  await importWav(page, true);
  await expect(button(page,'Play')).toBeEnabled();
  const dialog = page.getByRole('dialog');
  for (const destination of ['material','tab','exercise','xml']) {
    await button(page,'Save passage').click();
    await dialog.getByRole('textbox').fill('Test ' + destination);
    await dialog.getByRole('combobox').selectOption(destination);
    if (destination === 'xml') {
      const download = page.waitForEvent('download');
      await button(page,'Export').click();
      expect((await download).suggestedFilename()).toBe('Test xml.musicxml');
    } else {
      await dialog.getByRole('button',{name:'Save',exact:true}).click();
    }
    await expect(dialog).toHaveCount(0);
  }
  await button(page,'Transcription').click();
  await expect(page.getByRole('button',{name:/Passage.*100%/})).toBeVisible();
  await gotoAppRoute(page,'#/exercises');
  await button(page,'Test exercise').click();
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  errors.assertClean();
});

test('recall named loops and point markers independently on the same recording', async ({page}) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, library);
  await importWav(page);
  const nameLocation = async (action: string, name: string) => {
    await button(page, action).click();
    const field = page.getByRole('dialog').getByRole('textbox');
    await field.fill(name);
    await field.press('Enter');
    await expect(field).toHaveCount(0);
  };
  await nameLocation('Rename','Opening riff');
  await writeNote(page);
  await button(page,'Mark complete').click();
  await button(page,'Next passage').click();
  await nameLocation('Rename','Solo');
  await waveform(page).press('Shift+ArrowRight');
  await nameLocation('Add marker','Bend');
  await page.reload();
  await button(page,'Jump to Opening riff').click();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','0');
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  await button(page,'Jump to Bend').click();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','4.1');
  const loop = page.getByRole('checkbox',{name:'Loop'});
  await expect(loop).not.toBeChecked();
  await button(page,'Jump to Solo').click();
  await expect(loop).toBeChecked();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','4');
  await expect(page.locator('[data-fret]')).toHaveCount(0);
  await page.getByText(/^Passages and markers/).click();
  await nameLocation('Edit Bend','Harmonic');
  await page.setViewportSize({width:390,height:844});
  await assertLayoutAndControlGeometry(page,'named passages',{maxSelectHeightPx:50});
  await button(page,'Edit Harmonic').click();
  await page.getByRole('dialog').getByRole('button',{name:'Delete'}).click();
  await page.reload();
  await expect(button(page,'Jump to Solo')).toBeVisible();
  await expect(button(page,'Jump to Harmonic')).toHaveCount(0);
  await button(page,'Save passage').click();
  await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue('Solo');
  errors.assertClean();
});

test('set a 17-bar phrase and start another from the playhead without disturbing it', async ({page}) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page,library);
  await importWav(page);
  const bars = page.getByRole('spinbutton', {name:'bars', exact:true});
  await bars.fill('17');
  await bars.press('Enter');
  await expect(page.getByRole('button', {name:/^Bar 17 ·/})).toBeVisible();
  await button(page,'Mark complete').click();
  await waveform(page).press('ArrowRight');
  await button(page,'New at playhead').click();
  await expect(page.getByRole('combobox', {name:'Passage', exact:true})).toHaveValue('1');
  await expect(bars).toHaveValue('17');
  await bars.fill('1');
  await bars.press('Enter');
  await page.reload();
  await expect(bars).toHaveValue('1');
  await expect(page.getByRole('progressbar')).toHaveAttribute('value','0.5');
  await page.getByRole('combobox', {name:'Passage', exact:true}).selectOption('0');
  await expect(bars).toHaveValue('17');
  errors.assertClean();
});

test('desktop stem suggestions can be auditioned, discarded or accepted without changing authored notes', async ({page}) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await page.route(MOCK_TRACKS_API_URL + '/transcription/suggest', async route => {
    const request = route.request();
    expect(request.headers()['content-type']).toBe('audio/wav');
    expect(JSON.parse(request.headers()['x-tab-grid']!).bars).toHaveLength(2);
    await route.fulfill({json:[
      {index:0, stepsPerBar:16, columns:[0,8].map(stepInBar => ({stepInBar, notes:[{
        stringIndex:0, fret:5, midiNote:69, durationSteps:2,
      }]}))},
      {index:1, stepsPerBar:16, columns:[]},
    ]});
  });
  await gotoAppRoute(page,library);
  await page.locator('main select').first().selectOption({index:1});
  await page.getByLabel('Track or stem').selectOption({index:1});
  await button(page, 'Open').click();
  await expect(waveform(page)).toBeVisible();
  await writeNote(page);
  const dialog = page.getByRole('dialog');
  for (const action of ['Discard changes','Add suggested notes']) {
    await button(page,'Suggest TAB').click();
    await button(page,'Analyze passage').click();
    await dialog.getByRole('button',{name:'Play',exact:true}).click();
    await dialog.getByRole('button',{name:'Stop',exact:true}).click();
    await button(page, action).click();
    await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
    await expect(page.locator('[data-fret="5"]')).toHaveCount(action === 'Discard changes' ? 0 : 1);
  }
  await page.reload();
  await expect(page.locator('[data-fret="5"]')).toHaveCount(1);
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  errors.assertClean();
});

for (const theme of ['light', 'dark'] as const) {
  test('waveform controls, reading views and progress fit the phone and desktop in ' + theme, async ({page}) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await initTheme(page, theme);
    await gotoAppRoute(page, library);
    await importWav(page);
    const wave = waveform(page);
    const box = (await wave.boundingBox())!;
    await page.mouse.move(box.x + box.width/4, box.y + box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
    await page.mouse.up();
    await expect.poll(async () => Number(await page.getByLabel('Start (s)').first().inputValue())).toBeCloseTo(2,1);
    await button(page,'Zoom to selection').click();
    for (const [width,height] of [[1280,820],[390,844],[844,390]] as const) {
      await page.setViewportSize({width,height});
      await button(page,'TAB').click();
      await assertLayoutAndControlGeometry(page, 'transcription', {maxSelectHeightPx:50});
      await button(page,'Notation').click();
      await expect(page.locator('button[data-event]').first()).toBeVisible();
      await assertLayoutAndControlGeometry(page, 'notation', {maxSelectHeightPx:50});
    }
    const audit = await new AxeBuilder({page}).include('main')
      .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect(audit.violations.map(v => [v.id,v.nodes.map(node => node.target)])).toEqual([]);
    errors.assertClean();
  });
}

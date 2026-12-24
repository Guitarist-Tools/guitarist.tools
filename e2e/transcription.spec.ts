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

/** Simulate a disk round trip, optionally with a newer transport checkpoint from another device. */
async function syncProject(page: Page, checkpoint?: {active: number; position: number}) {
  await page.evaluate(async change => {
    const bridge = (window as unknown as {__GT_TEST_TAURI__: {
      getDocs: () => Record<string, string>; emit: (name: string, payload: unknown) => void;
    }}).__GT_TEST_TAURI__;
    if (change) {
      const docs = bridge.getDocs();
      const library = JSON.parse(docs['tab-library']!);
      const project = library.transcriptions[0];
      Object.assign(project, change, {updatedAt:new Date(Date.parse(project.updatedAt) + 100).toISOString()});
      docs['tab-library'] = JSON.stringify(library);
      sessionStorage.setItem('__gt_e2e_tauri_docs_v1', JSON.stringify(docs));
    }
    await new Promise<void>(resolve => {
      window.addEventListener('gt:tab-library-updated', () => resolve(), {once:true});
      bridge.emit('sync:data-updated', {});
    });
  }, checkpoint);
}

for (const desktop of [false, true]) {
  test(`reload preserves queued fret edits while a ${desktop ? 'desktop' : 'web'} save is pending`, async ({page}) => {
    await stubExternalNetwork(page);
    if (desktop) await installDesktopHarness(page);
    await gotoAppRoute(page, library);
    await importWav(page);
    await button(page,'Edit tab').click();
    const cell = (step: number) => page.getByRole('button', {name:new RegExp(`^Bar 1, step ${step}, string G,`)});
    await cell(1).click();
    // Hold the first IndexedDB write open through navigation. The next edit
    // cannot reach either IndexedDB or the desktop document before reload.
    await page.evaluate(() => {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, version) => {
        const request = open(name, version);
        if (name === 'guitarist_tools_tab_library_v1') {
          request.addEventListener('success', event => event.stopImmediatePropagation());
        }
        return request;
      };
    });
    await page.keyboard.press('7');
    await cell(3).click();
    await page.keyboard.press('9');
    await button(page,'Done').click();
    await expect(page.locator('[data-fret="9"]')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
    await expect(page.locator('[data-fret="9"]')).toHaveCount(1);
  });
}

test('Space controls the WAV unless the tab editor has focus', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, library);
  await importWav(page);
  await page.getByRole('main').press('Space');
  await expect(button(page, 'Pause')).toBeVisible();
  await expect.poll(async () => Number(await waveform(page).getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  await expect(button(page, 'Play')).toBeVisible();

  await button(page, 'Edit tab').click();
  await page.getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  const editor = page.getByRole('group', { name: 'Playback transport' });
  await page.keyboard.press('Space');
  await expect(editor.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(button(page, 'Play')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button(page, 'Play')).toHaveCount(2);
});

test('a synced passage switch invalidates Delete and adopts the paused playhead', async ({page}) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, library);
  await importWav(page);
  await button(page,'Next passage').click();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','4');
  await button(page,'Delete').click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button',{name:'Delete'});
  await expect(confirm).toBeEnabled();
  await syncProject(page, {active:0, position:1.5});
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('button',{name:'Cancel'}).click();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','1.5');
  await page.reload();
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','1.5');
  await expect(page.getByRole('combobox', {name:'Passage',exact:true}).locator('option')).toHaveCount(2);
  await button(page,'Delete').click();
  await confirm.click();
  await expect(page.getByRole('combobox', {name:'Passage',exact:true}).locator('option')).toHaveCount(1);
});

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

const recordingSizes = (page:Page) => page.evaluate(() => new Promise<number[]>((resolve,reject) => {
  const open = indexedDB.open('guitarist_tools_transcription_audio_v1');
  open.onsuccess = () => {
    const db = open.result;
    const req = db.transaction('recordings').objectStore('recordings').getAll();
    req.onsuccess = () => resolve(req.result.map((b:ArrayBuffer) => b.byteLength).sort((a,b) => a-b));
    req.onerror = () => reject(req.error);
    db.close();
  };
  open.onerror = () => reject(open.error);
}));

test('failed desktop deletion retains the WAV until a durable deletion succeeds', async ({page}) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, library);
  await importWav(page);
  await button(page,'Transcription').click();
  const remove = async () => {
    await button(page,'Delete Passage').click();
    await page.getByRole('dialog').getByRole('button',{name:'Delete'}).click();
  };
  await page.evaluate(() => {
    const api = (window as unknown as {__TAURI_INTERNALS__: {
      invoke: (cmd:string, args?: {docKey?:string}) => Promise<unknown>;
    }}).__TAURI_INTERNALS__;
    const invoke = api.invoke;
    api.invoke = async (cmd,args) => {
      if (cmd === 'write_desktop_document' && args?.docKey === 'tab-library') throw new Error('Disk full');
      return invoke(cmd,args);
    };
  });
  await remove();
  await expect(page.getByText(/Could not update local audio storage/).first()).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:/Passage.*0%/}).click();
  await expect(waveform(page)).toBeVisible();
  await button(page,'Transcription').click();
  await remove();
  await expect.poll(() => recordingSizes(page)).toEqual([]);
});

test('preview, download and keep only a padded WAV with aligned TAB and timing', async ({page}) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page,library);
  await importWav(page);
  const start = page.getByRole('spinbutton',{name:'Start (s)'}).first();
  await start.fill('1');
  await start.press('Enter');
  await writeNote(page);
  await page.getByText(/^Bar timing/).click();
  const anchor = page.locator('details').getByLabel('Start (s)');
  await anchor.fill('2.35');
  await anchor.press('Enter');
  await button(page,'Mark complete').click();
  await button(page,'Trim audio').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Pre-roll (s)').fill('0.5');
  await dialog.getByLabel('Post-roll (s)').fill('0.25');
  await expect(dialog.getByRole('status')).toHaveText('0:00.500 – 0:04.250 · 0:03.750');
  await button(page,'Preview clip').click();
  await button(page,'Stop').click();
  const download = page.waitForEvent('download');
  await button(page,'Download WAV').click();
  expect((await download).suggestedFilename()).toBe('Passage-clip.wav');
  await button(page,'Replace recording').click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => recordingSizes(page)).toEqual([44 + 3.75 * 44100 * 4]);
  await page.reload();
  await expect(waveform(page)).toHaveAttribute('aria-valuemax','3.75');
  await expect(waveform(page)).toHaveAttribute('aria-valuenow','0.5');
  await expect(start).toHaveValue('0.500');
  await expect(page.getByRole('spinbutton',{name:'End (s)'})).toHaveValue('3.500');
  await expect(page.getByRole('progressbar')).toHaveAttribute('value','0.8');
  await page.getByText(/^Bar timing/).click();
  await expect(anchor).toHaveValue('1.850');
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  errors.assertClean();
});

test('an outlying passage prevents replacement but permits an independent clip',async ({page}) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page,library);
  await importWav(page);
  const original = page.url();
  await button(page,'Next passage').click();
  await writeNote(page);
  await button(page,'Trim audio').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox')).toHaveValue('copy');
  await expect(dialog.locator('option[value=replace]')).toBeDisabled();
  await dialog.getByRole('textbox').fill('Solo');
  await button(page,'Save clip').click();
  await expect(page.getByRole('heading',{name:'Solo',exact:true})).toBeVisible();
  await expect(waveform(page)).toHaveAttribute('aria-valuemax','6');
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  await expect.poll(() => recordingSizes(page)).toEqual([44 + 6 * 44100 * 4, 44 + 8 * 44100 * 4]);
  await page.goto(original);
  await expect(waveform(page)).toHaveAttribute('aria-valuemax','8');
  await expect(page.getByRole('combobox',{name:'Passage',exact:true}).locator('option')).toHaveCount(2);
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
  await expect(button(page, 'Bar 1 · 4/4')).toBeVisible();
  await expect(button(page, 'Bar 17')).toBeVisible();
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
    await dialog.getByRole('button',{name:'Bar 1, step 9, string e, fret 5',exact:true}).click();
    await page.keyboard.press('9');
    if (action === 'Add suggested notes') {
      await syncProject(page);
      await expect(dialog.getByRole('button',{name:'Bar 1, step 9, string e, fret 9',exact:true})).toBeVisible();
      await expect(button(page,action)).toBeEnabled();
    }
    await button(page, action).click();
    await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
    await expect(page.locator('[data-fret="5"]')).toHaveCount(0);
    await expect(page.locator('[data-fret="9"]')).toHaveCount(action === 'Discard changes' ? 0 : 1);
  }
  await page.reload();
  await expect(page.locator('[data-fret="9"]')).toHaveCount(1);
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
    const loop = page.getByRole('checkbox',{name:'Loop'});
    await wave.press('End');
    await expect(loop).not.toBeChecked();
    const box = (await wave.boundingBox())!;
    await page.mouse.move(box.x + box.width/4, box.y + box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
    await page.mouse.up();
    await expect(loop).toBeChecked();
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

test.describe('Coarse-pointer touch LocationStrip layout (393px)', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('keeps 44px touch targets with zero vertical row overlap at 393px', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await gotoAppRoute(page, library);
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
    await importWav(page);

    const addMarker = async (label: string) => {
      await button(page, 'Add marker').click();
      const field = page.getByRole('dialog').getByRole('textbox');
      await field.fill(label);
      await field.press('Enter');
      await expect(field).toHaveCount(0);
    };
    await addMarker('Intro hit');
    await waveform(page).press('ArrowRight');
    await addMarker('Pickup');
    await waveform(page).press('ArrowRight');
    await addMarker('Verse cue');

    const buttons = page.locator('button[aria-label^="Jump to "]');
    await expect(buttons).toHaveCount(4);
    const rects = await buttons.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { label: el.getAttribute('aria-label'), top: r.top, bottom: r.bottom, height: r.height };
      }),
    );
    for (const rect of rects) {
      expect(rect.height, `${rect.label} should be >= 44px`).toBeGreaterThanOrEqual(43.5);
    }
    const sorted = [...rects].sort((a, b) => a.top - b.top);
    let distinctRows = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const curr = sorted[i]!;
      if (Math.abs(curr.top - prev.top) > 1) {
        distinctRows++;
        expect(curr.top, `${curr.label} must not overlap ${prev.label}`).toBeGreaterThanOrEqual(prev.bottom - 0.5);
      }
    }
    expect(distinctRows).toBeGreaterThanOrEqual(2);
    errors.assertClean();
  });
});

test('TrimAudio guards invalid margins and Review prevents accidental Escape dismissal of edited drafts', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await page.route(MOCK_TRACKS_API_URL + '/transcription/suggest', async (route) => {
    await route.fulfill({
      json: [
        {
          index: 0,
          stepsPerBar: 16,
          columns: [{ stepInBar: 0, notes: [{ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 2 }] }],
        },
        { index: 1, stepsPerBar: 16, columns: [] },
      ],
    });
  });

  await gotoAppRoute(page, library);
  await importWav(page);
  const start = page.getByRole('spinbutton', { name: 'Start (s)' }).first();
  await start.fill('1');
  await start.press('Enter');

  // Verify TrimAudio handles cleared margin without NaN or premature mode flip to copy
  await button(page, 'Trim audio').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox')).toHaveValue('replace');
  await dialog.getByLabel('Pre-roll (s)').fill('');
  await expect(dialog.getByRole('status')).not.toContainText('NaN');
  await expect(dialog.getByRole('combobox')).toHaveValue('replace');
  await expect(button(page, 'Replace recording')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Verify Review is dismissible before generation, but blocks Escape/X dismissal once a draft exists
  await button(page, 'Suggest TAB').click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await button(page, 'Suggest TAB').click();
  await button(page, 'Analyze passage').click();
  await dialog.getByRole('button', { name: 'Bar 1, step 1, string e, fret 5', exact: true }).click();
  await page.keyboard.press('9');
  await expect(dialog.getByRole('button', { name: 'Bar 1, step 1, string e, fret 9', exact: true })).toBeVisible();

  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Bar 1, step 1, string e, fret 9', exact: true })).toBeVisible();

  await button(page, 'Discard changes').click();
  await expect(dialog).toHaveCount(0);
  errors.assertClean();
});

test('bass mode transcription authors 4-string TAB and deep-links cleanly across instrument switches', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises?transcription&instrument=bass');
  await importWav(page);

  const projectUrl = new URL(page.url());
  const projectId = new URLSearchParams(projectUrl.hash.split('?')[1] ?? '').get('transcription');
  expect(projectId).toBeTruthy();

  await button(page, 'Edit tab').click();
  await expect(page.getByRole('button', { name: /^Bar 1, step 1, string e,/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click();
  await page.keyboard.press('5');
  await button(page, 'Done').click();
  await expect(page.locator('[data-fret="5"]')).toHaveCount(1);

  // Switch workspace to Guitar, then deep-link back to the Bass transcription via ?transcription=<id>&instrument=bass
  await gotoAppRoute(page, '#/exercises?instrument=guitar');
  await expect(button(page, 'Transcription')).toBeVisible();
  await gotoAppRoute(page, `#/exercises?transcription=${projectId}&instrument=bass`);
  await expect(waveform(page)).toBeVisible();
  await expect(page.locator('[data-fret="5"]')).toHaveCount(1);
  errors.assertClean();
});

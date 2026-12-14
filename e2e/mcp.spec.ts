import { expect, test, type Page } from '@playwright/test';
import { emitTauriEvent, getTauriInvocations, installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function call(page: Page, tool: string, args: Record<string, unknown> = {}) {
  await expect.poll(async () => (await getTauriInvocations(page))
    .some(({ cmd, args }) => cmd === 'desktop_mcp_set_ready' && args?.ready)).toBe(true);
  const id = crypto.randomUUID();
  await emitTauriEvent(page, 'desktop-mcp-request', { id, tool, arguments: args });
  let result: unknown;
  await expect.poll(async () => {
    const calls = await getTauriInvocations(page);
    result = calls.find((c) => c.cmd === 'desktop_mcp_complete_request' && c.args?.id === id)?.args?.result;
    return result;
  }).toBeDefined();
  return result;
}

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
});

test('MCP opens and reopens the editor over a filtered switcher in a narrow window', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 720, height: 820 });
  await gotoAppRoute(page, '#/workouts');
  const request = {
    requestId: 'thirds', name: 'Practice in thirds',
    blocks: [{ type: 'exercise', exerciseId: 'timer', durationMin: 5 }],
  };
  // Retrying the same request navigates to an unchanged routine ID.
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByRole('button', { name: /Routines/ }).click();
    const switcher = page.getByRole('region', { name: 'Saved Routines' });
    await switcher.getByRole('searchbox').fill('missing');
    await expect(switcher.getByText('No matching routines')).toBeVisible();
    expect(await call(page, 'create_routine', request)).toMatchObject({ ok: true, data: { opened: true } });
    await expect(switcher).toBeHidden();
    const name = page.getByRole('textbox', { name: 'Routine name' });
    await expect(name).toBeVisible();
    await expect(name).toHaveValue(request.name);
  }
  errors.assertClean();
});

test('MCP saves a playable excerpt without interrupting a draft or an active session', async ({ page }) => {
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: /New Tab/i }).first().click();
  const title = page.getByRole('textbox', { name: 'Tab title' });
  await title.fill('Saved solo');
  await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
  await page.keyboard.press('7');
  await page.getByRole('button', { name: /^Save$/i }).click();
  await title.fill('Unfinished edit');
  const search = await call(page, 'search_library', { query: 'Saved solo' });
  expect(search).toMatchObject({ ok: true, data: { matches: [{ tabId: expect.any(String) }] } });
  const { tabId } = (search as { data: { matches: [{ tabId: string }] } }).data.matches[0];
  const request = {
    requestId: 'draft-test', name: 'Solo practice',
    blocks: [
      { type: 'tab', tabId, startBar: 1, endBar: 4, playbackRate: 0.75, durationMin: 15, cues: ['Play evenly.'] },
      { type: 'exercise', exerciseId: 'legato', durationMin: 5, bpm: 85 },
    ],
  };
  const saved = await call(page, 'create_routine', request);
  expect(saved).toMatchObject({
    ok: true, data: { opened: false, status: 'saved, opening deferred', totalDurationMin: 20 },
  });
  await expect(title).toHaveValue('Unfinished edit');
  await page.getByRole('button', { name: 'Open routine' }).click();
  await expect(page.getByText('Unsaved tab changes')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard Changes' }).click();
  const name = page.getByRole('textbox', { name: 'Routine name' });
  await expect(name).toHaveValue('Solo practice');
  await page.getByRole('button', { name: /Run \(20m\)/ }).click();
  await expect(page.getByText('Play evenly.').first()).toBeVisible();
  await expect(page.getByLabel('Playback speed percentage')).toHaveValue('0.75');
  await expect(page.getByText('90 BPM', { exact: true }).first()).toBeVisible();
  await page.locator('[title="Play tab (Space)"]').click();
  await page.locator('[title="Pause playback (Space)"]').click();

  const { routineId, updatedAt } = (saved as { data: { routineId: string; updatedAt: string } }).data;
  const edit = { routineId, expectedUpdatedAt: updatedAt, name: 'Edited solo' };
  expect(await call(page, 'edit_routine', edit)).toMatchObject({ ok: true, data: { opened: false } });
  await expect(page).toHaveURL(/#\/session\//);
  await expect(page.getByText(/Solo practice/).first()).toBeVisible();
  expect(await call(page, 'edit_routine', edit)).toMatchObject({ ok: false });
  await page.getByRole('button', { name: 'Open routine' }).click();
  await expect(name).toHaveValue('Edited solo');
  await page.reload();
  await expect(name).toHaveValue('Edited solo');
  expect(await call(page, 'create_routine', request))
    .toMatchObject({ ok: true, data: { routineId, name: 'Edited solo', opened: true } });
  expect(await call(page, 'get_routines', { query: 'solo' })).toMatchObject({ ok: true, data: { total: 1 } });

  const { data } = await call(page, 'get_routines', { routineId }) as {
    data: { updatedAt: string; blocks: Array<{ blockId: string }> };
  };
  await page.getByRole('button', { name: 'Configure' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const blocks = data.blocks.map(({ blockId }) => ({ blockId, durationMin: 4 }));
  expect(await call(page, 'edit_routine', { routineId, expectedUpdatedAt: data.updatedAt, blocks }))
    .toMatchObject({ ok: false, error: /open in the Builder/ });
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('MCP setup keeps tokens out of commands and metronome updates persist atomically', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  const toggle = page.getByRole('switch', { name: 'Local MCP server' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  const token = page.getByLabel('Connection token', { exact: true });
  await expect(token).toHaveAttribute('type', 'password');
  const original = await token.inputValue();
  expect(original).toBeTruthy();
  await page.getByRole('button', { name: 'Show Connection token' }).click();
  await expect(token).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide Connection token' }).click();
  await expect(token).toHaveAttribute('type', 'password');
  await expect(page.getByText(/^codex mcp add/)).toContainText('GUITARIST_MCP_TOKEN');
  for (const client of ['Claude Code', 'Gemini CLI']) {
    await page.getByText(client, { exact: true }).click();
    await expect(page.getByText(/^(claude|gemini) mcp add/)).toContainText('Bearer ${GUITARIST_MCP_TOKEN}');
  }
  await page.getByRole('button', { name: 'Revoke token' }).click();
  await expect(token).not.toHaveValue(original);
  const settings = { bpm: 113, meter: '7/8', sound: 'cowbell' };
  expect(await call(page, 'set_metronome', settings)).toMatchObject({ ok: true, data: settings });
  expect(await call(page, 'set_metronome', { bpm: 125, pulses: [{ tick: -1, state: 'off' }] }))
    .toMatchObject({ ok: false });
  await page.reload();
  expect(await call(page, 'get_metronome')).toMatchObject({ ok: true, data: settings });
});

test('MCP reports a failed write and allows retry with the same request ID', async ({ page }) => {
  await gotoAppRoute(page, '#/workouts');
  await page.evaluate(() => {
    const bridge = (window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
    }).__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (cmd, args) => {
      if (cmd === 'write_desktop_document' && String(args?.jsonContent).includes('mcp-routine-retry')) {
        bridge.invoke = invoke;
        throw new Error('Disk full');
      }
      return invoke(cmd, args);
    };
  });
  const request = {
    requestId: 'retry', name: 'Retry save', blocks: [{ type: 'exercise', exerciseId: 'timer', durationMin: 5 }],
  };
  expect(await call(page, 'create_routine', request)).toMatchObject({ ok: false, error: /Failed to save/ });
  expect(await call(page, 'get_routines', { query: 'Retry save' })).toMatchObject({ ok: true, data: { total: 0 } });
  expect(await call(page, 'create_routine', request)).toMatchObject({ ok: true, data: { opened: true } });
  await expect(page.getByRole('textbox', { name: 'Routine name' })).toHaveValue('Retry save');
});

test('MCP creates a study from scratch and keeps a running workout on its original revision', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/exercises');
  await expect(page.getByRole('button', { name: 'New exercise', exact: true })).toBeVisible();
  const definition = { title: 'Seven', bpm: 104, meters: [{ beats: 7, unit: 8, groups: [3,2,2] }],
    rhythm: { steps: [{ action: 'play', duration: [1,8] }] } };
  expect(await call(page, 'validate_exercise', { definition })).toMatchObject({ ok: true, data: { valid: true } });
  const created = await call(page, 'create_exercise', { requestId: 'pulse', definition });
  expect(created).toMatchObject({ ok: true, data: definition });
  const { id, revision } = (created as {data: {id: string; revision: string}}).data;
  await expect(page.getByRole('button', { name: 'Seven', exact: true })).toBeVisible();
  const request = {
    requestId: 'study-test', name: 'Odd pulse',
    blocks: [{ type: 'exercise', libraryExerciseId: id, durationMin: 2, bpm: 99 }],
  };
  expect(await call(page, 'create_routine', request)).toMatchObject({ ok: true, data: { opened: false } });
  await page.getByRole('button', { name: 'Open routine' }).click();
  await page.getByRole('button', { name: /^Run / }).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Seven');
  const change = { id, expectedRevision: revision, definition: {
    title: 'Five', bpm: 120, meters: [{ beats: 5, unit: 8, groups: [3,2] }],
  } };
  expect(await call(page, 'edit_exercise', change)).toMatchObject({ ok: true, data: change.definition });
  expect(await call(page, 'edit_exercise', change)).toMatchObject({ ok: false, error: /changed/ });
  await expect(heading).toHaveText('Seven');
  await expect(page.getByText('3+2+2', { exact: true })).toBeVisible();
  await page.reload();
  await expect(heading).toHaveText('Five');
  await expect(page.getByText('3+2', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Tempo (BPM) · 1/4')).toHaveValue('99');
});

test('a playing study keeps its title and modules until playback ends', async ({ page }) => {
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/exercises');
  const created = await call(page, 'create_exercise', {
    requestId: 'pinned', definition: { title: 'Before', metronome: {}, countIn: 0, meters: [{ beats: 5, unit: 8, groups: [3,2] }] },
  }) as { data: { id: string; revision: string } };
  const { id, revision } = created.data;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Before').click();
  await button('Play').click();
  const definition = { title: 'After', meters: [{ beats: 7, unit: 8, groups: [3,2,2] }] };
  expect(await call(page, 'edit_exercise', { id, expectedRevision: revision, definition })).toMatchObject({ ok: true });
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Before');
  await expect(page.getByText('3+2', { exact: true })).toBeVisible();
  await button('Stop').click();
  await expect(heading).toHaveText('After');
  await expect(page.getByText('3+2+2', { exact: true })).toBeVisible();
});

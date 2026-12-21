import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  stubExternalNetwork,
} from './helpers';

test.use({ serviceWorkers: 'block' });

const tuning = {
  stringCount: 6,
  presetId: '6-standard',
  midiNotes: [64, 59, 55, 50, 45, 40],
};

const quickCadence = {
  id: 'quick-cadence',
  name: 'Quick cadence',
  key: { rootPc: 0, mode: 'major' as const },
  tuning,
  chords: [
    {
      id: 'dm7',
      spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' },
      frets: [1, 1, 2, 0, null, null],
      overlay: null,
    },
    {
      id: 'g7',
      spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' },
      frets: [1, 0, 0, 0, 2, 3],
      overlay: null,
    },
  ],
};

function makeSeedStudy(id: string, title: string, extraHarmony?: Record<string, unknown>) {
  const revision = `rev-${id}`;
  const harmony = {
    version: 1,
    id: `mat-harmony-${id}`,
    revision: `rev-mat-${id}`,
    title,
    instrument: 'guitar',
    kind: 'harmony',
    sequence: quickCadence,
    durations: [
      [1, 2],
      [1, 2],
    ],
    source: quickCadence,
    ...extraHarmony,
  };
  return {
    id,
    revision,
    updatedAtIso: '2026-01-01T00:00:00.000Z',
    value: {
      version: 1,
      id,
      revision,
      title,
      instrument: 'guitar',
      kind: 'study',
      category: 'chords',
      template: false,
      cues: '',
      tuning,
      meters: [{ beats: 4, unit: 4, groups: [4] }],
      bpm: 240,
      beat: [1, 4],
      countIn: 0,
      click: false,
      backing: true,
      loop: true,
      echo: false,
      repeats: 1,
      transpose: 0,
      rotation: 0,
      random: false,
      advancePosition: false,
      displacement: 0,
      strings: [1, 2, 3, 4, 5, 6],
      frets: [0, 12],
      tones: [],
      views: ['chart'],
      harmony,
    },
  };
}

const seededStudies = [
  makeSeedStudy('custom-fast-cadence', 'Fast cadence'),
  makeSeedStudy('custom-locked-cadence', 'Locked cadence', {
    voicingOptions: { lockedGrips: ['dm7', 'g7'] },
  }),
];

async function seedStorage(page: Page, extra?: Record<string, unknown>) {
  await stubExternalNetwork(page);
  await page.route(/fonts\.googleapis\.com|fonts\.gstatic\.com/i, (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
  );
  await page.addInitScript(
    ({ seq, studies, extraData }) => {
      const key = 'guitarist_tools_v2_data';
      if (localStorage.getItem(key)) return;
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 2,
          workspaceMode: { instrument: 'guitar', profile: 'advanced' },
          guitarTuning: seq.tuning,
          chordSequences: [seq],
          studies,
          ...extraData,
        }),
      );
    },
    { seq: quickCadence, studies: seededStudies, extraData: extra ?? {} },
  );
}

async function expectAccessible(page: Page, context: string) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))),
  );
  // Exclude the pre-existing ProgressionChart strip whose aria-label order is locked by giant-steps.spec.ts.
  const audit = await new AxeBuilder({ page })
    .exclude('[role="group"][aria-label="Chord chart"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const formatted = audit.violations.map((v) => {
    const sample = v.nodes
      .slice(0, 3)
      .map((n) => n.target.join(' '))
      .join(', ');
    return `[${context}] ${v.impact?.toUpperCase()} ${v.id}: ${v.help} (${sample})`;
  });
  expect(formatted, `WCAG 2.1 AA violations:\n${formatted.join('\n')}`).toEqual([]);
}

test('configures Vary voicings and Cycles per voicing in StudyEditor and persists across reload', async ({
  page,
}) => {
  const errors = attachErrorWatchers(page);
  await seedStorage(page);
  await gotoAppRoute(page, '#/exercises?edit=new');

  await page.getByRole('button', { name: 'Chord progression', exact: true }).click();
  await page.getByLabel('Saved sequences').selectOption(quickCadence.id);

  const varyCheckbox = page.getByRole('checkbox', { name: 'Vary voicings' });
  await varyCheckbox.check();
  const cyclesInput = page.getByLabel('Cycles per voicing');
  await expect(cyclesInput).toHaveValue('2');
  await cyclesInput.fill('3');
  await cyclesInput.blur();

  // Editor preview must not render an empty VariationControls row while stopped.
  const emptyPreviewRows = await page.evaluate(() => {
    const toolbar = document.querySelector('[data-study-toolbar="true"]');
    const card = toolbar?.closest('section');
    if (!card) return -1;
    return Array.from(card.children).filter(
      (child) => child.tagName === 'DIV' && child.childElementCount === 0 && !child.textContent?.trim(),
    ).length;
  });
  expect(emptyPreviewRows).toBe(0);

  await page.getByLabel('Exercise title', { exact: true }).fill('Rotating voicings');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();

  await page.getByRole('button', { name: 'Rotating voicings', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Vary voicings' })).toBeChecked();
  await page.reload({ waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('checkbox', { name: 'Vary voicings' })).toBeChecked();
  await expect(page.getByLabel('Cycles per voicing')).toHaveValue('3');
  await expectAccessible(page, 'Persisted variation study idle');
  errors.assertClean();
});

test('supports run-only override, live Next/Hold/Save variation on cycles=1, and noVariation fallback', async ({
  page,
}) => {
  const errors = attachErrorWatchers(page);
  await seedStorage(page);
  await gotoAppRoute(page, '#/exercises?tab=custom-fast-cadence');

  const varyCheckbox = page.getByRole('checkbox', { name: 'Vary voicings' });
  await expect(varyCheckbox).not.toBeChecked();
  await varyCheckbox.check();

  const cyclesInput = page.getByLabel('Cycles per voicing');
  await cyclesInput.fill('1');
  await cyclesInput.blur();
  await expect(cyclesInput).toHaveValue('1');
  await expectAccessible(page, 'VariationControls idle');

  await page.getByRole('button', { name: 'Play', exact: true }).click();

  const statusReadout = page.locator('strong[role="status"]');
  const holdButton = page.getByRole('button', { name: 'Hold', exact: true });
  const nextButton = page.getByRole('button', {
    name: 'Next · Change at the next progression',
    exact: true,
  });
  const saveButton = page.getByRole('button', { name: 'Save variation', exact: true });

  await expect(statusReadout).toContainText('Original → Variation 1');
  await expect(holdButton).toHaveAttribute('aria-pressed', 'false');
  await expect(saveButton).toBeDisabled();

  // Clicking Next on cycles=1 must visibly advance past the already-scheduled Variation 1 immediately.
  await nextButton.click();
  await expect(statusReadout).toContainText('Original → Variation 2');

  // Pressing Hold at the same boundary preserves Variation 2 and locks it.
  await holdButton.click();
  await expect(holdButton).toHaveAttribute('aria-pressed', 'true');
  await expect(statusReadout).toContainText('Original → Variation 2');
  await expectAccessible(page, 'VariationControls playing');

  // Wait for the next progression cycle to activate Variation 2 (held, no arrow).
  await expect(statusReadout).toHaveText('Variation 2', { timeout: 5000 });
  await expect(saveButton).toBeEnabled();

  await saveButton.click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await expect(page.getByText('Saved “Quick cadence · Variation 2”.')).toBeVisible();

  await page.getByRole('button', { name: 'Stop', exact: true }).click();

  // Verify saved variation created a separate copy without mutating source or study persistence.
  const persisted = await page.evaluate(() => {
    const raw = localStorage.getItem('guitarist_tools_v2_data');
    return raw ? JSON.parse(raw) : null;
  });
  const sequences = persisted?.chordSequences ?? [];
  const original = sequences.find((s: { id: string }) => s.id === 'quick-cadence');
  const savedCopy = sequences.find((s: { name: string }) => s.name === 'Quick cadence · Variation 2');
  expect(original).toBeTruthy();
  expect(original.chords).toEqual(quickCadence.chords);
  expect(savedCopy).toBeTruthy();
  expect(savedCopy.id).not.toBe('quick-cadence');

  const fastStudy = (persisted?.studies ?? []).find(
    (entry: { id: string }) => entry.id === 'custom-fast-cadence',
  )?.value;
  expect(fastStudy?.harmony?.variationCycles).toBeUndefined();

  // Verify noVariation fallback state when every chord grip is locked.
  await gotoAppRoute(page, '#/exercises?tab=custom-locked-cadence');
  await page.getByRole('checkbox', { name: 'Vary voicings' }).check();
  await expect(
    page.getByRole('status').filter({ hasText: 'No matching variations. Using the original.' }),
  ).toBeVisible();
  errors.assertClean();
});

test.describe('phone portrait', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

  test('renders VariationControls with WCAG AA compliance and hit-test clearance above mobile nav', async ({
    page,
  }) => {
    const errors = attachErrorWatchers(page);
    await seedStorage(page, { globalRigEnabled: true });
    await gotoAppRoute(page, '#/exercises?tab=custom-fast-cadence');

    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Vary voicings' }).check();
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    await expectAccessible(page, 'Phone portrait VariationControls idle');
    await assertLayoutAndControlGeometry(page, 'VariationControls phone idle', {
      maxSelectHeightPx: 44,
    });

    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const holdButton = page.getByRole('button', { name: 'Hold', exact: true });
    const nextButton = page.getByRole('button', {
      name: 'Next · Change at the next progression',
      exact: true,
    });
    const saveButton = page.getByRole('button', { name: 'Save variation', exact: true });
    await expect(holdButton).toBeVisible();
    await expect(nextButton).toBeVisible();
    await expect(saveButton).toBeVisible();

    await expectAccessible(page, 'Phone portrait VariationControls playing');

    for (const control of [holdButton, nextButton, saveButton]) {
      await control.scrollIntoViewIfNeeded();
      const hitClear = await control.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const nav = document.querySelector('nav[data-mobile-nav="true"]');
        if (!nav) return false;
        const navTop = nav.getBoundingClientRect().top;
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return rect.bottom < navTop && !!hit && node.contains(hit);
      });
      expect(hitClear).toBe(true);
    }

    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    errors.assertClean();
  });
});

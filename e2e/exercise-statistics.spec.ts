import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const STORAGE_KEY = 'guitarist_tools_v2_data';

function buildSeedActivities(): unknown[] {
  const now = Date.now();
  const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();

  return [
    {
      id: 'seed-gallop-1',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'exercise:gallop-sync:gallop',
      title: 'Gallop 16ths',
      subtitle: 'Gallop & Rhythm Sync',
      exerciseType: 'gallop-sync',
      route: '/exercises?tab=gallop-sync&pattern=gallop',
      startedAtIso: daysAgo(6),
      endedAtIso: daysAgo(6),
      durationSec: 360,
      metrics: {
        bpm: 120,
        peakBpm: 125,
        targetBpm: 165,
        accuracyPct: 88,
        hits: 88,
        misses: 12,
        attempts: 100,
        bestStreak: 22,
        avgTimingOffsetMs: -16,
        timingStdDevMs: 21,
        tightHitPct: 68,
        earlyHitPct: 72,
        missedTargets: { 'Beat 2&': 4, 'Beat 4a': 2 },
        subdivisionStats: {
          '1': { attempts: 36, hits: 35, tightHits: 30, avgOffsetMs: -4 },
          '&': { attempts: 36, hits: 31, tightHits: 22, avgOffsetMs: -14 },
          a: { attempts: 28, hits: 22, tightHits: 16, avgOffsetMs: -20 },
        },
        usedGuitarInput: true,
      },
    },
    {
      id: 'seed-gallop-2',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'exercise:gallop-sync:gallop',
      title: 'Gallop 16ths',
      subtitle: 'Gallop & Rhythm Sync',
      exerciseType: 'gallop-sync',
      route: '/exercises?tab=gallop-sync&pattern=gallop',
      startedAtIso: daysAgo(4),
      endedAtIso: daysAgo(4),
      durationSec: 420,
      metrics: {
        bpm: 140,
        peakBpm: 140,
        targetBpm: 165,
        accuracyPct: 91,
        hits: 91,
        misses: 9,
        attempts: 100,
        bestStreak: 30,
        avgTimingOffsetMs: -12,
        timingStdDevMs: 16,
        tightHitPct: 77,
        earlyHitPct: 64,
        missedTargets: { 'Beat 2&': 3 },
        usedGuitarInput: true,
      },
    },
    {
      id: 'seed-gallop-3',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'exercise:gallop-sync:gallop',
      title: 'Gallop 16ths',
      subtitle: 'Gallop & Rhythm Sync',
      exerciseType: 'gallop-sync',
      route: '/exercises?tab=gallop-sync&pattern=gallop',
      startedAtIso: daysAgo(2),
      endedAtIso: daysAgo(2),
      durationSec: 300,
      metrics: {
        bpm: 162,
        peakBpm: 162,
        targetBpm: 165,
        accuracyPct: 67,
        hits: 67,
        misses: 33,
        attempts: 100,
        bestStreak: 14,
        avgTimingOffsetMs: -9,
        timingStdDevMs: 14,
        tightHitPct: 79,
        earlyHitPct: 60,
        missedTargets: { 'Beat 2&': 5 },
        usedGuitarInput: true,
        usedSpeedRamp: true,
      },
    },
    {
      id: 'seed-gallop-4',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'exercise:gallop-sync:gallop',
      title: 'Gallop 16ths',
      subtitle: 'Gallop & Rhythm Sync',
      exerciseType: 'gallop-sync',
      route: '/exercises?tab=gallop-sync&pattern=gallop',
      startedAtIso: daysAgo(1),
      endedAtIso: daysAgo(1),
      durationSec: 380,
      metrics: {
        bpm: 138,
        peakBpm: 142,
        targetBpm: 165,
        accuracyPct: 94,
        hits: 94,
        misses: 6,
        attempts: 100,
        bestStreak: 38,
        avgTimingOffsetMs: -7,
        timingStdDevMs: 11,
        tightHitPct: 86,
        earlyHitPct: 55,
        subdivisionStats: {
          '1': { attempts: 36, hits: 36, tightHits: 34, avgOffsetMs: -2 },
          '&': { attempts: 36, hits: 34, tightHits: 30, avgOffsetMs: -6 },
          a: { attempts: 28, hits: 24, tightHits: 22, avgOffsetMs: -10 },
        },
        usedGuitarInput: true,
      },
    },
    {
      id: 'seed-chords-1',
      source: 'exercise',
      category: 'chords',
      itemId: 'exercise:open-chords:pop-4',
      title: 'Open Chord Progressions',
      subtitle: 'G – D – Em – C',
      exerciseType: 'open-chords',
      route: '/exercises?tab=open-chords',
      startedAtIso: daysAgo(3),
      endedAtIso: daysAgo(3),
      durationSec: 300,
      metrics: {
        bpm: 86,
        peakBpm: 92,
        accuracyPct: 85,
        hits: 34,
        misses: 6,
        attempts: 40,
        completedCycles: 8,
        missedTargets: { F: 4, Bm: 2 },
        usedGuitarInput: true,
      },
    },
    {
      id: 'seed-bend-1',
      source: 'exercise',
      category: 'lead',
      itemId: 'exercise:bending:regular',
      title: 'Bending Studio',
      subtitle: 'Regular Bend',
      exerciseType: 'bending',
      route: '/exercises?tab=bending',
      startedAtIso: daysAgo(2),
      endedAtIso: daysAgo(2),
      durationSec: 260,
      metrics: {
        accuracyPct: 82,
        hits: 18,
        misses: 4,
        attempts: 22,
        avgPitchErrorCents: 14.5,
        avgSignedPitchErrorCents: -11.5,
        missedTargets: { 'Full (+200¢) (G)': 4 },
        usedGuitarInput: true,
      },
    },
    {
      id: 'seed-legato-1',
      source: 'exercise',
      category: 'lead',
      itemId: 'exercise:legato:hammer-climb',
      title: 'Legato Practice Lab',
      subtitle: '3NPS Hammer-On Climb',
      exerciseType: 'legato',
      route: '/exercises?tab=legato',
      startedAtIso: daysAgo(1),
      endedAtIso: daysAgo(1),
      durationSec: 240,
      metrics: {
        bpm: 120,
        peakBpm: 132,
        accuracyPct: 89,
        legatoPurityPct: 89,
        peakNotesPerSec: 8.8,
        hits: 40,
        misses: 5,
        attempts: 45,
        completedCycles: 6,
        missedTargets: { 'Pull-off B7': 3 },
        usedGuitarInput: true,
      },
    },
  ];
}

async function seedExerciseStatistics(page: Page, activities = buildSeedActivities()): Promise<void> {
  await page.addInitScript(
    ({ key, practiceActivities }: { key: string; practiceActivities: unknown[] }) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          customWorkouts: [],
          practiceActivities,
        }),
      );
    },
    { key: STORAGE_KEY, practiceActivities: activities },
  );
}

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('Exercise Progression Statistics & Pattern Insights', () => {
  test('a dense beat-success chart selects the run under the pointer', async ({ page }) => {
    await stubExternalNetwork(page);
    const now = Date.now();
    const runs = Array.from({ length: 80 }, (_, i) => {
      const endedAtIso = new Date(now - (80 - i) * 3_600_000).toISOString();
      return {
        id: `run-${i}`,
        source: 'exercise',
        category: 'rhythm',
        exerciseType: 'gallop-sync',
        itemId: 'exercise:gallop-sync:gallop',
        title: 'Gallop 16ths',
        startedAtIso: endedAtIso,
        endedAtIso,
        durationSec: 120,
        metrics: { bpm: 100 + i, accuracyPct: 90 },
      };
    });
    await seedExerciseStatistics(page, runs);
    await gotoAppRoute(page, '#/statistics');
    await page.getByRole('tab', { name: /Exercises/i }).click();
    await page.getByRole('button', { name: 'Details' }).first().click();
    const points = page.locator('svg[aria-label="Beat Success & BPM"] circle');
    await expect(points).toHaveCount(runs.length);
    await points.nth(40).click();
    await expect(page.getByText(/90% On-Grid.*140 BPM/)).toBeVisible();
  });
  for (const theme of THEMES) {
    test(`Overview Radar, Exercises Mastery/Frontier/Diagnostics, and Drilldown pass WCAG AA (${theme})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      await seedExerciseStatistics(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/statistics');

      // 1. Overview tab renders Skill Balance Radar (all 4 SVG axis labels unclipped) and single-line chart subtitles
      await expect(page.getByRole('heading', { name: 'Skill Balance Radar' })).toBeVisible();
      const radarClipIssues = await page.evaluate(() => {
        const svg = document.querySelector('svg[aria-label^="Skill Balance Radar"]');
        if (!svg) return ['Missing Skill Balance Radar SVG'];
        const svgRect = svg.getBoundingClientRect();
        const issues: string[] = [];
        for (const textEl of svg.querySelectorAll('text')) {
          const r = textEl.getBoundingClientRect();
          if (
            r.left < svgRect.left - 1 ||
            r.right > svgRect.right + 1 ||
            r.top < svgRect.top - 1 ||
            r.bottom > svgRect.bottom + 1
          ) {
            issues.push(`Axis label "${textEl.textContent}" overflows SkillRadar SVG bounds`);
          }
        }
        return issues;
      });
      expect(radarClipIssues, `SkillRadar SVG label clipping (${theme})`).toEqual([]);
      for (const subtitleText of [
        'Time spent on routines, exercises, tabs and songs.',
        'Select a day to review the last 16 weeks of practice.',
      ]) {
        const lineCount = await page.getByText(subtitleText).evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size;
        });
        expect(lineCount, `Subtitle "${subtitleText}" should stay on one line on desktop`).toBe(1);
      }
      await assertLayoutAndControlGeometry(page, `Statistics Overview (${theme})`);

      // 2. Switch to Exercises tab and verify all analytics visualizations
      await page.getByRole('tab', { name: /Exercises/i }).click();
      await expect(page.getByRole('heading', { name: 'Exercise progress (9)' })).toBeVisible();
      await expect(page.getByText(/^1 run ·/).first()).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Speed vs. accuracy' })).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Timing, Intonation & Legato Diagnostics' }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Common mistakes' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Practice suggestions' })).toBeVisible();

      // Verify clean ceiling & breakdown badges and weak-spot hotspots from seeded data
      await expect(page.getByText('Clean ceiling: 140 BPM').first()).toBeVisible();
      await expect(page.getByText('Breakdown: 162 BPM').first()).toBeVisible();
      await expect(page.getByRole('button', { name: /Beat 2&/i })).toBeVisible();

      await assertLayoutAndControlGeometry(page, `Statistics Exercises (${theme})`);

      const exercisesAxe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const exercisesSevere = exercisesAxe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(exercisesSevere, `WCAG AA issues on Exercises tab (${theme})`).toEqual([]);

      // 3. Drill into Gallop 16ths and check enhanced KPIs, hotspots, trend metrics, and embedded frontier
      const firstDetailsBtn = page.getByRole('button', { name: 'Details' }).first();
      await firstDetailsBtn.click();
      await expect(page.getByRole('heading', { name: 'Gallop 16ths' })).toBeVisible();
      await expect(page.getByText('Tight Hits').first()).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Strumming & Timing Progression' })).toBeVisible();
      await expect(page.getByText('Beat Subdivision Breakdown')).toBeVisible();
      await expect(page.getByText('Focus stroke: a')).toBeVisible();
      const beatSuccessPill = page.getByRole('button', { name: 'Beat Success & BPM' });
      await expect(beatSuccessPill).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('svg[aria-label="Beat Success & BPM"]')).toBeVisible();
      await expect(page.getByText(/94% On-Grid.*138→142 BPM/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Timing Jitter' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Speed vs. accuracy' })).toBeVisible();

      await assertLayoutAndControlGeometry(page, `Statistics Drilldown (${theme})`);

      const drilldownAxe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const drilldownSevere = drilldownAxe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(drilldownSevere, `WCAG AA issues on Drilldown (${theme})`).toEqual([]);

      errors.assertClean();
    });
  }

  test('renamed library trainers keep historical variants, separate copy histories and practice links', async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const now = new Date().toISOString();
    const exerciseLibrary = [
      { id: 'gallop-sync', title: 'Rhythm Trainer' },
      { id: 'custom-verse', title: 'Verse warmup' },
    ].map((identity) => ({
      id: identity.id, updatedAtIso: now,
      definition: { ...identity, trainer: 'gallop-sync', cues: '', settings: { patternId: 'sixteenths' } },
    }));
    const copyRun = {
      id: 'copy-run', source: 'exercise', category: 'rhythm', exerciseType: 'gallop-sync',
      itemId: 'exercise:gallop-sync:custom-verse', title: 'Old verse', subtitle: 'Reverse Gallop',
      route: '/exercises?tab=custom-verse', startedAtIso: now, endedAtIso: now,
      durationSec: 120, metrics: { bpm: 175, accuracyPct: 96 },
    };
    const earlier = new Date(Date.now() - 86_400_000).toISOString();
    const practiceActivities = [
      ...buildSeedActivities(),
      copyRun,
      { ...copyRun, id: 'before-edit', subtitle: 'Gallop 16ths', startedAtIso: earlier, endedAtIso: earlier },
      {
        id: 'heatmap-run', source: 'exercise', category: 'fretboard', exerciseType: 'scale-heatmap',
        itemId: 'exercise:scale-heatmap:0:major', title: 'Scale Heatmap', subtitle: 'C major',
        route: '/exercises?tab=scale-heatmap', startedAtIso: now, endedAtIso: now,
        durationSec: 90, metrics: { attempts: 30, coverageCompleted: 3, coverageTotal: 7 },
      },
    ];
    await page.addInitScript(({ key, seed }) => window.localStorage.setItem(key, JSON.stringify(seed)), {
      key: STORAGE_KEY,
      seed: { version: 2, workspaceMode: { instrument: 'guitar', profile: 'classic' }, exerciseLibrary, practiceActivities },
    });
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/statistics');
    await page.getByRole('tab', { name: /Exercises/i }).click();
    const tile = (name: string) => page.getByRole('article').filter({
      has: page.getByRole('heading', { name, exact: true }),
    });
    const original = tile('Rhythm Trainer');
    const copy = tile('Verse warmup');
    const heatmap = tile('Scale Heatmap');
    await expect(original).toContainText('4 runs');
    await expect(original).toContainText('140 BPM');
    await expect(copy).toContainText('2 runs');
    await expect(copy).toContainText('175 BPM');
    await expect(heatmap).toContainText('Scale degrees: 43%');
    await heatmap.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByText('Scale degrees', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Scale degrees 3/7')).toBeVisible();
    await expect(page.getByText('Neck Coverage')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to Overview' }).click();

    await copy.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByRole('heading', { name: 'Verse warmup' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Run History (2)' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Reverse Gallop' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Gallop 16ths' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to Overview' }).click();

    await original.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByRole('heading', { name: 'Gallop 16ths' })).toBeVisible();
    await expect(page.getByText('Rhythm Trainer', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Run History (4)' })).toBeVisible();
    await page.getByRole('button', { name: 'Practice', exact: true }).click();
    await expect(page).toHaveURL(/exercises\?tab=gallop-sync&pattern=gallop$/);
    await expect(page.getByRole('heading', { name: 'Rhythm Trainer' })).toBeVisible();
    errors.assertClean();
  });

  test('Statistics Exercises analytics stay overflow-free on mobile viewport (390x844)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    await seedExerciseStatistics(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/statistics');
    await assertLayoutAndControlGeometry(page, 'Mobile Statistics Overview');

    await page.getByRole('tab', { name: /Exercises/i }).click();
    await expect(page.getByRole('heading', { name: 'Exercise progress (9)' })).toBeVisible();
    await assertLayoutAndControlGeometry(page, 'Mobile Statistics Exercises');

    await page.getByRole('button', { name: 'Details' }).first().click();
    await expect(page.locator('svg[aria-label="Beat Success & BPM"]')).toBeVisible();
    await assertLayoutAndControlGeometry(page, 'Mobile Statistics Gallop Drilldown');

    errors.assertClean();
  });
});

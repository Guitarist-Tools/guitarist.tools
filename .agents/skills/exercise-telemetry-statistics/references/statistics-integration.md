# Statistics Integration & Visualization Map

## Pure Domain Analytics Layer

- `src/domain/practiceActivity.ts`: `PracticeActivityMetrics`, `sanitizePracticeMetrics`, `computeSampleStdDev`, `buildTopMissedTargets`, `formatSixteenthSlotLabel`, `formatEighthSlotLabel`.
- `src/domain/telemetryAccumulators.ts`: `RhythmTelemetryAccumulator` (bounded rhythm/timing session accumulator).
- `src/domain/exerciseAnalytics.ts`:
  - `resolveExerciseTabId(entry)` — maps `exerciseType` or `itemId` (`exercise:<id>:...`) to canonical `ExerciseTabId`.
  - `buildSpeedAccuracyFrontier(entries)` — computes `points` (recency-weighted), `cleanCeilingBpm` (`>= 85%`), `breakdownBpm` (`< 75%` above clean ceiling), and `breakdownExerciseId`.
  - `buildExerciseMasteryOverview(periodEntries, allEntries)` — builds mastery cards (`0–100`, trend `improving | steady | declining | unexplored`, clean ceiling, signature telemetry) for every entry in `INTERACTIVE_EXERCISES` plus the 4 `SkillPillarScore` axes.
- `src/domain/exerciseDiagnostics.ts`:
  - `buildTimingPitchDiagnostics(entries)` — timing pocket (`early | late | centered`), `avgStdDevMs`, `avgTightHitPct`, early-vs-recent `improvementMs`, bend intonation (`flat | sharp | centered`, `improvementCents`), and legato purity/peak speed.
  - `buildWeakSpotHotspots(entries, limit)` — cross-run ranked aggregation of `missedTargets`.
  - `buildExercisePatternInsights(...)` — synthesizes up to 5 actionable coaching insights (`tempo-breakdown`, `rushing-dragging`, `bend-tendency`, `weak-hotspot`, `momentum-gain`, `plateau-alert`, `unexplored-pillar`) with localized `exerciseId` and direct `actionRoute`.
- `src/domain/statisticsAnalytics.ts`: `PracticeItemSummary` aggregates (`avgTimingStdDevMs`, `avgTightHitPct`, `avgSignedPitchErrorCents`, `avgLegatoPurityPct`, `bestCoveragePct`) and overview `buildPracticeInsights` (including `'pitch-tendency'`).

## Statistics UI Components

- `src/pages/StatisticsPage.tsx`: Orchestrates period/category filtering (scoping `patternInsights` when `categoryFilter !== 'all'`), renders `SkillRadarCard` on `Overview`, `ExerciseAnalyticsTab` on `Exercises`, and enhanced `PracticeItemDrilldown` when an item is selected.
- `src/components/statistics/SkillRadarCard.tsx`: 4-axis interactive SVG radar + pillar progress bars.
- `src/components/statistics/ExerciseMasteryGrid.tsx`: Responsive grid of all interactive exercises with Mastery Score, Trend badge, signature stat line, and Drill-in / Practice actions.
- `src/components/statistics/SpeedAccuracyChart.tsx`: Interactive scatter plot (used both on the `Exercises` tab and embedded inside `PracticeItemDrilldown` when `points.length >= 2`).
- `src/components/statistics/TimingPitchDiagnostics.tsx`: Rhythm Pocket, Bend Intonation, and Legato Purity gauges + clickable Weak-Spot Hotspots + Actionable Pattern Coaching list.
- `src/components/statistics/DrilldownTrendChart.tsx`: Multi-metric SVG trend chart (`accuracy`, `bpm`, `speed`, `timing`, `timingSpread`, `tightHits`, `pitch`, `legatoPurity`, `nps`, `coverage`, `duration`).
- `src/components/statistics/PracticeItemDrilldown.tsx`: Per-item KPI grid, item-level weak-spot chip strip, `DrilldownTrendChart`, embedded `SpeedAccuracyChart`, and sortable run history table.
- `src/components/statistics/statsLabels.ts`: Centralized label builders (`buildExerciseTabLabels`, `buildExerciseCategoryLabels`, `buildExerciseAnalyticsLabelSets`) and localized insight formatters (`formatOverviewInsight`, `formatExercisePatternInsight`).

## i18n & Testing Checklist

1. Every new `stats.*` or `exercises.tab.*` key must be added to all 11 files in `src/i18n/locales/`: `en.ts`, `bg.ts`, `de.ts`, `es.ts`, `fr.ts`, `hi.ts`, `ja.ts`, `ko.ts`, `pt.ts`, `ru.ts`, `zh.ts`.
2. Verify `src/i18n/i18n.test.ts` passes (enforces exact key and `{placeholder}` parity across all 11 locales).
3. Update `src/domain/exerciseAnalytics.test.ts` for domain logic and `e2e/exercise-statistics.spec.ts` for dark/light WCAG 2.1 AA (`axe-core`) and desktop/mobile (`390x844`) layout regression coverage.

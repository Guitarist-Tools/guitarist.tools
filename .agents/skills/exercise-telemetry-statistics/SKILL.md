---
name: exercise-telemetry-statistics
description: Enforces complete, backwards-compatible practice telemetry capture and Statistics dashboard visualization whenever creating a new interactive exercise or modifying an existing exercise in guitarist.tools. Guides metric selection by skill pillar (rhythm, chords, lead, fretboard), safe session-lifecycle tracking via usePracticeActivityTracker and onSessionReset, Mastery/Frontier/Diagnostics/Drilldown integration, 11-locale i18n parity, and WCAG 2.1 AA verification. Use whenever adding a new exercise, editing exercise grading/audio detection/UI logic, changing PracticeActivityMetrics, or updating exercise analytics in Statistics. Don't use for non-exercise features such as tab authoring, song stem extraction, rig builder presets, tuner calibration, or standalone release/CI tasks.
---

# Exercise Telemetry & Statistics Integration (`guitarist.tools`)

Execute this procedure whenever creating a new interactive exercise or modifying an existing exercise's grading, audio detection, controls, or session state so every drill captures optimal progression telemetry and surfaces actionable insights in Statistics.

## Step 1: Select Optimal Telemetry Metrics for the Exercise

1. Read `references/telemetry-matrix.md` to map the exercise's pillar (`rhythm`, `chords`, `lead`, or `fretboard`) to its required `PracticeActivityMetrics` fields, canonical `itemId` / `route` conventions, and `missedTargets` label format.
2. Audit every signal already computed in memory by the drill (hit offsets, jitter/std-dev, tight vs. off hits, speed-ramp peak BPM, chord stalls, bend signed cents, legato clean vs. repicked transitions, out-of-scale or out-of-shape wrong notes, coverage ratios) and verify none of them are silently discarded on UI ring-buffer truncation or cycle resets.
3. Prefer existing fields in `PracticeActivityMetrics` (`src/domain/practiceActivity.ts`) before inventing new ones. If a genuinely new domain metric is required:
   - Keep `PracticeData.version` at `2` (never bump `version`, which wipes existing user data in `normalizePracticeData`).
   - Add the field as optional on `PracticeActivityMetrics` and sanitize/clamp it in `sanitizePracticeMetrics` (`src/domain/practiceActivity.ts`) so `src/domain/backup.ts` and desktop `practice.json` preserve it automatically.
   - Add a JSON backup round-trip assertion in `src/domain/exerciseAnalytics.test.ts`.

## Step 2: Wire Safe Session-Lifecycle Telemetry Capture

1. Connect the exercise to `usePracticeActivityTracker` (`src/hooks/usePracticeActivityTracker.ts`) with `source: 'exercise'`, matching `category`, canonical `exerciseType` matching `ExerciseTabId`, and `route: '/exercises?tab=<exerciseId>'`.
2. Reuse `RhythmTelemetryAccumulator` (`src/domain/telemetryAccumulators.ts`) and slot formatters (`formatSixteenthSlotLabel`, `formatEighthSlotLabel` in `src/domain/practiceActivity.ts`) for rhythm/strumming drills, or build a bounded ref accumulator capped against unbounded memory growth.
3. Enforce all five session-lifecycle invariants:
   - **Flush before reset:** Never wipe telemetry accumulators or session stats synchronously inside click/change handlers that change `sessionKey`. Pass an `onSessionReset` callback to `usePracticeActivityTracker` so resets run *after* `flushCurrent()` persists the outgoing session intact.
   - **Preserve short pauses:** Never reset accumulated telemetry on a short Stop/Start toggle (`< SESSION_GAP_RESET_MS`, 5 minutes). Reset only transient per-beat guards (e.g. `seenFirstBeat`) so resuming continues the same `entryId` cleanly; `onSessionReset` fires automatically when a `>= 5 min` gap starts a new `entryId`.
   - **Complete `sessionKey` boundaries:** Include every control dimension that invalidates in-flight metrics (pattern, progression, difficulty, bar count, mode, key, scale, fret/string) in `sessionKey`. Place any `useEffect` that resets internal trackers (such as `setSteps`) *after* `usePracticeActivityTracker`.
   - **`<StrictMode>` purity:** Never mutate telemetry refs inside React state updater callbacks (`setState((prev) => ...)`). Maintain synchronous dedup refs outside `setState` so double-invoked updaters in dev/test never double-count hits.
   - **Numeric & memory safety:** Guard `Number.isFinite(...)` on all numeric inputs (BPM, offsets, cents, NPS), cap sample arrays (e.g. `<= 600` samples while maintaining running sums/counts for exact full-session averages), and cap `missedTargets` via `buildTopMissedTargets` (top 12 keys, `<= 36` chars).

## Step 3: Integrate with Domain Analytics & Statistics UI

1. Read `references/statistics-integration.md` for the exact checklist of files to update when adding a new exercise or a new metric.
2. For a **new exercise**, register it in:
   - `src/domain/exercisesCatalog.ts` (`ExerciseTabId` & `INTERACTIVE_EXERCISES`)
   - `src/pages/ExercisesPage.tsx` (`EXERCISE_LABEL_KEYS`, `EXERCISE_DESC_KEYS`, and `renderExercisePanel`)
   - `src/components/statistics/statsLabels.ts` (`buildExerciseTabLabels`)
   - Verify it appears automatically in `SkillRadarCard` (4-pillar balance), `ExerciseMasteryGrid` (all exercises mastery), `SpeedAccuracyChart` (if tempo + accuracy graded), `TimingPitchDiagnosticsPanel` (diagnostics, hotspots, and coaching), and `PracticeItemDrilldown`.
3. For a **new metric or visualization**, wire it cleanly across pure domain modules (`src/domain/exerciseAnalytics.ts`, `src/domain/exerciseDiagnostics.ts`, `src/domain/statisticsAnalytics.ts`), `DrilldownTrendChart.tsx`, `PracticeItemDrilldown.tsx`, and `StatisticsPage.tsx` (scoping category-filtered views consistently).
4. Enforce visualization accessibility and theme invariants across **Light & Dark modes**:
   - Interactive `<svg>` charts containing focusable points/controls (`tabIndex={0}`) must declare `role="group"` with `aria-label` (never `role="img"`, which fails WCAG 4.1.2 `nested-interactive`).
   - Provide keyboard focus styling (`focus-visible`) and an `aria-live="polite"` readout for inspected data points.
   - Guard chart axis domains against inversion on low values (e.g. `lo = Math.max(0, rawMin - pad)`, `hi = Math.max(lo + 10, rawMax + pad)`).
   - Render status `<Badge>` chips on `--surface-panel` rather than `--surface-elevated` so light-mode alpha-blended `--status-success-soft` retains `>= 4.5:1` WCAG AA contrast.
   - Use collision-proof React keys and localized `exerciseLabels` for weak-spot hotspots.
5. Add every new UI string to all **11 locale files** (`src/i18n/locales/{en,bg,de,es,fr,hi,ja,ko,pt,ru,zh}.ts`) with identical keys and `{placeholder}` variables.

## Step 4: Validate Coverage, Unit Tests, and E2E Regression Gates

1. Run the deterministic exercise coverage audit script:
   `node .agents/skills/exercise-telemetry-statistics/scripts/audit-exercise-coverage.mjs`
2. Add or extend unit tests in `src/domain/exerciseAnalytics.test.ts` covering any new metric sanitization, accumulator edge cases, mastery scoring, frontier thresholds, diagnostics, or pattern insights.
3. Add or extend Playwright E2E assertions in `e2e/exercise-statistics.spec.ts` verifying dark & light WCAG 2.1 AA (`axe-core`), zero horizontal overflow at desktop (`1280x820`) and mobile (`390x844`), and drill-down rendering.
4. Run full verification:
   - `npm run typecheck && npm run lint && npm test && npm run build`
   - `node .agents/skills/pre-release-regression-audit/scripts/preflight-audit.mjs --skip-rust`
   - `npx playwright test e2e/exercise-statistics.spec.ts`

## Error Handling

- **Coverage script reports missing exercise wiring:** Register the missing `ExerciseTabId` in `src/components/statistics/statsLabels.ts`, `src/pages/ExercisesPage.tsx`, and the exercise component's `usePracticeActivityTracker` call (`exerciseType` + `onSessionReset`), then re-run the script until exit code `0`.
- **Coverage script reports `<svg role="img">` with focusable descendants:** Replace `role="img"` with `role="group"` on interactive SVG charts; keep `role="img"` only on static non-interactive meters/gauges.
- **`src/i18n/i18n.test.ts` fails on locale mismatch:** Sync missing/extra keys or placeholder tokens across all 11 locale files in `src/i18n/locales/`.
- **Playwright `axe-core` reports light-mode contrast failure on badges:** Ensure the parent tile or diagnostic block uses `background: var(--surface-panel)` (not `--surface-elevated`) and valid semantic tokens from `src/styles/tokens/semantic.css`.
- **Bundle budget warning in `preflight-audit.mjs`:** Keep heavy visualization components code-split inside the lazy `StatisticsPage` chunk rather than importing them into `app` entry modules.

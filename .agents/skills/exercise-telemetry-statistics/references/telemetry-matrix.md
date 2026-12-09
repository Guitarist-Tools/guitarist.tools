# Exercise Telemetry Matrix & Schema Rules

## Canonical Identifiers & Routing

Every interactive exercise recorded via `usePracticeActivityTracker` (`src/hooks/usePracticeActivityTracker.ts`) must provide:

- `source: 'exercise'`
- `category`: one of `'rhythm' | 'chords' | 'lead' | 'fretboard'` matching `INTERACTIVE_EXERCISES` in `src/domain/exercisesCatalog.ts`
- `exerciseType`: canonical `ExerciseTabId` (e.g. `'gallop-sync'`, `'call-response'`, `'open-chords'`, `'barre-chords'`, `'strumming'`, `'bending'`, `'legato'`, `'caged-shapes'`, `'scale-heatmap'`)
- `itemId`: `exercise:<exerciseType>:<variantId>` (stable grouping key for `PracticeItemDrilldown`)
- `sessionKey`: includes every user setting that changes the grading context (variant, mode, bar count, fret/string, workout ID)
- `route`: `/exercises?tab=<exerciseType>` (plus optional query params such as `&pattern=...`)

## Optimal Metrics by Skill Pillar

| Pillar | Exercises | Primary Metrics | Diagnostic Metrics | `missedTargets` Format |
| :--- | :--- | :--- | :--- | :--- |
| `rhythm` | `gallop-sync`, `call-response` | `bpm`, `peakBpm`, `targetBpm`, `accuracyPct`, `hits`, `misses`, `attempts`, `bestStreak`, `completedCycles` | `avgTimingOffsetMs`, `timingStdDevMs`, `tightHitPct`, `earlyHitPct`, `usedSpeedRamp` | `Beat 1`, `Beat 2&`, `Beat 4a` via `formatSixteenthSlotLabel` |
| `chords` | `open-chords`, `barre-chords` | `bpm`, `peakBpm`, `accuracyPct`, `hits`, `misses`, `attempts`, `bestStreak`, `completedCycles` | `usedSpeedRamp`, `usedGuitarInput` | Chord ID (`F`, `Bm`, `B7`, `C`) |
| `chords` | `strumming` | `bpm`, `peakBpm`, `accuracyPct`, `hits`, `misses`, `attempts`, `completedCycles` | `avgTimingOffsetMs`, `timingStdDevMs`, `tightHitPct`, `earlyHitPct`, `usedSpeedRamp` | `Strum 2&`, `Rest 3` via `formatEighthSlotLabel` |
| `lead` | `bending` | `accuracyPct`, `hits`, `misses`, `attempts`, `bestStreak` | `avgPitchErrorCents`, `avgSignedPitchErrorCents` | `<Interval> (<String>)` e.g. `Full (+200¢) (G)` |
| `lead` | `legato` | `bpm`, `peakBpm` (`Math.round(peakNotesPerSec * 15)`), `peakNotesPerSec`, `legatoPurityPct`, `accuracyPct`, `hits`, `misses`, `attempts`, `completedCycles` | `usedGuitarInput` | `<Articulation> <String><Fret>` e.g. `Pull-off B7` |
| `fretboard` | `caged-shapes`, `scale-heatmap` | `bpm`, `peakBpm`, `accuracyPct`, `hits`, `misses`, `attempts`, `coverageCompleted`, `coverageTotal` | `usedGuitarInput` | `<Shape> Shape` (shapes) or `<Note> (<Interval>)` (outside-scale hits) |

## `PracticeActivityMetrics` Backwards-Compatibility Rules

1. Never change `PracticeData.version` (`2` in `src/state/storage.ts`).
2. Every metric in `PracticeActivityMetrics` (`src/domain/practiceActivity.ts`) must be optional and sanitized in `sanitizePracticeMetrics` with finite bounds (`cleanFinite`).
3. `missedTargets` is sanitized by `sanitizeMissedTargets` (positive integers `1..10000`, labels trimmed to `<= 36` chars, sorted descending and capped at top 12 entries). Build it from accumulators with `buildTopMissedTargets(map)`.
4. `computeSampleStdDev` (`src/domain/practiceActivity.ts`) computes population standard deviation for `>= 2` finite samples and returns `undefined` otherwise.
5. `RhythmTelemetryAccumulator` (`src/domain/telemetryAccumulators.ts`) caps retained offset samples at `600` (`MAX_OFFSET_SAMPLES`) for bounded memory while keeping exact full-session `offsetSum`, `offsetCount`, and `earlyCount`.

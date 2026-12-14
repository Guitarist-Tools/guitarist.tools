import type { ExerciseCategoryId, ExerciseTabId } from '../../domain/exercisesCatalog';
import type { ExerciseMasteryCard, SpeedAccuracyFrontier } from '../../domain/exerciseAnalytics';
import type {
  ExercisePatternInsight,
  TimingPitchDiagnostics,
  WeakSpotHotspot,
} from '../../domain/exerciseDiagnostics';
import type { PracticeCategoryKey } from '../../domain/practiceActivity';
import type { PracticeItemSummary } from '../../domain/statisticsAnalytics';
import { Button, Card } from '../ui/Primitives';
import { ExerciseMasteryGrid, type ExerciseMasteryLabels } from './ExerciseMasteryGrid';
import { SpeedAccuracyChart, type SpeedAccuracyLabels } from './SpeedAccuracyChart';
import { SortableStatsTable, type SortableColumn } from './SortableStatsTable';
import {
  TimingPitchDiagnosticsPanel,
  type DiagnosticsPanelLabels,
} from './TimingPitchDiagnostics';
import pageStyles from '../../pages/StatisticsPage.module.css';

interface ExerciseAnalyticsTabProps {
  readonly exercises: readonly ExerciseMasteryCard[];
  readonly frontier: SpeedAccuracyFrontier;
  readonly diagnostics: TimingPitchDiagnostics;
  readonly hotspots: readonly WeakSpotHotspot[];
  readonly patternInsights: readonly ExercisePatternInsight[];
  readonly exerciseItems: readonly PracticeItemSummary[];
  readonly exerciseColumns: readonly SortableColumn<PracticeItemSummary>[];
  readonly categoryFilter: PracticeCategoryKey | 'all';
  readonly categoryLabels: Record<PracticeCategoryKey, string>;
  readonly locale: string;
  readonly tableHeading: string;
  readonly tableSubtitle: string;
  readonly emptyTableLabel: string;
  readonly masteryLabels: ExerciseMasteryLabels;
  readonly speedAccuracyLabels: SpeedAccuracyLabels;
  readonly diagnosticsLabels: DiagnosticsPanelLabels;
  readonly renderPatternInsight: (insight: ExercisePatternInsight) => string;
  readonly onClearCategoryFilter: () => void;
  readonly onInspectItem: (itemId: string) => void;
  readonly onNavigateRoute: (route: string) => void;
}

const EXERCISE_CATEGORY_SET: ReadonlySet<string> = new Set<ExerciseCategoryId>([
  'rhythm',
  'chords',
  'lead',
  'fretboard',
]);

export function ExerciseAnalyticsTab({
  exercises,
  frontier,
  diagnostics,
  hotspots,
  patternInsights,
  exerciseItems,
  exerciseColumns,
  categoryFilter,
  categoryLabels,
  locale,
  tableHeading,
  tableSubtitle,
  emptyTableLabel,
  masteryLabels,
  speedAccuracyLabels,
  diagnosticsLabels,
  renderPatternInsight,
  onClearCategoryFilter,
  onInspectItem,
  onNavigateRoute,
}: ExerciseAnalyticsTabProps) {
  const effectiveCategory: ExerciseCategoryId | 'all' = EXERCISE_CATEGORY_SET.has(categoryFilter)
    ? (categoryFilter as ExerciseCategoryId)
    : 'all';

  return (
    <div role="tabpanel" aria-labelledby="stats-tab-exercises" tabIndex={-1} className={pageStyles.tabStack}>
      <ExerciseMasteryGrid
        exercises={exercises}
        categoryFilter={effectiveCategory}
        labels={masteryLabels}
        onClearCategoryFilter={onClearCategoryFilter}
        onInspectItem={onInspectItem}
        onStartExercise={onNavigateRoute}
      />

      <SpeedAccuracyChart
        frontier={frontier}
        locale={locale}
        labels={speedAccuracyLabels}
        onSelectItem={onInspectItem}
      />

      <TimingPitchDiagnosticsPanel
        diagnostics={diagnostics}
        hotspots={hotspots}
        insights={patternInsights}
        labels={diagnosticsLabels}
        renderPatternInsight={renderPatternInsight}
        onNavigateRoute={onNavigateRoute}
      />

      <Card className={pageStyles.section}>
        <div className={pageStyles.filterToolbar}>
          <div>
            <h2 className={pageStyles.sectionTitle}>
              {tableHeading} ({exerciseItems.length})
            </h2>
            <p className={pageStyles.sectionSub}>{tableSubtitle}</p>
          </div>
          {categoryFilter !== 'all' && (
            <Button
              variant="secondary"
              size="sm"
              icon="close"
              onClick={onClearCategoryFilter}
            >
              {categoryLabels[categoryFilter]}
            </Button>
          )}
        </div>

        {exerciseItems.length === 0 ? (
          <p className={pageStyles.sectionSub}>{emptyTableLabel}</p>
        ) : (
          <SortableStatsTable
            caption={tableHeading}
            rows={exerciseItems}
            getRowKey={(r) => r.itemId}
            columns={exerciseColumns}
            defaultSortId="last"
            defaultSortDir="descending"
            locale={locale}
            onRowClick={(r) => onInspectItem(r.itemId)}
          />
        )}
      </Card>
    </div>
  );
}

export type { ExerciseTabId };

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import {
  buildExerciseMasteryOverview,
  buildSpeedAccuracyFrontier,
  resolveExerciseHistory,
  resolveExerciseTabId,
} from '../domain/exerciseAnalytics';
import {
  INTERACTIVE_EXERCISES,
  type ExerciseTabId,
} from '../domain/exercisesCatalog';
import {
  buildExercisePatternInsights,
  buildTimingPitchDiagnostics,
  buildWeakSpotHotspots,
  type ExercisePatternInsight,
} from '../domain/exerciseDiagnostics';
import type { PracticeCategoryKey, PracticeSourceKind } from '../domain/practiceActivity';
import { buildAllRoutineStats, formatLoggedDuration } from '../domain/routineStats';
import {
  buildCategoryBreakdown,
  buildPracticeHeatmap,
  buildPracticeInsights,
  buildPracticeItemSummaries,
  buildPracticeVolumeSeries,
  buildUnifiedActivityFeed,
  buildUnifiedBpmRecords,
  computeOverviewKpis,
  filterActivitiesByInstrument,
  filterActivitiesByPeriod,
  filterBpmLogsByInstrument,
  getUnifiedWeeklyMinutes,
  type HeatmapDayCell,
  type PracticeInsight,
  type StatsInstrumentFilter,
  type StatsTimeRange,
} from '../domain/statisticsAnalytics';
import { exerciseTab, type Trainer } from '../domain/exerciseLibrary';
import { filterWorkoutsByInstrument } from '../domain/todayWorkout';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { showAppToast } from '../components/ui/AppToast';
import { MobileDisclosure } from '../components/ui/MobileDisclosure';
import { useIsPhone } from '../hooks/useIsPhone';
import AdvancedStatistics from '../components/statistics/AdvancedStatistics';
import { CategoryBreakdownCard } from '../components/statistics/CategoryBreakdownCard';
import { ExerciseAnalyticsTab } from '../components/statistics/ExerciseAnalyticsTab';
import { PracticeHeatmap } from '../components/statistics/PracticeHeatmap';
import { PracticeItemDrilldown } from '../components/statistics/PracticeItemDrilldown';
import { PracticeLogTab } from '../components/statistics/PracticeLogTab';
import { PracticeVolumeChart } from '../components/statistics/PracticeVolumeChart';
import { SkillRadarCard } from '../components/statistics/SkillRadarCard';
import { SortableStatsTable } from '../components/statistics/SortableStatsTable';
import {
  buildExerciseAnalyticsLabelSets,
  buildExerciseCategoryLabels,
  buildExerciseTabLabels,
  formatExercisePatternInsight,
  formatOverviewInsight,
} from '../components/statistics/statsLabels';
import {
  buildExerciseColumns,
  buildRepertoireColumns,
} from '../components/statistics/statsTableColumns';
import { WorkoutsStatsTab } from '../components/statistics/WorkoutsStatsTab';
import { DeviceSyncTrigger } from '../components/settings/DeviceSyncTrigger';
import { Button, Card, SegmentedControl } from '../components/ui/Primitives';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './StatisticsPage.module.css';

const RoadmapTab = lazyWithRetry(
  () => import('../components/statistics/RoadmapTab').then((mod) => ({ default: mod.RoadmapTab })),
  'stats-roadmap',
);

type DashboardTabId = 'overview' | 'roadmap' | 'exercises' | 'repertoire' | 'workouts' | 'log';

const DASHBOARD_TABS: readonly DashboardTabId[] = [
  'overview',
  'roadmap',
  'exercises',
  'repertoire',
  'workouts',
  'log',
];

function parseStatsTab(raw: string | null): DashboardTabId {
  return DASHBOARD_TABS.find((tab) => tab === raw) ?? 'overview';
}

export default function StatisticsPage() {
  const { profile, instrument } = useWorkspaceMode();
  return profile.id === 'advanced'
    ? <AdvancedStatistics key={instrument.id} instrument={instrument.id} />
    : <ClassicStatisticsPage />;
}

function ClassicStatisticsPage() {
  const { locale, t } = useI18n();
  const { data, setActiveTodayWorkout, upsertPracticeActivity, deletePracticeActivity } = usePractice();
  const mode = useWorkspaceMode();
  const isPhone = useIsPhone();
  const { isTrackExtractionAvailable, isMobileNativeApp } = getRuntimeCapabilities();
  const showSongsStudioCta = isTrackExtractionAvailable || isMobileNativeApp;
  const navigate = useNavigate();
  const pageRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<DashboardTabId, HTMLButtonElement | null>>>({});
  const pendingTabFocusRef = useRef<DashboardTabId | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const [timeRange, setTimeRange] = useState<StatsTimeRange>('30d');
  const urlTabParam = searchParams.get('tab');
  const [activeTab, setActiveTabState] = useState<DashboardTabId>(() =>
    parseStatsTab(urlTabParam),
  );
  const [prevUrlTabParam, setPrevUrlTabParam] = useState(urlTabParam);
  if (urlTabParam !== prevUrlTabParam) {
    setPrevUrlTabParam(urlTabParam);
    if (urlTabParam) {
      setActiveTabState(parseStatsTab(urlTabParam));
    }
  }
  const setActiveTab = useCallback(
    (next: DashboardTabId) => {
      setActiveTabState(next);
      setSearchParams(
        (prev) => {
          const copy = new URLSearchParams(prev);
          if (next === 'overview') copy.delete('tab');
          else copy.set('tab', next);
          return copy;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const [drilldownState, setDrilldownState] = useState<{
    readonly itemId: string;
    readonly opener: HTMLElement | null;
  } | null>(null);
  const selectedItemId = drilldownState?.itemId ?? null;
  const prevDrilldownRef = useRef(drilldownState);
  const [categoryFilter, setCategoryFilter] = useState<PracticeCategoryKey | 'all'>('all');
  const [dayFilterKey, setDayFilterKey] = useState<string | null>(null);

  const workspaceInstrument = mode.instrument.id;
  const [prevWorkspaceInstrument, setPrevWorkspaceInstrument] = useState(workspaceInstrument);
  const [instrumentFilter, setInstrumentFilter] =
    useState<StatsInstrumentFilter>(workspaceInstrument);
  if (workspaceInstrument !== prevWorkspaceInstrument) {
    setPrevWorkspaceInstrument(workspaceInstrument);
    setInstrumentFilter(workspaceInstrument);
    setCategoryFilter('all');
    setDrilldownState(null);
  }

  const hasBassData = useMemo(
    () =>
      data.practiceActivities.some((e) => e.instrument === 'bass') ||
      data.sessions.some((s) => s.instrument === 'bass') ||
      data.bpmLogs.some((b) => b.instrument === 'bass') ||
      data.customWorkouts.some((w) => w.instrument === 'bass'),
    [data.bpmLogs, data.customWorkouts, data.practiceActivities, data.sessions],
  );
  const showInstrumentFilter = workspaceInstrument === 'bass' || hasBassData;
  const effectiveInstrumentFilter: StatsInstrumentFilter = showInstrumentFilter
    ? instrumentFilter
    : workspaceInstrument;

  const feedSource = useMemo(
    () => ({ practiceActivities: data.practiceActivities, sessions: data.sessions }),
    [data.practiceActivities, data.sessions],
  );
  const defaultExerciseLabels = useMemo(() => buildExerciseTabLabels(t), [t]);
  const rawFeed = useMemo(
    () => resolveExerciseHistory(buildUnifiedActivityFeed(feedSource), data.exerciseLibrary, defaultExerciseLabels),
    [feedSource, data.exerciseLibrary, defaultExerciseLabels],
  );
  const allFeed = useMemo(
    () => filterActivitiesByInstrument(rawFeed, effectiveInstrumentFilter),
    [rawFeed, effectiveInstrumentFilter],
  );
  const { current: periodEntries, previous: prevEntries } = useMemo(
    () => filterActivitiesByPeriod(allFeed, timeRange, 'all'),
    [allFeed, timeRange],
  );

  const kpis = useMemo(
    () => computeOverviewKpis(allFeed, periodEntries, prevEntries),
    [allFeed, periodEntries, prevEntries],
  );
  const weeklyMin = useMemo(
    () => getUnifiedWeeklyMinutes(feedSource, undefined, effectiveInstrumentFilter),
    [feedSource, effectiveInstrumentFilter],
  );
  const heatmapCells = useMemo(() => buildPracticeHeatmap(allFeed, 16), [allFeed]);
  const volumeBuckets = useMemo(
    () => buildPracticeVolumeSeries(periodEntries, timeRange, locale),
    [periodEntries, timeRange, locale],
  );
  const categories = useMemo(() => buildCategoryBreakdown(periodEntries), [periodEntries]);
  const allItems = useMemo(() => buildPracticeItemSummaries(periodEntries), [periodEntries]);
  const allTimeItems = useMemo(() => buildPracticeItemSummaries(allFeed), [allFeed]);
  const exerciseItems = useMemo(
    () =>
      allItems.filter(
        (it) =>
          it.source === 'exercise' &&
          (categoryFilter === 'all' || it.category === categoryFilter),
      ),
    [allItems, categoryFilter],
  );
  const repertoireItems = useMemo(
    () => allItems.filter((it) => it.source === 'tab' || it.source === 'song'),
    [allItems],
  );
  const insights = useMemo(
    () => buildPracticeInsights(kpis, categories, allItems),
    [kpis, categories, allItems],
  );
  const periodExerciseEntries = useMemo(
    () =>
      periodEntries.filter(
        (e) =>
          e.source === 'exercise' &&
          (categoryFilter === 'all' || e.category === categoryFilter),
      ),
    [periodEntries, categoryFilter],
  );
  const allowedExerciseIds = useMemo<ReadonlySet<ExerciseTabId> | undefined>(() => {
    return new Set(
      INTERACTIVE_EXERCISES.filter((ex) => {
        const requirement = ex.requirement;
        if (requirement?.profile && requirement.profile !== mode.profile.id) return false;
        if (requirement?.pedagogyTag && mode.profile.hiddenPedagogyTags.includes(requirement.pedagogyTag)) return false;
        return effectiveInstrumentFilter === 'all' || !requirement || requirement.instruments.includes(effectiveInstrumentFilter);
      }).map((ex) => ex.id),
    );
  }, [effectiveInstrumentFilter, mode.profile]);
  // The public Heatmap route serves three independent library definitions.
  const heatmapTrainer: Trainer | undefined = effectiveInstrumentFilter === 'all' ? undefined
    : effectiveInstrumentFilter === 'bass' ? 'heatmap-bass'
      : mode.profile.id === 'advanced' ? 'scale-heatmap' : 'classic-heatmap';
  const { exercises: masteryExercises, pillars: skillPillars } = useMemo(
    () => buildExerciseMasteryOverview(periodEntries, allFeed, undefined, allowedExerciseIds, {
      library: data.exerciseLibrary, heatmapTrainer,
    }),
    [periodEntries, allFeed, allowedExerciseIds, data.exerciseLibrary, heatmapTrainer],
  );
  const needsExercisesAnalytics = activeTab === 'exercises';
  const speedFrontier = useMemo(
    () => buildSpeedAccuracyFrontier(needsExercisesAnalytics ? periodExerciseEntries : []),
    [needsExercisesAnalytics, periodExerciseEntries],
  );
  const exerciseDiagnostics = useMemo(
    () => buildTimingPitchDiagnostics(needsExercisesAnalytics ? periodExerciseEntries : []),
    [needsExercisesAnalytics, periodExerciseEntries],
  );
  const weakSpotHotspots = useMemo(
    () => (needsExercisesAnalytics ? buildWeakSpotHotspots(periodExerciseEntries, 8) : []),
    [needsExercisesAnalytics, periodExerciseEntries],
  );
  const patternInsights = useMemo(() => {
    if (!needsExercisesAnalytics) return [];
    const scopedExercises =
      categoryFilter === 'all'
        ? masteryExercises
        : masteryExercises.filter((ex) => ex.category === categoryFilter);
    const scopedPillars =
      categoryFilter === 'all'
        ? skillPillars
        : skillPillars.filter((p) => p.category === categoryFilter);
    return buildExercisePatternInsights(
      scopedExercises,
      scopedPillars,
      speedFrontier,
      exerciseDiagnostics,
      weakSpotHotspots,
    );
  }, [
    needsExercisesAnalytics,
    categoryFilter,
    masteryExercises,
    skillPillars,
    speedFrontier,
    exerciseDiagnostics,
    weakSpotHotspots,
  ]);
  const scopedWorkouts = useMemo(
    () =>
      effectiveInstrumentFilter === 'all'
        ? data.customWorkouts
        : filterWorkoutsByInstrument(data.customWorkouts, effectiveInstrumentFilter),
    [data.customWorkouts, effectiveInstrumentFilter],
  );
  const scopedSessions = useMemo(
    () =>
      effectiveInstrumentFilter === 'all'
        ? data.sessions
        : data.sessions.filter((s) => (s.instrument ?? 'guitar') === effectiveInstrumentFilter),
    [data.sessions, effectiveInstrumentFilter],
  );
  const scopedActivities = useMemo(
    () => filterActivitiesByInstrument(data.practiceActivities, effectiveInstrumentFilter),
    [data.practiceActivities, effectiveInstrumentFilter],
  );
  const needsWorkoutsAnalytics = activeTab === 'workouts';
  const routineStats = useMemo(
    () => buildAllRoutineStats(scopedWorkouts, scopedSessions, scopedActivities),
    [scopedWorkouts, scopedSessions, scopedActivities],
  );
  const scopedBpmLogs = useMemo(
    () => (needsWorkoutsAnalytics ? filterBpmLogsByInstrument(data.bpmLogs, effectiveInstrumentFilter) : []),
    [needsWorkoutsAnalytics, data.bpmLogs, effectiveInstrumentFilter],
  );
  const bpmRecords = useMemo(
    () => (needsWorkoutsAnalytics ? buildUnifiedBpmRecords(scopedBpmLogs, allFeed, data.exerciseLibrary, t('exercises.tab.gallopSync'), data.studies) : []),
    [needsWorkoutsAnalytics, scopedBpmLogs, allFeed, data.exerciseLibrary, data.studies, t],
  );
  const customIds = useMemo(
    () => new Set(data.customWorkouts.map((w) => w.id)),
    [data.customWorkouts],
  );

  const selectedSummary = useMemo(
    () =>
      selectedItemId
        ? allTimeItems.find((it) => it.itemId === selectedItemId) ?? null
        : null,
    [allTimeItems, selectedItemId],
  );

  const sourceLabels = useMemo<Record<PracticeSourceKind, string>>(
    () => ({
      workout: t('stats.source.workout'),
      exercise: t('stats.source.exercise'),
      tab: t('stats.source.tab'),
      song: t('stats.source.song'),
    }),
    [t],
  );

  const categoryLabels = useMemo<Record<PracticeCategoryKey, string>>(
    () => ({
      rhythm: t('stats.cat.rhythm'),
      chords: t('stats.cat.chords'),
      lead: t('stats.cat.lead'),
      fretboard: t('stats.cat.fretboard'),
      tabs: t('stats.cat.tabs'),
      songs: t('stats.cat.songs'),
      workout: t('stats.cat.workout'),
    }),
    [t],
  );

  const coverageLabel = selectedSummary && resolveExerciseTabId(selectedSummary) === 'scale-heatmap'
    ? t('heatmap.degrees')
    : t('stats.metric.coverage');
  const exerciseTabLabels = useMemo(() => {
    const labels = { ...defaultExerciseLabels };
    for (const { id, definition } of data.exerciseLibrary) {
      if (!definition || id !== definition.trainer) continue;
      const tab = exerciseTab(definition.trainer);
      if (tab !== 'scale-heatmap' || heatmapTrainer === definition.trainer) labels[tab] = definition.title;
    }
    return labels;
  }, [data.exerciseLibrary, defaultExerciseLabels, heatmapTrainer]);
  const pillarLabels = useMemo(() => buildExerciseCategoryLabels(t), [t]);
  const visibleMasteryCount = useMemo(() => {
    if (
      categoryFilter === 'rhythm' ||
      categoryFilter === 'chords' ||
      categoryFilter === 'lead' ||
      categoryFilter === 'fretboard'
    ) {
      return masteryExercises.filter((ex) => ex.category === categoryFilter).length;
    }
    return masteryExercises.length;
  }, [categoryFilter, masteryExercises]);
  const analyticsLabels = useMemo(
    () =>
      buildExerciseAnalyticsLabelSets(t, exerciseTabLabels, pillarLabels, visibleMasteryCount),
    [t, exerciseTabLabels, pillarLabels, visibleMasteryCount],
  );

  const renderInsightText = useCallback(
    (insight: PracticeInsight): string => formatOverviewInsight(insight, categoryLabels, t),
    [categoryLabels, t],
  );

  const renderPatternInsight = useCallback(
    (insight: ExercisePatternInsight): string =>
      formatExercisePatternInsight(insight, exerciseTabLabels, pillarLabels, t),
    [exerciseTabLabels, pillarLabels, t],
  );

  const openItemDrilldown = useCallback((itemId: string) => {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const opener =
      typeof HTMLElement !== 'undefined' && active instanceof HTMLElement && active !== document.body
        ? active
        : null;
    setDrilldownState({ itemId, opener });
  }, []);

  useEffect(() => {
    const prev = prevDrilldownRef.current;
    prevDrilldownRef.current = drilldownState;
    if (prev !== null && drilldownState === null) {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const focusLost =
        !active ||
        active === document.body ||
        !(active as HTMLElement).isConnected;
      if (!focusLost) return;
      if (prev.opener?.isConnected) {
        prev.opener.focus();
      } else {
        tabButtonRefs.current[activeTab]?.focus();
      }
    }
  }, [activeTab, drilldownState]);

  useEffect(() => {
    const targetTab = pendingTabFocusRef.current;
    if (!targetTab || targetTab !== activeTab || selectedItemId !== null) return;
    pendingTabFocusRef.current = null;
    const panel = pageRef.current?.querySelector<HTMLElement>(
      `[role="tabpanel"][aria-labelledby="stats-tab-${activeTab}"]`,
    );
    if (!panel) {
      tabButtonRefs.current[activeTab]?.focus();
      return;
    }
    const focusTarget = panel.querySelector<HTMLElement>('h2, h3') ?? panel;
    if (!focusTarget.hasAttribute('tabindex')) {
      focusTarget.tabIndex = -1;
    }
    focusTarget.focus();
  }, [activeTab, selectedItemId, categoryFilter, dayFilterKey]);

  const handleSelectCategory = (cat: PracticeCategoryKey) => {
    setDrilldownState(null);
    if (cat === 'tabs' || cat === 'songs') {
      pendingTabFocusRef.current = 'repertoire';
      setActiveTab('repertoire');
      return;
    }
    if (cat === 'workout') {
      pendingTabFocusRef.current = 'workouts';
      setActiveTab('workouts');
      return;
    }
    setCategoryFilter(cat);
    pendingTabFocusRef.current = 'exercises';
    setActiveTab('exercises');
  };

  const handleInspectDay = (cell: HeatmapDayCell) => {
    setDrilldownState(null);
    setDayFilterKey(cell.dateKey);
    pendingTabFocusRef.current = 'log';
    setActiveTab('log');
  };

  const handleInspectWorkout = (workoutId: string) => {
    const match = allTimeItems.find(
      (it) => it.itemId === `workout:${workoutId}` || it.entries.some((e) => e.workoutId === workoutId),
    );
    if (match) openItemDrilldown(match.itemId);
  };

  const handleDeleteEntryWithUndo = useCallback(
    (entryId: string, clearSelectionIfLast?: boolean) => {
      const removed = data.practiceActivities.find((entry) => entry.id === entryId);
      deletePracticeActivity(entryId);
      if (clearSelectionIfLast) setDrilldownState(null);
      if (removed) {
        showAppToast({
          tone: 'info',
          message: t('stats.deletedToast'),
          action: {
            label: t('common.undo'),
            onClick: () => upsertPracticeActivity(removed),
          },
        });
      }
    },
    [data.practiceActivities, deletePracticeActivity, t, upsertPracticeActivity],
  );

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = DASHBOARD_TABS.indexOf(activeTab);
    let nextTab: DashboardTabId | null = null;
    if (e.key === 'ArrowRight') {
      nextTab = DASHBOARD_TABS[(idx + 1) % DASHBOARD_TABS.length]!;
    } else if (e.key === 'ArrowLeft') {
      nextTab = DASHBOARD_TABS[(idx - 1 + DASHBOARD_TABS.length) % DASHBOARD_TABS.length]!;
    } else if (e.key === 'Home') {
      nextTab = DASHBOARD_TABS[0]!;
    } else if (e.key === 'End') {
      nextTab = DASHBOARD_TABS[DASHBOARD_TABS.length - 1]!;
    }
    if (nextTab) {
      e.preventDefault();
      setActiveTab(nextTab);
      tabButtonRefs.current[nextTab]?.focus();
    }
  };

  const tableColumnOpts = useMemo(
    () => ({
      locale,
      categoryLabels,
      sourceLabels,
      labels: {
        colExercise: t('stats.col.exercise'),
        colSongOrTab: t('stats.col.songOrTab'),
        colCategory: t('stats.col.category'),
        colSource: t('stats.col.source'),
        colTotalLogged: t('stats.col.totalLogged'),
        colRuns: t('stats.col.runs'),
        colBestBpm: t('stats.col.bestBpm'),
        colMaxSpeed: t('stats.col.maxSpeed'),
        colAccuracy: t('stats.col.accuracy'),
        colLoopPasses: t('stats.col.loopPasses'),
        colLastPlayed: t('stats.col.lastPlayed'),
        colActions: t('stats.col.actions'),
        drillIn: t('stats.drillIn'),
        practiceNow: t('stats.practiceNow'),
      },
      onDrillIn: openItemDrilldown,
      onNavigate: (route: string) => navigate(route),
    }),
    [categoryLabels, locale, navigate, openItemDrilldown, sourceLabels, t],
  );

  const exerciseColumns = useMemo(() => buildExerciseColumns(tableColumnOpts), [tableColumnOpts]);
  const repertoireColumns = useMemo(() => buildRepertoireColumns(tableColumnOpts), [tableColumnOpts]);

  const tabMeta: ReadonlyArray<{ id: DashboardTabId; label: string; count?: number }> = [
    { id: 'overview', label: t('stats.tab.overview') },
    { id: 'roadmap', label: t('stats.tab.roadmap') },
    { id: 'exercises', label: t('stats.tab.exercises'), count: exerciseItems.length },
    { id: 'repertoire', label: t('stats.tab.tabsSongs'), count: repertoireItems.length },
    { id: 'workouts', label: t('stats.tab.workouts'), count: routineStats.length },
    { id: 'log', label: t('stats.tab.activityLog'), count: periodEntries.length },
  ];

  return (
    <div ref={pageRef} className={styles.page}>
      <PageHeader
        title={t('stats.title')}
        subtitle={t('stats.subtitle')}
        stackActionsOnPhone
        actions={
          <>
            {showInstrumentFilter && (
              <SegmentedControl<StatsInstrumentFilter>
                ariaLabel={t('stats.instrument.label')}
                value={effectiveInstrumentFilter}
                onChange={(next) => {
                  setInstrumentFilter(next);
                  setCategoryFilter('all');
                  setDrilldownState(null);
                }}
                options={[
                  { value: 'guitar', label: t('settings.workspace.guitar') },
                  { value: 'bass', label: t('settings.workspace.bass') },
                  { value: 'all', label: t('stats.instrument.all') },
                ]}
              />
            )}
            <SegmentedControl<StatsTimeRange>
              ariaLabel={t('stats.rangeLabel')}
              value={timeRange}
              onChange={(next) => {
                setTimeRange(next);
                setDayFilterKey(null);
              }}
              options={[
                { value: '7d', label: t('stats.range.7d') },
                { value: '30d', label: t('stats.range.30d') },
                { value: '90d', label: t('stats.range.90d') },
                { value: 'all', label: t('stats.range.all') },
              ]}
            />
            <DeviceSyncTrigger size="md" />
            {!isPhone && (
              <Button variant="secondary" icon="tune" onClick={() => navigate('/workouts')}>
                {t('stats.openBuilder')}
              </Button>
            )}
          </>
        }
      />

      {isPhone ? (
        <>
          <section className={`${styles.statsStrip} ${styles.statsStripPrimary}`} aria-label={t('stats.title')}>
            <div className={styles.statCell}>
              <span className={styles.statLabel}>{t('stats.totalPracticeTime')}</span>
              <div className={styles.statValueRow}>
                <span className={`${styles.statValue} mono-tabular`}>
                  {formatLoggedDuration(kpis.totalDurationSec)}
                </span>
                {kpis.durationDeltaPct !== null && (
                  <span
                    className={`${kpis.durationDeltaPct >= 0 ? styles.deltaPositive : styles.deltaNegative} mono-tabular`}
                  >
                    {kpis.durationDeltaPct >= 0 ? '+' : ''}
                    {kpis.durationDeltaPct}%
                  </span>
                )}
              </div>
              <span className={styles.statHint}>
                {t('stats.activeDaysHint', { days: kpis.activeDaysInPeriod })}
              </span>
            </div>

            <div className={styles.statCell}>
              <span className={styles.statLabel}>{t('today.streak')}</span>
              <span className={`${styles.statValue} mono-tabular`}>
                {kpis.currentStreakDays}{' '}
                {kpis.currentStreakDays === 1 ? t('common.day') : t('common.days')}
              </span>
              <span className={styles.statHint}>
                {t('stats.longestStreakHint', { days: kpis.longestStreakDays })}
              </span>
            </div>
          </section>

          <MobileDisclosure
            label={t('stats.moreMetrics')}
            summaryHint={`${kpis.totalRuns} ${kpis.totalRuns === 1 ? t('stats.runSingular') : t('stats.runPlural')}`}
            icon="insights"
          >
            <section className={`${styles.statsStrip} ${styles.statsStripSecondary}`} aria-label={t('stats.additionalMetrics')}>
              <div className={styles.statCell}>
                <span className={styles.statLabel}>{t('stats.practiceRuns')}</span>
                <span className={`${styles.statValue} mono-tabular`}>{kpis.totalRuns}</span>
                <span className={`${styles.statHint} mono-tabular`}>
                  {kpis.runsBySource.exercise} {t('stats.short.ex')} · {kpis.runsBySource.tab}{' '}
                  {t('stats.short.tab')} · {kpis.runsBySource.song} {t('stats.short.song')} ·{' '}
                  {kpis.runsBySource.workout} {t('stats.short.wk')}
                </span>
              </div>

              <div className={styles.statCell}>
                <span className={styles.statLabel}>{t('stats.avgAccuracy')}</span>
                <span className={`${styles.statValue} mono-tabular`}>
                  {kpis.avgAccuracyPct !== null ? `${Math.round(kpis.avgAccuracyPct)}%` : '—'}
                </span>
                <span className={styles.statHint}>
                  {kpis.gradedRunCount > 0
                    ? t('stats.gradedRunsHint', { count: kpis.gradedRunCount })
                    : t('stats.noGradedHint')}
                </span>
              </div>

              <div className={styles.statCell}>
                <span className={styles.statLabel}>{t('stats.guitarInShare')}</span>
                <span className={`${styles.statValue} mono-tabular`}>
                  {kpis.guitarInRatioPct !== null ? `${kpis.guitarInRatioPct}%` : '—'}
                </span>
                <span className={styles.statHint}>{t('stats.guitarInHint')}</span>
              </div>

              <div className={styles.statCell}>
                <span className={styles.statLabel}>{t('today.last7Days')}</span>
                <span className={`${styles.statValue} mono-tabular`}>
                  {formatLoggedDuration(weeklyMin * 60)}
                </span>
                <span className={styles.statHint}>
                  {kpis.avgSessionSec > 0
                    ? t('stats.avgRunHint', { dur: formatLoggedDuration(kpis.avgSessionSec) })
                    : t('stats.last7Hint')}
                </span>
              </div>
            </section>
          </MobileDisclosure>
        </>
      ) : (
        <section className={styles.statsStrip} aria-label={t('stats.title')}>
          <div className={styles.statCell}>
            <span className={styles.statLabel}>{t('stats.totalPracticeTime')}</span>
            <div className={styles.statValueRow}>
              <span className={`${styles.statValue} mono-tabular`}>
                {formatLoggedDuration(kpis.totalDurationSec)}
              </span>
              {kpis.durationDeltaPct !== null && (
                <span
                  className={`${kpis.durationDeltaPct >= 0 ? styles.deltaPositive : styles.deltaNegative} mono-tabular`}
                >
                  {kpis.durationDeltaPct >= 0 ? '+' : ''}
                  {kpis.durationDeltaPct}%
                </span>
              )}
            </div>
            <span className={styles.statHint}>
              {t('stats.activeDaysHint', { days: kpis.activeDaysInPeriod })}
            </span>
          </div>

          <div className={styles.statCell}>
            <span className={styles.statLabel}>{t('today.streak')}</span>
            <span className={`${styles.statValue} mono-tabular`}>
              {kpis.currentStreakDays}{' '}
              {kpis.currentStreakDays === 1 ? t('common.day') : t('common.days')}
            </span>
            <span className={styles.statHint}>
              {t('stats.longestStreakHint', { days: kpis.longestStreakDays })}
            </span>
          </div>

          <div className={styles.statCell}>
            <span className={styles.statLabel}>{t('stats.practiceRuns')}</span>
            <span className={`${styles.statValue} mono-tabular`}>{kpis.totalRuns}</span>
            <span className={`${styles.statHint} mono-tabular`}>
              {kpis.runsBySource.exercise} {t('stats.short.ex')} · {kpis.runsBySource.tab}{' '}
              {t('stats.short.tab')} · {kpis.runsBySource.song} {t('stats.short.song')} ·{' '}
              {kpis.runsBySource.workout} {t('stats.short.wk')}
            </span>
          </div>

          <div className={styles.statCell}>
            <span className={styles.statLabel}>{t('stats.avgAccuracy')}</span>
            <span className={`${styles.statValue} mono-tabular`}>
              {kpis.avgAccuracyPct !== null ? `${Math.round(kpis.avgAccuracyPct)}%` : '—'}
            </span>
            <span className={styles.statHint}>
              {kpis.gradedRunCount > 0
                ? t('stats.gradedRunsHint', { count: kpis.gradedRunCount })
                : t('stats.noGradedHint')}
            </span>
          </div>

          <div className={styles.statCell}>
            <span className={styles.statLabel}>{t('stats.guitarInShare')}</span>
            <span className={`${styles.statValue} mono-tabular`}>
              {kpis.guitarInRatioPct !== null ? `${kpis.guitarInRatioPct}%` : '—'}
            </span>
            <span className={styles.statHint}>{t('stats.guitarInHint')}</span>
          </div>

          <div className={styles.statCell}>
            <span className={styles.statLabel}>{t('today.last7Days')}</span>
            <span className={`${styles.statValue} mono-tabular`}>
              {formatLoggedDuration(weeklyMin * 60)}
            </span>
            <span className={styles.statHint}>
              {kpis.avgSessionSec > 0
                ? t('stats.avgRunHint', { dur: formatLoggedDuration(kpis.avgSessionSec) })
                : t('stats.last7Hint')}
            </span>
          </div>
        </section>
      )}

      {selectedSummary ? (
        <PracticeItemDrilldown
          summary={selectedSummary}
          locale={locale}
          sourceLabel={sourceLabels[selectedSummary.source]}
          categoryLabel={categoryLabels[selectedSummary.category]}
          labels={{
            back: t('stats.backToDashboard'),
            practiceNow: t('stats.practiceNow'),
            totalTime: t('stats.totalPracticeTime'),
            runs: t('stats.col.runs'),
            bestBpm: t('stats.col.bestBpm'),
            maxSpeed: t('stats.col.maxSpeed'),
            avgAccuracy: t('stats.avgAccuracy'),
            bestStreak: t('stats.bestStreak'),
            avgTiming: t('stats.avgTiming'),
            timingSpread: t('stats.metric.timingSpread'),
            tightHits: t('stats.metric.tightHits'),
            avgPitch: t('stats.avgPitch'),
            legatoPurity: t('stats.metric.legatoPurity'),
            bestCoverage: coverageLabel,
            peakNps: t('stats.peakNps'),
            hotspotsTitle: t('stats.hotspots.title'),
            missesUnit: t('stats.hotspots.misses'),
            trendTitle: t('stats.progressionTitle'),
            runHistory: t('stats.runHistory'),
            colDate: t('stats.col.date'),
            colDuration: t('stats.col.duration'),
            colTempo: t('stats.col.tempo'),
            colAccuracy: t('stats.col.accuracy'),
            colDetails: t('stats.col.details'),
            colActions: t('stats.col.actions'),
            deleteEntry: t('common.delete'),
            tagGuitarIn: t('stats.tag.guitarIn'),
            tagLoop: t('stats.tag.loop'),
            tagRamp: t('stats.tag.ramp'),
            perRun: t('stats.kpi.perRun'),
            cycles: t('stats.kpi.cycles'),
            goal: t('stats.kpi.goal'),
            latest: t('stats.kpi.latest'),
            best: t('stats.kpi.best'),
            trendMetrics: {
              beatSuccessBpm: t('stats.metric.beatSuccessBpm'),
              onGrid: t('rhythm.onGrid'),
              tightShort: t('stats.rhythm.tightShort'),
              accuracy: t('stats.metric.accuracy'),
              bpm: 'BPM',
              speed: t('stats.metric.speed'),
              timing: t('stats.metric.timing'),
              timingSpread: t('stats.metric.timingSpread'),
              tightHits: t('stats.metric.tightHits'),
              pitch: t('stats.metric.pitch'),
              legatoPurity: t('stats.metric.legatoPurity'),
              nps: t('stats.peakNps'),
              coverage: coverageLabel,
              duration: t('stats.metric.duration'),
              minUnit: t('common.min'),
            },
            speedAccuracyLabels: analyticsLabels.frontier,
            rhythmProgression: {
              title: t('stats.rhythm.progressionTitle'),
              subdivisionTitle: t('stats.rhythm.subdivisionTitle'),
              onGrid: t('rhythm.onGrid'),
              noteAccuracy: t('stats.rhythm.noteAccuracy'),
              tightHits: t('stats.metric.tightHits'),
              strayHits: t('stats.rhythm.strayHits'),
              activePlay: t('stats.rhythm.activePlay'),
              restLabel: (slot) => t('stats.rhythm.restSlot', { slot }),
              restClean: (pct) => t('stats.rhythm.restClean', { pct }),
              straysUnit: (count) => t('stats.rhythm.straysCount', { count }),
              tighterBy: (ms) => t('stats.rhythm.tighterBy', { ms }),
              looserBy: (ms) => t('stats.rhythm.looserBy', { ms }),
              weakestStroke: (slot) => t('stats.rhythm.weakestStroke', { slot }),
              tightShort: t('stats.rhythm.tightShort'),
              driftEarly: t('stats.direction.early'),
              driftLate: t('stats.direction.late'),
            },
            tightShort: t('stats.rhythm.tightShort'),
            streakShort: t('stats.rhythm.streakShort'),
            activeShort: t('stats.rhythm.activeShort'),
            straysShort: (count) => t('stats.rhythm.straysCount', { count }),
          }}
          onBack={() => setDrilldownState(null)}
          onPracticeNow={selectedSummary.route ? () => navigate(selectedSummary.route!) : undefined}
          onDeleteEntry={(entryId) =>
            handleDeleteEntryWithUndo(entryId, selectedSummary.entries.length <= 1)
          }
        />
      ) : (
        <>
          <div
            className={styles.tablist}
            role="tablist"
            aria-label={t('stats.title')}
            onKeyDown={handleTabKeyDown}
          >
            {tabMeta.map((tab) => (
              <button
                key={tab.id}
                ref={(el) => {
                  tabButtonRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`stats-tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                tabIndex={activeTab === tab.id ? 0 : -1}
                className={styles.tabBtn}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id !== 'exercises') setCategoryFilter('all');
                }}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span className={`${styles.tabCount} mono-tabular`}>{tab.count}</span>
                )}
              </button>
            ))}
          </div>

          {activeTab === 'overview' && (
            <div role="tabpanel" aria-labelledby="stats-tab-overview" tabIndex={-1} className={styles.tabStack}>
              <div className={styles.chartsGrid}>
                <PracticeVolumeChart
                  buckets={volumeBuckets}
                  title={t('stats.volumeTitle')}
                  subtitle={t('stats.volumeSub')}
                  labels={{
                    workouts: sourceLabels.workout,
                    exercises: sourceLabels.exercise,
                    tabs: sourceLabels.tab,
                    songs: sourceLabels.song,
                  }}
                />
                <PracticeHeatmap
                  cells={heatmapCells}
                  locale={locale}
                  title={t('stats.heatmapTitle')}
                  subtitle={t('stats.heatmapSub')}
                  lessLabel={t('stats.less')}
                  moreLabel={t('stats.more')}
                  inspectDayLabel={t('stats.inspectDay')}
                  noPracticeLabel={t('stats.noPracticeDay')}
                  runSingularLabel={t('stats.runSingular')}
                  runPluralLabel={t('stats.runPlural')}
                  onInspectDay={handleInspectDay}
                />
              </div>

              <SkillRadarCard
                pillars={skillPillars}
                labels={analyticsLabels.radar}
                onSelectPillar={(cat) => {
                  setCategoryFilter(cat);
                  pendingTabFocusRef.current = 'exercises';
                  setActiveTab('exercises');
                }}
              />

              <CategoryBreakdownCard
                categories={categories}
                insights={insights}
                balanceTitle={t('stats.balanceTitle')}
                balanceSubtitle={t('stats.balanceSub')}
                insightsTitle={t('stats.insightsTitle')}
                insightsSubtitle={t('stats.insightsSub')}
                noInsightsLabel={t('stats.noInsights')}
                categoryLabels={categoryLabels}
                renderInsightText={renderInsightText}
                onSelectCategory={handleSelectCategory}
              />

              {allItems.length === 0 ? (
                <Card className={styles.emptyCard}>
                  <h2 className={styles.sectionTitle}>{t('stats.emptyTitle')}</h2>
                  <p className={styles.sectionSub}>{t('stats.emptyBody')}</p>
                  <div className={styles.emptyActions}>
                    <Button variant="primary" icon="bolt" onClick={() => navigate('/exercises')}>
                      {t('nav.exercises')}
                    </Button>
                    <Button variant="secondary" icon="library_music" onClick={() => navigate('/tabs')}>
                      {t('nav.tabs')}
                    </Button>
                    {showSongsStudioCta ? (
                      <Button variant="secondary" icon="graphic_eq" onClick={() => navigate('/track-extraction')}>
                        {t('nav.songs')}
                      </Button>
                    ) : (
                      <Button variant="secondary" icon="grid_on" onClick={() => navigate('/chords')}>
                        {t('nav.chords')}
                      </Button>
                    )}
                  </div>
                </Card>
              ) : (
                <Card className={styles.section}>
                  <div className={styles.sectionHeader}>
                    <div>
                      <h2 className={styles.sectionTitle}>{t('stats.topPracticed')}</h2>
                      <p className={styles.sectionSub}>{t('stats.topPracticedSub')}</p>
                    </div>
                  </div>
                  <SortableStatsTable
                    caption={t('stats.topPracticed')}
                    rows={allItems.slice(0, 10)}
                    getRowKey={(r) => r.itemId}
                    columns={exerciseColumns}
                    defaultSortId="time"
                    defaultSortDir="descending"
                    locale={locale}
                    onRowClick={(r) => openItemDrilldown(r.itemId)}
                  />
                </Card>
              )}
            </div>
          )}

          {activeTab === 'exercises' && (
            <ExerciseAnalyticsTab
              exercises={masteryExercises}
              frontier={speedFrontier}
              diagnostics={exerciseDiagnostics}
              hotspots={weakSpotHotspots}
              patternInsights={patternInsights}
              exerciseItems={exerciseItems}
              exerciseColumns={exerciseColumns}
              categoryFilter={categoryFilter}
              categoryLabels={categoryLabels}
              locale={locale}
              tableHeading={t('stats.tab.exercises')}
              tableSubtitle={t('stats.exercisesSub')}
              emptyTableLabel={t('stats.noExercises')}
              masteryLabels={analyticsLabels.mastery}
              speedAccuracyLabels={analyticsLabels.frontier}
              diagnosticsLabels={analyticsLabels.diagnostics}
              renderPatternInsight={renderPatternInsight}
              onClearCategoryFilter={() => setCategoryFilter('all')}
              onInspectItem={openItemDrilldown}
              onNavigateRoute={(route) => navigate(route)}
            />
          )}

          {activeTab === 'repertoire' && (
            <div role="tabpanel" aria-labelledby="stats-tab-repertoire" tabIndex={-1} className={styles.tabStack}>
              <Card className={styles.section}>
                <div>
                  <h2 className={styles.sectionTitle}>
                    {t('stats.tab.tabsSongs')} ({repertoireItems.length})
                  </h2>
                  <p className={styles.sectionSub}>{t('stats.repertoireSub')}</p>
                </div>

                {repertoireItems.length === 0 ? (
                  <>
                    <p className={styles.sectionSub}>{t('stats.noRepertoire')}</p>
                    <div className={styles.emptyActions}>
                      <Button variant="secondary" icon="library_music" onClick={() => navigate('/tabs')}>
                        {t('nav.tabs')}
                      </Button>
                      {showSongsStudioCta ? (
                        <Button variant="secondary" icon="graphic_eq" onClick={() => navigate('/track-extraction')}>
                          {t('nav.songs')}
                        </Button>
                      ) : (
                        <Button variant="secondary" icon="grid_on" onClick={() => navigate('/chords')}>
                          {t('nav.chords')}
                        </Button>
                      )}
                    </div>
                  </>
                ) : (
                  <SortableStatsTable
                    caption={t('stats.tab.tabsSongs')}
                    rows={repertoireItems}
                    getRowKey={(r) => r.itemId}
                    columns={repertoireColumns}
                    defaultSortId="last"
                    defaultSortDir="descending"
                    locale={locale}
                    onRowClick={(r) => openItemDrilldown(r.itemId)}
                  />
                )}
              </Card>
            </div>
          )}

          {activeTab === 'workouts' && (
            <div role="tabpanel" aria-labelledby="stats-tab-workouts" tabIndex={-1}>
              <WorkoutsStatsTab
                routineStats={routineStats}
                bpmRecords={bpmRecords}
                customIds={customIds}
                activeTodayWorkoutId={data.activeTodayWorkoutId}
                locale={locale}
                labels={{
                  routineHistoryTitle: t('stats.routineHistory', { count: routineStats.length }),
                  routineHistorySub: t('stats.routineHistorySub'),
                  noRoutines: t('stats.noRoutines'),
                  openBuilder: t('stats.openBuilder'),
                  colRoutine: t('stats.col.routine'),
                  colDuration: t('stats.col.duration'),
                  colTimesPlayed: t('stats.col.timesPlayed'),
                  colTotalLogged: t('stats.col.totalLogged'),
                  colLastPlayed: t('stats.col.lastPlayed'),
                  colActions: t('stats.col.actions'),
                  activeToday: t('today.activeToday'),
                  archived: t('stats.archived'),
                  min: t('common.min'),
                  exercise: t('common.exercise'),
                  exercises: t('common.exercises'),
                  playSingular: t('common.playSingular'),
                  playPlural: t('common.playPlural'),
                  never: t('common.never'),
                  useToday: t('today.useToday'),
                  edit: t('common.edit'),
                  run: t('today.run'),
                  bpmHistoryTitle: t('stats.bpmHistory'),
                  noBpmLogs: t('stats.noBpmLogs'),
                  pb: t('stats.kpi.pb'),
                  latest: t('stats.kpi.latest'),
                  goal: t('stats.kpi.goal'),
                  tightShort: t('stats.rhythm.tightShort'),
                  drillIn: t('stats.drillIn'),
                }}
                onSetActiveToday={setActiveTodayWorkout}
                onEditWorkout={(id) => navigate(`/workouts?id=${encodeURIComponent(id)}`)}
                onRunWorkout={(id) => navigate(`/session/${id}`)}
                onInspectWorkout={handleInspectWorkout}
                onInspectItem={openItemDrilldown}
                onOpenBuilder={() => navigate('/workouts')}
              />
            </div>
          )}

          {activeTab === 'roadmap' && (
            <div role="tabpanel" aria-labelledby="stats-tab-roadmap" tabIndex={-1}>
              <Suspense fallback={null}>
                <RoadmapTab />
              </Suspense>
            </div>
          )}

          {activeTab === 'log' && (
            <div role="tabpanel" aria-labelledby="stats-tab-log" tabIndex={-1}>
              <PracticeLogTab
                entries={dayFilterKey ? allFeed : periodEntries}
                locale={locale}
                dayFilterKey={dayFilterKey}
                sourceLabels={sourceLabels}
                labels={{
                  title: t('stats.tab.activityLog'),
                  searchPlaceholder: t('stats.searchLog'),
                  allSources: t('stats.allSources'),
                  clearDayFilter: t('stats.clearDay'),
                  empty: t('stats.noSessions'),
                  colDate: t('stats.col.date'),
                  colActivity: t('stats.col.exercise'),
                  colSource: t('stats.col.source'),
                  colDuration: t('stats.col.duration'),
                  colMetrics: t('stats.col.details'),
                  colActions: t('stats.col.actions'),
                  deleteEntry: t('common.delete'),
                  tagGuitarIn: t('stats.tag.guitarIn'),
                  tightShort: t('stats.rhythm.tightShort'),
                  formatInWorkout: (name) => t('stats.inWorkout', { name }),
                }}
                onClearDayFilter={() => setDayFilterKey(null)}
                onSelectItem={openItemDrilldown}
                onDeleteEntry={(entryId) => handleDeleteEntryWithUndo(entryId)}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

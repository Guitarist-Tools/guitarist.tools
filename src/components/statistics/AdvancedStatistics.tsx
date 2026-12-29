import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { exerciseTab } from '../../domain/exerciseLibrary';
import { EXERCISE_LABEL_KEYS, INTERACTIVE_EXERCISES } from '../../domain/exercisesCatalog';
import type { InstrumentFamily } from '../../domain/modes/types';
import type { PracticeActivityEntry } from '../../domain/practiceActivity';
import { formatLoggedDuration } from '../../domain/routineStats';
import {
  buildPracticeHeatmap, buildPracticeVolumeSeries, buildUnifiedActivityFeed,
  buildUnifiedBpmRecords, filterActivitiesByInstrument, filterActivitiesByPeriod,
  filterBpmLogsByInstrument, toLocalDateKey,
  type StatsInstrumentFilter, type StatsTimeRange,
} from '../../domain/statisticsAnalytics';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { showAppToast } from '../ui/AppToast';
import { BpmSparkline } from '../ui/BpmSparkline';
import { PageHeader } from '../ui/PageHeader';
import { Button, Card, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { DeviceSyncTrigger } from '../settings/DeviceSyncTrigger';
import HarmonicReview from '../studies/HarmonicReview';
import { PracticeHeatmap } from './PracticeHeatmap';
import { PracticeVolumeChart } from './PracticeVolumeChart';
import styles from '../../pages/StatisticsPage.module.css';
import studyStyles from './AdvancedStatistics.module.css';

const RoadmapTab = lazyWithRetry(
  () => import('./RoadmapTab').then((mod) => ({ default: mod.RoadmapTab })),
  'stats-roadmap-adv',
);

type Filter = 'all' | 'exercise' | 'repertoire' | 'workout' | 'analysis';

export default function AdvancedStatistics({ instrument }: { instrument: InstrumentFamily }) {
  const { locale, t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [viewMode, setViewMode] = useState<'analytics' | 'roadmap'>(() =>
    searchParams.get('tab') === 'roadmap' ? 'roadmap' : 'analytics',
  );
  const { data, deletePracticeActivity, upsertPracticeActivity } = usePractice();
  const [range, setRange] = useState<StatsTimeRange>('30d');
  const [family, setFamily] = useState<StatsInstrumentFilter>(instrument);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [day, setDay] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [studyId, setStudyId] = useState('');
  const [limit, setLimit] = useState(30);
  const sourceLabels = {
    workout: t('stats.source.workout'), exercise: t('stats.source.exercise'),
    tab: t('stats.source.tab'), song: t('stats.source.song'),
  };
  const feed = useMemo(() => buildUnifiedActivityFeed({
    practiceActivities: data.practiceActivities, sessions: data.sessions,
  }), [data.practiceActivities, data.sessions]);
  const scoped = useMemo(() => filterActivitiesByInstrument(feed, family), [feed, family]);
  const entries = useMemo(() => filterActivitiesByPeriod(scoped, range, 'all').current, [scoped, range]);
  const cells = useMemo(() => buildPracticeHeatmap(scoped, 16), [scoped]);
  const buckets = useMemo(() => buildPracticeVolumeSeries(entries, range, locale), [entries, range, locale]);
  const scopedBpmLogs = useMemo(
    () => filterBpmLogsByInstrument(data.bpmLogs, family),
    [data.bpmLogs, family],
  );
  const bpmRecords = useMemo(
    () => buildUnifiedBpmRecords(scopedBpmLogs, [], data.exerciseLibrary, t('exercises.tab.gallopSync'), data.studies),
    [scopedBpmLogs, data.exerciseLibrary, data.studies, t],
  );
  const titles = useMemo(() => {
    const names = new Map<string, string>();
    for (const { id, definition } of data.exerciseLibrary) {
      if (!definition) continue;
      const tab = exerciseTab(definition.trainer);
      if (id === definition.trainer && (definition.title === t(EXERCISE_LABEL_KEYS[tab])
        || definition.title === INTERACTIVE_EXERCISES.find(row => row.id === tab)?.label)) continue;
      names.set(id, definition.title);
    }
    return names;
  }, [data.exerciseLibrary, t]);
  const studyTitles = useMemo(() => {
    // Use the latest recorded name to find all runs across renamed revisions.
    const names = new Map<string, string>();
    for (const entry of entries) {
      if (entry.exerciseType === 'study' && !names.has(entry.itemId)) names.set(entry.itemId, entry.title);
    }
    return names;
  }, [entries]);
  const selectedStudy = studyTitles.has(studyId) ? studyId : '';
  const revisionDates = useMemo(() => new Map((data.studies ?? []).map(
    row => [row.revision, row.updatedAtIso],
  )), [data.studies]);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const review = entries.find((entry) => entry.id === reviewId);

  // Keep original records untouched. Older curriculum runs contribute time
  // without surfacing generated coaching, grades or starter workout names.
  function displayTitle(entry: PracticeActivityEntry): string {
    if (entry.exerciseType === 'study') return entry.title;
    if (entry.source === 'exercise') {
      const [, tab, variant] = entry.itemId.split(':');
      if (variant?.startsWith('custom-')) return titles.get(variant) ?? entry.title;
      const trainer = tab === 'scale-heatmap'
        ? entry.instrument === 'bass' ? 'heatmap-bass' : variant === 'advanced' ? tab : 'classic-heatmap'
        : entry.exerciseType ?? tab ?? '';
      const personal = titles.get(trainer);
      if (personal) return personal;
      if (entry.category === 'rhythm') return t('tabs.rhythm');
      if (entry.category === 'chords') return t('nav.chords');
      if (entry.category === 'lead') return t('ui.lead');
      return t('stats.cat.fretboard');
    }
    if (entry.workoutId === 'preset-classic-daily' || entry.workoutId?.startsWith('bass-starter-') ||
      /^(song-block:|tab:song-demo-|tab-player:trk-(gallop|blues)-|exercise:(tech|warmup)-)/.test(entry.itemId)) {
      return sourceLabels[entry.source];
    }
    return entry.title;
  }

  const filtered = entries.filter((entry) => {
    if (selectedStudy && entry.itemId !== selectedStudy) return false;
    if (day && toLocalDateKey(entry.endedAtIso) !== day) return false;
    if (filter === 'analysis' && !entry.metrics.harmonicSummary) return false;
    if (filter === 'repertoire' && entry.source !== 'tab' && entry.source !== 'song') return false;
    if (filter === 'workout' && !entry.workoutId && entry.source !== 'workout') return false;
    if (filter === 'exercise' && entry.source !== 'exercise') return false;
    return !query.trim() || displayTitle(entry).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  });

  const remove = (entry: PracticeActivityEntry) => {
    deletePracticeActivity(entry.id);
    showAppToast({
      tone: 'info', message: t('stats.deletedToast'),
      action: { label: t('common.undo'), onClick: () => upsertPracticeActivity(entry) },
    });
  };
  const stats = [
    [t('stats.totalPracticeTime'), formatLoggedDuration(entries.reduce((sum, row) => sum + row.durationSec, 0))],
    [t('harmonic.days'), new Set(entries.map((row) => toLocalDateKey(row.endedAtIso))).size],
    [t('stats.practiceRuns'), entries.length],
    [t('harmonic.reps'), entries.reduce((sum, row) => sum + (row.source !== 'workout' ? row.metrics.completedCycles ?? 0 : 0), 0)],
  ] as const;
  return (
    <div className={styles.page}>
      <PageHeader title={t('stats.title')} subtitle={t('stats.volumeSub')} stackActionsOnPhone actions={(
        <>
          <SegmentedControl<'analytics' | 'roadmap'>
            ariaLabel={t('stats.tab.roadmap')}
            value={viewMode}
            onChange={(next) => {
              setViewMode(next);
              setSearchParams(
                (prev) => {
                  const copy = new URLSearchParams(prev);
                  if (next === 'roadmap') copy.set('tab', 'roadmap');
                  else copy.delete('tab');
                  return copy;
                },
                { replace: true },
              );
            }}
            options={[
              { value: 'analytics', label: t('stats.tab.overview') },
              { value: 'roadmap', label: t('stats.tab.roadmap') },
            ]}
          />
          {(instrument === 'bass' || feed.some((row) => row.instrument === 'bass') || data.bpmLogs.some((row) => row.instrument === 'bass')) && (
            <SegmentedControl<StatsInstrumentFilter>
              ariaLabel={t('stats.instrument.label')} value={family}
              onChange={(next) => { setFamily(next); setDay(''); setStudyId(''); }}
              options={[
                { value: 'guitar', label: t('settings.workspace.guitar') },
                { value: 'bass', label: t('settings.workspace.bass') },
                { value: 'all', label: t('stats.instrument.all') },
              ]}
            />
          )}
          <SegmentedControl<StatsTimeRange>
            ariaLabel={t('stats.rangeLabel')} value={range}
            onChange={(next) => { setRange(next); setDay(''); setStudyId(''); }}
            options={(['7d', '30d', '90d', 'all'] as const).map((value) => ({ value, label: t(`stats.range.${value}`) }))}
          />
          <DeviceSyncTrigger size="md" />
        </>
      )} />
      {viewMode === 'roadmap' ? (
        <Suspense fallback={null}>
          <RoadmapTab />
        </Suspense>
      ) : (
      <>
      <section aria-label={t('stats.title')} className={`${styles.statsStrip} ${studyStyles.metrics}`}>
        {stats.map(([label, value]) => (
          <div key={label} className={styles.statCell}>
            <span className={styles.statLabel}>{label}</span>
            <span className={`${styles.statValue} mono-tabular`}>{value}</span>
          </div>
        ))}
      </section>
      <div className={styles.chartsGrid}>
        <PracticeVolumeChart
          buckets={buckets} title={t('stats.volumeTitle')} subtitle={t('stats.volumeSub')}
          labels={{ workouts: sourceLabels.workout, exercises: sourceLabels.exercise, tabs: sourceLabels.tab, songs: sourceLabels.song }}
        />
        <PracticeHeatmap
          cells={cells} locale={locale} title={t('stats.heatmapTitle')} subtitle={t('stats.heatmapSub')}
          lessLabel={t('stats.less')} moreLabel={t('stats.more')} inspectDayLabel={t('stats.inspectDay')}
          noPracticeLabel={t('stats.noPracticeDay')} runSingularLabel={t('stats.runSingular')}
          runPluralLabel={t('stats.runPlural')}
          onInspectDay={(cell) => {
            setRange('all'); setDay(cell.dateKey); setFilter('all'); setQuery(''); setStudyId('');
            document.getElementById('practice-history')?.focus();
          }}
        />
      </div>
      {bpmRecords.length > 0 && (
        <Card className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('stats.bpmHistory')}</h2>
          <ul className={styles.list}>
            {bpmRecords.map((rec) => (
              <li key={rec.exerciseId} className={styles.listRow}>
                <div>
                  <div className={styles.rowTitle}>{rec.title}</div>
                  <div className={`${styles.rowMeta} mono-tabular`}>
                    {t('stats.kpi.pb')} {rec.bestBpm} BPM · {t('stats.kpi.latest')} {rec.latestBpm} BPM · {rec.logCount}×
                    {rec.targetBpm ? ` · ${t('stats.kpi.goal')} ${rec.targetBpm} BPM` : ''}
                  </div>
                </div>
                <div className={styles.actionsCell}>
                  <BpmSparkline entries={rec.history} targetBpm={rec.targetBpm} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 id="practice-history" tabIndex={-1} className={styles.sectionTitle}>{t('stats.runHistory')} ({filtered.length})</h2>
          <div className={styles.filterControls}>
            {day && <Button size="sm" onClick={() => setDay('')}>{day} · {t('stats.clearDay')}</Button>}
            <input type="search" className={styles.searchInput} aria-label={t('common.search')}
              placeholder={t('stats.searchLog')} value={query} onChange={(event) => setQuery(event.target.value)} />
            <select aria-label={t('stats.col.source')} value={filter} className={styles.selectInput}
              onChange={(event) => { setFilter(event.target.value as Filter); setStudyId(''); }}>
              <option value="all">{t('stats.allSources')}</option>
              <option value="exercise">{t('stats.tab.exercises')}</option>
              <option value="repertoire">{t('stats.tab.tabsSongs')}</option>
              <option value="workout">{t('stats.cat.workout')}</option>
              <option value="analysis">{t('harmonic.saved')}</option>
            </select>
            {filter === 'exercise' && studyTitles.size > 0 && (
              <select className={styles.selectInput} value={selectedStudy} aria-label={t('stats.filterExercise')}
                onChange={event => setStudyId(event.target.value)}>
                <option value="">{t('common.all')}</option>
                {Array.from(studyTitles, ([id, title]) => <option value={id} key={id}>{title}</option>)}
              </select>
            )}
          </div>
        </div>
        {filtered.length === 0 ? (
          <p className={styles.sectionSub}>{entries.length ? t('ui.searchAgain') : t('stats.emptyTitle')}</p>
        ) : (
          <ol className={studyStyles.rows} aria-label={t('stats.practiceHistory')}>
            {filtered.slice(0, limit).map((entry) => {
              const { metrics } = entry;
              const bpm = metrics.bpm ?? metrics.peakBpm;
              const revisionDate = metrics.studyRevision && revisionDates.get(metrics.studyRevision);
              return (
                <li key={entry.id} className={studyStyles.row}>
                  <div className={studyStyles.name}>
                    <strong>{displayTitle(entry)}</strong>
                    <span>
                      {date.format(new Date(entry.endedAtIso))} · {sourceLabels[entry.source]}
                      {revisionDate && <> · {t('harmonic.revision')} {date.format(new Date(revisionDate))}</>}
                    </span>
                  </div>
                  <div className={studyStyles.details}>
                    <span>{formatLoggedDuration(entry.durationSec)}</span>
                    {bpm !== undefined && <span>{bpm} BPM</span>}
                    {metrics.speedPct !== undefined && <span>{metrics.speedPct}%</span>}
                    {entry.source !== 'workout' && metrics.completedCycles !== undefined && (
                      <span>{t('harmonic.reps')} {metrics.completedCycles}</span>
                    )}
                  </div>
                  <div className={studyStyles.actions}>
                    {metrics.harmonicSummary && (
                      <Button size="sm" icon="equalizer" onClick={() => setReviewId(entry.id)}>{t('harmonic.review')}</Button>
                    )}
                    {!entry.id.startsWith('legacy-') && (
                      <Button size="sm" variant="ghost" icon="delete" aria-label={`${t('common.delete')} · ${displayTitle(entry)}`}
                        onClick={() => remove(entry)} />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {limit < filtered.length && <Button onClick={() => setLimit(limit + 30)}>{t('stats.loadMore')}</Button>}
      </Card>
      {review?.metrics.harmonicSummary && (
        <ModalDialog open title={displayTitle(review)} onClose={() => setReviewId('')}>
          <p className={styles.sectionSub}>{date.format(new Date(review.endedAtIso))}</p>
          <HarmonicReview summary={review.metrics.harmonicSummary} />
        </ModalDialog>
      )}
      </>
      )}
    </div>
  );
}

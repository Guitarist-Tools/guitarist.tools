import { Suspense, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RoutineSearchField } from '../components/builder/RoutineSearchField';
import { indexRoutines, routineSearchKey, searchRoutines } from '../domain/routineSearch';
import { formatLoggedDuration, getRoutinePlayStats, getWorkoutExactDurationMin } from '../domain/routineStats';
import {
  buildUnifiedActivityFeed,
  computeUnifiedStreaks,
  getUnifiedWeeklyMinutes,
} from '../domain/statisticsAnalytics';
import { formatBlockSummary } from '../domain/linkedWorkouts';
import { createStarterBassRoutine } from '../domain/bassCatalog';
import {
  getWidgetBadgeLabel,
  resolveBlockWidget,
} from '../domain/routineWidgets';
import { filterWorkoutsByInstrument, resolveActiveTodayWorkout } from '../domain/todayWorkout';
import type { Workout } from '../domain/types';
import { useIsPhone } from '../hooks/useIsPhone';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { MobileActionSheet, type MobileSheetAction } from '../components/ui/MobileActionSheet';
import { MobileDisclosure } from '../components/ui/MobileDisclosure';
import { Badge, Button, Card } from '../components/ui/Primitives';
import { PageHeader } from '../components/ui/PageHeader';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import styles from './TodayPage.module.css';

const TodayGoalGuardrailsCard = lazyWithRetry(
  () =>
    import('../components/today/TodayGoalGuardrailsCard').then((m) => ({
      default: m.TodayGoalGuardrailsCard,
    })),
  'today-goal-guardrails',
);

function RoutineBlockList({
  workout,
  isPhone,
  onJumpToStep,
}: {
  workout: Workout;
  isPhone: boolean;
  onJumpToStep: (index: number) => void;
}) {
  const { t } = useI18n();

  return (
    <ol className={styles.blockList}>
      {workout.blocks.map((block, index) => {
        const widget = resolveBlockWidget(block);
        const summary = `${block.durationMin}m · ${formatBlockSummary(block, t)}`;

        if (isPhone) {
          return (
            <li key={block.id} className={styles.blockRowInteractive}>
              <button type="button" className={styles.blockRowAction} onClick={() => onJumpToStep(index)}>
                <span className="sr-only">{t('today.jump')}: </span>
                <span className={`${styles.stepIndex} mono-tabular`} aria-hidden="true">{index + 1}</span>
                <span className={styles.blockInfo}>
                  <span className={styles.blockTitle}>{block.title}</span>
                  <span className={`${styles.blockMeta} mono-tabular`}>{summary}</span>
                </span>
                <span className={`material-symbols-outlined ${styles.blockChevron}`} aria-hidden="true">chevron_right</span>
              </button>
            </li>
          );
        }

        return (
          <li key={block.id} className={styles.blockRow}>
            <span className={`${styles.stepIndex} mono-tabular`}>{index + 1}</span>
            <div className={styles.blockInfo}>
              <div className={styles.blockTitle}>{block.title}</div>
              <div className={`${styles.blockMeta} mono-tabular`}>{summary}</div>
            </div>
            <Badge tone="accent">{getWidgetBadgeLabel(widget, block, t)}</Badge>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${t('today.jump')}: ${block.title}`}
              onClick={() => onJumpToStep(index)}
            >
              {t('today.jump')}
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

export default function TodayPage() {
  const { locale, t } = useI18n();
  const isPhone = useIsPhone();
  const emptyBlocksNoteId = useId();
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const startSessionRef = useRef<HTMLButtonElement>(null);
  const editButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const runButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const { data, setActiveTodayWorkout, upsertCustomWorkout } = usePractice();
  const mode = useWorkspaceMode();
  const activeInstrument = mode.instrument.id;
  const navigate = useNavigate();

  const todayWorkout = useMemo(
    () => resolveActiveTodayWorkout(data, activeInstrument),
    [data, activeInstrument],
  );
  const exactMinutes = todayWorkout ? getWorkoutExactDurationMin(todayWorkout) : 0;
  const todayStats = useMemo(
    () => (todayWorkout ? getRoutinePlayStats(todayWorkout.id, data.sessions, data.practiceActivities) : null),
    [todayWorkout, data.sessions, data.practiceActivities],
  );
  const unifiedFeed = useMemo(() => buildUnifiedActivityFeed(data), [data]);
  const streak = useMemo(() => computeUnifiedStreaks(unifiedFeed).currentStreakDays, [unifiedFeed]);
  const weeklyMin = useMemo(() => getUnifiedWeeklyMinutes(data), [data]);
  const [routineQuery, setRoutineQuery] = useState('');
  const savedHistory = useMemo(() => {
    const visible = filterWorkoutsByInstrument(data.customWorkouts, activeInstrument, mode.profile.id);
    visible.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return indexRoutines(visible, data.sessions, [], t('builder.untitledRoutine'), data.practiceActivities);
  }, [data.customWorkouts, data.sessions, data.practiceActivities, activeInstrument, mode.profile.id, t]);
  const historyRows = useMemo(() => routineSearchKey(routineQuery).length > 0 && savedHistory.length > 1
    ? searchRoutines(savedHistory, routineQuery, 'recent', locale)
    : savedHistory.map(entry => ({ entry, match: null })), [savedHistory, routineQuery, locale]);

  const offerBassStarter = activeInstrument === 'bass' && mode.profile.id === 'classic';

  const bindEditButtonRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) editButtonRefs.current.set(id, el);
    else editButtonRefs.current.delete(id);
  };

  const bindRunButtonRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) runButtonRefs.current.set(id, el);
    else runButtonRefs.current.delete(id);
  };

  const handleCreateBassStarter = () => {
    const starter = createStarterBassRoutine();
    upsertCustomWorkout(starter);
    setActiveTodayWorkout(starter.id);
    setStatusMessage(`${starter.name} — ${t('today.activeToday')}`);
    window.requestAnimationFrame(() => startSessionRef.current?.focus());
  };

  const routineLabel = (routine: Workout) => routine.name.trim() || t('builder.untitledRoutine');

  const handleSelectActiveRoutine = (routine: Workout) => {
    setActiveTodayWorkout(routine.id);
    setStatusMessage(`${routineLabel(routine)} — ${t('today.activeToday')}`);
    window.requestAnimationFrame(() => {
      const target =
        routine.blocks.length > 0
          ? runButtonRefs.current.get(routine.id)
          : editButtonRefs.current.get(routine.id);
      target?.focus();
    });
  };

  const phoneHeaderActions: MobileSheetAction[] = [
    ...(todayWorkout
      ? [
          {
            id: 'edit-routine',
            label: t('today.editInBuilder'),
            icon: 'tune',
            onSelect: () => navigate(`/workouts?id=${encodeURIComponent(todayWorkout.id)}`),
          },
        ]
      : []),
    { id: 'new-routine', label: t('today.newRoutine'), icon: 'add', onSelect: () => navigate('/workouts?new=1') },
    { id: 'statistics', label: t('nav.statistics'), icon: 'bar_chart', onSelect: () => navigate('/statistics') },
  ];

  const todayHasBlocks = (todayWorkout?.blocks.length ?? 0) > 0;
  const todayPlayCount = todayStats?.playCount ?? 0;

  const historyBody =
    savedHistory.length > 0 ? (
      <>
        <div className={styles.cardHeader}>
          <div>
            {!isPhone && <h2 className={styles.cardTitle}>{t('today.routineHistory')}</h2>}
            <p className={styles.cardSub}>{t('today.routineHistorySub')}</p>
          </div>
          <div className={styles.historyHeaderLinks}>
            <Link to="/workouts" className={styles.inlineLink}>{t('today.openBuilder')} →</Link>
            <Link to="/statistics" className={styles.inlineLink}>{t('nav.statistics')} →</Link>
          </div>
        </div>

        {savedHistory.length > 1 && (
          <RoutineSearchField value={routineQuery} onChange={event => setRoutineQuery(event.target.value)} />
        )}
        {historyRows.length === 0 && <p role="status">{t('builder.noRoutinesFound')}</p>}
        <div className={styles.pinnedList}>
          {historyRows.map(({ entry: { workout: routine, displayName: name, playCount, durationMin }, match }) => {
            const isActiveToday = todayWorkout?.id === routine.id;
            return (
              <div key={routine.id} className={styles.pinnedRow}>
                <div>
                  <div className={styles.pinnedName}>
                    {name}{' '}
                    {isActiveToday && <Badge tone="success">{t('today.activeToday')}</Badge>}
                    {routine.source === 'voice' && <Badge tone="info">Gemini</Badge>}
                  </div>
                  {match && <div className={styles.pinnedMeta}>{match}</div>}
                  <div className={`${styles.pinnedMeta} mono-tabular`}>
                    {durationMin} {t('common.min')} · {routine.blocks.length}{' '}
                    {routine.blocks.length === 1 ? t('common.exercise') : t('common.exercises')} ·{' '}
                    {t('today.played', {
                      count: playCount,
                      unit: playCount === 1 ? t('common.timeSingular') : t('common.timePlural'),
                    })}
                  </div>
                </div>
                <div className={styles.historyRowActions}>
                  {!isActiveToday && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="today"
                      onClick={() => handleSelectActiveRoutine(routine)}
                    >
                      {t('today.useToday')}
                      <span className="sr-only">: {name}</span>
                    </Button>
                  )}
                  <Button
                    ref={bindEditButtonRef(routine.id)}
                    variant="secondary"
                    size="sm"
                    icon="tune"
                    onClick={() => navigate(`/workouts?id=${encodeURIComponent(routine.id)}`)}
                  >
                    {t('common.edit')}
                    <span className="sr-only">: {name}</span>
                  </Button>
                  <Button
                    ref={bindRunButtonRef(routine.id)}
                    variant="secondary"
                    size="sm"
                    icon="play_arrow"
                    disabled={routine.blocks.length === 0}
                    onClick={() => navigate(`/session/${routine.id}`)}
                  >
                    {t('today.run')}
                    <span className="sr-only">: {name}</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </>
    ) : null;

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('today.title')}
        subtitle={t('today.subtitle')}
        actions={
          isPhone ? (
            <Button
              variant="secondary"
              size="sm"
              icon="more_horiz"
              aria-label={t('today.moreActions')}
              aria-haspopup="dialog"
              aria-expanded={moreActionsOpen}
              onClick={() => setMoreActionsOpen(true)}
            />
          ) : (
            todayWorkout && (
              <Button variant="secondary" size="md" icon="add" onClick={() => navigate('/workouts?new=1')}>
                {t('today.newRoutine')}
              </Button>
            )
          )
        }
      />

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </div>

      <section className={styles.statsStrip} aria-label={t('today.title')}>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>{t('today.streak')}</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {streak} {streak === 1 ? t('common.day') : t('common.days')}
          </span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>{t('today.last7Days')}</span>
          <span className={`${styles.statValue} mono-tabular`}>{formatLoggedDuration(weeklyMin * 60)}</span>
        </div>
      </section>

      {todayWorkout ? (
        <Card className={styles.heroCard}>
          <div className={styles.heroTop}>
            <div>
              <div className={styles.badges}>
                <Badge tone="success">{t('today.activeToday')}</Badge>
                <Badge tone="neutral">{exactMinutes} {t('common.min')}</Badge>
                <Badge tone="neutral">
                  {todayWorkout.blocks.length}{' '}
                  {todayWorkout.blocks.length === 1 ? t('common.exercise') : t('common.exercises')}
                </Badge>
                <Badge tone="info">
                  {t('today.played', {
                    count: todayPlayCount,
                    unit: todayPlayCount === 1 ? t('common.timeSingular') : t('common.timePlural'),
                  })}
                </Badge>
              </div>
              <h2 className={styles.heroTitle}>{routineLabel(todayWorkout)}</h2>
            </div>

            <div className={styles.heroActions}>
              <Button
                ref={startSessionRef}
                variant="primary"
                size="lg"
                icon="play_arrow"
                className={styles.startPrimaryBtn}
                disabled={!todayHasBlocks}
                aria-describedby={todayHasBlocks ? undefined : emptyBlocksNoteId}
                onClick={() => navigate(`/session/${todayWorkout.id}`)}
              >
                {t('today.startSession')}
              </Button>
              {!isPhone && todayHasBlocks && (
                <Button
                  variant="secondary"
                  size="md"
                  icon="tune"
                  onClick={() => navigate(`/workouts?id=${encodeURIComponent(todayWorkout.id)}`)}
                >
                  {t('today.editInBuilder')}
                </Button>
              )}
            </div>
          </div>

          {todayHasBlocks ? (
            <RoutineBlockList
              workout={todayWorkout}
              isPhone={isPhone}
              onJumpToStep={(index) => navigate(`/session/${todayWorkout.id}?step=${index}`)}
            />
          ) : (
            <div className={styles.emptyBlocks}>
              <p id={emptyBlocksNoteId} className={styles.emptyBlocksText}>{t('builder.addItems')}</p>
              <Button
                variant="secondary"
                size="md"
                icon="tune"
                onClick={() => navigate(`/workouts?id=${encodeURIComponent(todayWorkout.id)}`)}
              >
                {t('today.editInBuilder')}
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <Card className={styles.heroCard}>
          <div className={styles.heroTop}>
            <div>
              <h2 className={styles.heroTitle}>{t('today.emptyTitle')}</h2>
              <p className={styles.subtitle}>{t('today.emptySub')}</p>
            </div>
            <div className={styles.heroActions}>
              {offerBassStarter && (
                <Button
                  variant="primary"
                  size="lg"
                  icon="auto_awesome"
                  className={styles.startPrimaryBtn}
                  onClick={handleCreateBassStarter}
                >
                  {t('today.createBassStarter')}
                </Button>
              )}
              <Button
                variant={offerBassStarter ? 'secondary' : 'primary'}
                size="lg"
                icon="add"
                className={offerBassStarter ? undefined : styles.startPrimaryBtn}
                onClick={() => navigate('/workouts?new=1')}
              >
                {t('today.createRoutine')}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {data.activeRoadmapId && (
        <Suspense fallback={null}>
          <TodayGoalGuardrailsCard />
        </Suspense>
      )}

      {historyBody && (
        <MobileDisclosure label={t('today.routineHistory')} summaryHint={String(savedHistory.length)} icon="history">
          {isPhone ? (
            <div className={styles.sectionCard}>{historyBody}</div>
          ) : (
            <Card className={styles.sectionCard}>{historyBody}</Card>
          )}
        </MobileDisclosure>
      )}

      <MobileActionSheet
        open={moreActionsOpen}
        onClose={() => setMoreActionsOpen(false)}
        title={t('today.title')}
        actions={phoneHeaderActions}
      />
    </div>
  );
}

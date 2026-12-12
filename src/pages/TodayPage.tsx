import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
import { useIsPhone } from '../hooks/useIsPhone';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { MobileActionSheet, type MobileSheetAction } from '../components/ui/MobileActionSheet';
import { MobileDisclosure } from '../components/ui/MobileDisclosure';
import { Badge, Button, Card } from '../components/ui/Primitives';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './TodayPage.module.css';

export default function TodayPage() {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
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
    () => (todayWorkout ? getRoutinePlayStats(todayWorkout.id, data.sessions) : null),
    [todayWorkout, data.sessions],
  );
  const unifiedFeed = useMemo(() => buildUnifiedActivityFeed(data), [data]);
  const streak = useMemo(() => computeUnifiedStreaks(unifiedFeed).currentStreakDays, [unifiedFeed]);
  const weeklyMin = useMemo(() => getUnifiedWeeklyMinutes(data), [data]);

  const savedHistory = useMemo(
    () =>
      [...filterWorkoutsByInstrument(data.customWorkouts, activeInstrument, mode.profile.id)].sort((a, b) =>
        (b.updatedAt || '').localeCompare(a.updatedAt || ''),
      ),
    [data.customWorkouts, activeInstrument, mode.profile.id],
  );

  const offerBassStarter = activeInstrument === 'bass' && mode.profile.id === 'classic';
  const handleCreateBassStarter = () => {
    const starter = createStarterBassRoutine();
    upsertCustomWorkout(starter);
    setActiveTodayWorkout(starter.id);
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
    {
      id: 'new-routine',
      label: t('today.newRoutine'),
      icon: 'add',
      onSelect: () => navigate('/workouts?new=1'),
    },
    {
      id: 'statistics',
      label: t('nav.statistics'),
      icon: 'bar_chart',
      onSelect: () => navigate('/statistics'),
    },
  ];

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
              onClick={() => setMoreActionsOpen(true)}
            />
          ) : (
            todayWorkout && (
              <Button
                variant="secondary"
                size="md"
                icon="tune"
                onClick={() => navigate('/workouts?new=1')}
              >
                {t('today.newRoutine')}
              </Button>
            )
          )
        }
      />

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
                {!isPhone && <Badge tone="accent">{t('today.activeToday')}</Badge>}
                <Badge tone="neutral">{exactMinutes} {t('common.min')}</Badge>
                <Badge tone="neutral">
                  {todayWorkout.blocks.length}{' '}
                  {todayWorkout.blocks.length === 1 ? t('common.exercise') : t('common.exercises')}
                </Badge>
                {!isPhone && (
                  <Badge tone="info">
                    {t('today.played', {
                      count: todayStats?.playCount ?? 0,
                      unit: (todayStats?.playCount ?? 0) === 1 ? t('common.timeSingular') : t('common.timePlural'),
                    })}
                  </Badge>
                )}
              </div>
              <h2 className={styles.heroTitle}>{todayWorkout.name}</h2>
            </div>

            <div className={styles.heroActions}>
              <Button
                variant="primary"
                size="lg"
                icon="play_arrow"
                className={styles.startPrimaryBtn}
                disabled={todayWorkout.blocks.length === 0}
                onClick={() => navigate(`/session/${todayWorkout.id}`)}
              >
                {t('today.startSession')}
              </Button>
              {!isPhone && (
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

          <ol className={styles.blockList}>
            {todayWorkout.blocks.map((block, index) => {
              const widget = resolveBlockWidget(block);
              return (
                <li key={block.id} className={styles.blockRow}>
                  <span className={`${styles.stepIndex} mono-tabular`}>{index + 1}</span>
                  <div className={styles.blockInfo}>
                    <div className={styles.blockTitle}>{block.title}</div>
                    <div className={`${styles.blockMeta} mono-tabular`}>
                      {block.durationMin}m · {formatBlockSummary(block, t)}
                    </div>
                  </div>
                  {!isPhone && <Badge tone="accent">{getWidgetBadgeLabel(widget, block, t)}</Badge>}
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={isPhone ? 'chevron_right' : undefined}
                    aria-label={isPhone ? `${t('today.jump')}: ${block.title}` : undefined}
                    onClick={() => navigate(`/session/${todayWorkout.id}?step=${index}`)}
                  >
                    {!isPhone && t('today.jump')}
                  </Button>
                </li>
              );
            })}
          </ol>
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
                  onClick={handleCreateBassStarter}
                >
                  {t('today.createBassStarter')}
                </Button>
              )}
              <Button
                variant={offerBassStarter ? 'secondary' : 'primary'}
                size="lg"
                icon="add"
                onClick={() => navigate('/workouts?new=1')}
              >
                {t('today.createRoutine')}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {savedHistory.length > 0 && (() => {
        const historyBody = (
          <>
            <div className={styles.cardHeader}>
              {!isPhone && (
                <div>
                  <h2 className={styles.cardTitle}>{t('today.routineHistory')}</h2>
                  <p className={styles.cardSub}>{t('today.routineHistorySub')}</p>
                </div>
              )}
              <div className={styles.heroActions}>
                <Link to="/workouts" className={styles.inlineLink}>
                  {t('today.openBuilder')} →
                </Link>
                <Link to="/statistics" className={styles.inlineLink}>
                  {t('nav.statistics')} →
                </Link>
              </div>
            </div>

            <div className={styles.pinnedList}>
              {savedHistory.map((routine) => {
                const isActiveToday = todayWorkout?.id === routine.id;
                const stats = getRoutinePlayStats(routine.id, data.sessions);
                const mins = getWorkoutExactDurationMin(routine);
                return (
                  <div key={routine.id} className={styles.pinnedRow}>
                    <div>
                      <div className={styles.pinnedName}>
                        {routine.name}{' '}
                        {isActiveToday && <Badge tone="success">{t('today.activeToday')}</Badge>}
                        {routine.source === 'voice' && <Badge tone="info">Gemini</Badge>}
                      </div>
                      <div className={`${styles.pinnedMeta} mono-tabular`}>
                        {routine.blocks.length}{' '}
                        {routine.blocks.length === 1 ? t('common.exercise') : t('common.exercises')} · {mins}{' '}
                        {t('common.min')} ·{' '}
                        {t('today.played', {
                          count: stats.playCount,
                          unit: stats.playCount === 1 ? t('common.timeSingular') : t('common.timePlural'),
                        })}
                      </div>
                    </div>
                    <div className={styles.heroActions}>
                      {!isActiveToday && (
                        <Button
                          variant="secondary"
                          size="sm"
                          icon="today"
                          onClick={() => setActiveTodayWorkout(routine.id)}
                        >
                          {t('today.useToday')}
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="tune"
                        onClick={() => navigate(`/workouts?id=${encodeURIComponent(routine.id)}`)}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        icon="play_arrow"
                        disabled={routine.blocks.length === 0}
                        onClick={() => navigate(`/session/${routine.id}`)}
                      >
                        {t('today.run')}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        );
        return (
          <MobileDisclosure
            label={t('today.routineHistory')}
            summaryHint={String(savedHistory.length)}
            icon="history"
          >
            {isPhone ? (
              <div className={styles.sectionCard}>{historyBody}</div>
            ) : (
              <Card className={styles.sectionCard}>{historyBody}</Card>
            )}
          </MobileDisclosure>
        );
      })()}

      <MobileActionSheet
        open={moreActionsOpen}
        onClose={() => setMoreActionsOpen(false)}
        title={t('today.title')}
        actions={phoneHeaderActions}
      />
    </div>
  );
}

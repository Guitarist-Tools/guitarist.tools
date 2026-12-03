import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { EXERCISES } from '../data/exercises';
import {
  getExerciseStats,
  getPracticeStreak,
  getWeeklyMinutes,
} from '../domain/progress';
import {
  buildAllRoutineStats,
  formatLoggedDuration,
  getTotalPracticeSeconds,
} from '../domain/routineStats';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { BpmSparkline } from '../components/ui/BpmSparkline';
import { Badge, Button, Card } from '../components/ui/Primitives';
import styles from './StatisticsPage.module.css';

export default function StatisticsPage() {
  const { locale, t } = useI18n();
  const { data, setActiveTodayWorkout } = usePractice();
  const navigate = useNavigate();

  const streak = useMemo(() => getPracticeStreak(data.sessions), [data.sessions]);
  const weeklyMin = useMemo(() => getWeeklyMinutes(data.sessions), [data.sessions]);
  const totalSec = useMemo(() => getTotalPracticeSeconds(data.sessions), [data.sessions]);
  const routineStats = useMemo(
    () => buildAllRoutineStats(data.customWorkouts, data.sessions),
    [data.customWorkouts, data.sessions],
  );

  const customIds = useMemo(
    () => new Set(data.customWorkouts.map((w) => w.id)),
    [data.customWorkouts],
  );

  const loggedExercises = useMemo(
    () =>
      EXERCISES.map((ex) => ({ ex, stats: getExerciseStats(ex.id, data.bpmLogs) })).filter(
        (row) => row.stats.logCount > 0,
      ),
    [data.bpmLogs],
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('stats.kicker')}</span>
          <h1 className={styles.title}>{t('stats.title')}</h1>
          <p className={styles.subtitle}>{t('stats.subtitle')}</p>
        </div>
        <Button variant="secondary" icon="tune" onClick={() => navigate('/workouts')}>
          {t('stats.openBuilder')}
        </Button>
      </header>

      <section className={styles.statsStrip} aria-label={t('stats.title')}>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>{t('today.streak')}</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {streak} {streak === 1 ? t('common.day') : t('common.days')}
          </span>
          <span className={styles.statHint}>{t('stats.streakHint')}</span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>{t('today.last7Days')}</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {formatLoggedDuration(weeklyMin * 60)}
          </span>
          <span className={styles.statHint}>{t('stats.last7Hint')}</span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>{t('stats.sessionsCompleted')}</span>
          <span className={`${styles.statValue} mono-tabular`}>{data.sessions.length}</span>
          <span className={styles.statHint}>{t('stats.allTimeRuns')}</span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>{t('stats.totalPracticeTime')}</span>
          <span className={`${styles.statValue} mono-tabular`}>{formatLoggedDuration(totalSec)}</span>
          <span className={styles.statHint}>
            {t('stats.trackedRoutines', {
              count: routineStats.length,
              unit: routineStats.length === 1 ? t('stats.routineSingular') : t('stats.routinePlural'),
            })}
          </span>
        </div>
      </section>

      <Card className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>
            {t('stats.routineHistory', { count: routineStats.length })}
          </h2>
          <p className={styles.sectionSub}>{t('stats.routineHistorySub')}</p>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('stats.col.routine')}</th>
                <th scope="col">{t('stats.col.duration')}</th>
                <th scope="col">{t('stats.col.timesPlayed')}</th>
                <th scope="col">{t('stats.col.totalLogged')}</th>
                <th scope="col">{t('stats.col.lastPlayed')}</th>
                <th scope="col" style={{ textAlign: 'end' }}>{t('stats.col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {routineStats.map((row) => {
                const exists = customIds.has(row.workoutId);
                const isToday = data.activeTodayWorkoutId === row.workoutId;
                return (
                  <tr key={row.workoutId}>
                    <td>
                      <div className={styles.routineNameCell}>
                        <span>{row.workoutName}</span>
                        {isToday && <Badge tone="success">{t('today.activeToday')}</Badge>}
                        {row.source === 'voice' && <Badge tone="info">Gemini</Badge>}
                        {row.source === 'archived' && <Badge tone="neutral">{t('stats.archived')}</Badge>}
                      </div>
                    </td>
                    <td className="mono-tabular">
                      {row.exactDurationMin} {t('common.min')} ({row.blockCount}{' '}
                      {row.blockCount === 1 ? t('common.exercise') : t('common.exercises')})
                    </td>
                    <td className="mono-tabular">
                      {row.playCount} {row.playCount === 1 ? t('common.playSingular') : t('common.playPlural')}
                    </td>
                    <td className="mono-tabular">
                      {row.totalLoggedSec > 0 ? formatLoggedDuration(row.totalLoggedSec) : '—'}
                    </td>
                    <td className="mono-tabular">
                      {row.lastPlayedIso ? new Date(row.lastPlayedIso).toLocaleDateString(locale) : t('common.never')}
                    </td>
                    <td>
                      {exists && (
                        <div className={styles.actionsCell}>
                          {!isToday && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setActiveTodayWorkout(row.workoutId)}
                            >
                              {t('today.useToday')}
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              navigate(`/workouts?id=${encodeURIComponent(row.workoutId)}`)
                            }
                          >
                            {t('common.edit')}
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            icon="play_arrow"
                            onClick={() => navigate(`/session/${row.workoutId}`)}
                          >
                            {t('today.run')}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('stats.bpmHistory')}</h2>
        {loggedExercises.length === 0 ? (
          <p className={styles.sectionSub}>{t('stats.noBpmLogs')}</p>
        ) : (
          <ul className={styles.list}>
            {loggedExercises.map(({ ex, stats }) => (
              <li key={ex.id} className={styles.listRow}>
                <div>
                  <div className={styles.rowTitle}>{ex.title}</div>
                  <div className={`${styles.rowMeta} mono-tabular`}>
                    PB {stats.bestBpm} BPM · {stats.latestBpm} BPM · {stats.logCount}
                  </div>
                </div>
                <BpmSparkline entries={stats.history} targetBpm={ex.graduationBpm} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('stats.recentSessions', { count: data.sessions.length })}
        </h2>
        {data.sessions.length === 0 ? (
          <p className={styles.sectionSub}>{t('stats.noSessions')}</p>
        ) : (
          <ul className={styles.list}>
            {data.sessions.slice(0, 20).map((session) => (
              <li key={session.id} className={styles.listRow}>
                <div>
                  <div className={styles.rowTitle}>{session.workoutName}</div>
                  <div className={`${styles.rowMeta} mono-tabular`}>
                    {new Date(session.dateIso).toLocaleDateString(locale)} ·{' '}
                    {Math.max(1, Math.round(session.durationSec / 60))} {t('common.min')}
                  </div>
                </div>
                <Badge tone="success">
                  {session.completedBlockIds.length}{' '}
                  {session.completedBlockIds.length === 1 ? t('common.exercise') : t('common.exercises')}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

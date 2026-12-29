import { memo, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createDefaultThrashSectionPlans,
  createThrashBandRoadmap,
  evaluateRoadmap,
  type PracticeRoadmap,
} from '../../domain/roadmap';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Button, Card, ProgressBar } from '../ui/Primitives';
import { SongSectionMatrix } from './SongSectionMatrix';
import styles from './RoadmapTab.module.css';

/** Auto-evaluated Goal & Milestone Roadmap tab paired with the Song Section Mastery Matrix. */
export const RoadmapTab = memo(function RoadmapTab() {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const {
    data,
    upsertPracticeRoadmap,
    setActiveRoadmap,
    upsertSongSectionPlan,
  } = usePractice();
  const instrument = data.workspaceMode?.instrument ?? 'guitar';

  const roadmaps = useMemo(
    () => (data.practiceRoadmaps ?? []).filter((r) => r.instrument === instrument),
    [data.practiceRoadmaps, instrument],
  );
  const activeRoadmap: PracticeRoadmap | null =
    roadmaps.find((r) => r.id === data.activeRoadmapId) ?? roadmaps[0] ?? null;

  const evaluated = useMemo(
    () => (activeRoadmap ? evaluateRoadmap(activeRoadmap, data) : null),
    [activeRoadmap, data],
  );

  const [newGateLabel, setNewGateLabel] = useState('');
  const [newGatePhaseId, setNewGatePhaseId] = useState('');

  const handleCreateThrashTemplate = () => {
    const nowIso = new Date().toISOString();
    const rm = createThrashBandRoadmap(nowIso);
    upsertPracticeRoadmap(rm);
    setActiveRoadmap(rm.id);
    if (!data.songSectionPlans || Object.keys(data.songSectionPlans).length === 0) {
      const plans = createDefaultThrashSectionPlans(nowIso);
      for (const plan of Object.values(plans)) {
        upsertSongSectionPlan(plan);
      }
    }
  };

  const handleToggleManualGate = (phaseId: string, gateId: string) => {
    if (!activeRoadmap) return;
    const nowIso = new Date().toISOString();
    upsertPracticeRoadmap({
      ...activeRoadmap,
      phases: activeRoadmap.phases.map((p) =>
        p.id !== phaseId
          ? p
          : {
              ...p,
              gates: p.gates.map((g) =>
                g.id !== gateId
                  ? g
                  : {
                      ...g,
                      completed: !g.completed,
                      completedAtIso: !g.completed ? nowIso : undefined,
                    },
              ),
            },
      ),
    });
  };

  const handleAddManualGate = () => {
    if (!activeRoadmap) return;
    const label = newGateLabel.trim();
    if (!label) return;
    const targetPhaseId =
      newGatePhaseId || activeRoadmap.phases[evaluated?.activePhaseIndex ?? 0]?.id || activeRoadmap.phases[0]?.id;
    if (!targetPhaseId) return;
    upsertPracticeRoadmap({
      ...activeRoadmap,
      phases: activeRoadmap.phases.map((p) =>
        p.id !== targetPhaseId
          ? p
          : {
              ...p,
              gates: [
                ...p.gates,
                {
                  id: `gate-${Date.now().toString(36)}`,
                  label,
                  kind: 'manual',
                  completed: false,
                  effortHours: 3,
                },
              ],
            },
      ),
    });
    setNewGateLabel('');
  };

  const etaLabel = useMemo(() => {
    if (!evaluated) return null;
    if (evaluated.projectedWeeksRemaining === 0) return t('roadmap.etaComplete');
    if (!evaluated.projectedReadyDateIso || evaluated.projectedWeeksRemaining === null) {
      return t('roadmap.etaNeedPace');
    }
    const formattedDate = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
    }).format(new Date(evaluated.projectedReadyDateIso));
    return t('roadmap.etaProjected', {
      weeks: evaluated.projectedWeeksRemaining,
      date: formattedDate,
    });
  }, [evaluated, locale, t]);

  return (
    <div className={styles.stack}>
      {!evaluated ? (
        <Card className={styles.emptyCard}>
          <h2 className={styles.heroTitle}>{t('roadmap.emptyTitle')}</h2>
          <p className={styles.heroSub}>{t('roadmap.emptyDesc')}</p>
          <div className={styles.emptyActions}>
            <Button variant="primary" size="md" icon="flag" onClick={handleCreateThrashTemplate}>
              {t('roadmap.startThrashTemplate')}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Card className={styles.heroCard}>
            <div className={styles.heroTop}>
              <div>
                <div className={styles.badgeRow}>
                  <Badge tone="neutral">{t('roadmap.scopeAllTime')}</Badge>
                  <Badge tone="accent" className="mono-tabular">
                    {t('roadmap.pacePerDay', { min: Math.round(evaluated.rolling14DayMinPerDay) })}
                  </Badge>
                </div>
                <h2 className={styles.heroTitle}>{evaluated.roadmap.title}</h2>
                {etaLabel && <p className={styles.heroSub}>{etaLabel}</p>}
              </div>

              {evaluated.weakestOpenGate && (
                <Button
                  variant="primary"
                  size="md"
                  icon="bolt"
                  onClick={() => navigate(evaluated.weakestOpenGate!.actionRoute)}
                >
                  {t('roadmap.trainWeakestGate')}
                </Button>
              )}
            </div>

            <div className={styles.overallBarRow}>
              <ProgressBar
                percent={evaluated.overallProgressPct}
                tone={evaluated.overallProgressPct >= 100 ? 'success' : 'accent'}
              />
              <span className={`${styles.overallPct} mono-tabular`}>
                {evaluated.overallProgressPct}% ({evaluated.completedGates}/{evaluated.totalGates})
              </span>
            </div>
          </Card>

          <div className={styles.phaseGrid}>
            {evaluated.phases.map((evPhase, idx) => {
              const isActive = idx === evaluated.activePhaseIndex && !evPhase.isComplete;
              return (
                <Card
                  key={evPhase.phase.id}
                  className={`${styles.phaseCard} ${isActive ? styles.phaseCardActive : ''}`}
                >
                  <div className={styles.phaseHeader}>
                    <div>
                      <div className={styles.badgeRow}>
                        <Badge
                          tone={evPhase.isComplete ? 'success' : isActive ? 'accent' : 'neutral'}
                        >
                          {evPhase.isComplete
                            ? t('roadmap.phaseDone')
                            : isActive
                              ? t('roadmap.phaseActive')
                              : t('roadmap.phaseUpcoming')}
                        </Badge>
                        <Badge tone="neutral" className="mono-tabular">
                          {evPhase.completedCount}/{evPhase.gates.length}
                        </Badge>
                      </div>
                      <h3 className={styles.phaseTitle}>{evPhase.phase.title}</h3>
                    </div>
                    <span className={`${styles.phasePct} mono-tabular`}>{evPhase.progressPct}%</span>
                  </div>

                  <ProgressBar
                    percent={evPhase.progressPct}
                    tone={evPhase.isComplete ? 'success' : 'accent'}
                  />

                  <ul className={styles.gateList} role="list">
                    {evPhase.gates.map((evGate) => (
                      <li key={evGate.gate.id} className={styles.gateRow}>
                        <div className={styles.gateMain}>
                          <span
                            className={`material-symbols-outlined ${
                              evGate.passed ? styles.gateIconDone : styles.gateIconOpen
                            }`}
                            aria-hidden="true"
                          >
                            {evGate.passed ? 'check_circle' : 'radio_button_unchecked'}
                          </span>
                          <div className={styles.gateText}>
                            <span className={styles.gateLabel}>{evGate.gate.label}</span>
                            <span className={`${styles.gateMeta} mono-tabular`}>
                              {evGate.currentSummary} / {evGate.targetSummary}
                            </span>
                          </div>
                        </div>

                        <div className={styles.gateAction}>
                          {evGate.gate.kind === 'manual' ? (
                            <Button
                              variant={evGate.passed ? 'ghost' : 'secondary'}
                              size="sm"
                              onClick={() => handleToggleManualGate(evPhase.phase.id, evGate.gate.id)}
                            >
                              {t(evGate.passed ? 'roadmap.uncheck' : 'roadmap.markDone')}
                            </Button>
                          ) : !evGate.passed ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="arrow_forward"
                              onClick={() => navigate(evGate.actionRoute)}
                            >
                              {t('roadmap.practiceGate')}
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>

          <Card className={styles.addGateCard}>
            <div className={styles.addGateRow}>
              <input
                type="text"
                value={newGateLabel}
                placeholder={t('roadmap.addGatePlaceholder')}
                aria-label={t('roadmap.addGatePlaceholder')}
                className={styles.gateInput}
                onChange={(e) => setNewGateLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddManualGate();
                }}
              />
              <select
                value={newGatePhaseId || evaluated.roadmap.phases[evaluated.activePhaseIndex]?.id || ''}
                aria-label={t('roadmap.selectPhaseAria')}
                className={styles.phaseSelect}
                onChange={(e) => setNewGatePhaseId(e.target.value)}
              >
                {evaluated.roadmap.phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
              <Button variant="secondary" size="sm" icon="add" onClick={handleAddManualGate}>
                {t('roadmap.addGate')}
              </Button>
            </div>
          </Card>
        </>
      )}

      <SongSectionMatrix />
    </div>
  );
});

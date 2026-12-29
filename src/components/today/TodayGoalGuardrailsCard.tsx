import { memo, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { evaluateWeeklyGuardrails } from '../../domain/focusGuardrails';
import { evaluateRoadmap } from '../../domain/roadmap';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Badge, Button, Card, ProgressBar } from '../ui/Primitives';
import styles from './TodayGoalGuardrailsCard.module.css';

/** Compact active-roadmap progress and weekly focus guardrails strip for TodayPage. */
export const TodayGoalGuardrailsCard = memo(function TodayGoalGuardrailsCard() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data } = usePractice();
  const instrument = data.workspaceMode?.instrument ?? 'guitar';

  const activeRoadmap = useMemo(() => {
    if (!data.activeRoadmapId) return null;
    const list = (data.practiceRoadmaps ?? []).filter((r) => r.instrument === instrument);
    return list.find((r) => r.id === data.activeRoadmapId) ?? null;
  }, [data.activeRoadmapId, data.practiceRoadmaps, instrument]);

  const evaluated = useMemo(
    () => (activeRoadmap ? evaluateRoadmap(activeRoadmap, data) : null),
    [activeRoadmap, data],
  );

  const guardrails = useMemo(
    () => (evaluated ? evaluateWeeklyGuardrails(data, evaluated, instrument) : null),
    [data, evaluated, instrument],
  );

  if (!evaluated || !guardrails) return null;

  const activePhase = evaluated.phases[evaluated.activePhaseIndex];
  const openGates = (activePhase?.gates ?? []).filter((g) => !g.passed).slice(0, 3);

  return (
    <Card className={styles.card}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <div className={styles.badges}>
            <Badge tone="accent">{activePhase?.phase.title ?? evaluated.roadmap.title}</Badge>
            <Badge tone="neutral" className="mono-tabular">
              {evaluated.overallProgressPct}% ({evaluated.completedGates}/{evaluated.totalGates})
            </Badge>
          </div>
          <h2 className={styles.title}>{evaluated.roadmap.title}</h2>
        </div>

        <div className={styles.actions}>
          {evaluated.weakestOpenGate && (
            <Button
              variant="secondary"
              size="sm"
              icon="bolt"
              onClick={() => navigate(evaluated.weakestOpenGate!.actionRoute)}
            >
              {t('roadmap.trainWeakestGate')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon="flag"
            onClick={() => navigate('/statistics?tab=roadmap')}
          >
            {t('today.viewRoadmap')}
          </Button>
        </div>
      </div>

      <ProgressBar
        percent={evaluated.overallProgressPct}
        tone={evaluated.overallProgressPct >= 100 ? 'success' : 'accent'}
      />

      {guardrails.alerts.length > 0 && (
        <div className={styles.alertList} role="status" aria-live="polite">
          {guardrails.alerts.map((alert) => (
            <div key={alert.id} className={styles.alertRow}>
              <div className={styles.alertLeft}>
                <Badge tone={alert.tone}>{t('today.guardrailBadge')}</Badge>
                <span className={styles.alertText}>
                  {t(`today.guardrail.${alert.kind}`, alert.values)}
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                icon="arrow_forward"
                onClick={() => navigate(alert.actionRoute)}
              >
                {t('roadmap.practiceGate')}
              </Button>
            </div>
          ))}
        </div>
      )}

      {openGates.length > 0 && (
        <MobileDisclosure
          label={t('today.activePhaseGates')}
          summaryHint={`${openGates.length} ${t('today.openLabel')}`}
          icon="flag"
        >
          <ul className={styles.gateList} role="list">
            {openGates.map((g) => (
              <li key={g.gate.id} className={styles.gateItem}>
                <div className={styles.gateText}>
                  <span className={styles.gateLabel}>{g.gate.label}</span>
                  <span className={`${styles.gateMeta} mono-tabular`}>
                    {g.currentSummary} / {g.targetSummary}
                  </span>
                </div>
                <span className={`${styles.gatePct} mono-tabular`}>{g.progressPct}%</span>
              </li>
            ))}
          </ul>
        </MobileDisclosure>
      )}
    </Card>
  );
});

import { memo, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createCustomRoadmap,
  createRoadmapPhase,
  evaluateRoadmap,
  type PracticeRoadmap,
  type RoadmapCategoryBudget,
  type RoadmapGate,
} from '../../domain/roadmap';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Button, Card, ProgressBar } from '../ui/Primitives';
import { RoadmapEditorModal, RoadmapGateModal } from './RoadmapBuilderModals';
import { SongSectionMatrix } from './SongSectionMatrix';
import styles from './RoadmapTab.module.css';

interface GateModalTarget {
  readonly phaseId: string;
  readonly existingGate: RoadmapGate | null;
}

/** Auto-evaluated Custom Goal & Milestone Roadmap Builder paired with the Song Section Mastery Matrix. */
export const RoadmapTab = memo(function RoadmapTab() {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const {
    data,
    upsertPracticeRoadmap,
    deletePracticeRoadmap,
    setActiveRoadmap,
  } = usePractice();
  const instrument = data.workspaceMode?.instrument ?? 'guitar';

  const roadmaps = useMemo(
    () => (data.practiceRoadmaps ?? []).filter((r) => r.instrument === instrument),
    [data.practiceRoadmaps, instrument],
  );
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string>('');
  const viewedRoadmap: PracticeRoadmap | null =
    roadmaps.find((r) => r.id === selectedRoadmapId) ??
    roadmaps.find((r) => r.id === data.activeRoadmapId) ??
    roadmaps[0] ??
    null;

  const isViewedRoadmapActive = Boolean(
    viewedRoadmap && data.activeRoadmapId === viewedRoadmap.id,
  );

  const evaluated = useMemo(
    () => (viewedRoadmap ? evaluateRoadmap(viewedRoadmap, data) : null),
    [viewedRoadmap, data],
  );

  const knownSongTitles = useMemo(() => {
    const names = new Set<string>();
    for (const plan of Object.values(data.songSectionPlans ?? {})) {
      if ((plan.instrument ?? 'guitar') === instrument && plan.songTitle.trim()) {
        names.add(plan.songTitle.trim());
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [data.songSectionPlans, instrument]);

  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [gateModalTarget, setGateModalTarget] = useState<GateModalTarget | null>(null);
  const [newPhaseTitle, setNewPhaseTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleSaveRoadmap = (input: {
    readonly title: string;
    readonly firstPhaseTitle: string;
    readonly budget: RoadmapCategoryBudget;
  }) => {
    const nowIso = new Date().toISOString();
    if (editorMode === 'edit' && viewedRoadmap) {
      upsertPracticeRoadmap({
        ...viewedRoadmap,
        title: input.title,
        budget: input.budget,
        updatedAtIso: nowIso,
      });
      return;
    }
    const created = createCustomRoadmap({
      title: input.title,
      instrument,
      firstPhaseTitle: input.firstPhaseTitle,
      budget: input.budget,
      nowIso,
    });
    upsertPracticeRoadmap(created);
    setSelectedRoadmapId(created.id);
    setActiveRoadmap(created.id);
    setConfirmDeleteId(null);
  };

  const handleDeleteViewedRoadmap = () => {
    if (!viewedRoadmap) return;
    if (confirmDeleteId !== viewedRoadmap.id) {
      setConfirmDeleteId(viewedRoadmap.id);
      return;
    }
    deletePracticeRoadmap(viewedRoadmap.id);
    setSelectedRoadmapId('');
    setConfirmDeleteId(null);
  };

  const handleToggleActiveRoadmap = () => {
    if (!viewedRoadmap) return;
    setActiveRoadmap(isViewedRoadmapActive ? undefined : viewedRoadmap.id);
  };

  const handleAddPhase = () => {
    if (!viewedRoadmap) return;
    const title = newPhaseTitle.trim();
    if (!title) return;
    upsertPracticeRoadmap({
      ...viewedRoadmap,
      updatedAtIso: new Date().toISOString(),
      phases: [...viewedRoadmap.phases, createRoadmapPhase(title)],
    });
    setNewPhaseTitle('');
  };

  const handleRemovePhase = (phaseId: string) => {
    if (!viewedRoadmap || viewedRoadmap.phases.length <= 1) return;
    upsertPracticeRoadmap({
      ...viewedRoadmap,
      updatedAtIso: new Date().toISOString(),
      phases: viewedRoadmap.phases.filter((p) => p.id !== phaseId),
    });
  };

  const handleSaveGate = (
    targetPhaseId: string,
    gate: RoadmapGate,
    previousPhaseId?: string,
  ) => {
    if (!viewedRoadmap) return;
    const nowIso = new Date().toISOString();
    const isMovingPhase = Boolean(previousPhaseId && previousPhaseId !== targetPhaseId);
    upsertPracticeRoadmap({
      ...viewedRoadmap,
      updatedAtIso: nowIso,
      phases: viewedRoadmap.phases.map((p) => {
        if (isMovingPhase && p.id === previousPhaseId) {
          return { ...p, gates: p.gates.filter((g) => g.id !== gate.id) };
        }
        if (p.id !== targetPhaseId) return p;
        const exists = p.gates.some((g) => g.id === gate.id);
        return {
          ...p,
          gates: exists
            ? p.gates.map((g) => (g.id === gate.id ? gate : g))
            : [...p.gates, gate],
        };
      }),
    });
  };

  const handleRemoveGate = (phaseId: string, gateId: string) => {
    if (!viewedRoadmap) return;
    upsertPracticeRoadmap({
      ...viewedRoadmap,
      updatedAtIso: new Date().toISOString(),
      phases: viewedRoadmap.phases.map((p) =>
        p.id !== phaseId ? p : { ...p, gates: p.gates.filter((g) => g.id !== gateId) },
      ),
    });
  };

  const handleToggleManualGate = (phaseId: string, gateId: string) => {
    if (!viewedRoadmap) return;
    const nowIso = new Date().toISOString();
    upsertPracticeRoadmap({
      ...viewedRoadmap,
      updatedAtIso: nowIso,
      phases: viewedRoadmap.phases.map((p) =>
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

  const etaLabel = useMemo(() => {
    if (!evaluated) return null;
    if (evaluated.totalGates === 0) return t('roadmap.addFirstGateHint');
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
      {!evaluated || !viewedRoadmap ? (
        <Card className={styles.emptyCard}>
          <h2 className={styles.heroTitle}>{t('roadmap.emptyTitle')}</h2>
          <p className={styles.heroSub}>{t('roadmap.emptyDesc')}</p>
          <div className={styles.emptyActions}>
            <Button variant="primary" size="md" icon="add" onClick={() => setEditorMode('create')}>
              {t('roadmap.createRoadmap')}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Card className={styles.heroCard}>
            <div className={styles.managerBar}>
              {roadmaps.length > 1 ? (
                <select
                  value={viewedRoadmap.id}
                  aria-label={t('roadmap.selectRoadmapAria')}
                  className={styles.roadmapSelect}
                  onChange={(e) => {
                    setSelectedRoadmapId(e.target.value);
                    setConfirmDeleteId(null);
                  }}
                >
                  {roadmaps.map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      {rm.title}
                    </option>
                  ))}
                </select>
              ) : (
                <div className={styles.badgeRow}>
                  <Badge tone={isViewedRoadmapActive ? 'success' : 'neutral'}>
                    {t(isViewedRoadmapActive ? 'roadmap.statusActive' : 'roadmap.statusPaused')}
                  </Badge>
                  <Badge tone="neutral" className="mono-tabular">
                    {t('roadmap.pacePerDay', { min: evaluated.rolling14DayMinPerDay })}
                  </Badge>
                </div>
              )}

              <div className={styles.managerActions}>
                <Button
                  variant={isViewedRoadmapActive ? 'secondary' : 'primary'}
                  size="sm"
                  icon={isViewedRoadmapActive ? 'pause' : 'play_arrow'}
                  onClick={handleToggleActiveRoadmap}
                >
                  {t(isViewedRoadmapActive ? 'roadmap.deactivate' : 'roadmap.activate')}
                </Button>
                <Button variant="secondary" size="sm" icon="add" onClick={() => setEditorMode('create')}>
                  {t('roadmap.newRoadmap')}
                </Button>
                <Button variant="ghost" size="sm" icon="edit" onClick={() => setEditorMode('edit')}>
                  {t('roadmap.editRoadmap')}
                </Button>
                <Button
                  variant={confirmDeleteId === viewedRoadmap.id ? 'danger' : 'ghost'}
                  size="sm"
                  icon="delete"
                  onClick={handleDeleteViewedRoadmap}
                >
                  {confirmDeleteId === viewedRoadmap.id
                    ? t('roadmap.confirmDelete')
                    : t('common.delete')}
                </Button>
              </div>
            </div>

            <div className={styles.heroTop}>
              <div>
                {roadmaps.length > 1 && (
                  <div className={styles.badgeRow}>
                    <Badge tone={isViewedRoadmapActive ? 'success' : 'neutral'}>
                      {t(isViewedRoadmapActive ? 'roadmap.statusActive' : 'roadmap.statusPaused')}
                    </Badge>
                    <Badge tone="neutral" className="mono-tabular">
                      {t('roadmap.pacePerDay', { min: evaluated.rolling14DayMinPerDay })}
                    </Badge>
                  </div>
                )}
                <h2 className={styles.heroTitle}>{evaluated.roadmap.title}</h2>
                {etaLabel && <p className={styles.heroSub}>{etaLabel}</p>}
              </div>

              {evaluated.weakestOpenGate && (
                <Button
                  variant="primary"
                  size="sm"
                  icon="play_arrow"
                  onClick={() => navigate(evaluated.weakestOpenGate!.actionRoute)}
                >
                  {t('roadmap.trainWeakestGate')}
                </Button>
              )}
            </div>

            <div className={styles.overallBarRow}>
              <ProgressBar
                percent={evaluated.overallProgressPct}
                tone={evaluated.overallProgressPct === 100 ? 'success' : 'accent'}
              />
              <span className={`${styles.overallPct} mono-tabular`}>
                {evaluated.completedGates}/{evaluated.totalGates} ({evaluated.overallProgressPct}%)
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
                    <div className={styles.phaseHeaderRight}>
                      <span className={`${styles.phasePct} mono-tabular`}>
                        {evPhase.gates.length > 0 ? `${evPhase.progressPct}%` : '0%'}
                      </span>
                      {evaluated.phases.length > 1 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="close"
                          aria-label={t('roadmap.removePhaseAria', { phase: evPhase.phase.title })}
                          onClick={() => handleRemovePhase(evPhase.phase.id)}
                        />
                      )}
                    </div>
                  </div>

                  <ProgressBar
                    percent={evPhase.gates.length > 0 ? evPhase.progressPct : 0}
                    tone={evPhase.isComplete ? 'success' : 'accent'}
                  />

                  {evPhase.gates.length === 0 ? (
                    <p className={styles.emptyPhaseMsg}>{t('roadmap.emptyPhaseHint')}</p>
                  ) : (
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
                                onClick={() =>
                                  handleToggleManualGate(evPhase.phase.id, evGate.gate.id)
                                }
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
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="edit"
                              aria-label={t('roadmap.editGateAria', { gate: evGate.gate.label })}
                              onClick={() =>
                                setGateModalTarget({
                                  phaseId: evPhase.phase.id,
                                  existingGate: evGate.gate,
                                })
                              }
                            />
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="close"
                              aria-label={t('roadmap.removeGateAria', { gate: evGate.gate.label })}
                              onClick={() => handleRemoveGate(evPhase.phase.id, evGate.gate.id)}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className={styles.phaseFooter}>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="add"
                      onClick={() =>
                        setGateModalTarget({ phaseId: evPhase.phase.id, existingGate: null })
                      }
                    >
                      {t('roadmap.addGate')}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>

          <Card className={styles.addGateCard}>
            <div className={styles.addGateRow}>
              <input
                type="text"
                value={newPhaseTitle}
                placeholder={t('roadmap.phaseTitlePlaceholder')}
                aria-label={t('roadmap.phaseTitlePlaceholder')}
                className={styles.gateInput}
                onChange={(e) => setNewPhaseTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddPhase();
                }}
              />
              <Button variant="secondary" size="sm" icon="add" onClick={handleAddPhase}>
                {t('roadmap.addPhase')}
              </Button>
            </div>
          </Card>
        </>
      )}

      <SongSectionMatrix />

      <RoadmapEditorModal
        open={editorMode !== null}
        existingRoadmap={editorMode === 'edit' ? viewedRoadmap : null}
        onClose={() => setEditorMode(null)}
        onSave={handleSaveRoadmap}
      />

      {viewedRoadmap && (
        <RoadmapGateModal
          open={gateModalTarget !== null}
          phases={viewedRoadmap.phases}
          initialPhaseId={gateModalTarget?.phaseId ?? viewedRoadmap.phases[0]?.id ?? ''}
          existingGate={gateModalTarget?.existingGate ?? null}
          knownSongTitles={knownSongTitles}
          onClose={() => setGateModalTarget(null)}
          onSaveGate={handleSaveGate}
        />
      )}
    </div>
  );
});

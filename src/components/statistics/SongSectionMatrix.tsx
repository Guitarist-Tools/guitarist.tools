import { memo, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createDefaultThrashSectionPlans,
  type SongSectionItem,
  type SongSectionPlan,
} from '../../domain/roadmap';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './SongSectionMatrix.module.css';

const SPEED_OPTIONS = [0, 60, 70, 80, 90, 95, 100] as const;

/** Responsive per-song section mastery matrix tracking clean speed % and ear-verified takes. */
export const SongSectionMatrix = memo(function SongSectionMatrix() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data, upsertSongSectionPlan, deleteSongSectionPlan } = usePractice();
  const instrument = data.workspaceMode?.instrument ?? 'guitar';

  const plans = useMemo(
    () =>
      Object.values(data.songSectionPlans ?? {})
        .filter((p) => (p.instrument ?? 'guitar') === instrument)
        .sort((a, b) => a.songTitle.localeCompare(b.songTitle)),
    [data.songSectionPlans, instrument],
  );

  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [newSongTitle, setNewSongTitle] = useState('');
  const [newSectionName, setNewSectionName] = useState('');

  const activePlan =
    plans.find((p) => p.id === selectedPlanId) ?? plans[0] ?? null;

  const handleLoadStarter = () => {
    const starter = createDefaultThrashSectionPlans();
    for (const plan of Object.values(starter)) {
      upsertSongSectionPlan(plan);
    }
  };

  const handleAddSong = () => {
    const title = newSongTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const id = `plan-${Date.now().toString(36)}`;
    upsertSongSectionPlan({
      id,
      songTitle: title,
      instrument,
      updatedAtIso: nowIso,
      sections: [
        { id: `${id}-1`, name: 'Intro / Main Riff', bestCleanSpeedPct: 0, updatedAtIso: nowIso },
        { id: `${id}-2`, name: 'Verse', bestCleanSpeedPct: 0, updatedAtIso: nowIso },
        { id: `${id}-3`, name: 'Chorus', bestCleanSpeedPct: 0, updatedAtIso: nowIso },
      ],
    });
    setSelectedPlanId(id);
    setNewSongTitle('');
  };

  const updateSection = (plan: SongSectionPlan, sectionId: string, patch: Partial<SongSectionItem>) => {
    const nowIso = new Date().toISOString();
    upsertSongSectionPlan({
      ...plan,
      updatedAtIso: nowIso,
      sections: plan.sections.map((s) =>
        s.id === sectionId ? { ...s, ...patch, updatedAtIso: nowIso } : s,
      ),
    });
  };

  const handleAddSection = (plan: SongSectionPlan) => {
    const name = newSectionName.trim();
    if (!name) return;
    const nowIso = new Date().toISOString();
    upsertSongSectionPlan({
      ...plan,
      updatedAtIso: nowIso,
      sections: [
        ...plan.sections,
        {
          id: `${plan.id}-sec-${Date.now().toString(36)}`,
          name,
          bestCleanSpeedPct: 0,
          updatedAtIso: nowIso,
        },
      ],
    });
    setNewSectionName('');
  };

  const handleRemoveSection = (plan: SongSectionPlan, sectionId: string) => {
    upsertSongSectionPlan({
      ...plan,
      sections: plan.sections.filter((s) => s.id !== sectionId),
    });
  };

  return (
    <Card className={styles.card}>
      <div className={styles.header}>
        <div>
          <h3 className={styles.heading}>{t('sectionMatrix.title')}</h3>
          <p className={styles.sub}>{t('sectionMatrix.subtitle')}</p>
        </div>
        <div className={styles.addSongForm}>
          <input
            type="text"
            value={newSongTitle}
            placeholder={t('sectionMatrix.addSongPlaceholder')}
            aria-label={t('sectionMatrix.addSongPlaceholder')}
            className={styles.textInput}
            onChange={(e) => setNewSongTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddSong();
            }}
          />
          <Button variant="secondary" size="sm" icon="add" onClick={handleAddSong}>
            {t('sectionMatrix.addSong')}
          </Button>
        </div>
      </div>

      {plans.length === 0 ? (
        <div className={styles.emptyBox}>
          <p>{t('sectionMatrix.emptyBody')}</p>
          <Button variant="primary" size="sm" icon="playlist_add" onClick={handleLoadStarter}>
            {t('sectionMatrix.loadThrashStarter')}
          </Button>
        </div>
      ) : (
        <>
          <div className={styles.songTabs} role="tablist" aria-label={t('sectionMatrix.songListAria')}>
            {plans.map((plan) => {
              const avg =
                plan.sections.length > 0
                  ? Math.round(
                      plan.sections.reduce((s, item) => s + item.bestCleanSpeedPct, 0) /
                        plan.sections.length,
                    )
                  : 0;
              const isSelected = activePlan?.id === plan.id;
              return (
                <button
                  key={plan.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`${styles.songTab} ${isSelected ? styles.songTabActive : ''}`}
                  onClick={() => setSelectedPlanId(plan.id)}
                >
                  <span>{plan.songTitle}</span>
                  <span className={`${styles.songTabPct} mono-tabular`}>{avg}%</span>
                </button>
              );
            })}
          </div>

          {activePlan && (
            <div className={styles.planBody}>
              <div className={styles.planBar}>
                <div className={styles.planMeta}>
                  <strong className={styles.planTitle}>{activePlan.songTitle}</strong>
                  {activePlan.artist && <span className={styles.planArtist}>{activePlan.artist}</span>}
                  <Badge tone="neutral" className="mono-tabular">
                    {t('sectionMatrix.verifiedCount', {
                      done: activePlan.sections.filter((s) => Boolean(s.verifiedTakeAtIso)).length,
                      total: activePlan.sections.length,
                    })}
                  </Badge>
                </div>
                <div className={styles.planActions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="play_arrow"
                    onClick={() => navigate('/track-extraction')}
                  >
                    {t('sectionMatrix.openSongsStudio')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="delete"
                    aria-label={t('sectionMatrix.deleteSongAria', { song: activePlan.songTitle })}
                    onClick={() => deleteSongSectionPlan(activePlan.id)}
                  />
                </div>
              </div>

              <div
                className={styles.tableWrap}
                role="region"
                aria-label={t('sectionMatrix.tableAria', { song: activePlan.songTitle })}
              >
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">{t('sectionMatrix.colSection')}</th>
                      <th scope="col">{t('sectionMatrix.colCleanSpeed')}</th>
                      <th scope="col">{t('sectionMatrix.colVerified')}</th>
                      <th scope="col">{t('sectionMatrix.colActions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activePlan.sections.map((section) => {
                      const isVerified = Boolean(section.verifiedTakeAtIso);
                      return (
                        <tr key={section.id}>
                          <th scope="row" className={styles.sectionNameCell}>
                            {section.name}
                          </th>
                          <td data-label={t('sectionMatrix.colCleanSpeed')}>
                            <select
                              value={section.bestCleanSpeedPct}
                              aria-label={t('sectionMatrix.speedAria', { section: section.name })}
                              className={`${styles.speedSelect} mono-tabular`}
                              onChange={(e) =>
                                updateSection(activePlan, section.id, {
                                  bestCleanSpeedPct: Number(e.target.value),
                                })
                              }
                            >
                              {SPEED_OPTIONS.map((pct) => (
                                <option key={pct} value={pct}>
                                  {pct === 0 ? t('sectionMatrix.notStarted') : `${pct}%`}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td data-label={t('sectionMatrix.colVerified')}>
                            <Button
                              variant={isVerified ? 'primary' : 'secondary'}
                              size="sm"
                              icon={isVerified ? 'verified' : 'radio_button_unchecked'}
                              aria-pressed={isVerified}
                              aria-label={t('sectionMatrix.verifyAria', { section: section.name })}
                              onClick={() =>
                                updateSection(activePlan, section.id, {
                                  verifiedTakeAtIso: isVerified ? undefined : new Date().toISOString(),
                                  ...(isVerified
                                    ? {}
                                    : { bestCleanSpeedPct: Math.max(section.bestCleanSpeedPct, 100) }),
                                })
                              }
                            >
                              {t(isVerified ? 'sectionMatrix.verified' : 'sectionMatrix.markVerified')}
                            </Button>
                          </td>
                          <td data-label={t('sectionMatrix.colActions')}>
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="close"
                              aria-label={t('sectionMatrix.removeSectionAria', { section: section.name })}
                              onClick={() => handleRemoveSection(activePlan, section.id)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className={styles.addSectionRow}>
                <input
                  type="text"
                  value={newSectionName}
                  placeholder={t('sectionMatrix.addSectionPlaceholder')}
                  aria-label={t('sectionMatrix.addSectionPlaceholder')}
                  className={styles.textInput}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddSection(activePlan);
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  icon="add"
                  onClick={() => handleAddSection(activePlan)}
                >
                  {t('sectionMatrix.addSection')}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
});

import { memo, useId, useState } from 'react';
import { RHYTHM_PATTERNS } from '../../domain/rhythm';
import {
  createRoadmapGate,
  DEFAULT_ROADMAP_BUDGET,
  type PracticeRoadmap,
  type RoadmapCategoryBudget,
  type RoadmapGate,
  type RoadmapGateKind,
  type RoadmapPhase,
} from '../../domain/roadmap';
import { useI18n } from '../../i18n/useI18n';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './RoadmapBuilderModals.module.css';

interface RoadmapEditorModalProps {
  readonly open: boolean;
  readonly existingRoadmap: PracticeRoadmap | null;
  readonly onClose: () => void;
  readonly onSave: (input: {
    readonly title: string;
    readonly firstPhaseTitle: string;
    readonly budget: RoadmapCategoryBudget;
  }) => void;
}

/** Modal dialog for creating a new custom roadmap or editing an existing roadmap's title and budget. */
export const RoadmapEditorModal = memo(function RoadmapEditorModal({
  open,
  existingRoadmap,
  onClose,
  onSave,
}: RoadmapEditorModalProps) {
  const { t } = useI18n();
  const titleId = useId();
  const phaseId = useId();
  const rhythmId = useId();
  const songsId = useId();
  const fretboardId = useId();

  const initKey = open ? (existingRoadmap?.id ?? '__new__') : '__closed__';
  const [trackedKey, setTrackedKey] = useState(initKey);
  const [title, setTitle] = useState(existingRoadmap?.title ?? '');
  const [firstPhaseTitle, setFirstPhaseTitle] = useState('Phase 1');
  const [rhythmMinPct, setRhythmMinPct] = useState(
    existingRoadmap?.budget.rhythmMinPct ?? DEFAULT_ROADMAP_BUDGET.rhythmMinPct,
  );
  const [songsMinPct, setSongsMinPct] = useState(
    existingRoadmap?.budget.songsMinPct ?? DEFAULT_ROADMAP_BUDGET.songsMinPct,
  );
  const [fretboardMaxPct, setFretboardMaxPct] = useState(
    existingRoadmap?.budget.fretboardMaxPct ?? DEFAULT_ROADMAP_BUDGET.fretboardMaxPct,
  );

  if (trackedKey !== initKey) {
    setTrackedKey(initKey);
    if (open) {
      setTitle(existingRoadmap?.title ?? '');
      setFirstPhaseTitle('Phase 1');
      setRhythmMinPct(existingRoadmap?.budget.rhythmMinPct ?? DEFAULT_ROADMAP_BUDGET.rhythmMinPct);
      setSongsMinPct(existingRoadmap?.budget.songsMinPct ?? DEFAULT_ROADMAP_BUDGET.songsMinPct);
      setFretboardMaxPct(
        existingRoadmap?.budget.fretboardMaxPct ?? DEFAULT_ROADMAP_BUDGET.fretboardMaxPct,
      );
    }
  }

  const canSubmit = title.trim().length > 0;

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSave({
      title: title.trim(),
      firstPhaseTitle: firstPhaseTitle.trim() || 'Phase 1',
      budget: {
        rhythmMinPct: Math.max(0, Math.min(100, Math.round(rhythmMinPct))),
        songsMinPct: Math.max(0, Math.min(100, Math.round(songsMinPct))),
        fretboardMaxPct: Math.max(0, Math.min(100, Math.round(fretboardMaxPct))),
        leadMinPct: existingRoadmap?.budget.leadMinPct ?? DEFAULT_ROADMAP_BUDGET.leadMinPct,
      },
    });
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={existingRoadmap ? t('roadmap.editRoadmap') : t('roadmap.createRoadmap')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSubmit} onClick={handleSubmit}>
            {existingRoadmap ? t('common.save') : t('roadmap.createRoadmap')}
          </Button>
        </>
      }
    >
      <div className={styles.formStack}>
        <div className={styles.field}>
          <label htmlFor={titleId} className={styles.label}>
            {t('roadmap.roadmapTitleLabel')}
          </label>
          <input
            id={titleId}
            type="text"
            value={title}
            placeholder={t('roadmap.roadmapTitlePlaceholder')}
            className={styles.input}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSubmit();
            }}
          />
        </div>

        {!existingRoadmap && (
          <div className={styles.field}>
            <label htmlFor={phaseId} className={styles.label}>
              {t('roadmap.firstPhaseLabel')}
            </label>
            <input
              id={phaseId}
              type="text"
              value={firstPhaseTitle}
              placeholder={t('roadmap.phaseTitlePlaceholder')}
              className={styles.input}
              onChange={(e) => setFirstPhaseTitle(e.target.value)}
            />
          </div>
        )}

        <fieldset className={styles.budgetGroup}>
          <legend className={styles.legend}>{t('roadmap.weeklyTargetsLegend')}</legend>
          <div className={styles.budgetGrid}>
            <div className={styles.field}>
              <label htmlFor={rhythmId} className={styles.label}>
                {t('roadmap.rhythmMinLabel')}
              </label>
              <input
                id={rhythmId}
                type="number"
                min={0}
                max={100}
                value={rhythmMinPct}
                className={`${styles.input} mono-tabular`}
                onChange={(e) => setRhythmMinPct(Number(e.target.value) || 0)}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor={songsId} className={styles.label}>
                {t('roadmap.songsMinLabel')}
              </label>
              <input
                id={songsId}
                type="number"
                min={0}
                max={100}
                value={songsMinPct}
                className={`${styles.input} mono-tabular`}
                onChange={(e) => setSongsMinPct(Number(e.target.value) || 0)}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor={fretboardId} className={styles.label}>
                {t('roadmap.fretboardMaxLabel')}
              </label>
              <input
                id={fretboardId}
                type="number"
                min={0}
                max={100}
                value={fretboardMaxPct}
                className={`${styles.input} mono-tabular`}
                onChange={(e) => setFretboardMaxPct(Number(e.target.value) || 0)}
              />
            </div>
          </div>
        </fieldset>
      </div>
    </ModalDialog>
  );
});

interface RoadmapGateModalProps {
  readonly open: boolean;
  readonly phases: readonly RoadmapPhase[];
  readonly initialPhaseId: string;
  readonly knownSongTitles: readonly string[];
  readonly onClose: () => void;
  readonly onAddGate: (phaseId: string, gate: RoadmapGate) => void;
}

/** Modal dialog for adding an auto-tracked Rhythm BPM, Song Speed, or Manual milestone gate. */
export const RoadmapGateModal = memo(function RoadmapGateModal({
  open,
  phases,
  initialPhaseId,
  knownSongTitles,
  onClose,
  onAddGate,
}: RoadmapGateModalProps) {
  const { t } = useI18n();
  const phaseSelectId = useId();
  const patternSelectId = useId();
  const bpmInputId = useId();
  const accInputId = useId();
  const songInputId = useId();
  const songListId = useId();
  const speedInputId = useId();
  const labelInputId = useId();
  const hoursInputId = useId();

  const initKey = open ? `open:${initialPhaseId}` : 'closed';
  const [trackedKey, setTrackedKey] = useState(initKey);
  const [phaseId, setPhaseId] = useState(initialPhaseId || phases[0]?.id || '');
  const [kind, setKind] = useState<RoadmapGateKind>('exercise-bpm');
  const [patternId, setPatternId] = useState<string>(RHYTHM_PATTERNS[0]!.id);
  const [targetBpm, setTargetBpm] = useState(140);
  const [minAccuracyPct, setMinAccuracyPct] = useState(88);
  const [songTitle, setSongTitle] = useState('');
  const [targetSpeedPct, setTargetSpeedPct] = useState(100);
  const [customLabel, setCustomLabel] = useState('');
  const [effortHours, setEffortHours] = useState(4);

  if (trackedKey !== initKey) {
    setTrackedKey(initKey);
    if (open) {
      setPhaseId(initialPhaseId || phases[0]?.id || '');
      setKind('exercise-bpm');
      setPatternId(RHYTHM_PATTERNS[0]!.id);
      setTargetBpm(140);
      setMinAccuracyPct(88);
      setSongTitle('');
      setTargetSpeedPct(100);
      setCustomLabel('');
      setEffortHours(4);
    }
  }

  const activePattern = RHYTHM_PATTERNS.find((p) => p.id === patternId) ?? RHYTHM_PATTERNS[0]!;
  const autoLabel =
    kind === 'exercise-bpm'
      ? `${activePattern.title} ${targetBpm} BPM${minAccuracyPct > 0 ? ` (>= ${minAccuracyPct}%)` : ''}`
      : kind === 'song-speed'
        ? songTitle.trim()
          ? `${songTitle.trim()} (${targetSpeedPct}% speed)`
          : ''
        : '';

  const resolvedLabel = customLabel.trim() || autoLabel;
  const canSubmit =
    Boolean(phaseId) &&
    resolvedLabel.length > 0 &&
    (kind !== 'song-speed' || songTitle.trim().length > 0);

  const handleSubmit = () => {
    if (!canSubmit) return;
    const gate = createRoadmapGate({
      label: resolvedLabel,
      kind,
      exerciseId: kind === 'exercise-bpm' ? 'gallop-sync' : undefined,
      patternId: kind === 'exercise-bpm' ? patternId : undefined,
      targetBpm: kind === 'exercise-bpm' ? targetBpm : undefined,
      minAccuracyPct: kind === 'exercise-bpm' ? minAccuracyPct : undefined,
      songTitle: kind === 'song-speed' ? songTitle.trim() : undefined,
      targetSpeedPct: kind === 'song-speed' ? targetSpeedPct : undefined,
      effortHours,
    });
    onAddGate(phaseId, gate);
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={t('roadmap.addGate')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSubmit} onClick={handleSubmit}>
            {t('roadmap.addGate')}
          </Button>
        </>
      }
    >
      <div className={styles.formStack}>
        <div className={styles.field}>
          <label htmlFor={phaseSelectId} className={styles.label}>
            {t('roadmap.selectPhaseAria')}
          </label>
          <select
            id={phaseSelectId}
            value={phaseId}
            className={styles.input}
            onChange={(e) => setPhaseId(e.target.value)}
          >
            {phases.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t('roadmap.gateKindLabel')}</span>
          <div className={styles.kindRow} role="radiogroup" aria-label={t('roadmap.gateKindLabel')}>
            {(
              [
                ['exercise-bpm', 'roadmap.gateKind.exerciseBpm'],
                ['song-speed', 'roadmap.gateKind.songSpeed'],
                ['manual', 'roadmap.gateKind.manual'],
              ] as const
            ).map(([k, labelKey]) => {
              const selected = kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`${styles.kindPill} ${selected ? styles.kindPillActive : ''}`}
                  onClick={() => setKind(k)}
                >
                  {t(labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        {kind === 'exercise-bpm' && (
          <>
            <div className={styles.field}>
              <label htmlFor={patternSelectId} className={styles.label}>
                {t('roadmap.selectPatternLabel')}
              </label>
              <select
                id={patternSelectId}
                value={patternId}
                className={styles.input}
                onChange={(e) => setPatternId(e.target.value)}
              >
                {RHYTHM_PATTERNS.map((pattern) => (
                  <option key={pattern.id} value={pattern.id}>
                    {pattern.title}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor={bpmInputId} className={styles.label}>
                  {t('roadmap.targetBpmLabel')}
                </label>
                <input
                  id={bpmInputId}
                  type="number"
                  min={40}
                  max={300}
                  value={targetBpm}
                  className={`${styles.input} mono-tabular`}
                  onChange={(e) => setTargetBpm(Number(e.target.value) || 40)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor={accInputId} className={styles.label}>
                  {t('roadmap.minAccuracyLabel')}
                </label>
                <input
                  id={accInputId}
                  type="number"
                  min={0}
                  max={100}
                  value={minAccuracyPct}
                  className={`${styles.input} mono-tabular`}
                  onChange={(e) => setMinAccuracyPct(Number(e.target.value) || 0)}
                />
              </div>
            </div>
          </>
        )}

        {kind === 'song-speed' && (
          <div className={styles.twoCol}>
            <div className={styles.field}>
              <label htmlFor={songInputId} className={styles.label}>
                {t('roadmap.songTitleLabel')}
              </label>
              <input
                id={songInputId}
                type="text"
                list={songListId}
                value={songTitle}
                placeholder={t('sectionMatrix.addSongPlaceholder')}
                className={styles.input}
                onChange={(e) => setSongTitle(e.target.value)}
              />
              {knownSongTitles.length > 0 && (
                <datalist id={songListId}>
                  {knownSongTitles.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              )}
            </div>
            <div className={styles.field}>
              <label htmlFor={speedInputId} className={styles.label}>
                {t('roadmap.targetSpeedLabel')}
              </label>
              <input
                id={speedInputId}
                type="number"
                min={50}
                max={120}
                step={5}
                value={targetSpeedPct}
                className={`${styles.input} mono-tabular`}
                onChange={(e) => setTargetSpeedPct(Number(e.target.value) || 100)}
              />
            </div>
          </div>
        )}

        <div className={styles.twoCol}>
          <div className={styles.field}>
            <label htmlFor={labelInputId} className={styles.label}>
              {t('roadmap.gateDisplayLabel')}
            </label>
            <input
              id={labelInputId}
              type="text"
              value={customLabel}
              placeholder={autoLabel || t('roadmap.addGatePlaceholder')}
              className={styles.input}
              onChange={(e) => setCustomLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSubmit();
              }}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={hoursInputId} className={styles.label}>
              {t('roadmap.effortHoursLabel')}
            </label>
            <input
              id={hoursInputId}
              type="number"
              min={1}
              max={60}
              value={effortHours}
              className={`${styles.input} mono-tabular`}
              onChange={(e) => setEffortHours(Number(e.target.value) || 1)}
            />
          </div>
        </div>
      </div>
    </ModalDialog>
  );
});

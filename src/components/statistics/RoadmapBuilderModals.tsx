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
  readonly existingGate: RoadmapGate | null;
  readonly knownSongTitles: readonly string[];
  readonly onClose: () => void;
  readonly onSaveGate: (targetPhaseId: string, gate: RoadmapGate, previousPhaseId?: string) => void;
}

/** Modal dialog for adding or editing a Rhythm BPM, Song Speed, or Manual milestone gate and its progress. */
export const RoadmapGateModal = memo(function RoadmapGateModal({
  open,
  phases,
  initialPhaseId,
  existingGate,
  knownSongTitles,
  onClose,
  onSaveGate,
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
  const manualBpmId = useId();
  const manualAccId = useId();
  const manualSpeedId = useId();
  const manualDoneId = useId();

  const initKey = open ? `open:${initialPhaseId}:${existingGate?.id ?? 'new'}` : 'closed';
  const [trackedKey, setTrackedKey] = useState(initKey);
  const [phaseId, setPhaseId] = useState(initialPhaseId || phases[0]?.id || '');
  const [kind, setKind] = useState<RoadmapGateKind>(existingGate?.kind ?? 'exercise-bpm');
  const [patternId, setPatternId] = useState<string>(
    existingGate?.patternId ?? RHYTHM_PATTERNS[0]!.id,
  );
  const [targetBpm, setTargetBpm] = useState(existingGate?.targetBpm ?? 140);
  const [minAccuracyPct, setMinAccuracyPct] = useState(existingGate?.minAccuracyPct ?? 88);
  const [songTitle, setSongTitle] = useState(existingGate?.songTitle ?? '');
  const [targetSpeedPct, setTargetSpeedPct] = useState(existingGate?.targetSpeedPct ?? 100);
  const [customLabel, setCustomLabel] = useState(existingGate?.label ?? '');
  const [effortHours, setEffortHours] = useState(existingGate?.effortHours ?? 4);
  const [manualBpmText, setManualBpmText] = useState(
    existingGate?.manualBpm !== undefined ? String(existingGate.manualBpm) : '',
  );
  const [manualAccText, setManualAccText] = useState(
    existingGate?.manualAccuracyPct !== undefined ? String(existingGate.manualAccuracyPct) : '',
  );
  const [manualSpeedText, setManualSpeedText] = useState(
    existingGate?.manualSpeedPct !== undefined ? String(existingGate.manualSpeedPct) : '',
  );
  const [manualCompleted, setManualCompleted] = useState(Boolean(existingGate?.completed));

  if (trackedKey !== initKey) {
    setTrackedKey(initKey);
    if (open) {
      setPhaseId(initialPhaseId || phases[0]?.id || '');
      setKind(existingGate?.kind ?? 'exercise-bpm');
      setPatternId(existingGate?.patternId ?? RHYTHM_PATTERNS[0]!.id);
      setTargetBpm(existingGate?.targetBpm ?? 140);
      setMinAccuracyPct(existingGate?.minAccuracyPct ?? 88);
      setSongTitle(existingGate?.songTitle ?? '');
      setTargetSpeedPct(existingGate?.targetSpeedPct ?? 100);
      setCustomLabel(existingGate?.label ?? '');
      setEffortHours(existingGate?.effortHours ?? 4);
      setManualBpmText(existingGate?.manualBpm !== undefined ? String(existingGate.manualBpm) : '');
      setManualAccText(
        existingGate?.manualAccuracyPct !== undefined ? String(existingGate.manualAccuracyPct) : '',
      );
      setManualSpeedText(
        existingGate?.manualSpeedPct !== undefined ? String(existingGate.manualSpeedPct) : '',
      );
      setManualCompleted(Boolean(existingGate?.completed));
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

  const parseOptionalNumber = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const handleSubmit = () => {
    if (!canSubmit) return;
    const gate = createRoadmapGate({
      id: existingGate?.id,
      label: resolvedLabel,
      kind,
      exerciseId: kind === 'exercise-bpm' ? 'gallop-sync' : undefined,
      patternId: kind === 'exercise-bpm' ? patternId : undefined,
      targetBpm: kind === 'exercise-bpm' ? targetBpm : undefined,
      minAccuracyPct: kind === 'exercise-bpm' ? minAccuracyPct : undefined,
      manualBpm: kind === 'exercise-bpm' ? parseOptionalNumber(manualBpmText) : undefined,
      manualAccuracyPct: kind === 'exercise-bpm' ? parseOptionalNumber(manualAccText) : undefined,
      songTitle: kind === 'song-speed' ? songTitle.trim() : undefined,
      targetSpeedPct: kind === 'song-speed' ? targetSpeedPct : undefined,
      manualSpeedPct: kind === 'song-speed' ? parseOptionalNumber(manualSpeedText) : undefined,
      completed: kind === 'manual' ? manualCompleted : undefined,
      effortHours,
    });
    onSaveGate(phaseId, gate, existingGate ? initialPhaseId : undefined);
    onClose();
  };

  const hasProgressOverride =
    (kind === 'exercise-bpm' && (manualBpmText.trim() !== '' || manualAccText.trim() !== '')) ||
    (kind === 'song-speed' && manualSpeedText.trim() !== '');

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={existingGate ? t('roadmap.editGate') : t('roadmap.addGate')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSubmit} onClick={handleSubmit}>
            {existingGate ? t('common.save') : t('roadmap.addGate')}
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

        <fieldset className={styles.budgetGroup}>
          <legend className={styles.legend}>{t('roadmap.progressSectionLegend')}</legend>
          {kind === 'song-speed' && (
            <div className={styles.progressRow}>
              <div className={styles.field}>
                <label htmlFor={manualSpeedId} className={styles.label}>
                  {t('roadmap.currentSpeedLabel')}
                </label>
                <input
                  id={manualSpeedId}
                  type="number"
                  min={0}
                  max={125}
                  step={5}
                  value={manualSpeedText}
                  placeholder={t('roadmap.autoPlaceholder')}
                  className={`${styles.input} mono-tabular`}
                  onChange={(e) => setManualSpeedText(e.target.value)}
                />
              </div>
              {hasProgressOverride && (
                <Button variant="ghost" size="sm" onClick={() => setManualSpeedText('')}>
                  {t('roadmap.useAutoProgress')}
                </Button>
              )}
            </div>
          )}

          {kind === 'exercise-bpm' && (
            <>
              <div className={styles.twoCol}>
                <div className={styles.field}>
                  <label htmlFor={manualBpmId} className={styles.label}>
                    {t('roadmap.currentBpmLabel')}
                  </label>
                  <input
                    id={manualBpmId}
                    type="number"
                    min={0}
                    max={300}
                    value={manualBpmText}
                    placeholder={t('roadmap.autoPlaceholder')}
                    className={`${styles.input} mono-tabular`}
                    onChange={(e) => setManualBpmText(e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor={manualAccId} className={styles.label}>
                    {t('roadmap.currentAccuracyLabel')}
                  </label>
                  <input
                    id={manualAccId}
                    type="number"
                    min={0}
                    max={100}
                    value={manualAccText}
                    placeholder={t('roadmap.autoPlaceholder')}
                    className={`${styles.input} mono-tabular`}
                    onChange={(e) => setManualAccText(e.target.value)}
                  />
                </div>
              </div>
              {hasProgressOverride && (
                <div className={styles.resetAutoWrap}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setManualBpmText('');
                      setManualAccText('');
                    }}
                  >
                    {t('roadmap.useAutoProgress')}
                  </Button>
                </div>
              )}
            </>
          )}

          {kind === 'manual' && (
            <label htmlFor={manualDoneId} className={styles.checkboxRow}>
              <input
                id={manualDoneId}
                type="checkbox"
                checked={manualCompleted}
                onChange={(e) => setManualCompleted(e.target.checked)}
              />
              <span>{t('roadmap.markDone')}</span>
            </label>
          )}
        </fieldset>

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

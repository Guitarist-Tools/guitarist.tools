import { useId, useState } from 'react';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { getSeparationModelSubtitle } from '../../tracks/separationModes';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { SeparationMode, TrackJobRecord } from '../../tracks/types';
import { Badge, Button, ModalDialog } from '../ui/Primitives';
import { SeparationTradeoffsTooltip } from './SeparationTradeoffsTooltip';
import styles from './ReseparateTrackModal.module.css';

interface ReseparateTrackModalProps {
  readonly job: TrackJobRecord | null;
  readonly supportsSixStemRoformer?: boolean;
  readonly initialError?: string | null;
  readonly onClose: () => void;
  readonly onConfirm: (jobId: string, mode: SeparationMode) => Promise<void>;
}

interface ReseparateModeOption {
  readonly value: SeparationMode;
  readonly titleKey: TranslationKey;
  readonly detailKey: TranslationKey;
  readonly recommended?: boolean;
}

const SIX_STEM_ROFORMER_OPTIONS: readonly ReseparateModeOption[] = [
  {
    value: 'ultra_roformer_6s',
    titleKey: 'songs.modeRoformerSixStemTitle',
    detailKey: 'songs.roformerSixStemDetail',
    recommended: true,
  },
  {
    value: 'max_roformer_ensemble',
    titleKey: 'songs.modeMaxRoformerTitle',
    detailKey: 'songs.maxRoformerDetail',
  },
];

const LEGACY_ROFORMER_OPTIONS: readonly ReseparateModeOption[] = [
  {
    value: 'ultra_roformer',
    titleKey: 'songs.modeRoformerTitle',
    detailKey: 'songs.roformerDetail',
    recommended: true,
  },
];

const STANDARD_RESEPARATE_OPTIONS: readonly ReseparateModeOption[] = [
  {
    value: 'ensemble',
    titleKey: 'songs.modeEnsembleTitle',
    detailKey: 'songs.ensembleDetail',
  },
  {
    value: 'fast_6stem',
    titleKey: 'songs.modeFastTitle',
    detailKey: 'songs.fastDetail',
  },
];

function defaultTargetMode(
  currentMode: SeparationMode,
  supportsSixStemRoformer: boolean,
): SeparationMode {
  if (!supportsSixStemRoformer) {
    return currentMode === 'ultra_roformer' ? 'ensemble' : 'ultra_roformer';
  }
  if (currentMode === 'ultra_roformer_6s') return 'max_roformer_ensemble';
  return 'ultra_roformer_6s';
}

interface ReseparateTrackDialogBodyProps {
  readonly job: TrackJobRecord;
  readonly supportsSixStemRoformer: boolean;
  readonly initialError: string | null;
  readonly onClose: () => void;
  readonly onConfirm: (jobId: string, mode: SeparationMode) => Promise<void>;
}

function ReseparateTrackDialogBody({
  job,
  supportsSixStemRoformer,
  initialError,
  onClose,
  onConfirm,
}: ReseparateTrackDialogBodyProps) {
  const { t } = useI18n();
  const groupName = useId();
  const options = [
    ...(supportsSixStemRoformer ? SIX_STEM_ROFORMER_OPTIONS : LEGACY_ROFORMER_OPTIONS),
    ...STANDARD_RESEPARATE_OPTIONS,
  ];
  const [selectedMode, setSelectedMode] = useState<SeparationMode>(() =>
    defaultTargetMode(job.mode, supportsSixStemRoformer),
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(() => initialError);

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await onConfirm(job.id, selectedMode);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('songs.reseparateFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open
      title={t('songs.reseparateTitle', { title: getTrackDisplayMetadata(job).title })}
      onClose={submitting ? () => {} : onClose}
      dismissible={!submitting}
      footer={
        <>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            icon="auto_awesome"
            autoFocus
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            {submitting ? t('songs.reseparating') : t('songs.reseparateConfirm')}
          </Button>
        </>
      }
    >
      <p className={styles.intro}>{t('songs.reseparateHint')}</p>

      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel}>{t('songs.separationModel')}</span>
        <SeparationTradeoffsTooltip supportsSixStemRoformer={supportsSixStemRoformer} />
      </div>

      <div className={styles.optionList} role="radiogroup" aria-label={t('songs.separationModel')}>
        {options.map((option) => {
          const isActive = selectedMode === option.value;
          const isCurrent = job.mode === option.value;
          return (
            <label
              key={option.value}
              className={`${styles.optionCard} ${isActive ? styles.optionCardActive : ''}`}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                checked={isActive}
                disabled={submitting}
                onChange={() => setSelectedMode(option.value)}
              />
              <span className={styles.optionCopy}>
                <span className={styles.optionHeading}>
                  <strong>{t(option.titleKey)}</strong>
                  {option.recommended && <Badge tone="accent">{t('songs.recommendedBadge')}</Badge>}
                  {isCurrent && <Badge tone="neutral">{t('songs.currentModelBadge')}</Badge>}
                </span>
                <span className={styles.optionModelSubtitle}>
                  {getSeparationModelSubtitle(option.value)}
                </span>
                <small>{t(option.detailKey)}</small>
              </span>
            </label>
          );
        })}
      </div>

      {errorMessage && (
        <div role="alert" className={styles.errorBox}>
          <span className="material-symbols-outlined" aria-hidden="true">
            error
          </span>
          <span>{errorMessage}</span>
        </div>
      )}
    </ModalDialog>
  );
}

/** Modal dialog for re-separating an existing track in place with a different model. */
export function ReseparateTrackModal({
  job,
  supportsSixStemRoformer = true,
  initialError = null,
  onClose,
  onConfirm,
}: ReseparateTrackModalProps) {
  if (!job) return null;
  return (
    <ReseparateTrackDialogBody
      key={`${job.id}:${job.mode}:${supportsSixStemRoformer}:${initialError ?? ''}`}
      job={job}
      supportsSixStemRoformer={supportsSixStemRoformer}
      initialError={initialError}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

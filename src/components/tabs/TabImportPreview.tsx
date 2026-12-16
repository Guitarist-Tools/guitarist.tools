import type { VectorPdfPreview } from '../../audio/pdfTabImporter';
import { PROVIDER_NAME, type TabProvider } from '../../audio/tabImport/tabAiTransport';
import type { TabTuningDetection } from '../../audio/tabImport/tabTuningDetection';
import type { SavedTuning } from '../../domain/savedTunings';
import {
  formatTuningSummary, getTuningStringsLowToHigh, sameTuning, type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { useSavedTunings } from '../../state/practiceContext';
import { Button } from '../ui/Primitives';
import styles from './UploadTabModal.module.css';

interface Props {
  detection?: TabTuningDetection;
  readBy?: TabProvider;
  conflict: boolean;
  onUseSuggestion: () => void;
  checkingScore: boolean;
  vector?: VectorPdfPreview;
  provider?: TabProvider;
  hasProviders?: boolean;
  forceAi?: boolean;
  canRetryWithAi?: boolean;
  onRetryWithAi?: () => void;
}

function describeTuning(tuning: GuitarTuningConfig, savedTunings?: readonly SavedTuning[]) {
  const hasKnownName =
    tuning.presetId !== 'custom' ||
    Boolean(savedTunings?.some(entry => sameTuning(entry.tuning, tuning)));
  return hasKnownName
    ? formatTuningSummary(tuning, savedTunings)
    : getTuningStringsLowToHigh(tuning).map(string => string.label).join(' ');
}

// Group consecutive bars so a long passage stays readable on a phone.
function ranges(numbers: readonly number[]) {
  const parts = [];
  for (let i = 0; i < numbers.length; i++) {
    const first = numbers[i]!;
    while (i + 1 < numbers.length && numbers[i + 1] === numbers[i]! + 1) i++;
    parts.push(first === numbers[i] ? String(first) : first + '–' + numbers[i]);
  }
  return parts.join(', ');
}

export function TabImportPreview({
  detection,
  readBy,
  conflict,
  onUseSuggestion,
  checkingScore,
  vector,
  provider,
  hasProviders,
  forceAi = false,
  canRetryWithAi = false,
  onRetryWithAi,
}: Props) {
  const { t } = useI18n();
  const savedTunings = useSavedTunings();
  const source = [
    detection?.sourcePage && t('tabs.sourcePage', { page: detection.sourcePage }),
    detection?.source === 'header' && t('tabs.tuningHeader'),
    detection?.source === 'labels' && t('tabs.stringLabels'),
    readBy && t('tabs.aiHeader', { provider: PROVIDER_NAME[readBy] }),
  ].filter(Boolean).join(' · ');
  const result = vector?.result;
  const review = result?.vectorDiagnostics;
  const count = detection?.stringCount;
  const tuning = detection?.tuning;
  const hasStringCountConflict = Boolean(count && vector && count !== vector.tuning.stringCount);
  const hasFlaggedScore = Boolean(
    result &&
      review &&
      (review.irregularGridBars.length > 0 || review.uncertainLayoutPages.length > 0),
  );
  const showUseSuggestion = Boolean(tuning && conflict);
  const showRetryWithAi = Boolean(
    !forceAi &&
      provider &&
      onRetryWithAi &&
      (hasFlaggedScore || Boolean(result && conflict)),
  );

  return (
    <div className={styles.preview}>
      <div
        role="status"
        aria-live="polite"
        aria-label={t('tabs.details')}
        className={styles.evidence}
      >
        {!detection ? (
          <p>{t('tabs.checkTuning')}</p>
        ) : (
          <>
            {tuning && (
              <p>
                <strong>{t('tabs.detectedTuning', { tuning: describeTuning(tuning, savedTunings) })}</strong>
              </p>
            )}
            {source && (
              <p>
                {source}
                {detection.candidate && ' · ' + describeTuning(detection.candidate, savedTunings)}
              </p>
            )}
            {!tuning && count && <p>{t('tabs.detectedLines', { count })}</p>}
            {!tuning && !count && !conflict && <p>{t('tabs.unknownTuning')}</p>}
            {conflict && <p className={styles.caution}>{t('tabs.tuningConflict')}</p>}
          </>
        )}
        {checkingScore && <p>{t('tabs.checkScore')}</p>}
        {result && review && (
          <>
            <p>{t('study.bars')} · {result.bars.length} · {t('tabs.estimatedTiming')}</p>
            {review.irregularGridBars.length > 0 && (
              <p className={styles.caution}>{t('tabs.checkBars', { bars: ranges(review.irregularGridBars) })}</p>
            )}
            {review.uncertainLayoutPages.length > 0 && (
              <p className={styles.caution}>{t('tabs.checkPages', { pages: ranges(review.uncertainLayoutPages) })}</p>
            )}
          </>
        )}
        {vector && !result && !hasStringCountConflict && (
          <p className={styles.caution}>
            {provider
              ? t('tabs.vectorFallback', { provider: PROVIDER_NAME[provider] })
              : t(hasProviders ? 'tabs.offlineFailed' : 'ui.geminiRequired')}
          </p>
        )}
      </div>
      {(showUseSuggestion || showRetryWithAi) && (
        <div className={styles.previewActions}>
          {showUseSuggestion && (
            <Button size="sm" onClick={onUseSuggestion}>{t('tabs.useSuggestion')}</Button>
          )}
          {showRetryWithAi && provider && (
            <Button
              variant="secondary"
              size="sm"
              icon="auto_awesome"
              disabled={!canRetryWithAi}
              title={t('tabs.retryWithAiTitle', { provider: PROVIDER_NAME[provider] })}
              onClick={onRetryWithAi}
            >
              {t('tabs.retryWithAi')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

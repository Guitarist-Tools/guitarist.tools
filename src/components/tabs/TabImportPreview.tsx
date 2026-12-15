import type { VectorPdfPreview } from '../../audio/pdfTabImporter';
import { PROVIDER_NAME, type TabProvider } from '../../audio/tabImport/tabAiTransport';
import type { TabTuningDetection } from '../../audio/tabImport/tabTuningDetection';
import {
  formatTuningSummary, getTuningStringsLowToHigh, type GuitarTuningConfig,
} from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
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
}

function describeTuning(tuning: GuitarTuningConfig) {
  return tuning.presetId === 'custom'
    ? getTuningStringsLowToHigh(tuning).map(string => string.label).join(' ')
    : formatTuningSummary(tuning);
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
  detection, readBy, conflict, onUseSuggestion, checkingScore, vector, provider,
}: Props) {
  const { t } = useI18n();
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
                <strong>{t('tabs.detectedTuning', { tuning: describeTuning(tuning) })}</strong>
              </p>
            )}
            {source && (
              <p>
                {source}
                {detection.candidate && ' · ' + describeTuning(detection.candidate)}
              </p>
            )}
            {!tuning && count && <p>{t('tabs.detectedLines', { count })}</p>}
            {!tuning && !count && !conflict && <p>{t('tabs.unknownTuning')}</p>}
            {conflict && <p className={styles.caution}>{t('tabs.tuningConflict')}</p>}
          </>
        )}
        {checkingScore && <span>{t('tabs.checkScore')}</span>}
        {result && review && (
          <>
            <span>{t('study.bars')} · {result.bars.length} · {t('tabs.estimatedTiming')}</span>
            {review.irregularGridBars.length > 0 && (
              <span className={styles.caution}>{t('tabs.checkBars', { bars: ranges(review.irregularGridBars) })}</span>
            )}
            {review.uncertainLayoutPages.length > 0 && (
              <span className={styles.caution}>{t('tabs.checkPages', { pages: ranges(review.uncertainLayoutPages) })}</span>
            )}
          </>
        )}
        {vector && !result && provider && (
          <span className={styles.caution}>{t('tabs.vectorFallback', { provider: PROVIDER_NAME[provider] })}</span>
        )}
      </div>
      {tuning && conflict && (
        <Button size="sm" onClick={onUseSuggestion}>{t('tabs.useSuggestion')}</Button>
      )}
    </div>
  );
}

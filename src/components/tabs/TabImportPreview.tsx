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
}

function describeTuning(tuning: GuitarTuningConfig) {
  return tuning.presetId === 'custom'
    ? getTuningStringsLowToHigh(tuning).map(string => string.label).join(' ')
    : formatTuningSummary(tuning);
}

export function TabImportPreview({
  detection, readBy, conflict, onUseSuggestion,
}: Props) {
  const { t } = useI18n();
  const source = [
    detection?.sourcePage && t('tabs.sourcePage', { page: detection.sourcePage }),
    detection?.source === 'header' && t('tabs.tuningHeader'),
    detection?.source === 'labels' && t('tabs.stringLabels'),
    readBy && t('tabs.aiHeader', { provider: PROVIDER_NAME[readBy] }),
  ].filter(Boolean).join(' · ');
  const count = detection?.stringCount;
  const tuning = detection?.tuning;

  return (
    <div className={styles.preview}>
      <div role="status" aria-live="polite" className={styles.evidence}>
        {!detection ? t('tabs.checkTuning') : (
          <>
            {tuning && <strong>{t('tabs.detectedTuning', { tuning: describeTuning(tuning) })}</strong>}
            {source && <span>{source}{detection.candidate && ' · ' + describeTuning(detection.candidate)}</span>}
            {!tuning && count && <span>{t('tabs.detectedLines', { count })}</span>}
            {!tuning && !count && !conflict && <span>{t('tabs.unknownTuning')}</span>}
            {conflict && <span className={styles.caution}>{t('tabs.tuningConflict')}</span>}
          </>
        )}
      </div>
      {tuning && conflict && (
        <Button size="sm" onClick={onUseSuggestion}>{t('tabs.useSuggestion')}</Button>
      )}
    </div>
  );
}

import { METRONOME_BPM_RANGE } from '../../domain/studioMetronome';
import { useI18n } from '../../i18n/useI18n';
import { MetronomeTempoControls } from '../metronome/MetronomeTempoControls';
import { BpmInput } from '../tabs/BpmInput';
import styles from './TrainerTempoInput.module.css';

interface TrainerTempoInputProps {
  bpm: number;
  onBpmChange: (bpm: number) => void;
  disabled?: boolean;
}

export function TrainerTempoInput({ bpm, onBpmChange, disabled }: TrainerTempoInputProps) {
  const { t } = useI18n();
  return (
    <MetronomeTempoControls
      bpm={bpm}
      onBpmChange={onBpmChange}
      disabled={disabled}
      readout={
        <fieldset className={styles.tempo} disabled={disabled}>
          <span aria-hidden="true">♩ =</span>
          <BpmInput
            ariaLabel={`${t('common.tempo')} (BPM)`}
            value={bpm}
            onChange={onBpmChange}
            {...METRONOME_BPM_RANGE}
          />
          <span>BPM</span>
        </fieldset>
      }
    />
  );
}

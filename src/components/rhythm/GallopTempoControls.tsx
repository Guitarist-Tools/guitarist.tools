import { GALLOP_BPM_RAMP_BOUNDS } from '../../domain/speedRamp';
import { useI18n } from '../../i18n/useI18n';
import { MetronomeTempoControls } from '../metronome/MetronomeTempoControls';

interface GallopTempoControlsProps {
  bpm: number;
  onBpmChange: (bpm: number) => void;
}

export function GallopTempoControls({ bpm, onBpmChange }: GallopTempoControlsProps) {
  const { t } = useI18n();
  return (
    <>
      <MetronomeTempoControls bpm={bpm} bounds={GALLOP_BPM_RAMP_BOUNDS} onBpmChange={onBpmChange} />
      <input
        type="range"
        min={GALLOP_BPM_RAMP_BOUNDS.min}
        max={GALLOP_BPM_RAMP_BOUNDS.max}
        value={bpm}
        aria-label={`${t('common.tempo')} (BPM)`}
        onChange={(e) => onBpmChange(Number(e.target.value))}
      />
    </>
  );
}

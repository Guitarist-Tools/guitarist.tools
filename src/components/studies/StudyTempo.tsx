import type { Fraction } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import styles from './Study.module.css';

// The beat unit is independent of the score's meter and playback speed.
function tempoMark([n, d]: Fraction) {
  switch (n / d) {
    case 1/2: return '𝅗𝅥';
    case 1/4: return '♩';
    case 1/8: return '♪';
    case 1/16: return '𝅘𝅥𝅯';
    case 3/4: return '𝅗𝅥.';
    case 3/8: return '♩.';
    case 3/16: return '♪.';
    case 3/32: return '𝅘𝅥𝅯.';
    default: return n + '/' + d;
  }
}

interface Props {
  beat: Fraction;
  value: number;
  disabled: boolean;
  onChange: (bpm: number) => void;
}

export function StudyTempo({ beat, value, disabled, onChange }: Props) {
  const { t } = useI18n();
  return <label className={styles.tempo}>
    <span aria-hidden="true">{tempoMark(beat)} =</span>
    <input type="number" min={20} max={400} disabled={disabled} value={value || ''}
      aria-label={t('common.tempo') + ' · ' + beat.join('/')}
      onChange={e => onChange(e.currentTarget.valueAsNumber || 0)}
      onBlur={() => onChange(Math.max(20, Math.min(400, Math.round(value))))} />
    BPM
  </label>;
}

import { CLAVE_SOUNDS, type MetronomeSound } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { metronomeFrame, metronomeWeight } from './metronomeIcon';
import styles from './MetronomeDeck.module.css';

export function MetronomeIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={metronomeFrame} />
      <path d={metronomeWeight} strokeWidth="3" />
    </svg>
  );
}

interface SoundPickerProps {
  value: MetronomeSound;
  accentSound?: MetronomeSound;
  onChange: (sound: MetronomeSound, accentSound?: MetronomeSound) => void;
  disabled?: boolean;
}

export function MetronomeSoundPicker({ value, accentSound, onChange, disabled }: SoundPickerProps) {
  const { t } = useI18n();
  const labels: Record<MetronomeSound, string> = {
    woodblock: t('metronome.wood'),
    synth: t('metronome.click'),
    cowbell: t('metronome.bell'),
    'clave-warm': t('metronome.claveWarm'),
    'clave-low': t('metronome.claveLow'),
    'clave-african': t('metronome.claveAfrican'),
    'clave-meinl': 'Meinl',
  };
  const option = (sound: MetronomeSound) => <option key={sound} value={sound}>{labels[sound]}</option>;
  const choices = <>
    {option('woodblock')}
    {option('synth')}
    {option('cowbell')}
    <optgroup label={t('metronome.clave')}>{CLAVE_SOUNDS.map(option)}</optgroup>
  </>;
  return (
    <div className={styles.soundPicker} role="group" aria-label={t('metronome.sound')}>
      <label>
        <span>{t('metronome.normal')}</span>
        <select value={value} disabled={disabled}
          onChange={event => onChange(event.target.value as MetronomeSound, accentSound)}>
          {choices}
        </select>
      </label>
      <label>
        <span>{t('metronome.accent')}</span>
        <select value={accentSound ?? ''} disabled={disabled}
          onChange={event => onChange(value, event.target.value ? event.target.value as MetronomeSound : undefined)}>
          <option value="">{t('metronome.sameAsNormal')}</option>
          {choices}
        </select>
      </label>
    </div>
  );
}

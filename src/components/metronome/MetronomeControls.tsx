import { useState } from 'react';
import { CLAVE_SOUNDS, type MetronomeSound } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { SegmentedControl } from '../ui/Primitives';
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
  onChange: (sound: MetronomeSound) => void;
  disabled?: boolean;
}

export function MetronomeSoundPicker({ value, onChange, disabled }: SoundPickerProps) {
  const { t } = useI18n();
  const activeClave = CLAVE_SOUNDS.find(sound => sound === value);
  const [lastClave, setLastClave] = useState<(typeof CLAVE_SOUNDS)[number]>('clave-warm');
  return (
    <div className={styles.soundPicker}>
      <SegmentedControl<MetronomeSound>
        ariaLabel={t('metronome.sound')}
        options={[
          { value: 'woodblock', label: t('metronome.wood') },
          { value: 'synth', label: t('metronome.click') },
          { value: 'cowbell', label: t('metronome.bell') },
          { value: activeClave ?? lastClave, label: t('metronome.clave') },
        ]}
        value={value}
        disabled={disabled}
        onChange={next => {
          if (next === value) return;
          if (activeClave) setLastClave(activeClave);
          onChange(next);
        }}
      />
      {activeClave && (
        <SegmentedControl<MetronomeSound>
          ariaLabel={t('metronome.claveTone')}
          options={[
            { value: 'clave-warm', label: t('metronome.claveWarm') },
            { value: 'clave-low', label: t('metronome.claveLow') },
            { value: 'clave-african', label: t('metronome.claveAfrican') },
            { value: 'clave-meinl', label: 'Meinl' },
          ]}
          value={activeClave}
          disabled={disabled}
          onChange={next => { if (next !== value) onChange(next); }}
        />
      )}
    </div>
  );
}

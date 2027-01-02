import type { MetronomeSound } from '../../domain/types';
import type { TranslateFn } from '../../i18n/useI18n';

export function metronomeSoundLabel(sound: MetronomeSound, t: TranslateFn) {
  switch (sound) {
    case 'woodblock': return t('metronome.wood');
    case 'synth': return t('metronome.click');
    case 'cowbell': return t('metronome.bell');
    case 'clave-warm': return t('metronome.claveWarm');
    case 'clave-low': return t('metronome.claveLow');
    case 'clave-african': return t('metronome.claveAfrican');
    case 'clave-meinl': return 'Meinl';
  }
}

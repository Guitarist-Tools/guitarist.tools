import type { ChordShape, ChordSpec } from '../../domain/chordVoicings';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { identifyVoicingFamilies } from '../../domain/voicingFamily';
import { useI18n } from '../../i18n/useI18n';

export function VoicingFamily({ chord, tuning, frets }: {
  chord: ChordSpec;
  tuning: GuitarTuningConfig;
  frets: ChordShape['frets'];
}) {
  const { t } = useI18n();
  const families = identifyVoicingFamilies(chord, tuning, frets);
  if (!families.length) return null;
  const labels = families.map((family) => family.kind === 'shell' && family.extensions.length
    ? t('chords.editor.extendedShell', { extensions: family.extensions.join(', ') })
    : t(`chords.editor.${family.kind}`));
  return <span>{labels.join(' · ')}</span>;
}

import { useId } from 'react';
import type { FretNoteGetter } from '../../domain/caged';
import { scaleForMode, type ChordScaleSelection } from '../../domain/chordSequence';
import { formatChordNote, type ChordSpec } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import { SCALE_FAMILIES, formatPitchClassName, resolveHarmonicCollection } from '../../domain/scaleCatalog';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Fretboard } from '../fretboard/Fretboard';
import styles from './ChordScaleOverlay.module.css';

interface ChordScaleOverlayProps {
  readonly value: ChordScaleSelection | null;
  readonly onChange: (overlay: ChordScaleSelection | null) => void;
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly tuning: GuitarTuningConfig;
  readonly frets: readonly (number | null)[] | null;
  readonly leftHanded?: boolean;
  readonly numFrets?: number;
}

/** Optional per-chord scale overlay rendered on a tuning-aware fretboard with ringed chord stops. */
export function ChordScaleOverlay({
  value,
  onChange,
  chord,
  accidentalStyle,
  tuning,
  frets,
  leftHanded,
  numFrets,
}: ChordScaleOverlayProps) {
  const { t } = useI18n();
  const familyId = useId();
  const rootId = useId();
  const modeId = useId();
  const scale = value && resolveHarmonicCollection(value, accidentalStyle);
  const modalRoot = scale?.rootPc ?? chord.rootPc;
  const fretted = frets?.filter((fret): fret is number => fret !== null && fret > 0) ?? [];

  const getNote: FretNoteGetter = (stringIndex, fret, midi) => {
    const pitch = midi % 12;
    const played = frets?.[stringIndex] === fret;
    if (!scale || (!played && !scale.pitchClassSet.has(pitch))) return null;
    const label = scale.noteNameByPc.get(pitch) ?? formatChordNote(pitch, accidentalStyle, chord);
    return {
      label,
      title: [
        t('chords.overlay.note', { index: stringIndex + 1, fret, note: label }),
        ...(played ? [t('chords.overlay.shape')] : []),
      ].join(' · '),
      variant: pitch === scale.rootPc ? 'root' : 'scale',
      isPentatonic: false,
      isChordTone: played,
    };
  };

  return (
    <section className={styles.panel} aria-label={t('chords.overlay.title')}>
      <h2>{t('chords.overlay.title')}</h2>
      <div className={styles.fields}>
        <label htmlFor={familyId}>
          {t('explorer.family')}
          <select
            id={familyId}
            value={value?.family ?? ''}
            onChange={(event) => {
              const family = Object.values(SCALE_FAMILIES).find((entry) => entry.id === event.target.value);
              onChange(family ? scaleForMode(modalRoot, family.id, 1) : null);
            }}
          >
            <option value="">{t('common.off')}</option>
            {Object.values(SCALE_FAMILIES).map((family) => (
              <option key={family.id} value={family.id}>{family.label}</option>
            ))}
          </select>
        </label>
        {value && (
          <>
            <label htmlFor={rootId}>
              {t('tools.scale')} · {t('fretboard.root')}
              <select
                id={rootId}
                value={modalRoot}
                onChange={(event) => onChange(scaleForMode(Number(event.target.value), value.family, value.modeDegree))}
              >
                {Array.from({ length: 12 }, (_, pc) => (
                  <option key={pc} value={pc}>
                    {pc === modalRoot && scale ? scale.rootName : formatPitchClassName(pc, accidentalStyle)}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor={modeId}>
              {t('explorer.mode')}
              <select
                id={modeId}
                value={value.modeDegree}
                onChange={(event) => {
                  const mode = SCALE_FAMILIES[value.family].modes.find(
                    ({ degree }) => degree === Number(event.target.value),
                  );
                  if (mode) onChange(scaleForMode(modalRoot, value.family, mode.degree));
                }}
              >
                {SCALE_FAMILIES[value.family].modes.map((mode) => (
                  <option key={mode.degree} value={mode.degree}>{mode.name}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {scale && (
        <>
          <div className={styles.caption}>
            <strong>{scale.displayTitle}</strong>
            {scale.parentTitle && <span>{scale.parentTitle}</span>}
          </div>
          <Fretboard
            tuning={tuning}
            getNote={getNote}
            ariaLabel={t('chords.overlay.board', { scale: scale.displayTitle })}
            leftHanded={leftHanded}
            numFrets={numFrets}
            focusFret={fretted.length ? Math.min(...fretted) : undefined}
          />
          {frets && <small className={styles.legend}>{t('chords.overlay.legend')}</small>}
        </>
      )}
    </section>
  );
}

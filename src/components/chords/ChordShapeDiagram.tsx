import {
  CHORD_NOTE_NAMES,
  computeFretWindow,
  formatFretTab,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import { getTuningStringsLowToHigh, type GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { VoicingFamily } from './VoicingFamily';
import styles from './ChordEditor.module.css';

type Frets = ChordShape['frets'];

interface ChordShapeDiagramProps {
  readonly frets: Frets;
  readonly tuning: GuitarTuningConfig;
  readonly symbol: string;
  readonly greeneLabel?: string;
  readonly chord: ChordSpec;
  readonly leftHanded: boolean;
}

/** Accessible tabular chord diagram showing open, muted, and fretted string positions. */
export function ChordShapeDiagram({
  frets,
  tuning,
  symbol,
  greeneLabel,
  chord,
  leftHanded,
}: ChordShapeDiagramProps) {
  const { t } = useI18n();
  const strings = getTuningStringsLowToHigh(tuning);
  if (leftHanded) strings.reverse();
  const { start, rows: rowCount } = computeFretWindow(frets);
  const rows = Array.from({ length: rowCount }, (_, i) => i + start);
  const sounding = strings.flatMap(({ midi, stringIndex }) => {
    const fret = frets[stringIndex];
    return fret == null ? [] : [midi + fret];
  });
  const bass = Math.min(...sounding);

  return (
    <figure className={styles.diagram}>
      <table aria-label={t('chords.editor.diagram', { symbol })}>
        <thead>
          <tr>
            <td />
            {strings.map((string) => (
              <th
                key={string.stringIndex}
                scope="col"
                aria-label={t('chords.editor.string', { index: string.stringIndex + 1, note: string.label })}
              >
                {string.label}
              </th>
            ))}
          </tr>
          <tr>
            <th scope="row">
              <span className={styles.srOnly}>{t('chords.editor.openMuted')}</span>
            </th>
            {strings.map(({ midi, stringIndex }) => {
              const fret = frets[stringIndex];
              return (
                <td key={stringIndex} className={styles.openMark}>
                  {fret == null ? (
                    <>
                      <span aria-hidden="true">×</span>
                      <span className={styles.srOnly}>{t('chords.editor.muted')}</span>
                    </>
                  ) : fret === 0 ? (
                    <>
                      <span aria-hidden="true" data-bass={midi === bass}>○</span>
                      <span className={styles.srOnly}>{t('chords.editor.open')}</span>
                    </>
                  ) : null}
                </td>
              );
            })}
          </tr>
        </thead>
        <tbody className={start === 1 ? styles.atNut : undefined}>
          {rows.map((row) => (
            <tr key={row}>
              <th scope="row" aria-label={t('chords.editor.fret', { fret: row })}>
                {row}
              </th>
              {strings.map(({ stringIndex, midi }) => (
                <td key={stringIndex} className={styles.fretCell}>
                  {frets[stringIndex] === row && (
                    <span className={styles.dot} data-bass={midi + row === bass}>
                      {CHORD_NOTE_NAMES[(midi + row) % 12]}
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>
        <VoicingFamily greeneLabel={greeneLabel} chord={chord} tuning={tuning} frets={frets} />
        <code data-selectable="true">{formatFretTab(frets)}</code>
        <span>{t('chords.editor.legend')}</span>
      </figcaption>
    </figure>
  );
}

import {
  formatFretTab,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { VoicingFamily } from './VoicingFamily';
import { chordDiagram } from './chordDiagram';
import styles from './ChordEditor.module.css';

type Frets = ChordShape['frets'];

interface ChordShapeDiagramProps {
  readonly frets: Frets;
  readonly tuning: GuitarTuningConfig;
  readonly symbol: string;
  readonly greeneLabel?: string;
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly leftHanded: boolean;
}

/** Accessible tabular chord diagram showing open, muted, and fretted string positions. */
export function ChordShapeDiagram({
  frets,
  tuning,
  symbol,
  greeneLabel,
  chord,
  accidentalStyle,
  leftHanded,
}: ChordShapeDiagramProps) {
  const { t } = useI18n();
  const { start, rows: rowCount, strings } = chordDiagram(frets, tuning, { leftHanded, chord, accidentalStyle });
  const rows = Array.from({ length: rowCount }, (_, i) => i + start);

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
            {strings.map(({ fret, isBass, stringIndex }) => {
              return (
                <td key={stringIndex} className={styles.openMark}>
                  {fret == null ? (
                    <>
                      <span aria-hidden="true">×</span>
                      <span className={styles.srOnly}>{t('chords.editor.muted')}</span>
                    </>
                  ) : fret === 0 ? (
                    <>
                      <span aria-hidden="true" data-bass={isBass}>○</span>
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
              {strings.map(({ stringIndex, fret, isBass, note }) => (
                <td key={stringIndex} className={styles.fretCell}>
                  {fret === row && (
                    <span className={styles.dot} data-bass={isBass}>
                      {note}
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

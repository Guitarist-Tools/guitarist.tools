import type { CSSProperties } from 'react';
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
import styles from './ChordShapeDiagram.module.css';

type Frets = ChordShape['frets'];

interface ChordShapeDiagramProps {
  readonly frets: Frets;
  readonly tuning: GuitarTuningConfig;
  readonly symbol: string;
  readonly greeneLabel?: string;
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly leftHanded: boolean;
  readonly title?: string;
  readonly subtitle?: string;
  readonly tableLabel?: string;
  readonly addedLabel?: string;
  readonly sourceFrets?: Frets;
  readonly window?: { readonly start: number; readonly rows: number };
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
  title,
  subtitle,
  tableLabel,
  addedLabel,
  sourceFrets,
  window: fretWindow,
}: ChordShapeDiagramProps) {
  const { t } = useI18n();
  const diagram = chordDiagram(frets, tuning, { leftHanded, chord, accidentalStyle });
  const { start, rows: rowCount } = fretWindow ?? diagram;
  const { strings } = diagram;
  const lowToHigh = leftHanded ? [...strings].reverse() : strings;
  const rows = Array.from({ length: rowCount }, (_, i) => i + start);
  const isAdded = (stringIndex: number) => sourceFrets?.[stringIndex] === null;

  return (
    <figure className={styles.diagram} style={{ '--string-count': strings.length } as CSSProperties}>
      {(title || subtitle || addedLabel) && (
        <header className={styles.heading}>
          {title && <h3>{title}</h3>}
          {subtitle && <small className={styles.subtitle}>{subtitle}</small>}
          {addedLabel && <small className={styles.legend}>{addedLabel}</small>}
        </header>
      )}
      <table aria-label={tableLabel ?? t('chords.editor.diagram', { symbol })} data-start-fret={start}>
        <colgroup>
          <col className={styles.fretNumber} />
          <col span={strings.length} />
        </colgroup>
        <thead>
          <tr>
            <td />
            {strings.map((string) => (
              <th
                key={string.stringIndex}
                scope="col"
                data-string={string.stringIndex + 1}
                aria-label={t('chords.editor.string', { index: string.stringIndex + 1, note: string.label })}
              >
                {string.label}
              </th>
            ))}
          </tr>
          <tr>
            <th scope="row">
              <span className="sr-only">{t('chords.editor.openMuted')}</span>
            </th>
            {strings.map(({ fret, isBass, stringIndex }) => {
              return (
                <td key={stringIndex} data-string={stringIndex + 1} className={styles.openMark}>
                  {fret == null ? (
                    <>
                      <span aria-hidden="true">×</span>
                      <span className="sr-only">{t('chords.editor.muted')}</span>
                    </>
                  ) : fret === 0 ? (
                    <>
                      <span aria-hidden="true" data-bass={isBass} data-added={isAdded(stringIndex) || undefined}>○</span>
                      <span className="sr-only">
                        {t('chords.editor.open')}{isAdded(stringIndex) && ` · ${t('chords.editor.addedNote')}`}
                      </span>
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
                <td key={stringIndex} data-string={stringIndex + 1} className={styles.fretCell}>
                  {fret === row && (
                    <>
                      <span className={styles.dot} data-bass={isBass} data-added={isAdded(stringIndex) || undefined}>
                        {note}
                      </span>
                      {isAdded(stringIndex) && <span className="sr-only"> {t('chords.editor.addedNote')}</span>}
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>
        <code
          className={styles.tab}
          data-selectable="true"
          data-left-handed={leftHanded}
          onCopy={event => {
            event.clipboardData.setData('text/plain', formatFretTab(frets));
            event.preventDefault();
          }}
        >
          {lowToHigh.map(({ stringIndex, fret }, index) => (
            <span key={stringIndex} data-string={stringIndex + 1} data-fret={fret ?? 'x'}>
              {index > 0 ? ' ' : ''}{fret ?? 'x'}
            </span>
          ))}
        </code>
        <VoicingFamily greeneLabel={greeneLabel} chord={chord} tuning={tuning} frets={frets} />
      </figcaption>
    </figure>
  );
}

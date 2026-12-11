import type { CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { chordDiagram } from './chordDiagram';
import styles from './ChordShapeThumbnail.module.css';

interface ThumbnailProps {
  readonly diagram: ReturnType<typeof chordDiagram>;
  /** A named sequence diagram is accessible on its own. Picker diagrams accompany a radio label. */
  readonly symbol?: string;
}

export function ChordShapeThumbnail({ diagram: { start, rows, strings }, symbol }: ThumbnailProps) {
  const { t } = useI18n();
  return (
    <span
      className={styles.thumbnail}
      role={symbol ? 'img' : undefined}
      aria-label={symbol ? t('chords.editor.diagram', { symbol }) : undefined}
      aria-hidden={symbol ? undefined : true}
      data-start-fret={start}
      style={{ '--rows': rows } as CSSProperties}
    >
      {start > 1 && (
        <span className={styles.position} title={t('chords.editor.fret', { fret: start })}>{start}</span>
      )}
      {strings.map(({ stringIndex, fret, note, isBass }) => (
        <span className={styles.string} key={stringIndex} data-string={stringIndex + 1} data-fret={fret ?? 'x'}>
          <span className={styles.mark} data-string-mark="" data-bass={isBass}>
            {fret === null ? '×' : fret === 0 ? '○' : ''}
          </span>
          <span className={styles.grid} data-nut={start === 1}>
            {fret !== null && fret > 0 && (
              <span className={styles.dot} data-bass={isBass} style={{ top: `${(fret - start + 0.5) * 100 / rows}%` }}>
                {note}
              </span>
            )}
          </span>
          <span className={styles.fret} data-fret-label="">{fret ?? 'x'}</span>
        </span>
      ))}
    </span>
  );
}

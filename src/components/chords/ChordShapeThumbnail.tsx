import type { CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { chordDiagram } from './chordDiagram';
import styles from './ChordShapeThumbnail.module.css';

interface ThumbnailProps {
  readonly diagram: ReturnType<typeof chordDiagram>;
  /** Sequence cards show a labeled chart. The shape picker uses a miniature beside its text. */
  readonly symbol?: string;
}

export function ChordShapeThumbnail({ diagram: { start, rows, strings }, symbol }: ThumbnailProps) {
  const { t } = useI18n();
  const labeled = symbol !== undefined;
  return (
    <span
      className={`${styles.thumbnail} ${labeled ? styles.labeled : ''}`}
      role={labeled ? 'img' : undefined}
      aria-label={labeled ? t('chords.editor.diagram', { symbol }) : undefined}
      aria-hidden={labeled ? undefined : true}
      data-start-fret={start}
      style={{ '--rows': rows } as CSSProperties}
    >
      {labeled && start > 1 && (
        <span className={styles.position} title={t('chords.editor.fret', { fret: start })}>{start}</span>
      )}
      {strings.map(({ stringIndex, fret, note, isBass }) => (
        <span className={styles.string} key={stringIndex} data-string={stringIndex + 1} data-fret={fret ?? 'x'}>
          <span className={styles.mark} data-bass={isBass}>{fret === null ? '×' : fret === 0 ? '○' : ''}</span>
          <span className={styles.grid} data-nut={start === 1}>
            {fret !== null && fret > 0 && (
              <span className={styles.dot} data-bass={isBass} style={{ top: `${(fret - start + 0.5) * 100 / rows}%` }}>
                {labeled ? note : null}
              </span>
            )}
          </span>
        </span>
      ))}
    </span>
  );
}

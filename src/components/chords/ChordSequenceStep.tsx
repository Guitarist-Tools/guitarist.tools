import { useId, useRef, useState } from 'react';
import type { SequenceChord } from '../../domain/chordSequence';
import { formatChordSymbol, formatFretTab, type ChordShape } from '../../domain/chordVoicings';
import { resolveHarmonicCollection } from '../../domain/scaleCatalog';
import { useI18n } from '../../i18n/useI18n';
import styles from './ChordSequenceBar.module.css';

interface StepProps {
  readonly chord: SequenceChord;
  readonly index: number;
  readonly active: boolean;
  readonly onSelect: (id: string) => void;
  readonly getAlternatives: (chord: SequenceChord) => ChordShape[];
  readonly onChooseShape: (id: string, shape: ChordShape) => void;
}

export function ChordSequenceStep({ chord, index, active, onSelect, getAlternatives, onChooseShape }: StepProps) {
  const { t } = useI18n();
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const alternatives = open ? getAlternatives(chord) : [];
  const symbol = formatChordSymbol(chord.spec);
  const menuLabel = t('chords.transpose.alternatives', { index: index + 1, symbol });

  return (
    <li className={styles.stepBlock} data-active={active}>
      <button
        type="button"
        className={styles.step}
        aria-current={active ? 'step' : undefined}
        onClick={() => onSelect(chord.id)}
      >
        <span className={styles.stepHeading}>
          <span>{index + 1}</span>
          <strong>{symbol}</strong>
        </span>
        <span className={styles.frets}>
          {chord.frets ? formatFretTab(chord.frets) : t('chords.noShape')}
        </span>
        {chord.overlay && (
          <span className={styles.scaleName}>{resolveHarmonicCollection(chord.overlay).displayTitle}</span>
        )}
      </button>
      <button
        ref={trigger}
        type="button"
        className={styles.alternativesButton}
        aria-label={menuLabel}
        title={menuLabel}
        popoverTarget={menuId}
      >
        <span className="material-symbols-outlined" aria-hidden="true">expand_more</span>
      </button>
      <div
        ref={menu}
        id={menuId}
        popover="auto"
        role="group"
        aria-label={menuLabel}
        className={styles.popover}
        onBeforeToggle={(event) => setOpen(event.newState === 'open')}
      >
        {open && (
          <>
            <strong className={styles.pickerTitle}>{menuLabel}</strong>
            {alternatives.length ? (
              <div className={styles.choices}>
                {alternatives.map((shape) => (
                  <button
                    key={shape.frets.join(',')}
                    type="button"
                    onClick={() => {
                      menu.current?.hidePopover();
                      trigger.current?.focus();
                      onChooseShape(chord.id, shape);
                    }}
                  >
                    {formatFretTab(shape.frets)}
                  </button>
                ))}
              </div>
            ) : <p>{t('chords.transpose.noAlternatives')}</p>}
          </>
        )}
      </div>
    </li>
  );
}

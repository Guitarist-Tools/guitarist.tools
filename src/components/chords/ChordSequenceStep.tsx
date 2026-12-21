import { useId, useRef, useState } from 'react';
import type { SequenceChord } from '../../domain/chordSequence';
import { formatChordSymbol, formatFretTab, type ChordShape } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import { resolveHarmonicCollection } from '../../domain/scaleCatalog';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import { useI18n } from '../../i18n/useI18n';
import { FindShapeButton } from './ChordGripPicker';
import { ChordShapeThumbnail } from './ChordShapeThumbnail';
import { chordDiagram } from './chordDiagram';
import styles from './ChordSequenceBar.module.css';

interface StepProps {
  readonly chord: SequenceChord;
  readonly tuning: GuitarTuningConfig;
  readonly accidentalStyle: AccidentalStyle;
  readonly leftHanded: boolean;
  readonly index: number;
  readonly active: boolean;
  readonly onSelect: (id: string) => void;
  readonly getAlternatives: (chord: SequenceChord) => ChordShape[];
  readonly onChooseShape: (id: string, shape: ChordShape) => void;
  readonly onFindShape: (id: string) => void;
}

export function ChordSequenceStep({
  chord, tuning, accidentalStyle, leftHanded, index, active, onSelect, getAlternatives, onChooseShape, onFindShape,
}: StepProps) {
  const { t } = useI18n();
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const isDisclosureOpen = usePopoverDisclosure({
    popoverRef: menu,
    triggerRef: trigger,
    kind: 'dialog',
  });
  const [pendingOpen, setPendingOpen] = useState<boolean | null>(null);
  const open = pendingOpen ?? isDisclosureOpen;
  const alternatives = open ? getAlternatives(chord) : [];
  const symbol = formatChordSymbol(chord.spec, accidentalStyle);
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
          <span>{index + 1}</span>{' '}
          <strong>{symbol}</strong>
        </span>{' '}
        <span className={styles.stepCaption}>
          {chord.frets
            ? <span className="sr-only">{formatFretTab(chord.frets)}</span>
            : <span>{t('chords.noShape')}</span>}
          {chord.spec.rootless && <>{' '}<span>{t('chords.editor.rootless')}</span></>}
          {chord.overlay && (
            <>{' '}<span className={styles.scaleName}>{resolveHarmonicCollection(chord.overlay, accidentalStyle).displayTitle}</span></>
          )}
        </span>
      </button>
      {chord.frets && (
        <ChordShapeThumbnail
          diagram={chordDiagram(chord.frets, tuning, { leftHanded, chord: chord.spec, accidentalStyle })}
          symbol={symbol}
        />
      )}
      <button
        ref={trigger}
        type="button"
        className={styles.alternativesButton}
        aria-label={menuLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuId}
        title={menuLabel}
        popoverTarget={menuId}
      >
        <span className="material-symbols-outlined" aria-hidden="true">expand_more</span>
      </button>
      <div
        ref={menu}
        id={menuId}
        popover="auto"
        role={open ? 'dialog' : undefined}
        aria-label={open ? menuLabel : undefined}
        className={styles.popover}
        onBeforeToggle={(event) => setPendingOpen(event.newState === 'open')}
        onToggle={() => setPendingOpen(null)}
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
            <FindShapeButton onClick={() => {
              menu.current?.hidePopover();
              trigger.current?.focus();
              onFindShape(chord.id);
            }} />
          </>
        )}
      </div>
    </li>
  );
}

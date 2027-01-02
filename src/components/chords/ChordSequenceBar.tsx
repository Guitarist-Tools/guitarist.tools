import { useSavedTunings } from '../../state/practiceContext';
import { useId } from 'react';
import type { ChordSequence, SequenceChord } from '../../domain/chordSequence';
import type { TransposeMode } from '../../domain/chordTranspose';
import type { ChordShape } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import { formatTuningShortName, type GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button } from '../ui/Primitives';
import { SpellingSelect } from '../ui/SpellingSelect';
import { ChordSequenceStep } from './ChordSequenceStep';
import { ChordTransposeControls } from './ChordTransposeControls';
import type { TransposePreview } from './useSequenceTranspose';
import styles from './ChordSequenceBar.module.css';

interface ChordSequenceBarProps {
  readonly children?: React.ReactNode;
  readonly sequence: ChordSequence;
  readonly accidentalStyle: AccidentalStyle;
  readonly onAccidentalStyleChange: (style: AccidentalStyle) => void;
  readonly leftHanded: boolean;
  readonly activeIndex: number;
  readonly activeStepId: string | undefined;
  readonly onNameChange: (name: string) => void;
  readonly onPreviewTranspose: (offset: number, mode: TransposeMode) => TransposePreview | null;
  readonly onConfirmTranspose: (pending: TransposePreview) => void;
  readonly transposeError?: string;
  readonly getAlternatives: (chord: SequenceChord) => ChordShape[];
  readonly onChooseShape: (id: string, shape: ChordShape) => void;
  readonly onFindShape: (id: string) => void;
  readonly onTuningChange: (tuning: GuitarTuningConfig) => void;
  readonly onSelectStep: (id: string) => void;
  readonly onAddStep: () => void;
  readonly onMoveStep: (offset: number) => void;
  readonly onRemoveStep: () => void;
}

export function ChordSequenceBar({
  children,
  sequence,
  accidentalStyle,
  onAccidentalStyleChange,
  leftHanded,
  activeIndex,
  activeStepId,
  onNameChange,
  onPreviewTranspose,
  onConfirmTranspose,
  transposeError,
  getAlternatives,
  onChooseShape,
  onFindShape,
  onTuningChange,
  onSelectStep,
  onAddStep,
  onMoveStep,
  onRemoveStep,
}: ChordSequenceBarProps) {
  const savedTunings = useSavedTunings();
  const { t } = useI18n();
  const nameId = useId();

  return (
    <section className={styles.sequence} aria-label={t('chords.sequence')}>
      <MobileDisclosure
        label={t('chords.sequence')}
        summaryHint={`${sequence.name.trim() || t('chords.untitled')} · ${formatTuningShortName(sequence.tuning, savedTunings)}`}
        icon="tune"
      >
        <div className={styles.settings}>
          <label className={styles.name} htmlFor={nameId}>
            <span>{t('chords.sequence')}</span>
            <input
              id={nameId}
              type="text"
              value={sequence.name}
              onChange={(event) => onNameChange(event.target.value)}
            />
          </label>
          <div className={`${styles.field} ${styles.tuning}`}>
            <span>{t('chords.tuning')}</span>
            <TabTuningControl
              value={sequence.tuning}
              tuningLabel={t('chords.tuning')}
              onChange={onTuningChange}
            />
          </div>
          <SpellingSelect
            className={styles.field}
            value={accidentalStyle}
            onChange={onAccidentalStyleChange}
          />
        </div>
      </MobileDisclosure>

      <ChordTransposeControls
        disabled={!sequence.chords.length}
        transposition={sequence.transposition}
        error={transposeError}
        onPreviewTranspose={onPreviewTranspose}
        onConfirmTranspose={onConfirmTranspose}
      />

      <ol className={styles.steps} role="list" aria-label={t('chords.sequence')}>
        {sequence.chords.map((chord, index) => (
          <ChordSequenceStep
            key={chord.id}
            chord={chord}
            accidentalStyle={accidentalStyle}
            tuning={sequence.tuning}
            leftHanded={leftHanded}
            index={index}
            active={chord.id === activeStepId}
            onSelect={onSelectStep}
            getAlternatives={getAlternatives}
            onChooseShape={onChooseShape}
            onFindShape={onFindShape}
          />
        ))}
      </ol>
      <div className={styles.actions}>
        <Button size="sm" icon="add" onClick={onAddStep}>{t('chords.add')}</Button>
        <Button
          size="sm"
          variant="secondary"
          icon="arrow_back"
          title={t('chords.earlier')}
          aria-label={t('chords.earlier')}
          disabled={activeIndex <= 0}
          onClick={() => onMoveStep(-1)}
        />
        <Button
          size="sm"
          variant="secondary"
          icon="arrow_forward"
          title={t('chords.later')}
          aria-label={t('chords.later')}
          disabled={activeIndex >= sequence.chords.length - 1}
          onClick={() => onMoveStep(1)}
        />
        <Button
          size="sm"
          variant="secondary"
          icon="remove"
          title={t('chords.remove')}
          aria-label={t('chords.remove')}
          disabled={sequence.chords.length <= 1}
          onClick={onRemoveStep}
        />
        {children}
      </div>
    </section>
  );
}

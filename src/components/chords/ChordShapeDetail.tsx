import type { CSSProperties, ReactNode } from 'react';
import { identifySourceChord, type locateChordShape } from '../../domain/chordShapeGroups';
import { computeFretWindow, formatChordSymbol, type ChordShape, type ChordSpec } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button } from '../ui/Primitives';
import { ChordShapeDiagram } from './ChordShapeDiagram';
import diagramStyles from './ChordShapeDiagram.module.css';
import styles from './ChordEditor.module.css';

export interface ChordShapeDetailProps {
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly tuning: GuitarTuningConfig;
  readonly frets: ChordShape['frets'] | null;
  readonly selected: ReturnType<typeof locateChordShape>;
  readonly count: number;
  readonly leftHanded: boolean;
  readonly voicingControls: ReactNode;
  readonly shapeActions: ReactNode;
}

export function ChordShapeDetail({
  chord, accidentalStyle, tuning, frets, selected, count, leftHanded, voicingControls, shapeActions,
}: ChordShapeDetailProps) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const showSource = data.exercisePrefs.chords.showFourNoteSources;
  const isPhone = useIsPhone();
  const symbol = formatChordSymbol(chord, accidentalStyle);
  const tones = selected?.extensions.join(', ');
  const source = selected?.extensions.length ? selected.parent : null;
  const sourceChord = source ? identifySourceChord(chord, tuning, source) : undefined;
  const sourceName = sourceChord && formatChordSymbol(sourceChord, accidentalStyle);
  const family = selected?.group ? `V-${selected.group}` : undefined;
  const sourceTitle = t('chords.editor.sourceShape');
  const activeDiagram = frets && (
    <ChordShapeDiagram
      tuning={tuning}
      chord={chord}
      accidentalStyle={accidentalStyle}
      frets={frets}
      symbol={symbol}
      greeneLabel={family && tones ? `${family} + ${tones}` : family}
      leftHanded={leftHanded}
      title={source ? t('chords.editor.selectedVoicing') : undefined}
      addedLabel={tones ? t('chords.editor.addedTones', { tones }) : undefined}
      sourceFrets={source?.frets}
    />
  );
  const sourceDiagram = frets && source && (isPhone || showSource) && (
    <ChordShapeDiagram
      tuning={tuning}
      chord={sourceChord ?? chord}
      accidentalStyle={accidentalStyle}
      frets={source.frets}
      symbol={sourceName ?? symbol}
      greeneLabel={family}
      leftHanded={leftHanded}
      title={isPhone ? undefined : sourceTitle}
      subtitle={isPhone ? undefined : sourceName}
      tableLabel={sourceTitle}
      window={computeFretWindow(frets)}
    />
  );

  return (
    <>
      <header className={styles.resultHeading}>
        <h2>{symbol}</h2>
        <span role="status">{t('chords.editor.shapes', { count })}</span>
        {shapeActions}
        {source && !isPhone && (
          <Button
            size="sm"
            variant={showSource ? 'primary' : 'secondary'}
            aria-pressed={showSource}
            onClick={() => updateExercisePrefs('chords', { showFourNoteSources: !showSource })}
          >
            {t('chords.editor.compareSource')}
          </Button>
        )}
      </header>
      <div className={styles.selectedShape}>
        {sourceDiagram && !isPhone ? (
          <div className={diagramStyles.comparison} style={{ '--string-count': tuning.stringCount } as CSSProperties}>
            {activeDiagram}
            {sourceDiagram}
          </div>
        ) : activeDiagram}
        {sourceDiagram && isPhone && (
          <MobileDisclosure label={sourceTitle} summaryHint={sourceName ?? family} className={styles.sourceDisclosure}>
            {sourceDiagram}
          </MobileDisclosure>
        )}
        {voicingControls}
      </div>
    </>
  );
}

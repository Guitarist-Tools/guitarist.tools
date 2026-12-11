import { Fragment, useId, type CSSProperties, type ReactNode } from 'react';
import type { locateChordShape, ShapeCluster, ShapeGroup } from '../../domain/chordShapeGroups';
import {
  formatChordSymbol,
  formatFretTab,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Button, Card } from '../ui/Primitives';
import { ChordShapeDiagram } from './ChordShapeDiagram';
import { ChordShapeThumbnail } from './ChordShapeThumbnail';
import { chordDiagram } from './chordDiagram';
import styles from './ChordEditor.module.css';

type Frets = ChordShape['frets'];

function stringSet(frets: Frets): string {
  const runs: string[] = [];
  for (let i = frets.length - 1; i >= 0; i--) {
    if (frets[i] === null) continue;
    const first = i + 1;
    while (i > 0 && frets[i - 1] !== null) i--;
    const last = i + 1;
    runs.push(first === last ? String(first) : `${first}–${last}`);
  }
  return runs.join(', ');
}

function addedTones(extensions: string[]) {
  return extensions.length ? '+ ' + extensions.join(', ') : undefined;
}

function hasSourceVariations({ choices }: ShapeCluster) {
  return choices.some(({ extensions }) => extensions.length > 0);
}

interface ShapeOptionProps {
  readonly frets: Frets;
  readonly tuning: GuitarTuningConfig;
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly leftHanded: boolean;
  readonly relation?: string;
}

function ShapeOption({ frets, tuning, chord, accidentalStyle, leftHanded, relation }: ShapeOptionProps) {
  const { t } = useI18n();
  const diagram = chordDiagram(frets, tuning, { leftHanded, chord, accidentalStyle });
  const { min, max } = diagram;
  const position = min !== max
    ? t('chords.editor.fretRange', { from: min, to: max })
    : max ? t('chords.editor.fret', { fret: max }) : t('chords.editor.open');
  return (
    <>
      <b className={styles.relation}>{relation}</b>
      <ChordShapeThumbnail diagram={diagram} />
      <span className={styles.shapeDescription}>
        <strong>{position}</strong>
        <span>{t('chords.editor.stringSet', { strings: stringSet(frets) })}</span>
      </span>
      <code className="sr-only">{formatFretTab(frets)}</code>
    </>
  );
}

interface PickerProps {
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly tuning: GuitarTuningConfig;
  readonly frets: Frets | null;
  readonly groups: ShapeGroup[];
  readonly selected: ReturnType<typeof locateChordShape>;
  readonly count: number;
  readonly leftHanded: boolean;
  readonly voicingControls: ReactNode;
  readonly onChange: (frets: Frets, sourceFrets?: Frets) => void;
}

/** Displays the active chord diagram and grouped selectable voicing thumbnails. */
export function ChordShapePicker({
  chord, accidentalStyle, tuning, frets, groups, selected, count, leftHanded, voicingControls, onChange,
}: PickerProps) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const { showFourNoteSources } = data.exercisePrefs.chords;
  const name = useId();
  const symbol = formatChordSymbol(chord, accidentalStyle);
  const selectedKey = frets?.join(',');
  const hasFamilies = groups.some(({ group }) => group !== null);
  const hasSources = groups.some(({ clusters }) => clusters.some(hasSourceVariations));
  const greeneLabel = selected?.group
    ? [`V-${selected.group}`, addedTones(selected.extensions)].filter(Boolean).join(' ') : undefined;

  function groupLabel(group: number | null) {
    if (group === null) return t('chords.editor.otherShapes');
    const alias = group === 1 ? t('chords.editor.close')
      : group === 2 ? t('chords.editor.drop2') : group === 4 ? t('chords.editor.drop3') : null;
    return alias ? `V-${group} · ${alias}` : `V-${group}`;
  }

  function renderCluster(cluster: ShapeCluster) {
    const { parent, choices } = cluster;
    const related = showFourNoteSources && !!parent && hasSourceVariations(cluster);
    const referenceOnly = related && choices.every(({ extensions }) => extensions.length);
    const cards = choices.map(({ shape, extensions }) => {
      const key = shape.frets.join(',');
      return (
        <label key={key} className={styles.shapeChoice}>
          <input
            type="radio"
            name={name}
            checked={key === selectedKey}
            onChange={() => onChange(shape.frets, extensions.length ? parent?.frets : undefined)}
          />
          <ShapeOption
            frets={shape.frets}
            tuning={tuning}
            chord={chord}
            accidentalStyle={accidentalStyle}
            leftHanded={leftHanded}
            relation={addedTones(extensions) ?? (related ? t('chords.editor.sourceShape') : undefined)}
          />
        </label>
      );
    });
    if (!related) return <Fragment key={parent?.frets.join(',') ?? 'other'}>{cards}</Fragment>;

    return (
      <div
        key={parent.frets.join(',')}
        className={styles.relatedShapes}
        style={{ '--shape-count': cards.length + Number(referenceOnly) } as CSSProperties}
      >
        {referenceOnly && (
          <div className={styles.sourceChoice}>
            <ShapeOption
              frets={parent.frets}
              tuning={tuning}
              chord={chord}
              accidentalStyle={accidentalStyle}
              leftHanded={leftHanded}
              relation={t('chords.editor.sourceShape')}
            />
          </div>
        )}
        {cards}
      </div>
    );
  }

  return (
    <Card className={styles.result}>
      <header className={styles.resultHeading}>
        <h2>{symbol}</h2>
        <span role="status">{t('chords.editor.shapes', { count })}</span>
      </header>
      <div className={styles.selectedShape}>
        {frets && (
          <ChordShapeDiagram
            tuning={tuning}
            chord={chord}
            accidentalStyle={accidentalStyle}
            frets={frets}
            symbol={symbol}
            greeneLabel={greeneLabel}
            leftHanded={leftHanded}
          />
        )}
        {voicingControls}
      </div>
      {count ? (
        <fieldset className={styles.shapeField} style={{ '--shape-strings': tuning.stringCount } as CSSProperties}>
          <legend>{t('chords.editor.choose')}</legend>
          {hasFamilies && (
            <div className={styles.familyControls}>
              <a
                className={styles.systemLink}
                href="https://www.tedgreene.com/teaching/v_system.asp"
                target="_blank"
                rel="noreferrer"
              >
                {t('chords.editor.vSystem')}
              </a>
              {hasSources && (
                <Button
                  size="sm"
                  variant={showFourNoteSources ? 'primary' : 'secondary'}
                  aria-pressed={showFourNoteSources}
                  onClick={() => updateExercisePrefs('chords', { showFourNoteSources: !showFourNoteSources })}
                >
                  {t('chords.editor.sourcePanels')}
                </Button>
              )}
            </div>
          )}
          {groups.map(({ group, clusters }) => {
            const headingId = `${name}-${group ?? 'other'}`;
            return (
              <div
                className={styles.family}
                key={group ?? 'other'}
                role={hasFamilies ? 'group' : undefined}
                aria-labelledby={hasFamilies ? headingId : undefined}
              >
                {hasFamilies && <h3 id={headingId}>{groupLabel(group)}</h3>}
                <div className={styles.shapeChoices}>{clusters.map(renderCluster)}</div>
              </div>
            );
          })}
        </fieldset>
      ) : (
        <p className={styles.empty}>{t('chords.editor.empty')}</p>
      )}
    </Card>
  );
}

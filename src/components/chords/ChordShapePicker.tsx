import { useId, type CSSProperties } from 'react';
import type { ShapeCluster, ShapeGroup } from '../../domain/chordShapeGroups';
import {
  formatFretTab,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Card } from '../ui/Primitives';
import { ChordShapeDetail, type ChordShapeDetailProps } from './ChordShapeDetail';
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

interface ShapeOptionProps {
  readonly frets: Frets;
  readonly tuning: GuitarTuningConfig;
  readonly chord: ChordSpec;
  readonly accidentalStyle: AccidentalStyle;
  readonly leftHanded: boolean;
  readonly relation?: string;
}

export function ShapeOption({ frets, tuning, chord, accidentalStyle, leftHanded, relation }: ShapeOptionProps) {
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

interface PickerProps extends ChordShapeDetailProps {
  readonly groups: ShapeGroup[];
  readonly onChange: (frets: Frets, sourceFrets?: Frets) => void;
}

/** Displays the active chord diagram and grouped selectable voicing thumbnails. */
export function ChordShapePicker({ groups, onChange, ...detail }: PickerProps) {
  const { t } = useI18n();
  const name = useId();
  const { chord, accidentalStyle, tuning, frets, count, leftHanded } = detail;
  const selectedKey = frets?.join(',');
  const hasFamilies = groups.some(({ group }) => group !== null);

  function groupLabel(group: number | null) {
    if (group === null) return t('chords.editor.otherShapes');
    const alias = group === 1 ? t('chords.editor.close')
      : group === 2 ? t('chords.editor.drop2') : group === 4 ? t('chords.editor.drop3') : null;
    return alias ? `V-${group} · ${alias}` : `V-${group}`;
  }

  function renderChoices({ parent, choices }: ShapeCluster) {
    return choices.map(({ shape, extensions }) => {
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
            relation={addedTones(extensions)}
          />
        </label>
      );
    });
  }

  return (
    <Card className={styles.result}>
      <ChordShapeDetail {...detail} />
      {count ? (
        <fieldset className={styles.shapeField} style={{ '--shape-strings': tuning.stringCount } as CSSProperties}>
          <legend>{t('chords.editor.choose')}</legend>
          {hasFamilies && (
            <a
              className={styles.systemLink}
              href="https://www.tedgreene.com/teaching/v_system.asp"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('chords.editor.vSystem')}
            </a>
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
                <div className={styles.shapeChoices}>{clusters.flatMap(renderChoices)}</div>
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

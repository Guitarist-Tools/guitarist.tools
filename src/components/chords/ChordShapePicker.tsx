import { Fragment, useId, type CSSProperties } from 'react';
import type { locateChordShape, ShapeCluster, ShapeGroup } from '../../domain/chordShapeGroups';
import {
  computeFretWindow,
  formatChordSymbol,
  formatFretTab,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Card } from '../ui/Primitives';
import { ChordShapeDiagram } from './ChordShapeDiagram';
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

function ShapeOption({ frets, leftHanded, relation }: { frets: Frets; leftHanded: boolean; relation?: string }) {
  const { t } = useI18n();
  const { min, max, start, rows } = computeFretWindow(frets);
  const position = min !== max
    ? t('chords.editor.fretRange', { from: min, to: max })
    : max ? t('chords.editor.fret', { fret: max }) : t('chords.editor.open');
  const strings = leftHanded ? frets : [...frets].reverse();
  return (
    <>
      {relation && <b className={styles.relation}>{relation}</b>}
      <span className={styles.thumbnail} aria-hidden="true">
        {strings.map((fret, index) => (
          <span className={styles.thumbString} key={index}>
            <span className={styles.thumbMark}>{fret === null ? '×' : fret === 0 ? '○' : ''}</span>
            <span className={styles.thumbFrets} data-nut={start === 1} style={{ backgroundSize: `100% ${100 / rows}%` }}>
              {fret !== null && fret > 0 && (
                <span className={styles.thumbDot} style={{ top: `${(fret - start + 0.5) * 100 / rows}%` }} />
              )}
            </span>
          </span>
        ))}
      </span>
      <span className={styles.shapeDescription}>
        <strong>{position}</strong>
        <span>{t('chords.editor.stringSet', { strings: stringSet(frets) })}</span>
      </span>
      <code className={styles.shapeTab}>{formatFretTab(frets)}</code>
    </>
  );
}

interface PickerProps {
  readonly chord: ChordSpec;
  readonly tuning: GuitarTuningConfig;
  readonly frets: Frets | null;
  readonly groups: ShapeGroup[];
  readonly selected: ReturnType<typeof locateChordShape>;
  readonly count: number;
  readonly leftHanded: boolean;
  readonly onChange: (frets: Frets, sourceFrets?: Frets) => void;
}

/** Displays the active chord diagram and grouped selectable voicing thumbnails. */
export function ChordShapePicker({ chord, tuning, frets, groups, selected, count, leftHanded, onChange }: PickerProps) {
  const { t } = useI18n();
  const name = useId();
  const symbol = formatChordSymbol(chord);
  const selectedKey = frets?.join(',');
  const hasFamilies = groups.some(({ group }) => group !== null);
  const greeneLabel = selected?.group
    ? [`V-${selected.group}`, addedTones(selected.extensions)].filter(Boolean).join(' ') : undefined;

  function groupLabel(group: number | null) {
    if (group === null) return t('chords.editor.otherShapes');
    const alias = group === 1 ? t('chords.editor.close')
      : group === 2 ? t('chords.editor.drop2') : group === 4 ? t('chords.editor.drop3') : null;
    return alias ? `V-${group} · ${alias}` : `V-${group}`;
  }

  function renderCluster({ parent, choices }: ShapeCluster) {
    const related = !!parent && choices.some(({ extensions }) => extensions.length);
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
            <ShapeOption frets={parent.frets} leftHanded={leftHanded} relation={t('chords.editor.sourceShape')} />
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
      {frets && (
        <ChordShapeDiagram
          tuning={tuning}
          chord={chord}
          frets={frets}
          symbol={symbol}
          greeneLabel={greeneLabel}
          leftHanded={leftHanded}
        />
      )}
      {count ? (
        <fieldset className={styles.shapeField}>
          <legend>{t('chords.editor.choose')}</legend>
          {hasFamilies && (
            <a
              className={styles.systemLink}
              href="https://www.tedgreene.com/teaching/v_system.asp"
              target="_blank"
              rel="noreferrer"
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

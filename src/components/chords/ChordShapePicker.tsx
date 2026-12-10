import { Fragment, useId, type CSSProperties } from 'react';
import type { locateChordShape, ShapeCluster, ShapeGroup } from '../../domain/chordShapeGroups';
import { CHORD_NOTE_NAMES, formatChordSymbol, type ChordShape, type ChordSpec } from '../../domain/chordVoicings';
import { getTuningStringsLowToHigh, type GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Card } from '../ui/Primitives';
import { VoicingFamily } from './VoicingFamily';
import styles from './ChordEditor.module.css';

type Frets = ChordShape['frets'];

function shapeText(frets: Frets): string {
  return [...frets]
    .reverse()
    .map((fret) => fret ?? 'x')
    .join(' ');
}

function fretWindow(frets: Frets) {
  const stopped = frets.filter((fret): fret is number => fret !== null && fret > 0);
  const min = stopped.length ? Math.min(...stopped) : 0;
  const max = Math.max(0, ...stopped);
  const start = max > 4 ? min : 1;
  return { min, max, start, rows: Math.max(4, max - start + 1) };
}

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

function ShapeOption({ frets, leftHanded, relation }: { frets: Frets; leftHanded: boolean; relation?: string }) {
  const { t } = useI18n();
  const { min, max, start, rows } = fretWindow(frets);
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
      <code className={styles.shapeTab}>{shapeText(frets)}</code>
    </>
  );
}

function ShapeDiagram({
  frets,
  tuning,
  symbol,
  greeneLabel,
  chord,
  leftHanded,
}: {
  frets: Frets;
  tuning: GuitarTuningConfig;
  symbol: string;
  greeneLabel?: string;
  chord: ChordSpec;
  leftHanded: boolean;
}) {
  const { t } = useI18n();
  const strings = getTuningStringsLowToHigh(tuning);
  if (leftHanded) strings.reverse();
  const { start, rows: rowCount } = fretWindow(frets);
  const rows = Array.from({ length: rowCount }, (_, i) => i + start);
  const sounding = strings.flatMap(({ midi, stringIndex }) => {
    const fret = frets[stringIndex];
    return fret == null ? [] : [midi + fret];
  });
  const bass = Math.min(...sounding);
  return (
    <figure className={styles.diagram}>
      <table aria-label={t('chords.editor.diagram', { symbol })}>
        <thead>
          <tr>
            <td />
            {strings.map((string) => (
              <th
                key={string.stringIndex}
                scope="col"
                aria-label={t('chords.editor.string', { index: string.stringIndex + 1, note: string.label })}
              >
                {string.label}
              </th>
            ))}
          </tr>
          <tr>
            <th scope="row" aria-label={t('chords.editor.openMuted')} />
            {strings.map(({ midi, stringIndex }) => {
              const fret = frets[stringIndex];
              return (
                <td
                  key={stringIndex}
                  className={styles.openMark}
                  aria-label={
                    fret == null ? t('chords.editor.muted') : fret === 0 ? t('chords.editor.open') : undefined
                  }
                >
                  {fret == null ? '×' : fret === 0 ? <span data-bass={midi === bass}>○</span> : null}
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
              {strings.map(({ stringIndex, midi }) => (
                <td key={stringIndex} className={styles.fretCell}>
                  {frets[stringIndex] === row && (
                    <span className={styles.dot} data-bass={midi + row === bass}>
                      {CHORD_NOTE_NAMES[(midi + row) % 12]}
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>
        <VoicingFamily greeneLabel={greeneLabel} chord={chord} tuning={tuning} frets={frets} />
        <code data-selectable="true">{shapeText(frets)}</code>
        <span>{t('chords.editor.legend')}</span>
      </figcaption>
    </figure>
  );
}

interface PickerProps {
  chord: ChordSpec;
  tuning: GuitarTuningConfig;
  frets: Frets | null;
  groups: ShapeGroup[];
  selected: ReturnType<typeof locateChordShape>;
  count: number;
  leftHanded: boolean;
  onChange: (frets: Frets, sourceFrets?: Frets) => void;
}

function addedTones(extensions: string[]) {
  return extensions.length ? '+ ' + extensions.join(', ') : undefined;
}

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
          <input type="radio" name={name} checked={key === selectedKey}
            onChange={() => onChange(shape.frets, extensions.length ? parent?.frets : undefined)} />
          <ShapeOption frets={shape.frets} leftHanded={leftHanded}
            relation={addedTones(extensions) ?? (related ? t('chords.editor.sourceShape') : undefined)} />
        </label>
      );
    });
    if (!related) return <Fragment key={parent?.frets.join(',') ?? 'other'}>{cards}</Fragment>;

    return (
      <div key={parent.frets.join(',')} className={styles.relatedShapes}
        style={{ '--shape-count': cards.length + Number(referenceOnly) } as CSSProperties}>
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
      {frets && <ShapeDiagram tuning={tuning} chord={chord} frets={frets} symbol={symbol}
        greeneLabel={greeneLabel} leftHanded={leftHanded} />}
      {count ? (
        <fieldset className={styles.shapeField}>
          <legend>{t('chords.editor.choose')}</legend>
          {hasFamilies && (
            <a className={styles.systemLink} href="https://www.tedgreene.com/teaching/v_system.asp"
              target="_blank" rel="noreferrer">{t('chords.editor.vSystem')}</a>
          )}
          {groups.map(({ group, clusters }) => (
            <div className={styles.family} key={group ?? 'other'} role={hasFamilies ? 'group' : undefined}
              aria-labelledby={hasFamilies ? `${name}-${group}` : undefined}>
              {hasFamilies && <h3 id={`${name}-${group}`}>{groupLabel(group)}</h3>}
              <div className={styles.shapeChoices}>{clusters.map(renderCluster)}</div>
            </div>
          ))}
        </fieldset>
      ) : (
        <p className={styles.empty}>{t('chords.editor.empty')}</p>
      )}
    </Card>
  );
}

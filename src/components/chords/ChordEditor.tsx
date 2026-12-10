import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CHORD_NOTE_NAMES,
  CHORD_QUALITIES,
  chordShapeDistance,
  findChordVoicings,
  formatChordSymbol,
  getChordQuality,
  isChordShapeValid,
  type ChordQualityId,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { FretCountOption } from '../../domain/modes/types';
import { getTuningStringsLowToHigh, type GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Card, SegmentedControl } from '../ui/Primitives';
import { VoicingFamily } from './VoicingFamily';
import styles from './ChordEditor.module.css';

type Palette = 'classic' | 'jazz';
type Construction = 'chord' | 'slash' | 'poly';
type QualityGroup = (typeof CHORD_QUALITIES)[number]['group'];
type Frets = ChordShape['frets'];

interface ChordEditorProps {
  readonly tuning: GuitarTuningConfig;
  readonly chord: ChordSpec;
  readonly frets: Frets | null;
  readonly onChordChange: (chord: ChordSpec, frets: Frets | null) => void;
  readonly onShapeChange: (frets: Frets) => void;
  readonly initialPalette?: Palette;
  readonly leftHanded?: boolean;
  readonly numFrets?: FretCountOption;
}

const QUALITY_GROUPS = [...new Set(CHORD_QUALITIES.map(({ group }) => group))];
const CONSTRUCTIONS = ['chord', 'slash', 'poly'] as const;
const SPACINGS = ['any', 'close', 'spread'] as const;

function NoteSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className={styles.selectField}>
      {label}
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {CHORD_NOTE_NAMES.map((note, pc) => (
          <option key={note} value={pc}>
            {note}
          </option>
        ))}
      </select>
    </label>
  );
}

function QualityPicker({
  label,
  value,
  onChange,
  rootPc,
  palette,
}: {
  label: string;
  value: ChordQualityId;
  onChange: (value: ChordQualityId) => void;
  rootPc: number;
  palette: Palette;
}) {
  const { t } = useI18n();
  const name = useId();
  const [browsing, setBrowsing] = useState<{ group: QualityGroup; from: ChordQualityId } | null>(null);
  const group = browsing?.from === value ? browsing.group : getChordQuality(value).group;
  const qualities = CHORD_QUALITIES.filter((quality) =>
    palette === 'classic' ? quality.classic || quality.id === value : quality.group === group,
  );

  return (
    <fieldset className={styles.qualityField}>
      <legend>{label}</legend>
      {palette === 'jazz' && (
        <SegmentedControl
          ariaLabel={t('chords.editor.family', { quality: label })}
          value={group}
          onChange={(next) => setBrowsing({ group: next, from: value })}
          options={QUALITY_GROUPS.map((value) => ({ value, label: t(`chords.editor.${value}`) }))}
        />
      )}
      <div className={styles.qualityGrid}>
        {qualities.map((quality) => {
          const qualityLabel = t(
            quality.id === 'minor' || quality.id === 'major'
              ? `chords.${quality.id}`
              : `chords.quality.${quality.id}`,
          );
          return (
            <label key={quality.id} className={styles.quality}>
              <input
                type="radio"
                name={name}
                checked={quality.id === value}
                aria-label={qualityLabel}
                onChange={() => {
                  setBrowsing(null);
                  onChange(quality.id);
                }}
              />
              <strong>
                {CHORD_NOTE_NAMES[rootPc]}
                {quality.symbol}
              </strong>
              <span>{qualityLabel}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function shapeText(frets: Frets): string {
  return [...frets]
    .reverse()
    .map((fret) => fret ?? 'x')
    .join(' ');
}

function matchShapeChoices(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption | undefined,
  reference: Frets | null,
  previous: ChordShape[],
) {
  const nearby = findChordVoicings(spec, tuning, undefined, numFrets, reference);
  const closest = nearby[0];
  if (!reference || !closest) return { shapes: nearby, frets: closest?.frets ?? null };

  const slots = Array<ChordShape | undefined>(nearby.length).fill(undefined);
  const oldSlot = previous.findIndex((shape) => chordShapeDistance(reference, shape.frets) === 0);
  const selectedSlot = Math.min(slots.length - 1, Math.max(0, oldSlot));
  slots[selectedSlot] = closest;
  const used = new Set([shapeText(closest.frets)]);

  for (const [slot, shape] of previous.slice(0, slots.length).entries()) {
    const key = shapeText(shape.frets);
    if (!slots[slot] && !used.has(key) && isChordShapeValid(spec, tuning, shape, numFrets)) {
      slots[slot] = shape;
      used.add(key);
    }
  }

  // Alternate familiar and nearby shapes so players can still explore other neck positions.
  const familiar = findChordVoicings(spec, tuning, undefined, numFrets);
  for (let i = 0; i < nearby.length && used.size < slots.length; i++) {
    for (const shape of [familiar[i], nearby[i]]) {
      if (!shape || used.size >= slots.length) continue;
      const key = shapeText(shape.frets);
      if (used.has(key)) continue;
      let bestSlot = -1;
      let bestDistance = Infinity;
      for (let slot = 0; slot < slots.length; slot++) {
        if (slots[slot]) continue;
        const old = previous[slot];
        const distance = old ? chordShapeDistance(old.frets, shape.frets) : Infinity;
        if (bestSlot < 0 || distance < bestDistance) {
          bestSlot = slot;
          bestDistance = distance;
        }
      }
      slots[bestSlot] = shape;
      used.add(key);
    }
  }
  return { shapes: slots.filter((shape) => shape !== undefined), frets: closest.frets };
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

function ShapeOption({ frets, leftHanded }: { frets: Frets; leftHanded: boolean }) {
  const { t } = useI18n();
  const { min, max, start, rows } = fretWindow(frets);
  const position = min !== max
    ? t('chords.editor.fretRange', { from: min, to: max })
    : max ? t('chords.editor.fret', { fret: max }) : t('chords.editor.open');
  const strings = leftHanded ? frets : [...frets].reverse();
  return (
    <>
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
        <code>{shapeText(frets)}</code>
      </span>
    </>
  );
}

function ShapeDiagram({
  frets,
  tuning,
  symbol,
  chord,
  leftHanded,
}: {
  frets: Frets;
  tuning: GuitarTuningConfig;
  symbol: string;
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
        <VoicingFamily chord={chord} tuning={tuning} frets={frets} />
        <code data-selectable="true">{shapeText(frets)}</code>
        <span>{t('chords.editor.legend')}</span>
      </figcaption>
    </figure>
  );
}

export function ChordEditor({
  tuning,
  chord,
  frets,
  onChordChange,
  onShapeChange,
  initialPalette = 'classic',
  leftHanded = false,
  numFrets,
}: ChordEditorProps) {
  const { t } = useI18n();
  const shapeGroup = useId();
  const choicesRef = useRef<HTMLDivElement>(null);
  const selectedChoiceRef = useRef<HTMLLabelElement>(null);
  const [palette, setPalette] = useState<{ value: Palette; chord: ChordSpec } | null>(null);
  const needsJazz =
    !getChordQuality(chord.quality).classic || (chord.lower && !getChordQuality(chord.lower.quality).classic);
  const catalog = needsJazz && palette?.chord !== chord ? 'jazz' : (palette?.value ?? initialPalette);
  const [preview, setPreview] = useState<{
    chord: ChordSpec;
    tuning: GuitarTuningConfig;
    numFrets?: FretCountOption;
    shapes: ChordShape[];
  } | null>(null);
  const shapes = useMemo(
    () =>
      preview?.chord === chord && preview.tuning === tuning && preview.numFrets === numFrets
        ? preview.shapes
        : findChordVoicings(chord, tuning, undefined, numFrets),
    [chord, numFrets, preview, tuning],
  );
  const symbol = formatChordSymbol(chord);
  const construction: Construction = chord.lower ? 'poly' : chord.bassPc !== undefined ? 'slash' : 'chord';
  const bassLayer = chord.lower ?? chord;
  const bassIntervals = getChordQuality(bassLayer.quality).intervals;
  const selectedText = frets && shapeText(frets);
  const choices =
    frets && !shapes.some((shape) => shapeText(shape.frets) === selectedText) ? [{ frets }, ...shapes] : shapes;

  // Reveal the saved or matched card without moving the chord controls off screen.
  useLayoutEffect(() => {
    const list = choicesRef.current;
    const card = selectedChoiceRef.current;
    if (!list || !card) return;
    const top = card.offsetTop;
    const bottom = top + card.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [chord, frets, numFrets, tuning]);

  const changeChord = (next: ChordSpec) => {
    const intervals = getChordQuality((next.lower ?? next).quality).intervals;
    const resolved = next.inversion < intervals.length ? next : { ...next, inversion: 0 };
    const matched = matchShapeChoices(resolved, tuning, numFrets, frets, choices);
    setPreview({ chord: resolved, tuning, numFrets, shapes: matched.shapes });
    if (palette) setPalette({ value: catalog, chord: resolved });
    onChordChange(resolved, matched.frets);
  };

  const changeConstruction = (value: Construction) => {
    if (value === construction) return;
    const lowerRoot = (chord.rootPc + 10) % 12;
    changeChord({
      ...chord,
      inversion: 0,
      bassPc: value === 'slash' ? lowerRoot : undefined,
      lower: value === 'poly' ? { rootPc: lowerRoot, quality: 'major' } : undefined,
    });
  };

  return (
    <div className={styles.editor}>
      <Card className={styles.controls}>
        <header className={styles.heading}>
          <h2>{t('chords.editor.builder')}</h2>
          <SegmentedControl<Palette>
            ariaLabel={t('chords.editor.palette')}
            value={catalog}
            onChange={(value) => setPalette({ value, chord })}
            options={[
              { value: 'classic', label: t('settings.workspace.classic') },
              { value: 'jazz', label: t('chords.editor.jazz') },
            ]}
          />
        </header>
        <div className={styles.controlRow}>
          <NoteSelect
            label={t(chord.lower ? 'chords.editor.upperRoot' : 'fretboard.root')}
            value={chord.rootPc}
            onChange={(rootPc) => changeChord({ ...chord, rootPc })}
          />
          <SegmentedControl
            ariaLabel={t('chords.editor.construction')}
            value={construction}
            options={CONSTRUCTIONS.map((value) => ({ value, label: t(`chords.editor.${value}`) }))}
            onChange={changeConstruction}
          />
        </div>
        <QualityPicker
          label={t(chord.lower ? 'chords.editor.upperQuality' : 'chords.editor.quality')}
          value={chord.quality}
          rootPc={chord.rootPc}
          palette={catalog}
          onChange={(quality) => changeChord({ ...chord, quality })}
        />
        {chord.lower && (
          <div className={styles.lowerLayer}>
            <NoteSelect
              label={t('chords.editor.lowerRoot')}
              value={chord.lower.rootPc}
              onChange={(rootPc) => changeChord({ ...chord, lower: { rootPc, quality: bassLayer.quality } })}
            />
            <QualityPicker
              label={t('chords.editor.lowerQuality')}
              value={chord.lower.quality}
              rootPc={chord.lower.rootPc}
              palette={catalog}
              onChange={(quality) => changeChord({ ...chord, lower: { quality, rootPc: bassLayer.rootPc } })}
            />
          </div>
        )}
        <div className={styles.bottomControls}>
          {construction === 'slash' ? (
            <NoteSelect
              label={t('chords.editor.slashBass')}
              value={chord.bassPc ?? chord.rootPc}
              onChange={(bassPc) => changeChord({ ...chord, bassPc })}
            />
          ) : (
            <label className={styles.selectField}>
              {t(chord.lower ? 'chords.editor.lowerInversion' : 'chords.editor.inversion')}
              <select
                value={chord.inversion}
                onChange={(event) => changeChord({ ...chord, inversion: Number(event.target.value) })}
              >
                {bassIntervals.map((interval, index) => (
                  <option key={index} value={index}>
                    {t(index === 0 ? 'chords.editor.rootBass' : 'chords.editor.invertedBass', {
                      index,
                      note: CHORD_NOTE_NAMES[(bassLayer.rootPc + interval) % 12]!,
                    })}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className={styles.selectField}>
            <span>{t('chords.editor.spacing')}</span>
            <SegmentedControl<ChordSpec['spacing']>
              ariaLabel={t('chords.editor.spacing')}
              value={chord.spacing}
              options={SPACINGS.map((value) => ({ value, label: t(`chords.editor.${value}`) }))}
              onChange={(spacing) => changeChord({ ...chord, spacing })}
            />
          </div>
        </div>
        <p className={styles.help}>{t('chords.editor.spacingHelp')}</p>
      </Card>
      <Card className={styles.result}>
        <header className={styles.resultHeading}>
          <h2>{symbol}</h2>
          <span role="status">{t('chords.editor.shapes', { count: choices.length })}</span>
        </header>
        {frets && <ShapeDiagram tuning={tuning} chord={chord} frets={frets} symbol={symbol} leftHanded={leftHanded} />}
        {choices.length ? (
          <fieldset className={styles.shapeField}>
            <legend>{t('chords.editor.choose')}</legend>
            <div className={styles.shapeChoices} ref={choicesRef}>
              {choices.map(({ frets: shape }) => {
                const text = shapeText(shape);
                return (
                  <label key={text} className={styles.shapeChoice} ref={text === selectedText ? selectedChoiceRef : undefined}>
                    <input
                      type="radio"
                      name={shapeGroup}
                      checked={text === selectedText}
                      onChange={() => {
                        setPreview({ chord, tuning, numFrets, shapes: choices });
                        onShapeChange(shape);
                      }}
                    />
                    <ShapeOption frets={shape} leftHanded={leftHanded} />
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : (
          <p className={styles.empty}>{t('chords.editor.empty')}</p>
        )}
      </Card>
    </div>
  );
}

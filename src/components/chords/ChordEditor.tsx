import { useId, useMemo, useState } from 'react';
import {
  CHORD_NOTE_NAMES,
  CHORD_QUALITIES,
  findChordVoicings,
  formatChordSymbol,
  getChordQuality,
  type ChordQualityId,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { FretCountOption } from '../../domain/modes/types';
import { getTuningStringsLowToHigh, type GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Card, SegmentedControl } from '../ui/Primitives';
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

function ShapeDiagram({
  frets,
  tuning,
  symbol,
  leftHanded,
}: {
  frets: Frets;
  tuning: GuitarTuningConfig;
  symbol: string;
  leftHanded: boolean;
}) {
  const { t } = useI18n();
  const strings = getTuningStringsLowToHigh(tuning);
  if (leftHanded) strings.reverse();
  const stopped = frets.filter((fret): fret is number => fret !== null && fret > 0);
  const start = stopped.length && Math.max(...stopped) > 4 ? Math.min(...stopped) : 1;
  const rows = Array.from(
    { length: Math.max(4, ...stopped.map((fret) => fret - start + 1)) },
    (_, i) => i + start,
  );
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

  const changeChord = (next: ChordSpec) => {
    const intervals = getChordQuality((next.lower ?? next).quality).intervals;
    const resolved = next.inversion < intervals.length ? next : { ...next, inversion: 0 };
    const result = findChordVoicings(resolved, tuning, undefined, numFrets);
    setPreview({ chord: resolved, tuning, numFrets, shapes: result });
    if (palette) setPalette({ value: catalog, chord: resolved });
    onChordChange(resolved, result[0]?.frets ?? null);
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
        {frets && <ShapeDiagram tuning={tuning} frets={frets} symbol={symbol} leftHanded={leftHanded} />}
        {choices.length ? (
          <fieldset className={styles.shapeField}>
            <legend>{t('chords.editor.choose')}</legend>
            <div className={styles.shapeChoices}>
              {choices.map(({ frets: shape }) => {
                const text = shapeText(shape);
                return (
                  <label key={text} className={styles.shapeChoice}>
                    <input
                      type="radio"
                      name={shapeGroup}
                      checked={text === selectedText}
                      onChange={() => onShapeChange(shape)}
                    />
                    <code>{text}</code>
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

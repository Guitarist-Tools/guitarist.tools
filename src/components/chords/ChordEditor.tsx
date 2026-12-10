import { useId, useMemo, useState } from 'react';
import {
  CHORD_NOTE_NAMES,
  CHORD_QUALITIES,
  chordShapeDistance,
  findChordVoicings,
  getChordQuality,
  isChordShapeValid,
  type ChordQualityId,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import type { FretCountOption } from '../../domain/modes/types';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { Card, SegmentedControl } from '../ui/Primitives';
import { groupChordShapes, locateChordShape, type ShapeGroup } from '../../domain/chordShapeGroups';
import { ChordShapePicker } from './ChordShapePicker';
import styles from './ChordEditor.module.css';

type Palette = 'classic' | 'jazz';
type Construction = 'chord' | 'slash' | 'poly';
type QualityGroup = (typeof CHORD_QUALITIES)[number]['group'];
type Frets = ChordShape['frets'];

interface ChordEditorProps {
  readonly tuning: GuitarTuningConfig;
  readonly chord: ChordSpec;
  readonly frets: Frets | null;
  readonly sourceFrets?: Frets;
  readonly onChordChange: (chord: ChordSpec, frets: Frets | null, sourceFrets?: Frets) => void;
  readonly onShapeChange: (frets: Frets, sourceFrets?: Frets) => void;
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
  const used = new Set([closest.frets.join(',')]);

  for (const [slot, shape] of previous.slice(0, slots.length).entries()) {
    const key = shape.frets.join(',');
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
      const key = shape.frets.join(',');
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

export function ChordEditor({
  tuning,
  chord,
  frets,
  sourceFrets,
  onChordChange,
  onShapeChange,
  initialPalette = 'classic',
  leftHanded = false,
  numFrets,
}: ChordEditorProps) {
  const { t } = useI18n();
  const [palette, setPalette] = useState<{ value: Palette; chord: ChordSpec } | null>(null);
  const needsJazz =
    !getChordQuality(chord.quality).classic || (chord.lower && !getChordQuality(chord.lower.quality).classic);
  const catalog = needsJazz && palette?.chord !== chord ? 'jazz' : (palette?.value ?? initialPalette);
  const [preview, setPreview] = useState<{
    chord: ChordSpec;
    tuning: GuitarTuningConfig;
    numFrets?: FretCountOption;
    choices: ChordShape[];
    groups: ShapeGroup[];
  } | null>(null);
  const { choices, groups } = useMemo(() => {
    if (preview?.chord === chord && preview.tuning === tuning && preview.numFrets === numFrets) return preview;
    const shapes = findChordVoicings(chord, tuning, undefined, numFrets);
    const choices = frets && !shapes.some((shape) => shape.frets.join(',') === frets.join(','))
      ? [{ frets }, ...shapes] : shapes;
    const source = sourceFrets ? { frets: sourceFrets } : null;
    return { choices, groups: groupChordShapes(chord, tuning, choices, { source }) };
  }, [preview, chord, tuning, numFrets, frets, sourceFrets]);
  const selected = locateChordShape(groups, frets);
  const construction: Construction = chord.lower ? 'poly' : chord.bassPc !== undefined ? 'slash' : 'chord';
  const bassLayer = chord.lower ?? chord;
  const bassIntervals = getChordQuality(bassLayer.quality).intervals;
  const changeChord = (next: ChordSpec) => {
    const intervals = getChordQuality((next.lower ?? next).quality).intervals;
    const resolved = next.inversion < intervals.length ? next : { ...next, inversion: 0 };
    const matched = matchShapeChoices(resolved, tuning, numFrets, frets, choices);
    const context = chord.rootPc === resolved.rootPc && !chord.lower && !resolved.lower
      ? { source: selected?.parent, previousGroups: groups } : undefined;
    const nextGroups = groupChordShapes(resolved, tuning, matched.shapes, context);
    const nextChoice = locateChordShape(nextGroups, matched.frets);
    setPreview({ chord: resolved, tuning, numFrets, choices: matched.shapes, groups: nextGroups });
    if (palette) setPalette({ value: catalog, chord: resolved });
    onChordChange(resolved, matched.frets, nextChoice?.extensions.length ? nextChoice.parent?.frets : undefined);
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
      <ChordShapePicker chord={chord} tuning={tuning} frets={frets} groups={groups} count={choices.length}
        selected={selected} leftHanded={leftHanded} onChange={(shape, parentFrets) => {
          setPreview({ chord, tuning, numFrets, choices, groups });
          onShapeChange(shape, parentFrets);
        }} />
    </div>
  );
}

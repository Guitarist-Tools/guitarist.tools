import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CHORD_NOTE_NAMES,
  CHORD_QUALITIES,
  findChordVoicings,
  formatChordNote,
  formatChordRoot,
  getChordQuality,
  type ChordQualityId,
  type ChordShape,
  type ChordSpec,
} from '../../domain/chordVoicings';
import { canOmitRoot, chordInversionOptions } from '../../domain/chordCatalog';
import { setRootless } from '../../domain/chordColors';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { HandSpanCalibration } from '../../domain/handSpan';
import type { FretCountOption } from '../../domain/modes/types';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { groupChordShapes, locateChordShape, matchShapeChoices, type ShapeGroup } from '../../domain/chordShapeGroups';
import { ChordShapePicker } from './ChordShapePicker';
import styles from './ChordEditor.module.css';

type Palette = 'classic' | 'jazz';
type Construction = 'chord' | 'slash' | 'poly';
type QualityGroup = (typeof CHORD_QUALITIES)[number]['group'];
type Frets = ChordShape['frets'];

interface ChordEditorProps {
  readonly shapeActions: ReactNode;
  readonly tuning: GuitarTuningConfig;
  readonly accidentalStyle: AccidentalStyle;
  readonly chord: ChordSpec;
  readonly frets: Frets | null;
  readonly sourceFrets?: Frets;
  readonly onChordChange: (chord: ChordSpec, frets: Frets | null, sourceFrets?: Frets) => void;
  readonly onShapeChange: (frets: Frets, sourceFrets?: Frets) => void;
  readonly initialPalette?: Palette;
  readonly leftHanded?: boolean;
  readonly numFrets?: FretCountOption;
  readonly handSpan?: HandSpanCalibration;
}

interface PreviewState {
  readonly chord: ChordSpec;
  readonly tuning: GuitarTuningConfig;
  readonly numFrets?: FretCountOption;
  readonly handSpan?: HandSpanCalibration;
  readonly frets: Frets | null;
  readonly sourceFrets?: Frets;
  readonly choices: ChordShape[];
  readonly groups: ShapeGroup[];
}

const QUALITY_GROUPS = [...new Set(CHORD_QUALITIES.map(({ group }) => group))];
const QUALITY_ROOT_NAMES = [...new Set(CHORD_NOTE_NAMES.flatMap((note, pc) => [
  note, formatChordRoot(pc, 'sharps'), formatChordRoot(pc, 'flats'),
]))];
const CONSTRUCTIONS = ['chord', 'slash', 'poly'] as const;
const SPACINGS = ['any', 'close', 'spread'] as const;

function NoteSelect({
  label,
  value,
  accidentalStyle,
  onChange,
}: {
  label: string;
  value: number;
  accidentalStyle: AccidentalStyle;
  onChange: (value: number) => void;
}) {
  const selectId = useId();
  return (
    <label className={styles.selectField} htmlFor={selectId}>
      {label}
      <select id={selectId} value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {CHORD_NOTE_NAMES.map((_, pc) => (
          <option key={pc} value={pc}>
            {formatChordRoot(pc, accidentalStyle)}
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
  accidentalStyle,
}: {
  label: string;
  value: ChordQualityId;
  onChange: (value: ChordQualityId) => void;
  rootPc: number;
  palette: Palette;
  accidentalStyle: AccidentalStyle;
}) {
  const { t } = useI18n();
  const name = useId();
  const textMeasure = useRef<HTMLSpanElement>(null);
  const [browsing, setBrowsing] = useState<{ group: QualityGroup; from: ChordQualityId } | null>(null);
  const group = browsing?.from === value ? browsing.group : getChordQuality(value).group;
  const isExtensions = palette === 'jazz' && group === 'Extensions';
  const root = formatChordRoot(rootPc, accidentalStyle);
  const qualities = CHORD_QUALITIES
    .filter(quality => palette === 'classic' ? quality.classic || quality.id === value : quality.group === group)
    .map(quality => ({
      ...quality,
      displayName: t(quality.id === 'minor' || quality.id === 'major'
        ? `chords.${quality.id}`
        : `chords.quality.${quality.id}`),
    }));
  const higherExtensions = isExtensions
    ? qualities.filter(({ intervals }) => intervals.some((interval) => interval >= 17))
    : [];

  useLayoutEffect(() => {
    const measure = textMeasure.current;
    const picker = measure?.parentElement;
    if (!measure || !picker) return;
    let lastWidth = -1;
    const updateWidth = () => {
      const width = Math.ceil(measure.getBoundingClientRect().width);
      if (width === lastWidth) return;
      lastWidth = width;
      picker.style.setProperty('--quality-text-width', `${width}px`);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(measure);
    return () => observer.disconnect();
  }, []);

  function renderQuality({ id, symbol, displayName }: (typeof qualities)[number]) {
    return (
      <label key={id} className={styles.quality}>
        <input
          type="radio"
          name={name}
          checked={id === value}
          onChange={() => {
            setBrowsing(null);
            onChange(id);
          }}
        />
        <strong className={styles.qualitySymbol}>{root + symbol}</strong>{' '}
        <span className={styles.qualityName}>{displayName}</span>
      </label>
    );
  }

  return (
    <fieldset className={isExtensions ? `${styles.qualityField} ${styles.extensionField}` : styles.qualityField}>
      <legend>{label}</legend>
      <span ref={textMeasure} className={styles.qualityMeasure} aria-hidden="true">
        {qualities.map(({ id, symbol }) => (
          <span key={`symbol-${id}`} className={styles.qualitySymbol}>
            {QUALITY_ROOT_NAMES.map(note => note + symbol).join('\n')}
          </span>
        ))}
        {qualities.map(({ id, displayName }) => (
          <span key={id} className={styles.qualityName}>{displayName}</span>
        ))}
      </span>
      {palette === 'jazz' && (
        <SegmentedControl
          ariaLabel={t('chords.editor.family', { quality: label })}
          value={group}
          onChange={(next) => setBrowsing({ group: next, from: value })}
          options={QUALITY_GROUPS.map((item) => ({ value: item, label: t(`chords.editor.${item}`) }))}
        />
      )}
      <div className={styles.qualityGrid}>
        {qualities.filter((quality) => !higherExtensions.includes(quality)).map(renderQuality)}
      </div>
      {higherExtensions.length > 0 && (
        <div className={styles.qualityGrid}>{higherExtensions.map(renderQuality)}</div>
      )}
    </fieldset>
  );
}

function BassAndSpacingControls({
  chord,
  construction,
  accidentalStyle,
  onChange,
}: {
  chord: ChordSpec;
  construction: Construction;
  accidentalStyle: AccidentalStyle;
  onChange: (next: ChordSpec) => void;
}) {
  const { t } = useI18n();
  const inversionId = useId();
  const inversionHelpId = useId();
  const spacingHelpId = useId();
  const slash = construction === 'slash';

  return (
    <div className={styles.voicingControls}>
      <div className={styles.selectField}>
        <div className={styles.voicingLabel}>
          <label htmlFor={inversionId}>
            {t(slash ? 'chords.editor.slashBass' : chord.lower ? 'chords.editor.lowerInversion' : 'chords.editor.inversion')}
          </label>
          <Button
            variant="ghost"
            size="sm"
            icon="help"
            className={styles.helpButton}
            aria-label={t('chords.editor.voicingHelpLabel')}
            popoverTarget={inversionHelpId}
          />
          <div id={inversionHelpId} popover="auto" className={styles.voicingHelp}>
            {!slash && <p id={`${inversionHelpId}-note`}>{t('chords.editor.inversionHelp')}</p>}
            <p id={spacingHelpId}>{t('chords.editor.spacingHelp')}</p>
          </div>
        </div>
        <select
          id={inversionId}
          aria-describedby={slash ? undefined : `${inversionHelpId}-note`}
          value={slash ? chord.bassPc ?? chord.rootPc : chord.inversion}
          onChange={(event) => {
            const value = Number(event.target.value);
            onChange(slash ? { ...chord, bassPc: value } : { ...chord, inversion: value });
          }}
        >
          {slash ? CHORD_NOTE_NAMES.map((_, pc) => (
            <option key={pc} value={pc}>{formatChordNote(pc, accidentalStyle, chord)}</option>
          )) : chordInversionOptions(chord, accidentalStyle).map(({ index, note }) => (
            <option key={index} value={index}>
              {t(index === 0 ? 'chords.editor.rootBass' : 'chords.editor.invertedBass', { index, note })}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.selectField}>
        <span>{t('chords.editor.spacing')}</span>
        <SegmentedControl<ChordSpec['spacing']>
          ariaLabel={t('chords.editor.spacing')}
          ariaDescribedBy={spacingHelpId}
          value={chord.spacing}
          options={SPACINGS.map((value) => ({ value, label: t(`chords.editor.${value}`) }))}
          onChange={(spacing) => onChange({ ...chord, spacing })}
        />
      </div>
      {canOmitRoot(chord) && (
        <label className={styles.rootless}>
          <input type="checkbox" checked={!!chord.rootless}
            onChange={event => onChange(setRootless(chord, event.target.checked))} />
          {t('chords.editor.rootless')}
        </label>
      )}
    </div>
  );
}

/** Interactive chord builder and tuning-aware voicing selector. */
export function ChordEditor({
  shapeActions,
  tuning,
  accidentalStyle,
  chord,
  frets,
  sourceFrets,
  onChordChange,
  onShapeChange,
  initialPalette = 'classic',
  leftHanded = false,
  numFrets,
  handSpan,
}: ChordEditorProps) {
  const { t } = useI18n();
  const [palette, setPalette] = useState<{ value: Palette; chord: ChordSpec } | null>(null);
  const needsJazz =
    !getChordQuality(chord.quality).classic || (chord.lower && !getChordQuality(chord.lower.quality).classic);
  const catalog: Palette = needsJazz && palette?.chord !== chord ? 'jazz' : (palette?.value ?? initialPalette);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  const { choices, groups } = useMemo(() => {
    if (
      preview?.chord === chord
      && preview.tuning === tuning
      && preview.numFrets === numFrets
      && preview.handSpan === handSpan
      && preview.frets === frets
      && preview.sourceFrets === sourceFrets
    ) {
      return preview;
    }
    const shapes = findChordVoicings(chord, tuning, undefined, numFrets, undefined, undefined, undefined, handSpan);
    const mergedChoices = frets && !shapes.some((shape) => shape.frets.join(',') === frets.join(','))
      ? [{ frets }, ...shapes]
      : shapes;
    const source = sourceFrets ? { frets: sourceFrets } : null;
    return { choices: mergedChoices, groups: groupChordShapes(chord, tuning, mergedChoices, { source }) };
  }, [preview, chord, tuning, numFrets, handSpan, frets, sourceFrets]);

  const selected = locateChordShape(groups, frets);
  const construction: Construction = chord.lower ? 'poly' : chord.bassPc !== undefined ? 'slash' : 'chord';
  const bassLayer = chord.lower ?? chord;

  const changeChord = (next: ChordSpec) => {
    const intervals = getChordQuality((next.lower ?? next).quality).intervals;
    const resolved = next.inversion < intervals.length ? next : { ...next, inversion: next.rootless ? 1 : 0 };
    const matched = matchShapeChoices(resolved, tuning, numFrets, frets, choices, handSpan);
    const context = chord.rootPc === resolved.rootPc && !chord.lower && !resolved.lower
      ? { source: selected?.parent, previousGroups: groups }
      : undefined;
    const nextGroups = groupChordShapes(resolved, tuning, matched.shapes, context);
    const nextChoice = locateChordShape(nextGroups, matched.frets);
    const nextSourceFrets = nextChoice?.extensions.length ? nextChoice.parent?.frets : undefined;
    setPreview({
      chord: resolved,
      tuning,
      numFrets,
      handSpan,
      frets: matched.frets,
      sourceFrets: nextSourceFrets,
      choices: matched.shapes,
      groups: nextGroups,
    });
    if (palette || catalog !== initialPalette) setPalette({ value: catalog, chord: resolved });
    onChordChange(resolved, matched.frets, nextSourceFrets);
  };

  const changeConstruction = (value: Construction) => {
    if (value === construction) return;
    const lowerRoot = (chord.rootPc + 10) % 12;
    changeChord({
      ...chord,
      inversion: 0,
      rootless: undefined,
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
            accidentalStyle={accidentalStyle}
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
          accidentalStyle={accidentalStyle}
          onChange={(quality) => changeChord({ ...chord, quality })}
        />
        {chord.lower && (
          <div className={styles.lowerLayer}>
            <NoteSelect
              label={t('chords.editor.lowerRoot')}
              value={chord.lower.rootPc}
              accidentalStyle={accidentalStyle}
              onChange={(rootPc) => changeChord({ ...chord, lower: { rootPc, quality: bassLayer.quality } })}
            />
            <QualityPicker
              label={t('chords.editor.lowerQuality')}
              value={chord.lower.quality}
              rootPc={chord.lower.rootPc}
              palette={catalog}
              accidentalStyle={accidentalStyle}
              onChange={(quality) => changeChord({ ...chord, lower: { quality, rootPc: bassLayer.rootPc } })}
            />
          </div>
        )}
      </Card>
      <ChordShapePicker
        shapeActions={shapeActions}
        chord={chord}
        accidentalStyle={accidentalStyle}
        tuning={tuning}
        frets={frets}
        groups={groups}
        count={choices.length}
        selected={selected}
        leftHanded={leftHanded}
        voicingControls={(
          <MobileDisclosure
            className={styles.voicingDisclosure}
            label={`${t(construction === 'slash' ? 'chords.editor.slashBass' : chord.lower ? 'chords.editor.lowerInversion' : 'chords.editor.inversion')} & ${t('chords.editor.spacing')}`}
            summaryHint={[t(`chords.editor.${chord.spacing}`), chord.rootless && t('chords.editor.rootless')].filter(Boolean).join(' · ')}
            icon="tune"
          >
            <BassAndSpacingControls
              chord={chord}
              construction={construction}
              accidentalStyle={accidentalStyle}
              onChange={changeChord}
            />
          </MobileDisclosure>
        )}
        onChange={(shape, parentFrets) => {
          setPreview({ chord, tuning, numFrets, handSpan, frets: shape, sourceFrets: parentFrets, choices, groups });
          onShapeChange(shape, parentFrets);
        }}
      />
    </div>
  );
}

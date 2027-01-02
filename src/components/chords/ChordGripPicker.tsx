import { useId, useMemo, useState, type CSSProperties } from 'react';
import { copyGrip, filterGrips, gripCatalog, parseGrip, type GripFilters } from '../../domain/chordGripPicker';
import type { ChordSequence } from '../../domain/chordSequence';
import { chordNeckFrets } from '../../domain/chordSequenceDraft';
import { formatChordSymbol, formatFretTab, type ChordShape, type ChordSpec } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { ChordShapeDiagram } from './ChordShapeDiagram';
import { ShapeOption } from './ChordShapePicker';
import editor from './ChordEditor.module.css';
import styles from './ChordGripPicker.module.css';

interface Props {
  sequence: ChordSequence;
  index: number;
  accidentalStyle?: AccidentalStyle;
  onChoose: (shape: ChordShape) => void;
  close: () => void;
}

type Mode = 'browse' | 'copy' | 'manual';
const PAGE_SIZE = 24;

export function FindShapeButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return <Button icon="search" size="sm" aria-haspopup="dialog" onClick={onClick}>
    {t('grip.find')}
  </Button>;
}

/** Both editors keep their quick choices. Build the full catalog only while browsing. */
export function ChordGripPicker({ sequence, index, accidentalStyle = 'auto', onChoose, close }: Props) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { chords, tuning } = sequence;
  const { spec, frets } = chords[index]!;
  const max = chordNeckFrets(data, tuning);
  const handSpan = data.handSpan;
  const leftHanded = !!data.leftHandedMode;
  const symbol = formatChordSymbol(spec, accidentalStyle);
  const name = useId();
  const [mode, setMode] = useState<Mode>('browse');
  const [filters, setFilters] = useState<GripFilters>({});
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selection, setSelection] = useState(frets?.join(','));
  const [input, setInput] = useState<string>();
  const [sourceId, setSourceId] = useState<string>();

  const catalog = useMemo(
    () => gripCatalog(spec, tuning, max, frets ? [{ frets }] : [], handSpan),
    [spec, tuning, max, frets, handSpan],
  );
  const matches = useMemo(() => filterGrips(catalog, filters), [catalog, filters]);
  const sources = useMemo(() => chords.flatMap((chord, i) => {
    if (i === index || !chord.frets) return [];
    const shape = copyGrip(chord, spec, tuning, max, handSpan);
    if (!shape) return [];
    const shift = shape.frets.find(f => f !== null)! - chord.frets.find(f => f !== null)!;
    return [{ ...chord, frets: chord.frets, shape, number: i + 1, shift }];
  }), [chords, index, spec, tuning, max, handSpan]);
  const source = sources.find(s => s.id === sourceId) ?? sources[0];
  const manual = parseGrip(input ?? '', spec, tuning, max, handSpan);
  const visible = matches.slice(0, limit);
  const choice = mode === 'copy' ? source?.shape : mode === 'manual' ? manual.shape
    : matches.length === 1 ? matches[0] : visible.find(s => s.frets.join(',') === selection);

  function preview(chord: ChordSpec, grip: ChordShape['frets']) {
    return <ChordShapeDiagram chord={chord} frets={grip} symbol={formatChordSymbol(chord, accidentalStyle)}
      tuning={tuning} accidentalStyle={accidentalStyle} leftHanded={leftHanded} />;
  }

  return <ModalDialog open size="xl" onClose={close}
    title={`${t('chords.editor.choose')} · ${index + 1} · ${symbol}`}
    dialogClassName={mode === 'browse' ? styles.catalog : styles.detail}
    footer={<>
      {choice && <code className={styles.tab}>{formatFretTab(choice.frets)}</code>}
      <Button onClick={close}>{t('common.cancel')}</Button>
      <Button variant="primary" disabled={!choice} onClick={() => {
        if (choice) { onChoose(choice); close(); }
      }}>{t('tabs.applyMeter')}</Button>
    </>}>
    <SegmentedControl<Mode> ariaLabel={t('chords.editor.choose')} value={mode} onChange={next => {
      if (next === 'manual' && input === undefined) setInput(formatFretTab(choice?.frets ?? frets ?? []));
      setMode(next);
    }}
      options={(['browse', 'copy', 'manual'] as const).map(value => ({ value, label: t(`grip.${value}`) }))} />

    {mode === 'browse' && <>
      <Filters filters={filters} max={max} count={tuning.stringCount} onChange={next => {
        setFilters(next);
        setLimit(PAGE_SIZE);
      }} />
      <div role="status">{matches.length ? t('chords.editor.shapes', { count: matches.length })
        : catalog.length ? t('grip.noMatches') : t('chords.editor.empty')}</div>
      <div className={editor.shapeChoices} style={{ '--shape-strings': tuning.stringCount } as CSSProperties}
        role="radiogroup" aria-label={t('chords.editor.choose')}>
        {visible.map(shape => {
          const key = shape.frets.join(',');
          return <label key={key} className={editor.shapeChoice}>
            <input type="radio" name={name} checked={choice === shape} onChange={() => setSelection(key)} />
            <ShapeOption frets={shape.frets} tuning={tuning} chord={spec}
              accidentalStyle={accidentalStyle} leftHanded={leftHanded} />
          </label>;
        })}
      </div>
      {visible.length < matches.length &&
        <Button onClick={() => setLimit(n => n + PAGE_SIZE)}>{t('stats.loadMore')}</Button>}
    </>}

    {mode === 'copy' && (source ? <>
      <label className={styles.field}>{t('grip.source')}
        <select value={source.id} onChange={e => setSourceId(e.target.value)}>
          {sources.map(s => <option key={s.id} value={s.id}>
            {s.number} · {formatChordSymbol(s.spec, accidentalStyle)} · {formatFretTab(s.frets)}
          </option>)}
        </select>
      </label>
      <div className={styles.preview}>
        {preview(source.spec, source.frets)}
        <strong>{source.shift > 0 ? '+' : ''}{source.shift} {t('study.semitones')}</strong>
        {preview(spec, source.shape.frets)}
      </div>
    </> : <p>{t('grip.noSource')}</p>)}

    {mode === 'manual' && <>
      <label className={styles.field}>{t('grip.hint')}
        <input type="text" autoComplete="off" spellCheck={false} value={input ?? ''} aria-invalid={!!manual.error}
          aria-describedby={manual.error ? name : undefined} onChange={e => setInput(e.target.value)} />
      </label>
      <div className={styles.manual}>
        {manual.error ? <p id={name} role="status">{t(`grip.${manual.error}`, { count: tuning.stringCount, max })}</p>
          : preview(spec, manual.shape.frets)}
      </div>
    </>}
  </ModalDialog>;
}

function Filters({ filters, max, count, onChange }: {
  filters: GripFilters; max: number; count: number; onChange: (filters: GripFilters) => void;
}) {
  const { t } = useI18n();
  const [from, to] = filters.range ?? [0, max];
  const frets = Array.from({ length: max + 1 }, (_, i) => <option key={i}>{i}</option>);
  const strings = Array.from({ length: count }, (_, i) => i + 1);
  const allowed = filters.strings ?? strings;
  return <div className={styles.filters}>
    <label className={styles.field}>{t('grip.search')}
      <input type="search" placeholder="x 10 12 x 11 …" value={filters.query ?? ''}
        onChange={e => onChange({ ...filters, query: e.target.value })} />
    </label>
    <div className={styles.field}>{t('explorer.mask.fretRange')}
      <div className={styles.range}>
        <select aria-label={t('markers.from')} value={from} onChange={e => {
          const n = Number(e.target.value);
          onChange({ ...filters, range: [n, Math.max(n, to)] });
        }}>{frets}</select>
        <span aria-hidden="true">–</span>
        <select aria-label={t('markers.to')} value={to} onChange={e => {
          const n = Number(e.target.value);
          onChange({ ...filters, range: [Math.min(n, from), n] });
        }}>{frets}</select>
      </div>
    </div>
    <label className={styles.field}>{t('tools.notes')}
      <select value={filters.voices ?? ''} onChange={e => onChange({ ...filters, voices: Number(e.target.value) || undefined })}>
        <option value="">{t('chords.editor.any')}</option>
        {strings.slice(1).map(n => <option key={n}>{n}</option>)}
      </select>
    </label>
    <div className={styles.field}>{t('builder.strings')}
      <div className={styles.strings} role="group" aria-label={t('builder.strings')}>
        {strings.map(n => <Button key={n} size="sm" aria-pressed={allowed.includes(n)}
          onClick={() => onChange({
            ...filters, strings: allowed.includes(n) ? allowed.filter(s => s !== n) : [...allowed, n],
          })}>{n}</Button>)}
      </div>
    </div>
    <Button size="sm" variant="ghost" onClick={() => onChange({})}>{t('common.reset')}</Button>
  </div>;
}

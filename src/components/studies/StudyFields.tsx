import { useId, useMemo, useState } from 'react';
import {
  DEFAULT_CHORD_SPEC, CHORD_NOTE_NAMES, CHORD_QUALITIES, canOmitRoot,
  chordInversionOptions, formatChordSymbol, formatFretTab, type ChordSpec,
} from '../../domain/chordCatalog';
import { setRootless } from '../../domain/chordColors';
import { withChordShape } from '../../domain/chordTranspose';
import { findChordVoicings } from '../../domain/chordVoicings';
import { pruneVoicingOptions, type VoicingOptions } from '../../domain/sequenceVoicings';
import { fromSequence, newId, type Fraction, type HarmonyMaterial, type MelodyMaterial, type Pulse, type RhythmMaterial, type Study } from '../../domain/studies';
import { inferTuningInstrument } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { ChordGripPicker, FindShapeButton } from '../chords/ChordGripPicker';
import { Button } from '../ui/Primitives';
import { PulseMark } from './StudyPlayer';
import { VariationSettings } from './VariationControls';
import styles from './Study.module.css';

interface FieldProps<T> {
  value: T;
  onChange: (value: T) => void;
}

export function NumberField({ value, onChange, label, min, max, className }: FieldProps<number> & { label: string; min: number; max: number; className?: string }) {
  const [text, setText] = useState<string>();
  return <label className={className ?? styles.field}>
    <span>{label}</span>
    <input type="number" min={min} max={max} value={text ?? value} onChange={e => {
      setText(e.target.value);
      const n = e.currentTarget.valueAsNumber;
      if (Number.isInteger(n) && n >= min && n <= max) onChange(n);
    }} onBlur={() => setText(undefined)} />
  </label>;
}

export function Duration({ value, onChange, label, className }: FieldProps<Fraction> & { label: string; className?: string }) {
  const numeratorId = useId();
  const [text, setText] = useState<string>();
  return <div className={`${styles.field} ${styles.durationField}${className ? ` ${className}` : ''}`}>
    <label htmlFor={numeratorId} className={styles.fieldLabel}>{label}</label>
    <div className={styles.fraction}>
      <input
        id={numeratorId}
        type="number"
        min={1}
        max={128}
        value={text ?? value[0]}
        onChange={e => {
          setText(e.target.value);
          const n = e.currentTarget.valueAsNumber;
          if (Number.isInteger(n) && n >= 1 && n <= 128) onChange([n, value[1]]);
        }}
        onBlur={() => setText(undefined)}
      />
      <span className={styles.fractionSlash} aria-hidden="true">/</span>
      <select aria-label={label + ' (1/n)'} value={value[1]} onChange={e => onChange([value[0], Number(e.target.value)])}>
        {[...new Set([1,2,3,4,5,6,7,8,10,12,14,16,20,24,28,32,40,48,56,64,80,96,112,128,value[1]])].map(n =>
          <option key={n} value={n}>{n}</option>)}
      </select>
    </div>
  </div>;
}

export function RhythmFields({ value, onChange }: FieldProps<RhythmMaterial>) {
  const { t } = useI18n();
  const { steps } = value;
  const [selected, setSelected] = useState(0);
  const i = Math.min(selected, steps.length-1);
  const step = steps[i]!;
  const update = (patch: Partial<Pulse>) => onChange({ ...value, steps: steps.map((s,k) => k === i ? { ...s, ...patch } : s) });
  return <>
    <div className={`${styles.fieldGrid} ${styles.fieldGrid2}`}>
      <NumberField label={t('study.steps')} min={1} max={1024} value={steps.length}
        onChange={n => onChange({ ...value, steps: Array.from({ length: n }, (_,k) => steps[k % steps.length]!) })} />
      <label className={styles.field}>
        <span>{t('builder.subdivision')}</span>
        <select value={steps.every(s => s.duration.join('/') === steps[0]!.duration.join('/')) ? steps[0]!.duration.join('/') : ''}
          onChange={e => {
            const [n,d] = e.target.value.split('/').map(Number);
            onChange({ ...value, steps: steps.map(s => ({ ...s, duration: [n!,d!] })) });
          }}>
          <option disabled value="">—</option>
          {['1/2','1/4','3/8','1/6','1/8','3/16','1/10','1/12','1/14','1/16','3/32','1/20','1/24','1/28','1/32','1/48','1/64']
            .map(d => <option key={d}>{d}</option>)}
        </select>
      </label>
    </div>
    <div className={styles.fieldActions}>
      <Button size="sm" icon="content_copy" onClick={() => onChange({ ...value, steps: steps.concat(steps) })}>
        {t('exercises.library.duplicate')}
      </Button>
    </div>
    <div className={styles.cells}>
      {steps.map((s,k) => <button key={k} type="button" aria-pressed={k===i}
        aria-label={String(k+1) + ' · ' + t(s.action === 'tie' ? 'tabs.tie' : s.action === 'rest' ? 'displacement.rest' :
          s.accent ? 'metronome.accent' : 'displacement.hit') + ' · ' + s.duration.join('/')}
        onClick={() => setSelected(k)}><PulseMark step={s} /></button>)}
    </div>
    <div className={styles.stepHeader}>
      <strong>#{i+1}</strong>
      <label><input type="checkbox" disabled={step.action !== 'play'} checked={!!step.accent}
        onChange={e => update({ accent: e.target.checked })} />{t('metronome.accent')}</label>
    </div>
    <div className={styles.fieldGrid}>
      <label className={styles.field}>
        <span>{t('tabs.rhythm')}</span>
        <select value={step.action} onChange={e => update({ action: e.target.value as Pulse['action'] })}>
          <option value="play">{t('displacement.hit')}</option>
          <option value="rest">{t('displacement.rest')}</option>
          <option value="tie">{t('tabs.tie')}</option>
        </select>
      </label>
      <label className={styles.field}>
        <span>{t('tabs.technique')}</span>
        <select disabled={step.action !== 'play'} value={step.direction ?? ''} onChange={e => update({ direction: e.target.value as Pulse['direction'] || undefined })}>
          <option value="">—</option><option value="down">↓ {t('study.pickDown')}</option>
          <option value="up">↑ {t('study.pickUp')}</option><option value="mute">× {t('chords.editor.muted')}</option>
        </select>
      </label>
      <Duration label={t('stats.col.duration')} value={step.duration} onChange={duration => update({ duration })} />
    </div>
  </>;
}

function withVoicingOptions(material: HarmonyMaterial, voicingOptions: VoicingOptions | undefined): HarmonyMaterial {
  if (voicingOptions) return { ...material, voicingOptions };
  const rest = { ...material };
  delete rest.voicingOptions;
  return rest;
}

export function HarmonyFields({ value, onChange, study, preview }: FieldProps<HarmonyMaterial> & { study: Study; preview: (next: HarmonyMaterial) => void }) {
  const { data } = usePractice();
  const { t } = useI18n();
  const { sequence, durations, source } = value;
  const { chords, tuning } = sequence;
  const [selected,setSelected] = useState(0);
  const [picking, setPicking] = useState(false);
  const i = Math.min(selected, chords.length-1);
  const current = chords[i]!;
  const { spec } = current;
  const shapes = useMemo(() => findChordVoicings(spec, tuning, 12, 24), [spec,tuning]);
  const saved = data.chordSequences.filter(s => s.chords.length && inferTuningInstrument(s.tuning) === study.instrument);
  const latest = saved.find(s => s.id === source?.id);
  const replace = (patch: Partial<typeof current>, unlockCurrent = false) => {
    const nextChords = chords.map((c, k) => k === i ? { ...c, ...patch } : c);
    const shouldUnlock = unlockCurrent || patch.frets === null;
    const nextOptions = shouldUnlock
      ? pruneVoicingOptions(value.voicingOptions, nextChords, { unlockIds: [current.id] })
      : value.voicingOptions;
    onChange(withVoicingOptions({ ...value, sequence: { ...sequence, chords: nextChords } }, nextOptions));
  };
  const patchSpec = (patch: Partial<ChordSpec>) => replace({ spec: { ...spec, ...patch },
    frets: null, sourceFrets: undefined, overlay: null }, true);
  return <>
    <div className={styles.formRow}>
      <label className={styles.field}>{t('chords.library')}
        <select value={source?.id ?? ''} onChange={e => {
          const next = saved.find(s => s.id === e.target.value);
          if (next) {
            onChange({
              ...fromSequence(study, next),
              ...(value.showChordTab ? { showChordTab: true } : {}),
              ...(value.variationCycles !== undefined ? { variationCycles: value.variationCycles } : {}),
            });
            setSelected(0);
          }
        }}>
          <option disabled value="">—</option>
          {saved.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {latest && JSON.stringify(latest) !== JSON.stringify(source) &&
        <Button onClick={() => {
          const nextOptions = pruneVoicingOptions(value.voicingOptions, latest.chords, {
            previousChords: chords,
            stringCount: latest.tuning.stringCount,
          });
          preview(withVoicingOptions({
            ...value, sequence: latest, source: latest, durations: fromSequence(study, latest, value).durations,
          }, nextOptions));
        }}>
          {t('study.update')}
        </Button>}
      <Button icon="add" onClick={() => {
        setSelected(chords.length);
        onChange({ ...value, sequence: { ...sequence, chords: [...chords,
          { id: newId('chord'), spec: DEFAULT_CHORD_SPEC, frets: null, overlay: null }] },
          durations: [...durations, durations.at(-1)!] });
      }}>{t('chords.add')}</Button>
    </div>
    <div className={styles.row}>
      <VariationSettings cycles={value.variationCycles} onChange={variationCycles => onChange({ ...value, variationCycles })} />
    </div>
    <div className={styles.chart}>
      {chords.map((c,k) => <button type="button" key={c.id} onClick={() => setSelected(k)} aria-pressed={i===k}>
        <b>{formatChordSymbol(c.spec)}</b>
        {c.spec.rootless && <>{' '}<small>{t('chords.editor.rootless')}</small></>}
        {' '}<small>{durations[k]!.join('/')}</small>
      </button>)}
    </div>
    <div className={styles.fieldGrid}>
      <label className={styles.field}>
        <span>{t('fretboard.root')}</span>
        <select value={spec.rootPc} onChange={e => patchSpec({ rootPc: Number(e.target.value), bassPc: undefined })}>
          {CHORD_NOTE_NAMES.map((note,k) => <option key={note} value={k}>{note}</option>)}
        </select>
      </label>
      <label className={styles.field}>
        <span>{t('chords.editor.quality')}</span>
        <select value={spec.quality} onChange={e => patchSpec({ quality: e.target.value as ChordSpec['quality'], inversion: spec.rootless ? 1 : 0 })}>
          {CHORD_QUALITIES.map(q => <option key={q.id} value={q.id}>{q.symbol || t('chords.major')}</option>)}
        </select>
      </label>
      <label className={styles.field}>
        <span>{t('chords.editor.inversion')}</span>
        <select value={spec.inversion} onChange={e => patchSpec({ inversion: Number(e.target.value), bassPc: undefined })}>
          {chordInversionOptions(spec).map(({ index, note }) =>
            <option key={index} value={index}>{index} · {note}</option>)}
        </select>
      </label>
      <label className={styles.field}>
        <span>{t('chords.editor.spacing')}</span>
        <select value={spec.spacing} onChange={e => patchSpec({ spacing: e.target.value as ChordSpec['spacing'] })}>
          <option value="any">{t('chords.editor.any')}</option>
          <option value="close">{t('chords.editor.close')}</option>
          <option value="spread">{t('chords.editor.spread')}</option>
        </select>
      </label>
      <Duration label={t('stats.col.duration')} value={durations[i]!}
        onChange={d => onChange({ ...value, durations: durations.map((prev,k) => k === i ? d : prev) })} />
      <div className={styles.gripField}>
        <label className={styles.field}>
          <span>{t('chords.editor.choose')}</span>
          <select value={current.frets ? formatFretTab(current.frets) : ''} onChange={e => replace({
            frets: shapes.find(shape => formatFretTab(shape.frets) === e.target.value)?.frets ?? null, sourceFrets: undefined,
          })}>
            <option value="">{t('chords.noShape')}</option>
            {[...new Set([...(current.frets ? [formatFretTab(current.frets)] : []), ...shapes.map(s => formatFretTab(s.frets))])]
              .map(label => <option key={label}>{label}</option>)}
          </select>
        </label>
        <FindShapeButton onClick={() => setPicking(true)} />
        {picking && <ChordGripPicker sequence={sequence} index={i} close={() => setPicking(false)}
          onChoose={shape => replace(withChordShape(current, shape, tuning))} />}
      </div>
    </div>
    {canOmitRoot(spec) && (
      <label>
        <input type="checkbox" checked={!!spec.rootless} onChange={event => {
          const next = setRootless(spec, event.target.checked);
          const grip = findChordVoicings(next, tuning, 1, 24, current.frets)[0];
          replace({ spec: next, frets: grip?.frets ?? null, sourceFrets: undefined }, true);
        }} />
        {t('chords.editor.rootless')}
      </label>
    )}
    <div className={styles.fieldActions}>
      <Button variant="danger" icon="delete" disabled={chords.length === 1} onClick={() => {
        const nextChords = chords.filter((_, k) => k !== i);
        const nextOptions = pruneVoicingOptions(value.voicingOptions, nextChords);
        onChange(withVoicingOptions({
          ...value, sequence: { ...sequence, chords: nextChords }, durations: durations.filter((_, k) => k !== i),
        }, nextOptions));
      }}>
        {t('chords.remove')}
      </Button>
    </div>
  </>;
}

export function MelodyFields({ value, onChange }: FieldProps<MelodyMaterial>) {
  const { t } = useI18n();
  const [text,setText] = useState<string>();
  return <div className={styles.formRow}>
    <label className={styles.field}>{t('study.melody')}
      <select value={value.mode} onChange={e => {
        const mode = e.target.value as MelodyMaterial['mode'];
        setText(undefined);
        onChange({ ...value, mode, values: mode === 'notes' ? [60,62,64,67] : mode === 'intervals' ? [0,3,7] : [1,3] });
      }}>
        <option value="degrees">{t('heatmap.degrees')}</option>
        <option value="notes">{t('tools.notes')} · MIDI</option>
        <option value="intervals">{t('tools.intervals')}</option>
        <option value="generate">{t('study.generate')}</option>
      </select>
    </label>
    <label className={styles.field}>{t('builder.pattern')}
      <input value={text ?? value.values.join(' ')} onChange={e => {
        setText(e.target.value);
        const values = e.target.value.trim().split(/[ ,]+/).map(Number);
        if (values.every(Number.isInteger)) onChange({ ...value, values });
      }} onBlur={() => setText(undefined)}/>
    </label>
  </div>;
}

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Meter, Study } from '../../domain/studies';
import { meterKey } from '../../domain/studyMetronome';
import { validMeter } from '../../domain/studyValidation';
import { TAB_BEAT_TYPES } from '../../domain/tabModel';
import { formatTuningNotesLowToHigh } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { TuningControls } from '../settings/GuitarTuningCard';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { Duration, NumberField } from './StudyFields';
import styles from './Study.module.css';

interface FieldsProps {
  study: Study;
  update: (patch: Partial<Study>) => void;
}

function SettingsSection({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <details className={styles.settingsSection}>
    <summary>
      <span>{title}</span>
      <span className={styles.hint}>{hint}</span>
      <span className="material-symbols-outlined" aria-hidden="true">expand_more</span>
    </summary>
    <div className={styles.stack}>{children}</div>
  </details>;
}

const nativePopover = typeof HTMLElement !== 'undefined'
  && typeof HTMLElement.prototype.showPopover === 'function' && typeof HTMLElement.prototype.hidePopover === 'function';

function SettingHelp({ id, label, text }: { id: string; label: string; text: string }) {
  const { t } = useI18n();
  const tip = useRef<HTMLSpanElement>(null);
  const [inline, setInline] = useState<'hover' | 'active'>();
  const show = (source: HTMLButtonElement, mode: 'hover' | 'active') => {
    if (nativePopover) tip.current?.showPopover({ source });
    else setInline(mode);
  };
  const hide = () => {
    if (nativePopover) tip.current?.hidePopover();
    else setInline(undefined);
  };
  useEffect(() => {
    if (!inline) return;
    // Respect the page's mobile nav scroll padding without moving a hovered trigger.
    if (inline === 'active') tip.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !tip.current?.parentElement?.contains(event.target)) setInline(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInline(undefined);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [inline]);
  return <span className={styles.settingHelp} onPointerLeave={event => {
    if (event.pointerType !== 'mouse') return;
    const focused = nativePopover ? event.currentTarget.querySelector(':focus-visible')
      : event.currentTarget.contains(document.activeElement);
    if (!focused) hide();
  }}>
    <button type="button" aria-label={t('study.settingHelp', { setting: label })} aria-describedby={id}
      popoverTarget={nativePopover ? id : undefined} popoverTargetAction={nativePopover ? 'show' : undefined}
      onClick={nativePopover ? undefined : () => setInline('active')}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse') show(event.currentTarget, 'hover');
      }}
      onFocus={event => show(event.currentTarget, 'active')} onBlur={hide}>
      <span className="material-symbols-outlined" aria-hidden="true">help</span>
    </button>
    <span id={id} ref={tip} role="tooltip" popover={nativePopover ? 'auto' : undefined}
      hidden={!nativePopover && !inline} className={styles.tooltip}>{text}</span>
  </span>;
}

const numerators = Array.from({ length: 128 }, (_, i) => i + 1);

function MeterField({ meter, index, change, remove }: {
  meter: Meter; index: number; change: (meter: Meter) => void; remove?: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string>();
  const helpId = useId();
  const errorId = useId();
  const bar = t('callResp.barLabel', { n: index + 1 });
  const valid = validMeter(meter);
  const groups = meter.groups.join('+');
  return <div className={styles.meter} role="group" aria-label={bar}>
    <div className={styles.signature}>
      <span>{bar}</span>
      <select aria-label={bar + ' · ' + t('study.numerator')} value={meter.beats} onChange={e => {
        const beats = Number(e.target.value);
        setDraft(undefined);
        change({ ...meter, beats, groups: [beats] });
      }}>
        {numerators.map(n => <option key={n}>{n}</option>)}
      </select>
      <span aria-hidden="true">/</span>
      <select aria-label={bar + ' · ' + t('study.denominator')} value={meter.unit}
        onChange={e => change({ ...meter, unit: Number(e.target.value) })}>
        {TAB_BEAT_TYPES.map(unit => <option key={unit}>{unit}</option>)}
      </select>
    </div>
    <details className={styles.accents}>
      <summary>{t('study.group')}
        {valid && meter.groups.length > 1 && <span className={styles.hint}> · {groups}</span>}
      </summary>
      <div className={styles.withHelp}>
        <input aria-label={t('study.group')} aria-describedby={valid ? helpId : errorId} aria-invalid={!valid}
          value={draft ?? groups} onChange={e => {
            setDraft(e.target.value);
            change({ ...meter, groups: e.target.value.split('+').map(Number) });
          }} onBlur={() => { if (valid) setDraft(undefined); }} />
        <SettingHelp id={helpId} label={t('study.group')} text={t('study.groupHelp')}/>
      </div>
      {!valid && <p className={styles.note} id={errorId}>{t('study.groupError', { beats: meter.beats })}</p>}
    </details>
    {remove && <Button size="sm" variant="ghost" icon="close" aria-label={t('common.delete') + ' · ' + bar} onClick={remove}/>}
  </div>;
}

const tempoNotes = [
  [[1, 2], 'metronome.half'], [[3, 8], 'metronome.dottedQuarter'], [[1, 4], 'metronome.quarter'],
  [[3, 16], 'metronome.dottedEighth'], [[1, 8], 'metronome.eighth'], [[1, 16], 'metronome.sixteenth'],
] as const;

function Arrangement({ study, update }: FieldsProps) {
  const { t } = useI18n();
  const { meters, beat } = study;
  const [custom, setCustom] = useState(() => !tempoNotes.some(([note]) => note.join('/') === beat.join('/')));
  const nextKey = useRef(meters.length);
  const [keys, setKeys] = useState(() => meters.map((_, i) => i));
  return <>
    <div className={styles.section}>
      <strong>{t('metronome.meter')}</strong>
      <Button size="sm" icon="add" disabled={!validMeter(meters.at(-1)!)} onClick={() => {
        setKeys([...keys, nextKey.current++]);
        update({ meters: [...meters, meters.at(-1)!] });
      }}>{t('study.addBar')}</Button>
    </div>
    {study.tab && <p className={styles.note}>{t('study.tabMeter', { edit: t('ui.editTab') })}</p>}
    {meters.map((meter, i) => <MeterField key={keys[i]} index={i} meter={meter}
      remove={meters.length > 1 ? () => {
        setKeys(keys.filter((_, k) => k !== i));
        update({ meters: meters.filter((_, k) => k !== i) });
      } : undefined}
      change={m => update({ meters: meters.map((v, k) => k === i ? m : v) })} />)}
    <div className={styles.row}>
      <NumberField label={t('common.tempo') + ' (BPM)'} min={20} max={400} value={study.bpm} onChange={bpm => update({ bpm })}/>
      <label>{t('study.beat')}
        <select value={custom ? '' : beat.join('/')} onChange={e => {
          const preset = tempoNotes.find(([note]) => note.join('/') === e.target.value);
          setCustom(!preset);
          if (preset) update({ beat: preset[0] });
        }}>
          {tempoNotes.map(([note, label]) => <option key={label} value={note.join('/')}>{t(label)}</option>)}
          <option value="">{t('settings.tuning.custom')}</option>
        </select>
      </label>
      {custom && <Duration label={t('stats.col.duration')} value={beat} onChange={beat => update({ beat })}/>}
    </div>
  </>;
}

function Semitones({ title, value, max, change, help }: {
  title: string; value: number; max: number; change: (value: number) => void; help?: string;
}) {
  const { t } = useI18n();
  const helpId = useId();
  // A direction can be chosen before the interval, even while the offset is zero.
  const [direction, setDirection] = useState(value < 0 ? 'down' : 'up');
  return <div role="group" aria-label={title} aria-describedby={help ? helpId : undefined} className={styles.interval}>
    <div className={styles.withHelp}>
      <strong>{title} <span>· {t('study.semitones')}</span></strong>
      {help && <SettingHelp id={helpId} label={title} text={help}/>}
    </div>
    <div className={styles.row}>
      <select aria-label={t('study.semitones')} value={Math.abs(value)}
        onChange={e => change(Number(e.target.value) * (direction === 'down' ? -1 : 1))}>
        <option value="0">{t('common.off')}</option>
        {Array.from({ length: max }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select>
      <SegmentedControl ariaLabel={title} value={direction}
        options={[{ value: 'down', label: t('chords.transpose.down') }, { value: 'up', label: t('chords.transpose.up') }]}
        onChange={next => {
          setDirection(next);
          if (value) change(Math.abs(value) * (next === 'down' ? -1 : 1));
        }} />
    </div>
  </div>;
}

function Playback({ study, update }: FieldsProps) {
  const { t } = useI18n();
  return <>
    <div className={styles.row}>
      <NumberField label={t('songs.countIn') + ' · ' + t('study.bars')} min={0} max={8} value={study.countIn}
        onChange={countIn => update({ countIn })}/>
      <NumberField label={t('harmonic.reps')} min={1} max={999} value={study.repeats} onChange={repeats => update({ repeats })}/>
    </div>
    <div className={styles.row}>
      {([['loop','common.loop'],['click','metronome.click'],['backing','study.backing'],
        ['echo','displacement.echo'],['advancePosition','study.advance']] as const).map(([key,label]) =>
        <label key={key}><input type="checkbox" checked={study[key]}
          onChange={e => update({ [key]: e.target.checked })}/>{t(label)}</label>)}
    </div>
    <div className={styles.intervals}>
      <div className={styles.row}>
        <Semitones title={t('chords.transpose.title')} value={study.transpose} max={24}
          change={transpose => update({ transpose })}/>
        {/* A legacy ±12 key change wraps to the same key. Keep it editable without offering it for new choices. */}
        <Semitones title={t('study.rotation')} value={study.rotation} max={Math.max(11, Math.abs(study.rotation))}
          help={t('study.rotationHelp')} change={rotation => update({ rotation })}/>
      </div>
    </div>
  </>;
}

interface SettingsProps extends FieldsProps {
  template: string;
  defaultTuning: Study['tuning'];
  onTuningChange: (tuning: Study['tuning']) => void;
  fretboardSwitch: ReactNode;
}

export function StudySettings({ study, update, template, defaultTuning, onTuningChange, fretboardSwitch }: SettingsProps) {
  const { t } = useI18n();
  const toggle = (values: number[], item: number) =>
    values.includes(item) ? values.filter(v => v !== item) : [...values, item];
  const first = meterKey(study.meters[0]!);
  const meter = study.meters.every(m => meterKey(m) === first) ? first : first + ' …';
  const playback = [study.loop && t('common.loop'), study.click && t('metronome.click'),
    study.backing && t('study.backing'), study.echo && t('displacement.echo')].filter(Boolean).join(' · ');
  return <Card className={styles.settings}>
    <h2>{t('study.settings')}</h2>
    <SettingsSection title={t('study.arrange')} hint={meter + ' · ' + study.bpm + ' BPM'}>
      <Arrangement key={template} study={study} update={update}/>
    </SettingsSection>
    <SettingsSection title={t('settings.workspace.title')} hint={formatTuningNotesLowToHigh(study.tuning)}>
      <TuningControls tuning={study.tuning} defaultTuning={defaultTuning}
        description={t('study.localTuning')} resetLabel={t('study.settingsTuning')} onChange={onTuningChange}/>
      <div className={styles.row + ' ' + styles.choices} role="group" aria-label={t('builder.strings')}>
        <span>{t('builder.strings')}</span>
        {study.tuning.midiNotes.map((_,i) => <button key={i} type="button" aria-pressed={study.strings.includes(i+1)}
          aria-label={t('bass.drill.stringLabel') + ' ' + (i+1)}
          onClick={() => update({ strings: toggle(study.strings,i+1) })}>{i+1}</button>)}
      </div>
      <div className={styles.row}>
        <NumberField label={t('builder.baseFret')} min={0} max={24} value={study.frets[0]} onChange={n => update({ frets: [n,study.frets[1]] })}/>
        <NumberField label={t('heatmap.lastFret')} min={0} max={24} value={study.frets[1]} onChange={n => update({ frets: [study.frets[0],n] })}/>
      </div>
      {study.harmony && <div className={styles.row + ' ' + styles.choices} role="group" aria-label={t('study.tones')}>
        <span>{t('study.tones')}</span>
        {[1,3,5,7,9,11,13].map(n => <button key={n} type="button" aria-pressed={study.tones.includes(n)}
          aria-label={t('study.tones') + ' ' + n}
          onClick={() => update({ tones: toggle(study.tones,n) })}>{n}</button>)}
      </div>}
      {fretboardSwitch}
    </SettingsSection>
    <SettingsSection title={t('study.sequence')} hint={playback}>
      <Playback key={template} study={study} update={update}/>
    </SettingsSection>
  </Card>;
}

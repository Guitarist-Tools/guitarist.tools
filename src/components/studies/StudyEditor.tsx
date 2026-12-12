import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { normalizeAdvancedHeatmapSettings } from '../../domain/advancedHeatmap';
import { DEFAULT_CHORD_SPEC } from '../../domain/chordCatalog';
import {
  deleteStudy, duplicateStudy, getMaterials, makeRhythm, materialHeader, newId, newStudy,
  reviseStudy, validateMaterial, validateStudy, type Material, type Meter, type Study, type StudyRevision, type View,
} from '../../domain/studies';
import { blankTab } from '../../domain/studyTab';
import { validMeter } from '../../domain/studyValidation';
import { retuneStudy } from '../../domain/studyTuning';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { TuningControls } from '../settings/GuitarTuningCard';
import { AdvancedHeatmapFields } from '../exercises/AdvancedHeatmap';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import { Duration, HarmonyFields, MelodyFields, NumberField, RhythmFields } from './StudyFields';
import { StudyIconPicker } from './StudyIconPicker';
import { StudyPlayer } from './StudyPlayer';
import { TabFields } from './TabFields';
import styles from './Study.module.css';

type Kind = Material['kind'];
const types = { rhythm: 'tabs.rhythm', harmony: 'exercises.library.progression', melody: 'study.melody',
  scale: 'tools.scaleExplorer', tab: 'tabs.title' } as const;
const displays = { chart: 'study.chart', grid: 'study.grid', fretboard: 'exercises.cat.fretboard', tab: 'tabs.title' } as const;
const kinds = Object.keys(types) as Kind[];
const toggle = <T,>(values: T[], item: T) => values.includes(item) ? values.filter(v => v !== item) : [...values,item];

function MeterField({ meter, index, change, remove }: {
  meter: Meter; index: number; change: (meter: Meter) => void; remove?: () => void;
}) {
  const { t } = useI18n();
  const [groups,setGroups] = useState<string>();
  return <div className={styles.row}>
    <NumberField label={t('ramp.bar') + ' ' + (index+1)} min={1} max={128} value={meter.beats}
      onChange={beats => change({ ...meter, beats, groups: [beats] })}/>
    <label>/<select value={meter.unit} aria-label={t('metronome.meter') + ' ' + (index+1)}
      onChange={e => change({ ...meter, unit: Number(e.target.value) })}>
      {[1,2,4,8,16,32].map(unit => <option key={unit}>{unit}</option>)}
    </select></label>
    <label>{t('study.group')}
      <input className={styles.small} value={groups ?? meter.groups.join('+')} placeholder="3+2+2"
        aria-invalid={!validMeter(meter)}
        onChange={e => {
          setGroups(e.target.value);
          change({ ...meter, groups: e.target.value.split('+').map(Number) });
        }} onBlur={() => { if (validMeter(meter)) setGroups(undefined); }} />
    </label>
    {remove && <Button variant="ghost" icon="close" aria-label={t('common.delete')} onClick={remove}/>}
  </div>;
}

interface EditorProps { source?: Study; studies: Study[]; duplicate: boolean }

export default function StudyEditor({ source, studies, duplicate }: EditorProps) {
  const { t } = useI18n();
  const { data, saveStudies } = usePractice();
  const { instrument } = useWorkspaceMode();
  const navigate = useNavigate();
  const blank = (): Study => ({ ...newStudy(instrument.id), tuning: data.guitarTuning,
    strings: data.guitarTuning.midiNotes.map((_,i) => i+1) });
  const [study,setStudy] = useState<Study>(() => !source ? blank() : duplicate
    ? { ...duplicateStudy(source, t('exercises.library.copy', { title: source.title }).slice(0,100)), template: false } : source);
  const [needsStrings, setNeedsStrings] = useState(false);
  const [template,setTemplate] = useState('');
  const [remove,setRemove] = useState<Material>();
  const [pending,setPending] = useState<Material>();
  const [saving,setSaving] = useState(false);
  const [failed,setFailed] = useState(false);
  const persist = async (row: StudyRevision) => {
    setSaving(true);
    const success = await saveStudies([row]);
    setFailed(!success);
    setSaving(false);
    return success;
  };
  const [warning,setWarning] = useState(false);
  const library = data.studies ?? [];
  const saved = getMaterials(library, instrument.id);
  const templates = studies.filter(s => s.template && !data.exerciseVisibility.find(v => v.id === s.id)?.hidden);
  const categories = [...new Set(studies.map(s => s.category).filter(Boolean))];
  const update = (patch: Partial<Study>) => setStudy({ ...study, ...patch });
  const stale = !duplicate && !!source && source.revision !== study.revision;
  const valid = validateStudy({ ...study, title: study.title || '…' });
  const close = () => navigate('/exercises', { replace: true });
  const commit = async (asCopy = false) => {
    if (!valid || !study.title.trim()) { setWarning(true); return; }
    const value = asCopy ? duplicateStudy(study,study.title) : { ...study, category: study.category.trim() };
    if (await persist(reviseStudy(value,library))) void close();
  };
  const create = (kind: Kind): Material => {
    const title = t(types[kind]);
    const header = materialHeader(instrument.id, title);
    switch (kind) {
      case 'rhythm': return makeRhythm(study,title);
      case 'harmony': return { ...header, kind, durations: [[study.meters[0]!.beats,study.meters[0]!.unit]],
        sequence: { id: newId('sequence'), name: title, tuning: study.tuning, key: null,
          chords: [{ id: newId('chord'), spec: DEFAULT_CHORD_SPEC, frets: null, overlay: null }] } };
      case 'melody': return { ...header, kind, mode: 'degrees', values: [1,2,3,5] };
      case 'scale': return { ...header, kind, settings: normalizeAdvancedHeatmapSettings(data.exercisePrefs.scaleExplorer) };
      case 'tab': return blankTab(study,title);
    }
  };
  const attach = (material: Material) => {
    const kind = material.kind;
    const next: Partial<Study> = { [kind]: material };
    const view = ({ rhythm: 'grid', harmony: 'chart', tab: 'tab', melody: 'fretboard', scale: 'fretboard' } as const)[kind];
    if (!study[kind] && !study.views.includes(view)) next.views = [...study.views,view];
    if (kind === 'tab' && (study.tab?.id !== material.id || study.bpm === study.tab?.bpm)) {
      next.bpm = Math.max(20, Math.min(400, material.bpm));
    }
    // Imported TAB keeps its original fingering. Attaching chords must never
    // change the tuning of an existing TAB or discard any strings.
    if (kind === 'tab' || kind === 'harmony') {
      const tuning = kind === 'tab' ? material.tuning : study.tab?.tuning ?? material.sequence.tuning;
      const tuned = retuneStudy({ ...study, ...next }, tuning);
      setNeedsStrings(!tuned);
      if (tuned) setStudy(tuned);
    } else update(next);
  };
  const saveMaterial = async (m: Material, copy: boolean) => {
    const row = reviseStudy(copy ? duplicateStudy(m, m.title) : m, library);
    if (await persist(row)) attach(row.value as Material);
  };
  const materialFields = (m: Material) => {
    switch (m.kind) {
      case 'rhythm': return <RhythmFields value={m} onChange={attach}/>;
      case 'harmony': return <HarmonyFields study={study} value={m} onChange={attach} preview={setPending}/>;
      case 'melody': return <MelodyFields value={m} onChange={attach}/>;
      case 'tab': return <TabFields study={study} onChange={attach}/>;
      case 'scale': return <AdvancedHeatmapFields value={m.settings} onChange={settings => attach({ ...m,settings })}/>;
    }
  };
  const materialEditor = (kind: Kind) => {
    const m = study[kind];
    if (!m) return null;
    const head = saved.find(other => other.id === m.id && other.kind === kind);
    const changed = head && head.revision !== (m.basedOnRevision ?? m.revision);
    return <Card key={kind} className={styles.stack}>
      <div className={styles.section}>
        <h2>{t(types[kind])}</h2>
        <Button size="sm" variant="ghost" icon="close" aria-label={t('settings.models.remove') + ' · ' + t(types[kind])}
          onClick={() => update({ [kind]: undefined })} />
      </div>
      {materialFields(m)}
      <details>
        <summary>{t('study.saved')}{head ? ' · ' + head.title : ''}</summary>
        <div className={styles.row}>
          <label className={styles.field}>{t(types[kind])}
            <input maxLength={100} value={m.title} onChange={e => attach({ ...m, title: e.target.value })}/>
          </label>
          <Button disabled={saving || !validateMaterial(m)} onClick={() => saveMaterial(m,true)}>{t('rig.saveAsNew')}</Button>
          {head && !changed && <Button disabled={saving || !validateMaterial(m)} onClick={() => saveMaterial(m,false)}>{t('common.save')}</Button>}
          {head && <Button icon="delete" aria-label={t('common.delete') + ' · ' + head.title} onClick={() => setRemove(head)}/>}
        </div>
      </details>
      {changed && <Button onClick={() => setPending(head)}>{t('study.update')} · {head.title}</Button>}
    </Card>;
  };
  return <div className={styles.stack}>
    <div className={styles.section}>
      <h1>{t(duplicate ? 'exercises.library.duplicate' : source ? 'common.edit' : 'study.new')}</h1>
      <div className={styles.row}>
        <Button onClick={close}>{t('common.cancel')}</Button>
        <Button variant="primary" icon="check" disabled={saving} onClick={() => commit(stale)}>{t(stale ? 'rig.saveAsNew' : 'common.save')}</Button>
      </div>
    </div>
    {stale && <p role="alert">{t('study.stale')}</p>}
    {failed && <p role="alert">{t('study.saveFailed')}</p>}
    {(!valid || (warning && !study.title.trim())) && <p role="alert">{t('study.invalid')}</p>}
    <div className={styles.editor}>
      <div className={styles.stack}>
        <Card className={styles.stack}>
          {!source && <label className={styles.field}>{t('study.template')}
            <select value={template} onChange={e => {
              setTemplate(e.target.value);
              const base = templates.find(s => s.id === e.target.value);
              const draft = { ...(base ?? blank()), id: study.id, title: study.title, revision: study.revision, template: false };
              const tuned = retuneStudy(draft, study.tuning);
              setNeedsStrings(!tuned);
              setStudy(tuned ?? draft);
            }}>
              <option value="">{t('study.blank')}</option>
              {templates.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>}
          <div className={styles.row}>
            <StudyIconPicker study={study} onChange={icon => update({ icon })} />
            <label className={styles.field}>{t('builder.exerciseTitle')}
              <input required maxLength={100} value={study.title} onChange={e => update({ title: e.target.value })} />
            </label>
            <label className={styles.field}>{t('stats.col.category')}
              <input maxLength={64} list="study-groups" value={study.category} onChange={e => update({ category: e.target.value })}/>
              <datalist id="study-groups">{categories.map(c => <option key={c}>{c}</option>)}</datalist>
            </label>
          </div>
          <label><input type="checkbox" checked={study.template} onChange={e => update({ template: e.target.checked })} />{t('study.template')}</label>
          <details>
            <summary>{t('builder.cues')}</summary>
            <label className={styles.field}>{t('builder.cues')}
              <textarea rows={2} maxLength={1000} value={study.cues} onChange={e => update({ cues: e.target.value })}/>
            </label>
          </details>
          <div className={styles.section}><h2>{t('study.materials')}</h2></div>
          <div className={styles.row}>
            {kinds.filter(k => !study[k]).map(kind =>
              <Button size="sm" icon="add" key={kind} onClick={() => attach(create(kind))}>{t(types[kind])}</Button>)}
          </div>
          {!!saved.length && <label className={styles.field}>{t('study.saved')}
            <select value="" onChange={e => {
              const item = saved.find(s => s.id === e.target.value);
              if (item) attach(item);
            }}>
              <option disabled value="">—</option>
              {saved.map(item => <option key={item.id} value={item.id}>{t(types[item.kind])} · {item.title}</option>)}
            </select>
          </label>}
        </Card>
        <Card className={styles.stack}>
          <div className={styles.section}>
            <h2>{t('study.arrange')}</h2>
            <Button size="sm" icon="add" onClick={() => update({ meters: [...study.meters,study.meters.at(-1)!] })}>{t('ramp.bar')}</Button>
          </div>
          {study.meters.map((meter,i) => <MeterField key={i} index={i} meter={meter}
            remove={study.meters.length > 1 ? () => update({ meters: study.meters.filter((_,k) => k!==i) }) : undefined}
            change={m => update({ meters: study.meters.map((v,k) => k===i ? m : v) })} />)}
          <div className={styles.row}>
            <NumberField label={t('common.tempo')} min={20} max={400} value={study.bpm} onChange={bpm => update({bpm})}/>
            <Duration label={t('study.beat')} value={study.beat} onChange={beat => update({beat})}/>
          </div>
          {study.rhythm && <NumberField label={t('study.shift')} min={-4096} max={4096}
            value={study.displacement} onChange={displacement => update({displacement})}/>}
        </Card>
        {kinds.map(materialEditor)}
        <Card className={styles.stack}>
          <h2>{t('settings.workspace.title')}</h2>
          <TuningControls
            tuning={study.tuning}
            defaultTuning={data.guitarTuning}
            description={t('study.localTuning')}
            resetLabel={t('study.settingsTuning')}
            onChange={tuning => {
              const tuned = retuneStudy(study, tuning);
              setNeedsStrings(!tuned);
              if (tuned) setStudy(tuned);
            }}
          />
          {needsStrings && study.tab && <p role="alert">{t('study.tabNeedsStrings')}</p>}
          <div className={styles.row + ' ' + styles.choices}>{t('builder.strings')}
            {study.tuning.midiNotes.map((_,i) => <button key={i} type="button" aria-pressed={study.strings.includes(i+1)}
              onClick={() => update({ strings: toggle(study.strings,i+1) })}>{i+1}</button>)}
          </div>
          <div className={styles.row}>
            <NumberField label={t('builder.baseFret')} min={0} max={24} value={study.frets[0]} onChange={n => update({ frets: [n,study.frets[1]] })}/>
            <NumberField label={t('heatmap.lastFret')} min={0} max={24} value={study.frets[1]} onChange={n => update({ frets: [study.frets[0],n] })}/>
          </div>
          {study.harmony && <div className={styles.row + ' ' + styles.choices}>{t('study.tones')}
            {[1,3,5,7,9,11,13].map(n => <button key={n} type="button" aria-pressed={study.tones.includes(n)}
              onClick={() => update({ tones: toggle(study.tones,n) })}>{n}</button>)}
          </div>}
        </Card>
        <Card className={styles.stack}>
          <h2>{t('study.sequence')}</h2>
          <div className={styles.row}>
            <NumberField label={t('songs.countIn') + ' · ' + t('ramp.bars')} min={0} max={8} value={study.countIn} onChange={countIn => update({countIn})}/>
            <NumberField label={t('harmonic.reps')} min={1} max={999} value={study.repeats} onChange={repeats => update({repeats})}/>
            <NumberField label={t('chords.transpose.title')} min={-24} max={24} value={study.transpose} onChange={transpose => update({transpose})}/>
            <label>{t('study.rotation')}
              <select value={study.rotation} onChange={e => update({ rotation: Number(e.target.value) })}>
                {Array.from({length:25}, (_,i) => i-12).map(n => <option key={n} value={n}>{n === 5 ? t('study.fourths') : n}</option>)}
              </select>
            </label>
          </div>
          <div className={styles.row}>
            {([['loop','common.loop'],['click','metronome.click'],['backing','study.backing'],['echo','displacement.echo'],
              ['advancePosition','study.advance'],['random','bend.random']] as const).map(([key,label]) =>
              (key !== 'random' || study.melody) && <label key={key}><input type="checkbox" checked={study[key]}
                onChange={e => update({ [key]: e.target.checked })}/>{t(label)}</label>)}
          </div>
          <h2>{t('study.display')}</h2>
          <div className={styles.row}>
            {(Object.keys(displays) as View[]).map(view => <label key={view}><input type="checkbox"
              checked={study.views.includes(view)} onChange={() => update({ views: toggle(study.views,view) })}/>{t(displays[view])}</label>)}
          </div>
        </Card>
      </div>
      <aside className={styles.stack + ' ' + styles.preview}>
        <h2>{t('ui.tonePreview')}</h2>
        {valid && <StudyPlayer study={study} preview />}
      </aside>
    </div>
    {pending && <ModalDialog open title={t('study.update')} onClose={() => setPending(undefined)}
      footer={<><Button onClick={() => setPending(undefined)}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => { attach(pending); setPending(undefined); }}>{t('study.apply')}</Button></>}>
      <StudyPlayer study={{ ...study, [pending.kind]: pending }} preview />
    </ModalDialog>}
    {remove && <ModalDialog open title={t('ui.deleteItem',{ name: remove.title })} onClose={() => setRemove(undefined)}
      footer={<><Button onClick={() => setRemove(undefined)}>{t('common.cancel')}</Button>
        <Button variant="danger" disabled={saving} onClick={async () => { await persist(deleteStudy(remove.id,library)); setRemove(undefined); }}>{t('common.delete')}</Button></>}>
      <p>{t('exercises.library.keep')}</p>
    </ModalDialog>}
  </div>;
}
